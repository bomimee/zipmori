import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const place = async (db, household, name, kind = 'ROOM', parent = null, description = null) =>
  (await rpc(db, 'select public.create_location($1, $2, $3, $4, $5, $6) as result',
    [randomUUID(), household, parent, name, kind, description])).location_id;
const item = (db, household, location, name, fields = {}) =>
  rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, $6, $7, $8, null, $9) as result', [
    randomUUID(), household, location, name, fields.category ?? 'APPLIANCE', fields.description ?? null, fields.brand ?? null,
    fields.model ?? null, fields.tags ?? [],
  ]);
const task = (db, household, title, assignees, due = null, description = null) =>
  rpc(db, 'select public.create_task($1, $2, $3, $4, $5, $6, null, $7, null, true) as result',
    [randomUUID(), household, title, description, 'NORMAL', due, assignees]);
const taskStatus = (db, household, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, action]);
const deadline = (db, household, title, expires, extra = {}) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, null, null, null, null, null, $6, $7, $8) as result', [
    randomUUID(), household, extra.category ?? 'INSURANCE', title, expires, extra.description ?? null, extra.visibility ?? 'HOUSEHOLD',
    extra.members ?? [],
  ]);
const prepare = (db, household, id, title, assignees) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, null, null, $6, true) as result',
    [randomUUID(), household, id, title, 'NORMAL', assignees]);

const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const repeatDaily = (db, household, occurrence) =>
  rpc(db, 'select public.set_task_repeat($1, $2, $3, 1, $4, 1, null, null, null, 0) as result', [randomUUID(), household, occurrence, 'DAILY']);

const search = async (db, household, keyword, category = 'ALL', limit = 5) => (await db.query(
  `select kind, id, title, place_path, category, event_date::text as date, status, late, visibility, kind_count
   from public.search_household($1, $2, $3, $4)`, [household, keyword, category, limit],
)).rows;
const brief = (rows) => rows.map((row) => `${row.kind} ${row.title}`);
const counts = (rows) => Object.fromEntries(rows.map((row) => [row.kind, row.kind_count]));
const recent = async (db, household) => (await db.query('select keyword from public.list_recent_searches($1)', [household])).rows
  .map((row) => row.keyword);

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '집모리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, today };
}

