import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { runChecks } from './check.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'zipmori-check-'));
  t.after(() => {
    const target = resolve(directory);
    assert.equal(dirname(target), resolve(tmpdir()));
    assert.ok(basename(target).startsWith('zipmori-check-'));
    rmSync(target, { recursive: true, force: true });
  });
  const npmPath = join(directory, 'npm-fixture.mjs');
  const reportPath = join(directory, 'report.json');
  writeFileSync(npmPath, `
    const task = process.argv[3];
    if (task === 'fail') process.exitCode = 7;
    if (task === 'hang') setInterval(() => {}, 1000);
  `);
  return { npmPath, reportPath, stdio: 'ignore' };
}

test('a failing command fails the run while later checks still execute', async (t) => {
  const options = fixture(t);
  const report = await runChecks({ ...options, tasks: ['pass', 'fail', 'pass'] });
  assert.equal(report.status, 'failed');
  assert.deepEqual(report.results.map((result) => result.passed), [true, false, true]);
  assert.equal(report.results[1].exitCode, 7);
});

test('a new invocation immediately replaces an old passing report', async (t) => {
  const options = fixture(t);
  writeFileSync(options.reportPath, JSON.stringify({ status: 'passed', results: [] }));
  const controller = new AbortController();
  const running = runChecks({ ...options, tasks: ['hang', 'pass'], signal: controller.signal });
  const partial = JSON.parse(readFileSync(options.reportPath, 'utf8'));
  assert.equal(partial.status, 'running');
  assert.equal(partial.results[0].passed, false);
  controller.abort();
  const report = await running;
  assert.equal(report.status, 'interrupted');
  assert.equal(report.results[0].status, 'interrupted');
  assert.equal(report.results[1].status, 'pending');
});

test('a hung command times out and cannot pass', async (t) => {
  const options = fixture(t);
  const report = await runChecks({ ...options, tasks: ['hang'], timeoutMs: 1000 });
  assert.equal(report.status, 'failed');
  assert.equal(report.results[0].status, 'timed_out');
  assert.equal(report.results[0].passed, false);
});

test('an empty check configuration cannot produce a passing report', async (t) => {
  const options = fixture(t);
  const report = await runChecks({ ...options, tasks: [] });
  assert.equal(report.status, 'failed');
  assert.match(report.error, /At least one check task/);
  assert.equal(JSON.parse(readFileSync(options.reportPath, 'utf8')).status, 'failed');
});
