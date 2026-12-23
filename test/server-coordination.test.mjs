import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { workflowFields } from '../scripts/workflow-form-fixture.mjs';

function spawnAppProcess(children, { runnerPath, appsDir, dataDir, workerId, leaseMs = 300, pollMs = 25 }) {
  const child = spawn(
    process.execPath,
    [runnerPath, appsDir, dataDir, workerId, String(leaseMs), String(pollMs)],
    { cwd: process.cwd(), stdio: ['pipe', 'pipe', 'pipe'] }
  );
  children.push(child);

  let stderr = '';
  child.stderr.on('data', chunk => {
    stderr += chunk.toString('utf8');
  });

  const ready = new Promise((resolveReady, rejectReady) => {
    let stdout = '';
    const timer = setTimeout(() => {
      rejectReady(new Error('Timed out waiting for child server ' + workerId + ': ' + stderr));
    }, 8000);
    const onData = chunk => {
      stdout += chunk.toString('utf8');
      const match = /LISTENING:(http:\/\/127\.0\.0\.1:\d+)/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolveReady(match[1]);
      }
    };
    child.stdout.on('data', onData);
    child.once('exit', code => {
      clearTimeout(timer);
      rejectReady(new Error('Child server ' + workerId + ' exited early (' + code + '): ' + stderr));
    });
  });

  return {
    child,
    ready,
    async stopGracefully() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.stdin.write('close\n');
      await exited;
    },
    async killHard() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
  };
}