test('TC-018: only what the caller may read is matched, titled, previewed and counted; admins included', async (t) => {
  const { db, home, other, today } = await family(t);
  const ids = await asUser(db, owner, async () => {
    const living = await place(db, home, '거실');
    const shelf = await place(db, home, '필터 선반', 'SHELF', living);
    const purifier = (await item(db, home, shelf, '공기청정기', { brand: '필터코리아', model: 'FC-100', tags: ['교체품'] })).item_id;
    await item(db, home, living, '여분 필터', { category: 'LIVING' });
    await item(db, home, living, '필터 카트리지', { category: 'LIVING' });
    await item(db, home, living, '선풍기', { description: '필터 없음', model: 'F-1' });
    await place(db, home, '보일러실', 'ROOM', null, '필터 보관');
    await task(db, home, '필터 교체하기', [owner], today);
    await task(db, home, '청소', [owner], null, '필터 먼지 털기');
    await deadline(db, home, '정수기 필터 계약', today, { category: 'CONTRACT' });
    await deadline(db, home, '가전 보증', today, { description: '필터 무상 교체' });
    return { living, shelf, purifier };
  });
  const secret = await asUser(db, member, () => deadline(db, home, '비밀 필터 보험', today, { visibility: 'PRIVATE' }));
  await asUser(db, member, () => deadline(db, home, '선택 필터 보험', today, { visibility: 'SELECTED', members: [guest] }));
  await asUser(db, member, () => prepare(db, home, secret.deadline_id, '비밀 필터 준비', [member]));
  await asUser(db, outsider, async () => {
    const room = await place(db, other, '필터 창고');
    await item(db, other, room, '다른 집 필터');
    await task(db, other, '다른 집 필터 교체', [outsider], today);
    await deadline(db, other, '다른 집 필터 보험', today);
  });
  await addMember(db, other, owner, outsider);

  await asUser(db, owner, async () => {
    const rows = await search(db, home, ' 필터 ');
    assert.deepEqual(brief(rows), [
      'ITEM 필터 카트리지', 'ITEM 공기청정기', 'ITEM 선풍기', 'ITEM 여분 필터',
      'LOCATION 필터 선반', 'LOCATION 보일러실',
      'TASK 필터 교체하기', 'TASK 청소',
      'DEADLINE 가전 보증', 'DEADLINE 정수기 필터 계약',
    ], 'kinds in order; a title starting with the keyword leads, then by title; brand and memo match too; other households stay out, even one the caller belongs to');
    assert.deepEqual(counts(rows), { ITEM: 4, LOCATION: 2, TASK: 2, DEADLINE: 2 }, 'the admin counts no PRIVATE or SELECTED deadline of another');
    const purifier = rows.find((row) => row.title === '공기청정기');
    assert.deepEqual([purifier.id, purifier.place_path.map((step) => step.name), purifier.category], [ids.purifier, ['거실', '필터 선반'], 'APPLIANCE']);
    const shelf = rows.find((row) => row.title === '필터 선반');
    assert.deepEqual([shelf.place_path.map((step) => step.name), shelf.category], [['거실'], 'SHELF']);
    assert.deepEqual(rows.find((row) => row.title === '보일러실').place_path, []);
    const contract = rows.find((row) => row.title === '정수기 필터 계약');
    assert.deepEqual([contract.category, contract.date, contract.status, contract.late, contract.visibility], ['CONTRACT', today, 'DUE_SOON', false, 'HOUSEHOLD']);
    assert.deepEqual(brief(await search(db, home, 'fc-100')), ['ITEM 공기청정기'], 'a model matches, in any case');
    assert.deepEqual(brief(await search(db, home, '교체품')), ['ITEM 공기청정기'], 'a tag matches');
    assert.deepEqual(await search(db, home, '%'), [], 'a wildcard is matched as itself');
    assert.deepEqual(await search(db, home, '다른 집'), [], 'another household is never matched');
  });
  await asUser(db, member, async () => {
    const rows = await search(db, home, '필터', 'DEADLINE');
    assert.deepEqual(brief(rows), ['DEADLINE 가전 보증', 'DEADLINE 비밀 필터 보험', 'DEADLINE 선택 필터 보험', 'DEADLINE 정수기 필터 계약']);
    assert.equal(rows.find((row) => row.title === '비밀 필터 보험').visibility, 'PRIVATE');
    assert.deepEqual(brief(await search(db, home, '비밀', 'TASK')), ['TASK 비밀 필터 준비'], 'the owner finds the prep task');
  });
  await asUser(db, guest, async () => {
    assert.deepEqual(brief(await search(db, home, '필터', 'DEADLINE')), ['DEADLINE 가전 보증', 'DEADLINE 선택 필터 보험', 'DEADLINE 정수기 필터 계약'],
      'a SELECTED reader sees that one, not the PRIVATE one');
    assert.deepEqual(await search(db, home, '비밀'), [], 'neither the PRIVATE deadline nor its prep task is matched by title or memo');
  });
  await asUser(db, outsider, async () => {
    assert.equal((await search(db, other, '필터')).length, 4);
    await assert.rejects(search(db, home, '필터'), code('42501', 'FORBIDDEN'));
  });
});

