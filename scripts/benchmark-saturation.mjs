import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { createAppServer } from '../src/server.mjs';
import { createCoordinatedStorage } from '../src/storage-coordinated.mjs';
import { createSqliteStorage } from '../src/storage-sqlite.mjs';

export const defaultTargets = Object.freeze({
  readP95Ms: 100,
  writeP95Ms: 150,
  maxConflictRate: 0.05,
  workerScanMs: 500,
  defaultTenantBytes: 1024 * 1024,
  maxCollectionBytes: 16 * 1024 * 1024,
  workflowIntakeMaxRows: 1000
});

const defaultOptions = {
  rowCounts: [1000, 5000, 10000, 25000],
  readConcurrencies: [4, 16, 32, 64],
  writeConcurrencies: [1, 4, 8, 16],
  readsPerStep: 32,
  writesPerWorker: 4,
  maxRows: 50_000,
  maxBytes: defaultTargets.maxCollectionBytes
};

function round2(value) {
  return Math.round(value * 100) / 100;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return round2(sorted[idx]);
}

function makeAppDefinition() {
  return {
    version: 1,
    id: 'sat-desk',
    title: 'Saturation Desk',
    pages: [{
      id: 'home',
      title: 'Queue',
      blocks: [{
        type: 'workflow',
        id: 'requests',
        heading: 'Requests',
        fieldLabel: 'Request',
        pageSize: 25,
        initial: 'submitted',
        numberFields: [{ id: 'amount', label: 'Amount', required: true }],
        textFields: [{ id: 'team', label: 'Team', required: true }],
        states: [
          { id: 'submitted', label: 'Submitted', next: ['approved', 'declined'] },
          { id: 'approved', label: 'Approved' },
          { id: 'declined', label: 'Declined' }
        ],
        durable: {
          timers: [{ state: 'submitted', delayMs: 1000, next: 'approved' }]
        }
      }]
    }]
  };
}

function makeRows(count, nowMs, { dueRatio = 0.1 } = {}) {
  const dueLimit = Math.floor(count * dueRatio);
  const createdAt = new Date(nowMs - 10_000).toISOString();
  return Array.from({ length: count }, (_, i) => ({
    id: 'req-' + i,
    text: 'Purchase request #' + i,
    state: 'submitted',
    revision: 1,
    createdAt,
    updatedAt: createdAt,
    values: { amount: 100 + (i % 500), team: 'Team ' + (i % 8) },
    run: {
      ...(i < dueLimit ? { timer: { state: 'submitted', next: 'approved', dueAt: nowMs - 1000, status: 'waiting' } } : {}),
      jobs: [],
      history: []
    }
  }));
}

function openBackend(kind, rootDir, { maxRows, maxBytes }) {
  if (kind === 'file') {
    const dataDir = join(rootDir, 'data');
    mkdirSync(dataDir, { recursive: true });
    return {
      storage: createCoordinatedStorage(dataDir, { maxRows, maxBytes }),
      sizeBytes: () => {
        const file = join(dataDir, 'sat-desk.requests.json');
        return statSync(file).size;
      },
      close: () => {}
    };
  }
  const dbFile = join(rootDir, 'state.sqlite');
  const storage = createSqliteStorage(dbFile, { maxRows, maxBytes });
  return {
    storage,
    sizeBytes: () => {
      let total = statSync(dbFile).size;
      for (const suffix of ['-wal', '-shm']) {
        try { total += statSync(dbFile + suffix).size; } catch { /* absent */ }
      }
      return total;
    },
    close: () => storage.close()
  };
}

