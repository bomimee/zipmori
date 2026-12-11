import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const place = async (db, household, name) =>
  (await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), household, name, 'ROOM'])).location_id;
const item = async (db, household, location, name) =>
  (await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), household, location, name, 'APPLIANCE', []])).item_id;
const editItem = (db, household, id, version, location, name) =>
  rpc(db, 'select public.update_item($1, $2, $3, $4, $5, $6, $7, 1, null, null, null, null, $8) as result',
    [randomUUID(), household, id, version, location, name, 'APPLIANCE', []]);
const moveItem = (db, household, id, version, location) =>
  rpc(db, 'select public.move_item($1, $2, $3, $4, $5) as result', [randomUUID(), household, id, version, location]);
const verifyItem = (db, household, id, location) =>
  rpc(db, 'select public.verify_item_location($1, $2, $3, $4) as result', [randomUUID(), household, id, location]);
const deleteItem = (db, household, id, version) =>
  rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), household, id, version]);
const task = (db, household, title, assignees, due = null) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, null, $6, null, true) as result',
    [randomUUID(), household, title, 'NORMAL', due, assignees]);
const taskStatus = (db, household, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, action]);
const deleteTask = (db, household, occurrence, version) =>
  rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, version]);
const consumable = (db, household, itemId, name, last, next) =>
  rpc(db, 'select public.create_consumable($1, $2, $3, $4, $5, 1, $6, $7, null, null, null, null, null) as result',
    [randomUUID(), household, itemId, name, last, 'MONTH', next]);
const replace = (db, household, id, round, on) =>
  rpc(db, 'select public.replace_consumable($1, $2, $3, $4, $5) as result', [randomUUID(), household, id, round, on]);
const deadline = (db, household, title, expires, visibility = 'HOUSEHOLD', members = []) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, null, null, null, null, null, null, $6, $7) as result',
    [randomUUID(), household, 'INSURANCE', title, expires, visibility, members]);
const renew = (db, household, id, round, on) =>
  rpc(db, 'select public.renew_deadline($1, $2, $3, $4, $5) as result', [randomUUID(), household, id, round, on]);
const deleteDeadline = (db, household, id, version) =>
  rpc(db, 'select public.delete_deadline($1, $2, $3, $4) as result', [randomUUID(), household, id, version]);
const prepare = (db, household, id, title, assignees) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, null, null, $6, true) as result',
    [randomUUID(), household, id, title, 'NORMAL', assignees]);

const activity = async (db, household, { type = 'ALL', by = null, from, to, before = null, limit = 50 } = {}) => (await db.query(
  `select kind, action, actor_id, occurred_at, target_id, title, item_name, detail, source_deleted, cursor_key, total_count
   from public.list_family_activity($1, $2, $3, $4, $5, $6, $7, $8)`,
  [household, type, by, from, to, before?.occurred_at ?? null, before?.cursor_key ?? null, limit],
)).rows;
const brief = (rows) => rows.map((row) => `${row.kind} ${row.action} ${row.title}`);

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '집모리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, today };
}