test('COM-003 narrows by kind, limits each kind with its full count, and refuses bad input', async (t) => {
  const { db, home, today } = await family(t);
  await asUser(db, owner, async () => {
    const living = await place(db, home, '거실');
    for (const name of ['수건 1', '수건 2', '수건 3', '수건 4']) await item(db, home, living, name, { category: 'LIVING' });
    const laundry = await task(db, home, '수건 빨래', [owner], today);
    await taskStatus(db, home, laundry.occurrence_id, 'COMPLETE');
    await task(db, home, '수건 개기', [owner]);
  });
  const airing = await asUser(db, owner, async () => {
    const first = await task(db, home, '이불 널기', [owner], addDays(today, -1));
    await repeatDaily(db, home, first.occurrence_id);
    return first;
  });
  await asUser(db, guest, async () => {
    assert.deepEqual(brief(await search(db, home, '수건', 'ALL', 2)), ['ITEM 수건 1', 'ITEM 수건 2', 'TASK 수건 개기', 'TASK 수건 빨래']);
    assert.deepEqual(counts(await search(db, home, '수건', 'ALL', 2)), { ITEM: 4, TASK: 2 });
    assert.deepEqual(brief(await search(db, home, '수건', 'ITEM', 50)), ['ITEM 수건 1', 'ITEM 수건 2', 'ITEM 수건 3', 'ITEM 수건 4']);
    assert.deepEqual(await search(db, home, '수건', 'LOCATION'), []);
    const [done] = await search(db, home, '빨래', 'TASK');
    assert.deepEqual([done.status, done.date, done.late], ['DONE', today, false], 'a finished task shows its latest occurrence');
    const [undated] = await search(db, home, '개기', 'TASK');
    assert.deepEqual([undated.status, undated.date], ['READY', null]);
    const [late] = await search(db, home, '널기', 'TASK');
    assert.deepEqual([late.id, late.date, late.status, late.late, late.kind_count], [airing.occurrence_id, addDays(today, -1), 'READY', true, 1],
      'a repeating task is one row: its earliest open occurrence, here past its day');

    for (const [keyword, category, limit] of [
      ['   ', 'ALL', 5], [null, 'ALL', 5], ['가'.repeat(101), 'ALL', 5], ['수건', 'PHOTO', 5], ['수건', null, 5],
      ['수건', 'ALL', 0], ['수건', 'ALL', 51], ['수건', 'ALL', null],
    ]) {
      await assert.rejects(search(db, home, keyword, category, limit), code('22023', 'VALIDATION_ERROR'), `${keyword}/${category}/${limit}`);
    }
    await assert.rejects(search(db, null, '수건'), code('22023', 'VALIDATION_ERROR'));
    assert.deepEqual(brief(await search(db, home, '가'.repeat(100))), [], '100 characters are allowed');
  });
  await asUser(db, owner, () => taskStatus(db, home, airing.occurrence_id, 'COMPLETE'));
  await asUser(db, guest, async () => {
    const [next] = await search(db, home, '널기', 'TASK');
    assert.deepEqual([next.date, next.status, next.late], [today, 'READY', false], 'once done, the next open occurrence; not the finished one');
  });
  await asUser(db, null, async () => {
    await assert.rejects(search(db, home, '수건'), code('42501'));
    await assert.rejects(db.query('select * from public.list_recent_searches($1)', [home]), code('42501'));
    await assert.rejects(db.query('select public.clear_recent_searches($1)', [home]), code('42501'));
  });
  const { rows: [grants] } = await db.query(`select
    has_function_privilege('anon', 'public.search_household(uuid,text,text,integer)', 'EXECUTE') as search,
    has_function_privilege('anon', 'public.list_recent_searches(uuid)', 'EXECUTE') as recent,
    has_function_privilege('anon', 'public.clear_recent_searches(uuid)', 'EXECUTE') as clear,
    has_function_privilege('anon', 'zipmori_private.remember_search(uuid,text)', 'EXECUTE') as remember,
    has_table_privilege('authenticated', 'public.search_history', 'INSERT,UPDATE,DELETE,TRUNCATE') as write`);
  assert.deepEqual(grants, { search: false, recent: false, clear: false, remember: false, write: false },
    'anon runs none of it; signed-in users write history only through the functions');
});