async function waitForCondition(check, timeoutMs = 10000, stepMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await wait(stepMs);
  }
  throw new Error('Timed out waiting for condition after ' + timeoutMs + 'ms');
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function readJsonIfReady(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function receiptFiles(dataDir) {
  const dir = join(dataDir, 'receipts');
  try {
    return readdirSync(dir, { recursive: true })
      .filter(name => typeof name === 'string' && name.endsWith('.json'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

test('SIN-515: two server processes coordinate HTTP writes, entity conflicts, exclusive worker leases, and crash takeover', async t => {
  const root = mkdtempSync(join(tmpdir(), 'sintheto-sin515-'));
  const appsDir = join(root, 'apps');
  const dataDir = join(root, 'data');
  const runnerPath = join(root, 'run-server.mjs');
  const children = [];
  mkdirSync(appsDir, { recursive: true });
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGKILL');
        await exited.catch(() => {});
      }
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  cpSync('apps/directory.json', join(appsDir, 'directory.json'));
  const onboarding = readJson('apps/onboarding.json');
  onboarding.blocks[1].durable.timers[0].delayMs = 150;
  writeFileSync(join(appsDir, 'onboarding.json'), JSON.stringify(onboarding, null, 2));

  const serverModuleUrl = new URL('../src/server.mjs', import.meta.url).href;
  writeFileSync(runnerPath, `
import { once } from 'node:events';
import { createAppServer } from ${JSON.stringify(serverModuleUrl)};

const [directory, dataDirectory, workerId, leaseMsRaw, pollMsRaw] = process.argv.slice(2);
const server = createAppServer({
  directory,
  dataDirectory,
  workflow: {
    workerId,
    leaseMs: Number(leaseMsRaw),
    pollMs: Number(pollMsRaw)
  }
});
await once(server.listen(0, '127.0.0.1'), 'listening');
process.stdout.write('LISTENING:http://127.0.0.1:' + server.address().port + '\\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  if (chunk.includes('close')) {
    server.close(() => process.exit(0));
  }
});
`);

  const procA = spawnAppProcess(children, { runnerPath, appsDir, dataDir, workerId: 'worker-a', leaseMs: 300, pollMs: 25 });
  const procB = spawnAppProcess(children, { runnerPath, appsDir, dataDir, workerId: 'worker-b', leaseMs: 300, pollMs: 25 });
  const [originA, originB] = await Promise.all([procA.ready, procB.ready]);

  const postForm = async (origin, path, fields) => {
    const res = await fetch(origin + path, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams(fields),
      redirect: 'manual'
    });
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  };

  // 1. Concurrent entity creations across Process A and Process B preserve all 8 records without silent overwrites.
  const creates = await Promise.all([
    ...Array.from({ length: 4 }, (_, i) =>
      postForm(originA, '/directory/create-entry', {
        name: 'Member A' + i,
        area: 'North',
        priority: String(i + 1),
        active: 'true'
      })
    ),
    ...Array.from({ length: 4 }, (_, i) =>
      postForm(originB, '/directory/create-entry', {
        name: 'Member B' + i,
        area: 'South',
        priority: String(i + 10),
        active: 'true'
      })
    )
  ]);
  for (const res of creates) assert.equal(res.status, 303);

  const savedMembers = readJson(join(dataDir, 'entities', 'directory.members.json'));
  assert.equal(savedMembers.length, 8);

  // 2. Concurrent conflicting edits to the SAME entity record across processes: one succeeds (303), one gets 409.
  const targetId = savedMembers[0].id;
  const [editPageA, editPageB] = await Promise.all([
    fetch(originA + '/directory?entries.record=' + targetId).then(r => r.text()),
    fetch(originB + '/directory?entries.record=' + targetId).then(r => r.text())
  ]);
  const revA = editPageA.match(/name="_sintheto_revision" value="([^"]+)"/)[1];
  const revB = editPageB.match(/name="_sintheto_revision" value="([^"]+)"/)[1];
  assert.equal(revA, revB);

  const [editA, editB] = await Promise.all([
    postForm(originA, '/directory/entries/' + targetId, {
      _sintheto_revision: revA,
      name: 'Edited by A',
      area: 'East',
      priority: '99',
      active: 'true'
    }),
    postForm(originB, '/directory/entries/' + targetId, {
      _sintheto_revision: revB,
      name: 'Edited by B',
      area: 'West',
      priority: '88',
      active: 'true'
    })
  ]);
  const editStatuses = [editA.status, editB.status].sort((x, y) => x - y);
  assert.deepEqual(editStatuses, [303, 409]);

  const updatedMember = readJson(join(dataDir, 'entities', 'directory.members.json'))
    .find(item => item.id === targetId);
  assert.equal(updatedMember.values.name, editA.status === 303 ? 'Edited by A' : 'Edited by B');

  // 3. Submit and approve onboarding workflow item -> exclusive worker advances timer and creates 1 receipt.
  const sub1 = await postForm(originA, '/onboarding/provision', { text: 'Device One' });
  assert.equal(sub1.status, 303);
  const row1 = readJson(join(dataDir, 'onboarding.provision.json'))
    .find(row => row.text === 'Device One');
  const queueHtml1 = await fetch(originB + '/onboarding').then(r => r.text());
  const actionPath1 = '/onboarding/provision/' + row1.id;
  const approval1 = workflowFields(queueHtml1, actionPath1, { current: 'approval', next: 'hold' });
  const approved1 = await postForm(originB, actionPath1, { ...approval1, approved: 'yes' });
  assert.equal(approved1.status, 303);

  await waitForCondition(() => {
    const rows = readJsonIfReady(join(dataDir, 'onboarding.provision.json'));
    const current = rows?.find(row => row.id === row1.id);
    return current?.state === 'ready' && current?.run?.jobs?.[0]?.status === 'completed';
  });
  assert.equal(receiptFiles(dataDir).length, 1);

  const leasePath = resolve(dataDir, '.locks', 'workflow-worker.lease.json');
  const initialLease = readJson(leasePath);
  assert.ok(['worker-a', 'worker-b'].includes(initialLease.workerId));

  // 4. Hard-kill the lease holder (SIGKILL) and verify the surviving process reclaims the lease and processes a new timer.
  const ownerProc = initialLease.workerId === 'worker-a' ? procA : procB;
  const survivorProc = initialLease.workerId === 'worker-a' ? procB : procA;
  const survivorOrigin = initialLease.workerId === 'worker-a' ? originB : originA;
  const survivorId = initialLease.workerId === 'worker-a' ? 'worker-b' : 'worker-a';

  await ownerProc.killHard();
  await waitForCondition(() => readJsonIfReady(leasePath)?.workerId === survivorId);

  const sub2 = await postForm(survivorOrigin, '/onboarding/provision', { text: 'Device Two' });
  assert.equal(sub2.status, 303);
  const row2 = readJson(join(dataDir, 'onboarding.provision.json'))
    .find(row => row.text === 'Device Two');
  const queueHtml2 = await fetch(survivorOrigin + '/onboarding').then(r => r.text());
  const actionPath2 = '/onboarding/provision/' + row2.id;
  const approval2 = workflowFields(queueHtml2, actionPath2, { current: 'approval', next: 'hold' });
  assert.equal((await postForm(survivorOrigin, actionPath2, { ...approval2, approved: 'yes' })).status, 303);

  await waitForCondition(() => {
    const lease = readJsonIfReady(leasePath);
    const rows = readJsonIfReady(join(dataDir, 'onboarding.provision.json'));
    const current = rows?.find(row => row.id === row2.id);
    return lease?.workerId === survivorId && current?.state === 'ready' && current?.run?.jobs?.[0]?.status === 'completed';
  });
  assert.equal(receiptFiles(dataDir).length, 2);

  // 5. Graceful shutdown releases lease cleanly so a restarted process C takes ownership immediately.
  const procC = spawnAppProcess(children, { runnerPath, appsDir, dataDir, workerId: 'worker-c', leaseMs: 300, pollMs: 25 });
  const originC = await procC.ready;
  await survivorProc.stopGracefully();

  const sub3 = await postForm(originC, '/onboarding/provision', { text: 'Device Three' });
  assert.equal(sub3.status, 303);
  const row3 = readJson(join(dataDir, 'onboarding.provision.json'))
    .find(row => row.text === 'Device Three');
  const queueHtml3 = await fetch(originC + '/onboarding').then(r => r.text());
  const actionPath3 = '/onboarding/provision/' + row3.id;
  const approval3 = workflowFields(queueHtml3, actionPath3, { current: 'approval', next: 'hold' });
  assert.equal((await postForm(originC, actionPath3, { ...approval3, approved: 'yes' })).status, 303);

  await waitForCondition(() => {
    const lease = readJsonIfReady(leasePath);
    const rows = readJsonIfReady(join(dataDir, 'onboarding.provision.json'));
    const current = rows?.find(row => row.id === row3.id);
    return lease?.workerId === 'worker-c' && current?.state === 'ready' && current?.run?.jobs?.[0]?.status === 'completed';
  });
  assert.equal(receiptFiles(dataDir).length, 3);
});