async function withServer({ kind, appsDir, rowCount, maxRows, maxBytes, pollMs = 60_000, nowMs }, fn) {
  const scratch = mkdtempSync(join(tmpdir(), 'sintheto-sat-' + kind + '-'));
  const backend = openBackend(kind, scratch, { maxRows, maxBytes });
  const registry = createBuiltinRegistry();
  let server;
  try {
    backend.storage.save('workflow', 'sat-desk', 'requests', makeRows(rowCount, nowMs));
    server = createAppServer({
      directory: appsDir,
      dataDirectory: scratch,
      registry,
      storage: backend.storage,
      workflow: { pollMs, now: () => nowMs }
    });
    const listening = once(server, 'listening');
    server.listen(0, '127.0.0.1');
    await listening;
    const origin = 'http://127.0.0.1:' + server.address().port;
    return await fn({ origin, backend, server });
  } finally {
    if (server?.listening) {
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
    }
    backend.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function runConcurrentReads(origin, total, concurrency) {
  const latencies = [];
  let errors = 0;
  let next = 0;
  const started = performance.now();
  async function worker() {
    while (true) {
      const idx = next++;
      if (idx >= total) break;
      const t0 = performance.now();
      const res = await fetch(origin + '/sat-desk?page=' + ((idx % 4) + 1));
      await res.text();
      latencies.push(performance.now() - t0);
      if (res.status !== 200) errors++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  const elapsedMs = Math.max(0.01, performance.now() - started);
  return {
    concurrency,
    requests: total,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    rps: round2((total / elapsedMs) * 1000),
    errors
  };
}

async function runConcurrentWrites(origin, concurrency, writesPerWorker) {
  const latencies = [];
  let accepted = 0;
  let conflicts = 0;
  let errors = 0;
  const total = concurrency * writesPerWorker;
  const started = performance.now();
  async function worker(workerId) {
    for (let i = 0; i < writesPerWorker; i++) {
      const body = new URLSearchParams({
        text: 'Concurrent request w' + workerId + '-' + i,
        amount: String(250 + i),
        team: 'Ops'
      });
      const t0 = performance.now();
      const res = await fetch(origin + '/sat-desk/requests', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin
        },
        body,
        redirect: 'manual'
      });
      await res.text();
      latencies.push(performance.now() - t0);
      if (res.status === 303) accepted++;
      else if (res.status === 409) conflicts++;
      else errors++;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  const elapsedMs = Math.max(0.01, performance.now() - started);
  return {
    concurrency,
    requests: total,
    accepted,
    conflicts,
    errors,
    conflictRate: round2((conflicts + errors) / Math.max(1, total)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    rps: round2((total / elapsedMs) * 1000)
  };
}

async function measureDatasetScale(kind, appsDir, opts, nowMs) {
  const rows = [];
  for (const rowCount of opts.rowCounts) {
    const dueExpected = Math.floor(rowCount * 0.1);
    const entry = await withServer(
      { kind, appsDir, rowCount, maxRows: opts.maxRows, maxBytes: opts.maxBytes, pollMs: 60_000, nowMs },
      async ({ origin, backend }) => {
        const bytes = backend.sizeBytes();
        const warmup = await fetch(origin + '/sat-desk');
        await warmup.text();
        const reads = await runConcurrentReads(origin, opts.readsPerStep, 1);

        const tWrite = performance.now();
        const writeRes = await fetch(origin + '/sat-desk/requests', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
          body: new URLSearchParams({ text: 'Scale write', amount: '350', team: 'Ops' }),
          redirect: 'manual'
        });
        await writeRes.text();
        const writeMs = round2(performance.now() - tWrite);

        const workerResult = await withServer(
          { kind, appsDir, rowCount, maxRows: opts.maxRows, maxBytes: opts.maxBytes, pollMs: 20, nowMs },
          async ({ backend: wBackend }) => {
            const tWorker = performance.now();
            let completed = false;
            for (let attempt = 0; attempt < 250; attempt++) {
              const current = wBackend.storage.read('workflow', 'sat-desk', 'requests');
              if (current.filter(row => row.state === 'approved').length >= dueExpected) {
                completed = true;
                break;
              }
              await new Promise(resolve => setTimeout(resolve, 10));
            }
            return { completed, elapsedMs: round2(performance.now() - tWorker) };
          }
        );

        return {
          rowCount,
          bytes,
          bytesPerRow: Math.round(bytes / rowCount),
          readP50Ms: reads.p50Ms,
          readP95Ms: reads.p95Ms,
          writeMs,
          writeStatus: writeRes.status,
          dueTimers: dueExpected,
          workerCompleted: workerResult.completed,
          workerScanMs: workerResult.elapsedMs
        };
      }
    );
    rows.push(entry);
  }
  return rows;
}

function findBreakingPoints(result, targets) {
  const firstMatch = (items, predicate, key) => {
    const hit = items.find(predicate);
    return hit ? hit[key] : null;
  };
  return {
    rowsExceedingWorkflowIntakeCap: firstMatch(result.datasetScale, r => r.writeStatus === 409 || r.rowCount >= targets.workflowIntakeMaxRows, 'rowCount'),
    rowsExceedingDefault1MiBCap: firstMatch(result.datasetScale, r => r.bytes > targets.defaultTenantBytes, 'rowCount'),
    rowsExceedingReadP95Target: firstMatch(result.datasetScale, r => r.readP95Ms > targets.readP95Ms, 'rowCount'),
    rowsExceedingWorkerScanTarget: firstMatch(result.datasetScale, r => !r.workerCompleted || r.workerScanMs > targets.workerScanMs, 'rowCount'),
    readConcurrencyExceedingP95Target: firstMatch(result.readSweep, r => r.p95Ms > targets.readP95Ms || r.errors > 0, 'concurrency'),
    writeConcurrencyExceedingP95Target: firstMatch(result.writeSweep, r => r.p95Ms > targets.writeP95Ms, 'concurrency'),
    writeConcurrencyExceedingConflictTarget: firstMatch(result.writeSweep, r => r.conflictRate > targets.maxConflictRate, 'concurrency')
  };
}

export async function runSaturationBenchmark(options = {}) {
  const opts = { ...defaultOptions, ...options };
  const targets = { ...defaultTargets, ...(options.targets ?? {}) };
  const appsDir = mkdtempSync(join(tmpdir(), 'sintheto-sat-apps-'));
  const nowMs = Date.parse('2026-12-23T15:00:00Z');
  try {
    writeFileSync(join(appsDir, 'sat-desk.json'), JSON.stringify(makeAppDefinition()));
    const baseRowCount = opts.rowCounts[0];
    const writeBaseRowCount = Math.min(baseRowCount, 500);
    const backends = {};
    for (const kind of ['file', 'sqlite']) {
      const datasetScale = await measureDatasetScale(kind, appsDir, opts, nowMs);
      const readSweep = await withServer(
        { kind, appsDir, rowCount: baseRowCount, maxRows: opts.maxRows, maxBytes: opts.maxBytes, pollMs: 60_000, nowMs },
        async ({ origin }) => {
          const w = await fetch(origin + '/sat-desk');
          await w.text();
          const steps = [];
          for (const concurrency of opts.readConcurrencies) {
            steps.push(await runConcurrentReads(origin, opts.readsPerStep, concurrency));
          }
          return steps;
        }
      );
      const writeSweep = [];
      for (const concurrency of opts.writeConcurrencies) {
        const step = await withServer(
          { kind, appsDir, rowCount: writeBaseRowCount, maxRows: opts.maxRows, maxBytes: opts.maxBytes, pollMs: 60_000, nowMs },
          async ({ origin }) => runConcurrentWrites(origin, concurrency, opts.writesPerWorker)
        );
        writeSweep.push(step);
      }
      const result = { datasetScale, readSweep, writeSweep };
      backends[kind] = { ...result, breakingPoints: findBreakingPoints(result, targets) };
    }
    return {
      measuredAt: new Date().toISOString(),
      nodeVersion: process.version,
      platform: process.platform + '/' + process.arch,
      baseRowCount,
      writeBaseRowCount,
      targets,
      backends
    };
  } finally {
    rmSync(appsDir, { recursive: true, force: true });
  }
}

function formatBreakpoint(value, unit) {
  return value === null ? '> max tested' : value + ' ' + unit;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runSaturationBenchmark();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('Sintheto Saturation Benchmark (' + report.nodeVersion + ' on ' + report.platform + ')');
    for (const [kind, data] of Object.entries(report.backends)) {
      console.log('\nBackend: ' + kind);
      for (const row of data.datasetScale) {
        console.log('  Scale ' + row.rowCount + ' rows: ' + Math.round(row.bytes / 1024) + ' KiB (' + row.bytesPerRow + ' B/row), read p95=' + row.readP95Ms + 'ms, write=' + row.writeMs + 'ms, worker(' + row.dueTimers + ' due)=' + row.workerScanMs + 'ms');
      }
      for (const step of data.readSweep) {
        console.log('  Read c=' + step.concurrency + ': p50=' + step.p50Ms + 'ms, p95=' + step.p95Ms + 'ms, ' + step.rps + ' rps, errors=' + step.errors);
      }
      for (const step of data.writeSweep) {
        console.log('  Write c=' + step.concurrency + ': accepted=' + step.accepted + ', conflicts=' + step.conflicts + ', errors=' + step.errors + ', conflictRate=' + step.conflictRate + ', p95=' + step.p95Ms + 'ms');
      }
      const bp = data.breakingPoints;
      console.log('  Breaking points:');
      console.log('    workflow intake cap: ' + formatBreakpoint(bp.rowsExceedingWorkflowIntakeCap, 'rows'));
      console.log('    1 MiB cap: ' + formatBreakpoint(bp.rowsExceedingDefault1MiBCap, 'rows'));
      console.log('    read p95 > ' + report.targets.readP95Ms + 'ms (scale): ' + formatBreakpoint(bp.rowsExceedingReadP95Target, 'rows'));
      console.log('    worker > ' + report.targets.workerScanMs + 'ms: ' + formatBreakpoint(bp.rowsExceedingWorkerScanTarget, 'rows'));
      console.log('    read p95 > ' + report.targets.readP95Ms + 'ms (conc): ' + formatBreakpoint(bp.readConcurrencyExceedingP95Target, 'concurrency'));
      console.log('    write p95 > ' + report.targets.writeP95Ms + 'ms: ' + formatBreakpoint(bp.writeConcurrencyExceedingP95Target, 'concurrency'));
      console.log('    conflictRate > ' + report.targets.maxConflictRate + ': ' + formatBreakpoint(bp.writeConcurrencyExceedingConflictTarget, 'concurrency'));
    }
  }
}
