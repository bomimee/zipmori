import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

// Calendar helpers independent of the SQL under test.
const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const addMonths = (day, months) => {
  const [y, m, d] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.toISOString().slice(0, 8)}${String(Math.min(d, last)).padStart(2, '0')}`;
};

const fields = (item, extra = {}) => ({
  item, name: '공기청정기 필터', last: '2026-11-30', value: 3, unit: 'MONTH', next: null, assignee: null, reminders: null,
  model: null, url: null, memo: null, ...extra,
});
const create = (db, household, input, request = randomUUID()) =>
  rpc(db, 'select public.create_consumable($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result', [
    request, household, input.item, input.name, input.last, input.value, input.unit, input.next, input.assignee, input.reminders,
    input.model, input.url, input.memo,
  ]);
const update = (db, household, consumable, version, input, request = randomUUID()) =>
  rpc(db, 'select public.update_consumable($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) as result', [
    request, household, consumable, version, input.item, input.name, input.last, input.value, input.unit, input.next, input.assignee,
    input.reminders, input.model, input.url, input.memo,
  ]);
const replace = (db, household, consumable, round, on, request = randomUUID()) =>
  rpc(db, 'select public.replace_consumable($1, $2, $3, $4, $5) as result', [request, household, consumable, round, on]);
const remove = (db, household, consumable, version, request = randomUUID()) =>
  rpc(db, 'select public.delete_consumable($1, $2, $3, $4) as result', [request, household, consumable, version]);
const get = async (db, household, consumable) => (await db.query(
  `select item_name, location_path, name, last_replaced_on::text as last, next_replace_on::text as next, cycle_value, cycle_unit,
     status, days_left, assignee_id, reminder_to, reminders, model_number, purchase_url, description, round, version
   from public.get_consumable($1, $2)`, [household, consumable],
)).rows[0];
const list = async (db, household, filters = {}) => (await db.query(
  `select consumable_id, name, item_name, next_replace_on::text as next, status, days_left, reminder_to, total_count, due_count
   from public.list_consumables($1, $2, $3, $4, $5, $6, $7)`,
  [household, filters.status ?? 'ALL', filters.query ?? null, filters.item ?? null, filters.afterNext ?? null, filters.afterId ?? null, filters.limit ?? 50],
)).rows;
const history = async (db, household, consumable) => (await db.query(
  `select round, replaced_on::text as replaced, scheduled_on::text as scheduled, next_replace_on::text as next, replaced_by
   from public.list_consumable_replacements($1, $2)`, [household, consumable],
)).rows;
// The reminder queue, read past RLS as the database owner.
const queue = async (db, consumable) => (await db.query(
  `select schedule_version, due_on::text as due, days_before, status,
     to_char(remind_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') as local_time
   from zipmori_private.reminders where subject_id = $1 order by schedule_version, days_before`, [consumable],
)).rows;
async function claim(db, now, limit = 100) {
  await db.exec('set role service_role');
  try {
    return (await db.query(
      `select subject_id, subject_name, due_on::text as due, days_before, recipients from public.claim_due_reminders($1, $2)`,
      [now, limit],
    )).rows;
  } finally {
    await db.exec('reset role');
  }
}
const at9 = (day) => `${day}T09:00:00+09:00`;

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '소모품 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const item = async (household, user, name) => asUser(db, user, async () => {
    const place = (await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), household, '거실', 'ROOM'])).location_id;
    return (await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
      [randomUUID(), household, place, name, 'APPLIANCE', []])).item_id;
  });
  const purifier = await item(home, owner, '공기청정기');
  const faucet = await item(home, owner, '주방 수전');
  const foreign = await item(other, outsider, '다른 집 물건');
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, purifier, faucet, foreign, today };
}

test('TC-008: a 3-month cycle sets the next date by the calendar, month ends fall back, and inputs are checked', async (t) => {
  const { db, home, purifier, faucet, foreign, today } = await family(t);
  const request = randomUUID();
  const saved = await asUser(db, member, () => create(db, home, fields(purifier, { assignee: member, model: ' HEPA-13 ', url: 'https://shop.example.com/filter?id=13' }), request));
  assert.equal(saved.next_replace_on, '2027-02-28', '11/30 + 3 months: February has no 30th');
  assert.deepEqual(await asUser(db, member, () => create(db, home, fields(purifier, { assignee: member, model: 'HEPA-13', url: 'https://shop.example.com/filter?id=13' }), request)), saved,
    'a retry with the same (normalized) input returns the first receipt');
  await asUser(db, member, () => assert.rejects(create(db, home, fields(purifier, { value: 6 }), request), code('PT409', 'CONFLICT')));
  const stored = await asUser(db, owner, () => get(db, home, saved.consumable_id));
  assert.deepEqual([stored.item_name, stored.location_path.map((step) => step.name), stored.last, stored.next, stored.model_number, stored.reminders, stored.round],
    ['공기청정기', ['거실'], '2026-11-30', '2027-02-28', 'HEPA-13', [0, 3], 1]);

  const cases = [
    ['2026-01-31', 1, 'MONTH', '2026-02-28'], ['2024-01-31', 1, 'MONTH', '2024-02-29'], ['2024-02-29', 12, 'MONTH', '2025-02-28'],
    ['2025-12-31', 2, 'MONTH', '2026-02-28'], ['2026-03-15', 2, 'WEEK', '2026-03-29'], ['2025-12-25', 10, 'DAY', '2026-01-04'],
    [today, 999, 'DAY', addDays(today, 999)], [today, 1, 'MONTH', addMonths(today, 1)],
  ];
  for (const [last, value, unit, next] of cases) {
    const receipt = await asUser(db, owner, () => create(db, home, fields(faucet, { name: `${last}+${value}${unit}`, last, value, unit })));
    assert.equal(receipt.next_replace_on, next, `${last} + ${value} ${unit}`);
  }
  const manual = await asUser(db, owner, () => create(db, home, fields(faucet, { name: '직접 정한 날짜', next: '2027-01-15', reminders: [3, 0, 3, 7] })));
  assert.equal(manual.next_replace_on, '2027-01-15', 'a next date set by hand is kept');
  assert.deepEqual((await asUser(db, owner, () => get(db, home, manual.consumable_id))).reminders, [0, 3, 7], 'reminders are sorted and distinct');
  const silent = await asUser(db, owner, () => create(db, home, fields(faucet, { name: '알림 없음', reminders: [] })));
  assert.equal(silent.reminders_scheduled, 0);

  await asUser(db, owner, async () => {
    for (const [extra, expected] of [
      [{ value: 0 }, 'VALIDATION_ERROR'], [{ value: 1000 }, 'VALIDATION_ERROR'], [{ unit: 'YEAR' }, 'VALIDATION_ERROR'],
      [{ name: '  ' }, 'VALIDATION_ERROR'], [{ name: 'ㄱ'.repeat(101) }, 'VALIDATION_ERROR'], [{ last: null }, 'VALIDATION_ERROR'],
      [{ reminders: [31] }, 'VALIDATION_ERROR'], [{ reminders: [-1] }, 'VALIDATION_ERROR'], [{ reminders: [0, null] }, 'VALIDATION_ERROR'],
      [{ reminders: [0, 1, 2, 3, 4, 5] }, 'VALIDATION_ERROR'], [{ model: 'x'.repeat(101) }, 'VALIDATION_ERROR'],
      [{ memo: 'x'.repeat(1001) }, 'VALIDATION_ERROR'], [{ item: null }, 'VALIDATION_ERROR'],
      [{ url: 'ftp://shop.example.com' }, 'INVALID_URL'], [{ url: 'shop.example.com/filter' }, 'INVALID_URL'], [{ url: 'https://' }, 'INVALID_URL'],
      [{ next: '2026-11-30' }, 'NEXT_BEFORE_LAST'], [{ next: '2026-11-01' }, 'NEXT_BEFORE_LAST'],
      [{ last: addDays(today, 1) }, 'FUTURE_DATE'],
    ]) {
      await assert.rejects(create(db, home, fields(purifier, extra)), code('22023', expected), JSON.stringify(extra));
    }
    await assert.rejects(create(db, home, fields(foreign)), code('PT404', 'ITEM_NOT_FOUND'), 'another household item');
    await assert.rejects(create(db, home, fields(purifier, { assignee: outsider })), code('22023', 'ASSIGNEE_NOT_MEMBER'));
  });
  assert.ok(await asUser(db, owner, () => create(db, home, fields(purifier, { name: 'http 링크', url: 'http://shop.example.com' }))), 'http is accepted (https is only recommended)');
});

test('TC-009: a replacement records history, the next date from the actual day and new reminders in one transaction', async (t) => {
  const { db, home, purifier, today } = await family(t);
  const last = addDays(today, -20);
  const first = addMonths(last, 1);
  const { consumable_id: filter, reminders_scheduled: initial } = await asUser(db, owner, () => create(db, home, fields(purifier, { last, value: 1, assignee: member })));
  assert.equal(initial, 2, 'D-07 default: 3 days before and on the day');
  assert.deepEqual(await queue(db, filter), [
    { schedule_version: 1, due: first, days_before: 0, status: 'PENDING', local_time: `${first} 09:00` },
    { schedule_version: 1, due: first, days_before: 3, status: 'PENDING', local_time: `${addDays(first, -3)} 09:00` },
  ]);

  const request = randomUUID();
  const done = await asUser(db, member, () => replace(db, home, filter, 1, today, request));
  const next = addMonths(today, 1);
  assert.deepEqual([done.round, done.version, done.replaced_on, done.next_replace_on, done.reminders_scheduled], [2, 2, today, next, 2]);
  assert.deepEqual(await asUser(db, member, () => replace(db, home, filter, 1, today, request)), done, 'a retry returns the first receipt');
  assert.deepEqual(await asUser(db, owner, () => history(db, home, filter)), [{ round: 1, replaced: today, scheduled: first, next, replaced_by: member }]);
  const after = await asUser(db, owner, () => get(db, home, filter));
  assert.deepEqual([after.last, after.next, after.round, after.version], [today, next, 2, 2]);
  assert.deepEqual((await queue(db, filter)).map((row) => [row.schedule_version, row.due, row.days_before, row.status]), [
    [1, first, 0, 'CANCELLED'], [1, first, 3, 'CANCELLED'], [2, next, 0, 'PENDING'], [2, next, 3, 'PENDING'],
  ], 'the old reservation is void and the new one is booked with the history');

  await asUser(db, owner, async () => {
    await assert.rejects(replace(db, home, filter, 2, addDays(today, 1)), code('22023', 'FUTURE_DATE'));
    await assert.rejects(replace(db, home, filter, 2, addDays(today, -1)), code('22023', 'BEFORE_LAST_REPLACEMENT'));
    await assert.rejects(replace(db, home, filter, 2, null), code('22023', 'VALIDATION_ERROR'));
  });

  // A failed receipt undoes the history, the dates and the reminders together.
  await db.exec(`create function public.test_fail_consumable_receipt() returns trigger language plpgsql as $$
    begin if new.command like '%consumable%' then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_consumable_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_consumable_receipt();`);
  await asUser(db, owner, async () => {
    await assert.rejects(replace(db, home, filter, 2, today), code('P0001'));
    await assert.rejects(update(db, home, filter, 2, fields(purifier, { last: today, value: 2 })), code('P0001'));
    await assert.rejects(remove(db, home, filter, 2), code('P0001'));
    await assert.rejects(create(db, home, fields(purifier, { name: '새 필터' })), code('P0001'));
    assert.equal((await history(db, home, filter)).length, 1);
    const unchanged = await get(db, home, filter);
    assert.deepEqual([unchanged.next, unchanged.round, unchanged.version], [next, 2, 2]);
    assert.deepEqual((await list(db, home)).map((row) => row.name), ['공기청정기 필터']);
  });
  assert.deepEqual((await queue(db, filter)).filter((row) => row.status === 'PENDING').map((row) => row.schedule_version), [2, 2]);
  await db.exec('drop trigger test_fail_consumable_receipt on zipmori_private.commands');
});

test('TC-010: two completions of the same round record it once; a stale round is told apart', async (t) => {
  const { db, home, purifier, today } = await family(t);
  const { consumable_id: filter } = await asUser(db, owner, () => create(db, home, fields(purifier, { last: addDays(today, -40), value: 1 })));
  const seen = (await asUser(db, member, () => list(db, home)))[0];
  assert.equal(seen.status, 'OVERDUE');
  await asUser(db, member, () => replace(db, home, filter, 1, today));
  // The second person still sees round 1.
  await asUser(db, owner, () => assert.rejects(replace(db, home, filter, 1, today), code('PT409', 'ALREADY_REPLACED')));
  await asUser(db, owner, () => assert.rejects(replace(db, home, filter, 3, today), code('PT409', 'CONSUMABLE_CHANGED')));
  assert.equal((await asUser(db, owner, () => history(db, home, filter))).length, 1);
  await assert.rejects(db.query(
    `insert into public.consumable_replacements (household_id, consumable_id, round, replaced_on, scheduled_on, next_replace_on, cycle_value, cycle_unit)
     values ($1, $2, 1, $3, $3, $3, 1, 'MONTH')`, [home, filter, today],
  ), code('23505'), 'the round key refuses a second row even outside the command');
  const next = await asUser(db, owner, () => replace(db, home, filter, 2, today));
  assert.equal(next.round, 3, 'the next round can be completed (same day allowed)');
  assert.deepEqual((await asUser(db, member, () => history(db, home, filter))).map((row) => row.round), [2, 1], 'newest round first');
});

test('S16 first flow: reservations are claimed once with their P-04 recipients, replaced, edited, and voided by deletion', async (t) => {
  const { db, home, purifier, faucet, today } = await family(t);
  const due = addDays(today, 10);
  const { consumable_id: filter } = await asUser(db, owner, () => create(db, home, fields(purifier, { last: today, value: 1, next: due, assignee: member })));
  const { consumable_id: tap } = await asUser(db, owner, () => create(db, home, fields(faucet, { name: '수전 필터', last: today, value: 1, next: addDays(today, 1), reminders: [0, 3] })));
  assert.deepEqual((await queue(db, tap)).map((row) => row.days_before), [0], 'a reminder already in the past (3 days before tomorrow) is never booked');
  const { reminders_scheduled: none } = await asUser(db, owner, () => create(db, home, fields(faucet, { name: '밀린 필터', last: '2026-01-01', value: 1 })));
  assert.equal(none, 0, 'an overdue consumable books no late reminder');

  await asUser(db, owner, () => assert.rejects(db.query('select * from public.claim_due_reminders(now(), 10)'), code('42501')));
  await asUser(db, owner, () => assert.rejects(db.query('select * from zipmori_private.reminders'), code('42501')));
  assert.deepEqual(await claim(db, at9(addDays(today, -1))), [], 'nothing is due yet');
  // Each run is on time: S16 drops a reminder whose household day has passed (D-06).
  const firstBatch = [...await claim(db, at9(addDays(today, 1))), ...await claim(db, at9(addDays(due, -3)))];
  assert.deepEqual(firstBatch.map((row) => [row.subject_name, row.due, row.days_before, row.recipients]), [
    ['수전 필터', addDays(today, 1), 0, [owner]],
    ['공기청정기 필터', due, 3, [member]],
  ], 'P-04: the assignee, or the creator when there is none, never the whole family');
  assert.deepEqual(await claim(db, at9(addDays(due, -3))), [], 'a claimed reminder is not handed out twice');
  await assert.rejects(claim(db, at9(due), 0), code('22023', 'VALIDATION_ERROR'));

  // Replacing early voids the day-of reminder that was still booked.
  await asUser(db, member, () => replace(db, home, filter, 1, today));
  assert.deepEqual(await claim(db, at9(due)), [], 'the void reminder of the old date is never delivered');
  // Editing only the memo keeps the booking; changing the reminders rebooks it.
  const version = (await asUser(db, owner, () => get(db, home, filter))).version;
  const memo = await asUser(db, owner, () => update(db, home, filter, version, fields(purifier, { last: today, value: 1, assignee: member, memo: '거실 창가' })));
  assert.equal(memo.rescheduled, false);
  const pending = async () => (await queue(db, filter)).filter((row) => row.status === 'PENDING').map((row) => [row.schedule_version, row.days_before]);
  assert.deepEqual(await pending(), [[2, 0], [2, 3]]);
  const rebooked = await asUser(db, owner, () => update(db, home, filter, version + 1, fields(purifier, { last: today, value: 1, assignee: member, reminders: [7] })));
  assert.equal(rebooked.rescheduled, true);
  assert.deepEqual(await pending(), [[3, 7]]);

  // A removed assignee leaves the consumable unassigned; its reminders go back to the creator.
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  const unassigned = await asUser(db, owner, () => get(db, home, filter));
  assert.deepEqual([unassigned.assignee_id, unassigned.reminder_to, unassigned.version], [null, owner, version + 3]);
  // Defence in depth: even an assignee left on a row (set past the trigger here) gets nothing once removed.
  await db.query('update public.consumables set assignee_id = $1 where id = $2', [member, filter]);
  const later = await claim(db, at9(addDays(addMonths(today, 1), -7)));
  assert.deepEqual(later.map((row) => [row.subject_name, row.days_before, row.recipients]), [['공기청정기 필터', 7, [owner]]]);

  // With neither an assignee nor its creator in the family, nobody is notified and the screens ask for a new assignee.
  const { consumable_id: orphan } = await asUser(db, guest, () => create(db, home, fields(faucet, { name: '욕실 필터', last: today, value: 2, unit: 'DAY' })));
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  const orphaned = await asUser(db, owner, () => get(db, home, orphan));
  assert.deepEqual([orphaned.assignee_id, orphaned.reminder_to], [null, null]);
  assert.deepEqual((await asUser(db, owner, () => list(db, home, { query: '욕실' }))).map((row) => row.reminder_to), [null]);
  assert.deepEqual((await claim(db, at9(addDays(today, 2)))).filter((row) => row.subject_id === orphan).map((row) => row.recipients), [[]]);

  const tapVersion = (await asUser(db, owner, () => get(db, home, tap))).version;
  await asUser(db, owner, () => update(db, home, tap, tapVersion, fields(faucet, { name: '수전 필터', last: today, value: 1, next: addDays(today, 20) })));
  const removed = await asUser(db, owner, () => remove(db, home, tap, tapVersion + 1));
  assert.deepEqual([removed.deleted, removed.reminders_cancelled], [true, 2]);
  assert.deepEqual(await claim(db, at9(addDays(today, 30))), [], 'a deleted consumable is never reminded');
});

test('CNS-001/003 reads: status by the household date, filters, search, cursor, due count, history and item scope', async (t) => {
  const { db, home, purifier, faucet, today } = await family(t);
  const last = addDays(today, -60);
  const make = (name, next, item = purifier) => asUser(db, owner, () => create(db, home, fields(item, { name, last, next, model: name === '칫솔모' ? 'SOFT-2' : null })));
  const late = await make('정수 필터', addDays(today, -1), faucet);
  const now = await make('칫솔모', today);
  const week = await make('수세미', addDays(today, 7));
  const later = await make('가습기 필터', addDays(today, 8));
  await asUser(db, member, async () => {
    const rows = await list(db, home);
    assert.deepEqual(rows.map((row) => [row.name, row.status, row.days_left]), [
      ['정수 필터', 'OVERDUE', -1], ['칫솔모', 'DUE_SOON', 0], ['수세미', 'DUE_SOON', 7], ['가습기 필터', 'NORMAL', 8],
    ]);
    assert.ok(rows.every((row) => row.total_count === 4 && row.due_count === 3 && row.reminder_to === owner), 'no assignee: the creator is notified');
    assert.deepEqual((await list(db, home, { status: 'DUE_SOON' })).map((row) => [row.name, row.total_count, row.due_count]), [['칫솔모', 2, 3], ['수세미', 2, 3]]);
    assert.deepEqual((await list(db, home, { status: 'OVERDUE' })).map((row) => row.name), ['정수 필터']);
    assert.deepEqual((await list(db, home, { status: 'NORMAL' })).map((row) => row.name), ['가습기 필터']);
    assert.deepEqual((await list(db, home, { query: ' soft ' })).map((row) => row.name), ['칫솔모'], 'search reaches the model number');
    assert.deepEqual((await list(db, home, { query: '수전' })).map((row) => row.name), ['정수 필터'], 'search reaches the item name');
    assert.deepEqual((await list(db, home, { item: faucet })).map((row) => [row.name, row.due_count]), [['정수 필터', 1]], 'ITM-003 scope');
    const page = await list(db, home, { limit: 2 });
    const rest = await list(db, home, { afterNext: page[1].next, afterId: page[1].consumable_id });
    assert.deepEqual([...page, ...rest].map((row) => row.name), ['정수 필터', '칫솔모', '수세미', '가습기 필터']);
    for (const filters of [{ status: 'LATE' }, { limit: 51 }, { afterId: later.consumable_id }, { query: 'x'.repeat(101) }]) {
      await assert.rejects(list(db, home, filters), code('22023', 'VALIDATION_ERROR'));
    }
    assert.deepEqual(await history(db, home, now.consumable_id), []);
  });

  // An item with managed consumables is not deleted; it can be once they are gone.
  const itemVersion = async () => (await db.query('select version from public.items where id = $1', [faucet])).rows[0].version;
  await asUser(db, owner, async () => {
    await assert.rejects(rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), home, faucet, await itemVersion()]),
      code('22023', 'ITEM_HAS_CONSUMABLES'));
    await remove(db, home, late.consumable_id, 1);
    assert.deepEqual((await rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), home, faucet, await itemVersion()])).deleted, true);
    await assert.rejects(get(db, home, late.consumable_id), code('PT404', 'NOT_FOUND'));
    await assert.rejects(history(db, home, late.consumable_id), code('PT404', 'NOT_FOUND'));
    await assert.rejects(replace(db, home, late.consumable_id, 1, today), code('PT404', 'NOT_FOUND'));
    await assert.rejects(update(db, home, week.consumable_id, 1, fields(faucet, { last })), code('PT404', 'ITEM_NOT_FOUND'), 'moving to a deleted item');
    await assert.rejects(update(db, home, week.consumable_id, 9, fields(purifier, { last })), code('PT409', 'CONSUMABLE_CHANGED'));
    await assert.rejects(remove(db, home, week.consumable_id, 9), code('PT409', 'CONSUMABLE_CHANGED'));
    assert.deepEqual((await list(db, home)).map((row) => row.name), ['칫솔모', '수세미', '가습기 필터']);
  });
});

test('consumables are household-only: outsiders, anon, removed members and direct writes are refused', async (t) => {
  const { db, home, purifier, today } = await family(t);
  const { consumable_id: filter } = await asUser(db, owner, () => create(db, home, fields(purifier, { last: today, value: 1 })));
  await asUser(db, owner, () => replace(db, home, filter, 1, today));
  await asUser(db, member, async () => assert.equal((await db.query('select id from public.consumable_replacements')).rows.length, 1));
  await asUser(db, outsider, async () => {
    await assert.rejects(list(db, home), code('42501', 'FORBIDDEN'));
    await assert.rejects(get(db, home, filter), code('42501', 'FORBIDDEN'));
    await assert.rejects(history(db, home, filter), code('42501', 'FORBIDDEN'));
    await assert.rejects(create(db, home, fields(purifier)), code('42501', 'FORBIDDEN'));
    await assert.rejects(replace(db, home, filter, 1, today), code('42501', 'FORBIDDEN'));
    await assert.rejects(remove(db, home, filter, 1), code('42501', 'FORBIDDEN'));
    assert.deepEqual((await db.query('select id from public.consumables')).rows, []);
    assert.deepEqual((await db.query('select id from public.consumable_replacements')).rows, []);
  });
  await asUser(db, null, async () => {
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(create(db, home, fields(purifier)), code('42501'));
  });
  await asUser(db, guest, async () => {
    await assert.rejects(db.query(`insert into public.consumables (household_id, item_id, name, last_replaced_on, cycle_value, cycle_unit, next_replace_on)
      values ($1, $2, '직접', $3, 1, 'DAY', $3::date + 1)`, [home, purifier, today]), code('42501'));
    await assert.rejects(db.query('update public.consumables set name = $1', ['바뀜']), code('42501'));
    await assert.rejects(db.query('delete from public.consumable_replacements'), code('42501'));
    await assert.rejects(db.query('select * from zipmori_private.reminders'), code('42501'));
  });
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await asUser(db, guest, () => assert.rejects(list(db, home), code('42501', 'FORBIDDEN')));
  await asUser(db, member, async () => {
    assert.equal((await list(db, home)).length, 1);
    await assert.rejects(create(db, home, fields(purifier, { assignee: guest })), code('22023', 'ASSIGNEE_NOT_MEMBER'));
  });
});
