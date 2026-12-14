import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// S19-B: docs/QA_TRACE.md stays whole and its evidence stays real as the code moves.
// The original screen definition has 30 screens, 204 fields and 170 events.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, 'docs');
// A Windows checkout (core.autocrlf) writes CRLF; the section and row patterns expect LF.
const text = readFileSync(join(docs, 'QA_TRACE.md'), 'utf8').replace(/\r\n/g, '\n');
const statuses = { '구현': '구현', '**변경**': '변경', '**미완료**': '미완료' };

const cells = (line) => line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim());
const section = (heading) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `section ${heading}`);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end < 0 ? undefined : end);
};
const tableRows = (block) => block.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| ---')).slice(1).map(cells);

function screens() {
  const found = [];
  let current = null;
  for (const line of section('화면별 상세').split('\n')) {
    const heading = /^### ([A-Z]{3}-\d{3}) (.+)$/.exec(line);
    if (heading) { current = { id: heading[1], name: heading[2], rows: [] }; found.push(current); continue; }
    if (current && /^\| [A-Z]{3}\d{3}_/.test(line)) {
      const [id, label, kind, status, evidence, note] = cells(line);
      current.rows.push({ id, label, kind, status: statuses[status], evidence, note });
    }
  }
  return found;
}

test('QA_TRACE lists every screen, field and event once, with one of three statuses', () => {
  const all = screens();
  assert.equal(all.length, 30);
  const rows = all.flatMap((screen) => screen.rows.map((row) => ({ ...row, screen: screen.id })));
  assert.equal(rows.filter((row) => row.kind === '필드').length, 204);
  assert.equal(rows.filter((row) => row.kind === '이벤트').length, 170);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  for (const row of rows) {
    assert.ok(row.id.startsWith(`${row.screen.replace('-', '')}_`), `${row.id} under ${row.screen}`);
    assert.ok(row.status, `${row.id} status`);
    assert.ok(row.label && row.note, `${row.id} label and note`);
  }
});

test('QA_TRACE evidence links point at files in the repository; implemented rows have evidence', () => {
  for (const screen of screens()) {
    for (const row of screen.rows) {
      const links = [...row.evidence.matchAll(/\]\(([^)\s]+(?:\([^)]*\)[^)\s]*)*)\)/g)].map((match) => decodeURIComponent(match[1]));
      if (row.status === '구현') assert.ok(links.length > 0, `${row.id} evidence`);
      if (!links.length) assert.equal(row.evidence, '-', `${row.id} evidence without links`);
      for (const link of links) assert.ok(existsSync(join(docs, link)), `${row.id}: ${link}`);
    }
  }
});

test('QA_TRACE summary and not-done tables match the rows', () => {
  const all = screens();
  const count = (rows, kind) => ['구현', '변경', '미완료'].map((status) => rows.filter((row) => row.kind === kind && row.status === status).length).join(' / ');
  const summary = tableRows(section('요약'));
  assert.equal(summary.length, 31);
  all.forEach((screen, index) => {
    const [id, name, fields, events] = summary[index];
    assert.ok(id.startsWith(`[${screen.id}]`), id);
    assert.equal(name, screen.name);
    assert.equal(fields, count(screen.rows, '필드'), `${screen.id} fields`);
    assert.equal(events, count(screen.rows, '이벤트'), `${screen.id} events`);
  });
  const rows = all.flatMap((screen) => screen.rows);
  assert.deepEqual(summary[30].slice(2), [`**${count(rows, '필드')}** (204)`, `**${count(rows, '이벤트')}** (170)`]);
  const notDone = tableRows(section('미완료')).map(([id]) => id);
  assert.deepEqual(notDone, rows.filter((row) => row.status === '미완료').map((row) => row.id));
});
