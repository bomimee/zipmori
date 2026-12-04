import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultTasks = ['typecheck', 'lint', 'test', 'test:harness', 'test:db'];

// Stop npm and its task, not just the npm wrapper. No shell command interpolation.
function stopTask(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore', windowsHide: true, timeout: 10_000,
    });
    if (result.error || result.status !== 0) child.kill();
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

export async function runChecks({
  npmPath = process.env.npm_execpath,
  tasks = defaultTasks,
  reportPath = 'reports/check.json',
  timeoutMs = 600_000,
  signal,
  stdio = 'inherit',
} = {}) {
  const report = {
    startedAt: new Date().toISOString(), status: 'running',
    results: tasks.map((task) => ({ task, status: 'pending', passed: false })),
  };
  const save = () => {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
  };
  // Invalidate the previous result before attempting even the first command.
  save();
  if (!tasks.length || !npmPath || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    report.status = 'failed';
    report.error = !tasks.length ? 'At least one check task is required.'
      : !npmPath ? 'Run with npm run check (PowerShell: npm.cmd run check).'
        : 'CHECK_TIMEOUT_MS must be a positive integer.';
    save();
    return report;
  }
  for (const result of report.results) {
    if (signal?.aborted) break;
    const started = Date.now();
    result.status = 'running';
    save();
    await new Promise((done) => {
      const child = spawn(process.execPath, [npmPath, 'run', result.task], {
        stdio, env: { ...process.env, CI: '1' },
        detached: process.platform !== 'win32', windowsHide: true,
      });
      let reason;
      const abort = () => { reason = 'interrupted'; stopTask(child); };
      const timer = setTimeout(() => { reason = 'timed_out'; stopTask(child); }, timeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      child.once('error', (error) => { reason = error.code ?? 'spawn_error'; });
      child.once('close', (code, exitSignal) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        result.exitCode = code;
        result.signal = exitSignal;
        result.status = reason ?? (code === 0 ? 'passed' : 'failed');
        result.passed = result.status === 'passed';
        result.durationMs = Date.now() - started;
        save();
        done();
      });
      if (signal?.aborted) abort();
    });
  }
  report.status = signal?.aborted ? 'interrupted' : report.results.every((result) => result.passed) ? 'passed' : 'failed';
  report.checkedAt = new Date().toISOString();
  save();
  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const report = await runChecks({
    timeoutMs: Number(process.env.CHECK_TIMEOUT_MS ?? 600_000), signal: controller.signal,
  });
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
  if (report.error) console.error(report.error);
  console.table(report.results);
  process.exitCode = report.status === 'passed' ? 0 : 1;
}