test('FAM-003 lists tasks, items, replacements and renewals newest first, by whom, with what changed', async (t) => {
  const { db, home, other, today } = await family(t);
  const ids = await asUser(db, owner, async () => {
    const living = await place(db, home, '거실');
    const bedroom = await place(db, home, '안방');
    const purifier = await item(db, home, living, '공기청정기');
    await editItem(db, home, purifier, 1, living, '큰 공기청정기');
    await moveItem(db, home, purifier, 2, bedroom);
    await verifyItem(db, home, purifier, bedroom);
    await editItem(db, home, purifier, 3, living, '거실 공기청정기');
    const fan = await item(db, home, living, '선풍기');
    await deleteItem(db, home, fan, 1);
    return { living, bedroom, purifier, fan };
  });
  const laundry = await asUser(db, member, () => task(db, home, '빨래', [member], today));
  await asUser(db, member, () => taskStatus(db, home, laundry.occurrence_id, 'COMPLETE'));
  const filter = await asUser(db, guest, () => consumable(db, home, ids.purifier, '필터', addDays(today, -30), addDays(today, 1)));
  await asUser(db, guest, () => replace(db, home, filter.consumable_id, 1, today));
  const insurance = await asUser(db, owner, () => deadline(db, home, '자동차 보험', today));
  await asUser(db, owner, () => renew(db, home, insurance.deadline_id, 1, addDays(today, 365)));
  await asUser(db, outsider, async () => item(db, other, await place(db, other, '창고'), '다른 집 물건'));

  const { rows: [{ next }] } = await db.query("select ($1::date + interval '1 month')::date::text as next", [today]);
  await asUser(db, guest, async () => {
    const rows = await activity(db, home, { from: today, to: today });
    assert.deepEqual(brief(rows), [
      'DEADLINE RENEWED 자동차 보험', 'CONSUMABLE REPLACED 필터', 'TASK COMPLETED 빨래', 'TASK CREATED 빨래',
      'ITEM DELETED 선풍기', 'ITEM CREATED 선풍기',
      'ITEM UPDATED 거실 공기청정기', 'ITEM MOVED 거실 공기청정기', 'ITEM VERIFIED 거실 공기청정기', 'ITEM MOVED 거실 공기청정기',
      'ITEM UPDATED 거실 공기청정기', 'ITEM CREATED 거실 공기청정기',
    ], 'newest first; an edit that also moves records both; titles are current names; no other household');
    assert.ok(rows.every((row) => row.total_count === 12));
    const [renewal, replacement, completed] = rows;
    assert.deepEqual([renewal.actor_id, renewal.target_id, renewal.detail, renewal.source_deleted],
      [owner, insurance.deadline_id, { previous_expires_on: today, expires_on: addDays(today, 365) }, false]);
    assert.deepEqual([replacement.actor_id, replacement.target_id, replacement.item_name, replacement.detail],
      [guest, filter.consumable_id, '거실 공기청정기', { replaced_on: today, next_replace_on: next }]);
    assert.deepEqual([completed.actor_id, completed.target_id, completed.detail], [member, laundry.occurrence_id, null]);
    const moves = rows.filter((row) => row.action === 'MOVED').map((row) => row.detail);
    assert.ok(rows.filter((row) => row.kind === 'ITEM' && row.action !== 'MOVED').every((row) => row.detail === null), 'only a move says where');
    assert.deepEqual(moves, [{ from: '안방', to: '거실' }, { from: '거실', to: '안방' }]);
    assert.deepEqual(rows.filter((row) => row.title === '선풍기').map((row) => row.source_deleted), [true, true],
      'a deleted item\'s activity stays, flagged');
    assert.ok(rows.filter((row) => row.kind === 'ITEM').every((row) => row.actor_id === owner));

    assert.deepEqual(brief(await activity(db, home, { type: 'TASK', from: today, to: today })), ['TASK COMPLETED 빨래', 'TASK CREATED 빨래']);
    assert.deepEqual(brief(await activity(db, home, { type: 'CONSUMABLE', from: today, to: today })), ['CONSUMABLE REPLACED 필터']);
    assert.deepEqual(brief(await activity(db, home, { by: member, from: today, to: today })), ['TASK COMPLETED 빨래', 'TASK CREATED 빨래']);
    assert.deepEqual((await activity(db, home, { by: guest, from: today, to: today }))[0].total_count, 1);
    assert.deepEqual(await activity(db, home, { from: addDays(today, 1), to: addDays(today, 30) }), []);
    assert.deepEqual(await activity(db, home, { from: addDays(today, -30), to: addDays(today, -1) }), []);

    const pages = [];
    for (let page = await activity(db, home, { from: today, to: today, limit: 5 }); page.length; ) {
      assert.ok(pages.length <= rows.length, 'paging ends');
      pages.push(...page);
      assert.ok(page.every((row) => row.total_count === rows.length), 'every page counts the whole list');
      assert.ok(page.length <= 5, 'a page holds at most the limit');
      page = await activity(db, home, { from: today, to: today, limit: 5, before: page.at(-1) });
    }
    assert.deepEqual(pages.map((row) => row.cursor_key), rows.map((row) => row.cursor_key), 'pages join up to the full list');

    for (const filters of [
      { from: null, to: today }, { from: today, to: null }, { from: today, to: addDays(today, -1) }, { type: 'PHOTO', from: today, to: today },
      { type: null, from: today, to: today }, { limit: 0, from: today, to: today }, { limit: 51, from: today, to: today },
    ]) {
      await assert.rejects(activity(db, home, filters), code('22023', 'VALIDATION_ERROR'), JSON.stringify(filters));
    }
    await assert.rejects(db.query('select * from public.list_family_activity($1, $2, null, $3, $3, now(), null, 5)', [home, 'ALL', today]),
      code('22023', 'VALIDATION_ERROR'), 'a cursor needs both halves');
    await assert.rejects(activity(db, null, { from: today, to: today }), code('22023', 'VALIDATION_ERROR'));
  });
  await asUser(db, outsider, async () => {
    assert.deepEqual(brief(await activity(db, other, { from: today, to: today })), ['ITEM CREATED 다른 집 물건']);
    await assert.rejects(activity(db, home, { from: today, to: today }), code('42501', 'FORBIDDEN'));
  });
  await asUser(db, null, async () => await assert.rejects(activity(db, home, { from: today, to: today }), code('42501')));
  await assert.rejects(asUser(db, owner, () => db.query('select * from public.item_events')), code('42501'), 'the item history is read only through FAM-003');
  const { rows: [grants] } = await db.query(`select
    has_function_privilege('anon', 'public.list_family_activity(uuid,text,uuid,date,date,timestamptz,text,integer)', 'EXECUTE') as list,
    has_table_privilege('anon', 'public.item_events', 'SELECT') as events`);
  assert.deepEqual(grants, { list: false, events: false }, 'anon gets a permission error, not FORBIDDEN');
});

