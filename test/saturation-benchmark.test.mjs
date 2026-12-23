import assert from 'node:assert/strict';
import test from 'node:test';
import { runSaturationBenchmark } from '../scripts/benchmark-saturation.mjs';

test('saturation benchmark measures file and sqlite scale, read, write contention, and breaking points', async () => {
  const report = await runSaturationBenchmark({
    rowCounts: [100, 300],
    readConcurrencies: [2, 4],
    writeConcurrencies: [1, 4],
    readsPerStep: 8,
    writesPerWorker: 2
  });

  assert.ok(report.measuredAt);
  assert.equal(report.baseRowCount, 100);
  assert.ok(report.targets.readP95Ms > 0);

  for (const kind of ['file', 'sqlite']) {
    const data = report.backends[kind];
    assert.ok(data, 'missing backend ' + kind);
    assert.equal(data.datasetScale.length, 2);
    const [small, larger] = data.datasetScale;
    assert.ok(larger.bytes > small.bytes);
    assert.ok(Number.isFinite(small.readP95Ms) && small.readP95Ms >= 0);
    assert.ok(Number.isFinite(larger.writeMs) && larger.writeMs >= 0);
    assert.equal(small.workerCompleted, true);
    assert.equal(larger.workerCompleted, true);

    assert.equal(data.readSweep.length, 2);
    for (const step of data.readSweep) {
      assert.equal(step.errors, 0);
      assert.ok(Number.isFinite(step.p95Ms) && step.rps > 0);
    }

    assert.equal(data.writeSweep.length, 2);
    for (const step of data.writeSweep) {
      assert.equal(step.errors, 0);
      assert.equal(step.accepted + step.conflicts, step.requests);
      assert.ok(step.conflictRate >= 0 && step.conflictRate <= 1);
      assert.ok(Number.isFinite(step.p95Ms));
    }

    for (const key of [
      'rowsExceedingWorkflowIntakeCap',
      'rowsExceedingDefault1MiBCap',
      'rowsExceedingReadP95Target',
      'rowsExceedingWorkerScanTarget',
      'readConcurrencyExceedingP95Target',
      'writeConcurrencyExceedingP95Target',
      'writeConcurrencyExceedingConflictTarget'
    ]) {
      assert.ok(Object.hasOwn(data.breakingPoints, key));
    }
  }
});