test('COM-003 after revocation and deletion: narrowed, deleted and removed rows leave search at once', async (t) => {
  const { db, home, today } = await family(t);
  const { shared, box } = await asUser(db, owner, async () => {
    const living = await place(db, home, '거실');
    const box = (await item(db, home, living, '공구 상자', { category: 'TOOL' })).item_id;
    const shared = await deadline(db, home, '공구 보증', today, { visibility: 'SELECTED', members: [guest] });
    return { shared, box };
  });
  await asUser(db, guest, async () => assert.deepEqual(brief(await search(db, home, '공구')), ['ITEM 공구 상자', 'DEADLINE 공구 보증']));
  await asUser(db, owner, async () => {
    await rpc(db, 'select public.update_deadline($1, $2, $3, $4, $5, $6, $7, null, null, null, null, $8, null, $9, $10) as result', [
      randomUUID(), home, shared.deadline_id, 1, 'INSURANCE', '공구 보증', today, [0], 'PRIVATE', [],
    ]);
    await rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), home, box, 1]);
  });
  await asUser(db, guest, async () => assert.deepEqual(await search(db, home, '공구'), []));
  await asUser(db, owner, async () => assert.deepEqual(brief(await search(db, home, '공구')), ['DEADLINE 공구 보증']));
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await asUser(db, guest, async () => await assert.rejects(search(db, home, '공구'), code('42501', 'FORBIDDEN')));
});

test('COM003_RecentKeywords: the caller\'s own ten, newest first, without repeats; cleared by the caller, gone when removed', async (t) => {
  const { db, home, other } = await family(t);
  await addMember(db, other, owner, outsider);
  await asUser(db, owner, async () => {
    // PGlite's clock moves in whole milliseconds: two searches within one would tie and be listed by their letters.
    for (const keyword of [...Array.from({ length: 12 }, (_, n) => `검색어 ${n + 1}`), '  Filter  ', '검색어 5', 'FILTER']) {
      await search(db, home, keyword);
      await setTimeout(5);
    }
    await search(db, other, '다른 집 검색');
    await assert.rejects(search(db, home, ' '), code('22023'));
  });
  // An older row past remember_search's trim (as if written before it): the list still shows only ten.
  await db.query("insert into public.search_history (household_id, user_id, keyword, searched_at) values ($1, $2, '오래된 검색', now() - interval '1 day')",
    [home, owner]);
  await asUser(db, owner, async () => {
    assert.deepEqual(await recent(db, home), [
      'FILTER', '검색어 5', '검색어 12', '검색어 11', '검색어 10', '검색어 9', '검색어 8', '검색어 7', '검색어 6', '검색어 4',
    ], 'trimmed, a repeat (any case) moves up with its latest spelling, at most ten, a refused search is not kept');
    assert.deepEqual(await recent(db, other), ['다른 집 검색'], 'each household keeps its own');
  });
  await asUser(db, member, async () => {
    await search(db, home, '내 검색');
    assert.deepEqual(await recent(db, home), ['내 검색'], 'nobody reads another member\'s keywords');
    assert.deepEqual((await db.query('select keyword from public.search_history')).rows, [{ keyword: '내 검색' }]);
    await assert.rejects(db.query("insert into public.search_history (household_id, user_id, keyword) values ($1, $2, 'x')", [home, member]), code('42501'));
    await db.query('select zipmori_private.remember_search($1, $2)', [other, '몰래']);
  });
  assert.equal((await db.query("select count(*)::int as n from public.search_history where keyword = '몰래'")).rows[0].n, 0,
    'nothing is kept for a household the caller is not in');
  await asUser(db, owner, async () => {
    assert.equal((await rpc(db, 'select public.clear_recent_searches($1) as result', [home])), 11, 'every one of mine, shown or not');
    assert.deepEqual(await recent(db, home), []);
    assert.deepEqual(await recent(db, other), ['다른 집 검색'], 'clearing one household leaves the other');
  });
  await asUser(db, member, async () => assert.deepEqual(await recent(db, home), ['내 검색'], 'clearing leaves other members\' keywords'));
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  assert.equal((await db.query('select count(*)::int as n from public.search_history where user_id = $1', [member])).rows[0].n, 0,
    'a removed member\'s keywords are deleted');
  await asUser(db, member, async () => {
    await assert.rejects(recent(db, home), code('42501', 'FORBIDDEN'));
    await assert.rejects(db.query('select public.clear_recent_searches($1)', [home]), code('42501', 'FORBIDDEN'));
  });
  await asUser(db, owner, async () => {
    await assert.rejects(recent(db, null), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(db.query('select public.clear_recent_searches(null)'), code('22023', 'VALIDATION_ERROR'));
  });
});