test('FAM-003 keeps PRIVATE and SELECTED activity with their readers, admins included, after deletion too', async (t) => {
  const { db, home, today } = await family(t);
  const secret = await asUser(db, member, () => deadline(db, home, '비밀 보험', today, 'PRIVATE'));
  const chosen = await asUser(db, member, () => deadline(db, home, '선택 보험', today, 'SELECTED', [guest]));
  const prep = await asUser(db, member, () => prepare(db, home, secret.deadline_id, '비밀 서류 준비', [member]));
  await asUser(db, member, async () => {
    await renew(db, home, secret.deadline_id, 1, addDays(today, 30));
    await renew(db, home, chosen.deadline_id, 1, addDays(today, 30));
    await taskStatus(db, home, prep.occurrence_id, 'START');
  });
  const shared = await asUser(db, owner, () => task(db, home, '장보기', [owner], today));
  const seen = async (user) => asUser(db, user, async () => brief(await activity(db, home, { from: today, to: today })));

  assert.deepEqual(await seen(member), [
    'TASK CREATED 장보기', 'TASK STARTED 비밀 서류 준비', 'DEADLINE RENEWED 선택 보험', 'DEADLINE RENEWED 비밀 보험', 'TASK CREATED 비밀 서류 준비',
  ]);
  assert.deepEqual(await seen(guest), ['TASK CREATED 장보기', 'DEADLINE RENEWED 선택 보험']);
  assert.deepEqual(await seen(owner), ['TASK CREATED 장보기'], 'the admin sees no activity of a deadline they cannot read');
  assert.equal((await asUser(db, owner, () => activity(db, home, { from: today, to: today })))[0].total_count, 1, 'nor counts it');

  const version = async (table, id) => (await db.query(`select version from public.${table} where id = $1`, [id])).rows[0].version;
  const prepVersion = await version('task_occurrences', prep.occurrence_id);
  const secretVersion = await version('deadlines', secret.deadline_id);
  await asUser(db, member, async () => {
    await deleteTask(db, home, prep.occurrence_id, prepVersion);
    await deleteDeadline(db, home, secret.deadline_id, secretVersion);
  });
  await asUser(db, owner, () => deleteTask(db, home, shared.occurrence_id, 1));
  await asUser(db, member, async () => {
    const rows = await activity(db, home, { from: today, to: today });
    assert.deepEqual(brief(rows).slice(0, 2), ['TASK DELETED 장보기', 'TASK DELETED 비밀 서류 준비']);
    assert.ok(rows.filter((row) => ['비밀 보험', '비밀 서류 준비', '장보기'].includes(row.title)).every((row) => row.source_deleted));
    assert.equal(rows.find((row) => row.title === '선택 보험').source_deleted, false);
  });
  assert.deepEqual(await seen(owner), ['TASK DELETED 장보기', 'TASK CREATED 장보기'], 'deletion makes nothing public');
  assert.deepEqual(await seen(guest), ['TASK DELETED 장보기', 'TASK CREATED 장보기', 'DEADLINE RENEWED 선택 보험']);

  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  await asUser(db, member, async () => await assert.rejects(activity(db, home, { from: today, to: today }), code('42501', 'FORBIDDEN')));
  assert.deepEqual(await seen(guest), ['TASK DELETED 장보기', 'TASK CREATED 장보기', 'DEADLINE RENEWED 선택 보험'],
    'a removed member\'s past activity stays; their SELECTED deadline still reaches its reader');
});

