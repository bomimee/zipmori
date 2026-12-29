// S20-A: docs/RELEASE.md keeps up with the repository: its server order lists every migration in order with
// the catalog check that covers it, and it names every Edge Function, function secret and app variable.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';

const repo = new URL('../', import.meta.url);
// A Windows checkout (core.autocrlf) writes CRLF; the patterns below expect LF.
const read = async (path) => (await readFile(new URL(path, repo), 'utf8')).replace(/\r\n/g, '\n');
const doc = await read('docs/RELEASE.md');
const sqlFiles = async (folder) => (await readdir(new URL(folder, repo))).filter((name) => name.endsWith('.sql')).sort();

// Section 2 rows: | n | `migration.sql` | contract | [`check.sql`](../supabase/verification/check.sql) or 위와 같음 | … |
function orderRows() {
  const section = doc.split('\n## 2.')[1].split('\n## ')[0];
  let check = null;
  return section.split('\n').filter((line) => /^\| \d+ \|/.test(line)).map((line) => {
    const cells = line.split('|').map((cell) => cell.trim());
    const link = cells[4].match(/\]\(\.\.\/supabase\/verification\/([^)]+)\)/);
    if (link) check = link[1];
    else assert.equal(cells[4], '위와 같음', `row ${cells[1]} has neither a check link nor 위와 같음`);
    return { position: Number(cells[1]), migration: cells[2].replace(/`/g, ''), check };
  });
}

test('RELEASE lists every migration once, in order, each with an existing catalog check that covers it', async () => {
  const rows = orderRows();
  assert.deepEqual(rows.map((row) => row.migration), await sqlFiles('supabase/migrations'));
  assert.deepEqual(rows.map((row) => row.position), rows.map((_, index) => index + 1));
  for (const row of rows) {
    assert.ok(existsSync(new URL(`supabase/verification/${row.check}`, repo)), `${row.check} is missing`);
    assert.ok((await read(`supabase/verification/${row.check}`)).includes(row.migration.slice(0, 14)),
      `${row.check} does not name ${row.migration}`);
  }
  assert.deepEqual([...new Set(rows.map((row) => row.check))].sort(), await sqlFiles('supabase/verification'),
    'every catalog check appears in the order');
});

test('RELEASE names every Edge Function, its secrets and every app variable, and holds no secret value', async () => {
  const functions = (await readdir(new URL('supabase/functions/', repo), { withFileTypes: true })).filter((entry) => entry.isDirectory());
  assert.ok(functions.length > 0);
  const runtime = new Set(['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);
  for (const { name } of functions) {
    assert.ok(doc.includes(`\`${name}\``), `function ${name}`);
    const source = await read(`supabase/functions/${name}/index.ts`);
    for (const [, secret] of source.matchAll(/Deno\.env\.get\('([A-Z_]+)'\)/g)) {
      if (!runtime.has(secret)) assert.ok(doc.includes(`\`${secret}\``), `secret ${secret} of ${name}`);
    }
    assert.match(await read('supabase/config.toml'), new RegExp(`\\[functions\\.${name}\\]\\s*\\n(?:#.*\\n)*verify_jwt = false`),
      `${name} checks who calls it itself: a secret header, or the login through the database (S24-J-B)`);
  }
  const variables = [...(await read('.env.example')).matchAll(/^([A-Z_]+)=/gm)].map((match) => match[1]);
  assert.ok(variables.length > 0);
  for (const variable of variables) assert.ok(doc.includes(`\`${variable}\``), `app variable ${variable}`);
  assert.doesNotMatch(doc, /eyJ[A-Za-z0-9_-]{10,}|sb_secret_|sk_(live|test)_|service_role_key\s*=/i, 'no key or token values');
});