test('FAM-003 after revocation: narrowing a deadline hides its renewals and prep work from those who lost it', async (t) => {
  const { db, home, today } = await family(t);
  const shared = await asUser(db, member, () => deadline(db, home, '공유 보험', today, 'SELECTED', [guest]));
  await asUser(db, member, async () => {
    await prepare(db, home, shared.deadline_id, '보험 서류', [member]);
    await renew(db, home, shared.deadline_id, 1, addDays(today, 30));
  });
  const seen = async (user) => asUser(db, user, async () => brief(await activity(db, home, { from: today, to: today })).sort());
  const all = ['DEADLINE RENEWED 공유 보험', 'TASK CREATED 보험 서류'];
  assert.deepEqual(await seen(guest), all);
  assert.deepEqual(await seen(owner), [], 'the admin is not among its readers');
  const { rows: [{ version }] } = await db.query('select version from public.deadlines where id = $1', [shared.deadline_id]);
  await asUser(db, member, () => rpc(db,
    'select public.update_deadline($1, $2, $3, $4, $5, $6, $7, null, null, null, null, $8, null, $9, $10) as result',
    [randomUUID(), home, shared.deadline_id, version, 'INSURANCE', '공유 보험', addDays(today, 30), [0], 'PRIVATE', []]));
  assert.deepEqual(await seen(guest), [], 'the renewal and the prep task leave at once');
  assert.deepEqual(await seen(member), all);
});

test('FAM-003 flags one deleted occurrence of a repeating task, not the rest of the series', async (t) => {
  const { db, home, today } = await family(t);
  const first = await asUser(db, owner, () => task(db, home, '물 주기', [owner], today));
  await asUser(db, owner, () => rpc(db, 'select public.set_task_repeat($1, $2, $3, 1, $4, 1, null, null, null, 0) as result',
    [randomUUID(), home, first.occurrence_id, 'DAILY']));
  const { rows: [{ version }] } = await db.query('select version from public.task_occurrences where id = $1', [first.occurrence_id]);
  const { rows: [{ id: next }] } = await db.query(
    'select id from public.task_occurrences where task_id = $1 and id <> $2 order by due_date limit 1', [first.task_id, first.occurrence_id]);
  await asUser(db, owner, async () => {
    await deleteTask(db, home, first.occurrence_id, version);
    await taskStatus(db, home, next, 'COMPLETE');
  });
  const rows = await asUser(db, owner, () => activity(db, home, { type: 'TASK', from: today, to: today }));
  const of = (occurrence) => rows.filter((row) => row.target_id === occurrence);
  assert.ok(of(first.occurrence_id).some((row) => row.action === 'DELETED'));
  assert.ok(of(first.occurrence_id).every((row) => row.source_deleted), 'the deleted occurrence cannot be opened');
  assert.deepEqual(of(next).map((row) => [row.action, row.source_deleted]), [['COMPLETED', false]], 'the series goes on');
});

test('FAM-003 keeps a deleted consumable\'s replacements, flagged and not openable', async (t) => {
  const { db, home, today } = await family(t);
  const filter = await asUser(db, owner, async () => {
    const purifier = await item(db, home, await place(db, home, '거실'), '공기청정기');
    const made = await consumable(db, home, purifier, '필터', addDays(today, -30), addDays(today, 1));
    await replace(db, home, made.consumable_id, 1, today);
    return made;
  });
  const before = await asUser(db, member, () => activity(db, home, { type: 'CONSUMABLE', from: today, to: today }));
  assert.deepEqual(before.map((row) => [row.title, row.source_deleted]), [['필터', false]]);
  const { rows: [{ version }] } = await db.query('select version from public.consumables where id = $1', [filter.consumable_id]);
  await asUser(db, owner, () => rpc(db, 'select public.delete_consumable($1, $2, $3, $4) as result',
    [randomUUID(), home, filter.consumable_id, version]));
  const after = await asUser(db, member, () => activity(db, home, { type: 'CONSUMABLE', from: today, to: today }));
  assert.deepEqual(after.map((row) => [row.title, row.item_name, row.source_deleted]), [['필터', '공기청정기', true]]);
});

test('FAM-003 pages through records made at the same instant without skipping or repeating any', async (t) => {
  const { db, home, today } = await family(t);
  await asUser(db, owner, async () => {
    const living = await place(db, home, '거실');
    for (const name of ['의자', '책상', '책장', '선반']) await item(db, home, living, name);
  });
  await db.query('update public.item_events set created_at = $2::timestamptz where household_id = $1', [home, `${today}T03:00:00Z`]);
  await asUser(db, owner, async () => {
    const all = await activity(db, home, { from: today, to: today });
    assert.equal(all.length, 4);
    const pages = [];
    for (let page = await activity(db, home, { from: today, to: today, limit: 1 }); page.length; ) {
      pages.push(...page);
      assert.ok(pages.length <= all.length, 'paging ends');
      page = await activity(db, home, { from: today, to: today, limit: 1, before: page.at(-1) });
    }
    assert.deepEqual(pages.map((row) => row.cursor_key), all.map((row) => row.cursor_key));
  });
});

test('FAM-003 credits whoever changed an item, not the one who registered it', async (t) => {
  const { db, home, today } = await family(t);
  const { living, bedroom, lamp } = await asUser(db, owner, async () => {
    const living = await place(db, home, '거실');
    const bedroom = await place(db, home, '안방');
    return { living, bedroom, lamp: await item(db, home, living, '스탠드') };
  });
  await asUser(db, member, async () => {
    await editItem(db, home, lamp, 1, living, '작은 스탠드');
    await moveItem(db, home, lamp, 2, bedroom);
    await verifyItem(db, home, lamp, bedroom);
    await deleteItem(db, home, lamp, 3);
  });
  const rows = await asUser(db, owner, () => activity(db, home, { type: 'ITEM', from: today, to: today }));
  const who = (id) => (id === member ? 'member' : id === owner ? 'owner' : 'other');
  assert.deepEqual(rows.map((row) => `${row.action} ${who(row.actor_id)}`).sort(),
    ['CREATED owner', 'DELETED member', 'MOVED member', 'UPDATED member', 'VERIFIED member']);
});

test('FAM-003 days are household days: both ends are included at the household midnight', async (t) => {
  const { db, home, today } = await family(t);
  const id = await asUser(db, owner, async () => item(db, home, await place(db, home, '거실'), '시계'));
  const [early, late] = [addDays(today, -2), addDays(today, -1)];
  // 23:59:59 on `early` and 00:00:00 on `late` in Asia/Seoul (UTC+9), both on `early` in UTC.
  await db.query(`update public.item_events set created_at = ($1::date + time '14:59:59') at time zone 'UTC' where item_id = $2`, [early, id]);
  await db.query(`insert into public.item_events (household_id, item_id, actor_id, kind, created_at)
    values ($1, $2, $3, 'VERIFIED', ($4::date + time '15:00:00') at time zone 'UTC')`, [home, id, owner, early]);
  await asUser(db, owner, async () => {
    assert.deepEqual((await activity(db, home, { from: early, to: early })).map((row) => row.action), ['CREATED']);
    assert.deepEqual((await activity(db, home, { from: late, to: late })).map((row) => row.action), ['VERIFIED']);
    assert.deepEqual((await activity(db, home, { from: early, to: today })).map((row) => row.action), ['VERIFIED', 'CREATED']);
  });
  // Every source has the same bounds: a record at the next household midnight belongs to the next day.
  const ids = await asUser(db, owner, async () => {
    const work = await task(db, home, '빨래', [owner], today);
    const filter = await consumable(db, home, id, '필터', addDays(today, -30), addDays(today, 1));
    await replace(db, home, filter.consumable_id, 1, today);
    const insurance = await deadline(db, home, '보험', today);
    await renew(db, home, insurance.deadline_id, 1, addDays(today, 365));
    return { work, filter, insurance };
  });
  const midnight = "($1::date + time '15:00:00') at time zone 'UTC'";
  await db.query(`update public.task_events set created_at = ${midnight} where occurrence_id = $2`, [late, ids.work.occurrence_id]);
  await db.query(`update public.consumable_replacements set created_at = ${midnight} where consumable_id = $2`, [late, ids.filter.consumable_id]);
  await db.query(`update public.deadline_renewals set created_at = ${midnight} where deadline_id = $2`, [late, ids.insurance.deadline_id]);
  await asUser(db, owner, async () => {
    assert.deepEqual((await activity(db, home, { from: late, to: late })).map((row) => row.action), ['VERIFIED'], 'the next midnight is outside');
    assert.deepEqual((await activity(db, home, { from: today, to: today })).map((row) => row.kind).sort(), ['CONSUMABLE', 'DEADLINE', 'TASK'],
      'and inside the next day');
  });
});

test('items made before S15 keep their registration and deletion in the activity', async (t) => {
  const { db, applyRest } = await setupBefore(t, '20261211001200_activity.sql');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '집모리 가족'));
  const { kept, gone } = await asUser(db, owner, async () => {
    const living = await place(db, home, '거실');
    const kept = await item(db, home, living, '의자');
    const gone = await item(db, home, living, '책상');
    await deleteItem(db, home, gone, 1);
    return { kept, gone };
  });
  await db.query("update public.items set created_at = created_at - interval '3 days' where household_id = $1", [home]);
  await applyRest();
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  await asUser(db, owner, async () => {
    const rows = await activity(db, home, { type: 'ITEM', from: addDays(today, -3), to: today });
    assert.deepEqual(rows.map((row) => [row.action, row.target_id, row.actor_id, row.source_deleted]).sort(), [
      ['CREATED', gone, owner, true], ['CREATED', kept, owner, false], ['DELETED', gone, owner, true],
    ].sort());
    assert.deepEqual((await activity(db, home, { type: 'ITEM', from: today, to: today })).map((row) => row.action), ['DELETED'],
      'each keeps its own time: registered three days ago, deleted today');
  });
});
