// S24-K-B: the fridge keeps the day food was bought, from which the app counts a recommended date. Food that went in
// without one can be given the day later, and with it a recommended date. An app from before says nothing of the day,
// and what is known of it stays.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261230000200_fridge_bought_on.sql';
const today = '2027-01-04';
const day = (offset) => {
  const at = new Date(`${today}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + offset);
  return at.toISOString().slice(0, 10);
};
const setToday = (db) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${today}'; $$;`);
const fridge = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_fridge($1) as fridge', [home])).rows[0].fridge.items);
const send = (db, user, home, items, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.add_fridge_items($1, $2, $3::jsonb) as result', [request, home, JSON.stringify(items)]));
/** As the app sends a change since this migration: everything of the thing, by name. */
const change = (db, user, home, item, part = {}, request = randomUUID()) => {
  const next = { ...item, ...part };
  return asUser(db, user, () => rpc(db, `select public.update_fridge_item(p_request_id => $1, p_household_id => $2, p_item_id => $3, p_expected_version => $4,
    p_title => $5, p_place => $6, p_use_by => $7, p_suggested => $8, p_bought_on => $9) as result`,
  [request, home, item.id, next.version, next.title, next.place, next.use_by, next.suggested, next.bought_on]));
};
/** As an app from before sent it. */
const changeBefore = (db, user, home, item, part = {}) => {
  const next = { ...item, ...part };
  return asUser(db, user, () => rpc(db, `select public.update_fridge_item(p_request_id => $1, p_household_id => $2, p_item_id => $3, p_expected_version => $4,
    p_title => $5, p_place => $6, p_use_by => $7) as result`, [randomUUID(), home, item.id, next.version, next.title, next.place, next.use_by]));
};
const said = ({ title, use_by: useBy, suggested, bought_on: boughtOn }) => [title, useBy, suggested, boughtOn];
const invalid = code('22023', 'VALIDATION_ERROR');

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '장 본 가족'));
  await addMember(db, home, member);
  await setToday(db);
  return { db, home };
}

test('the day something was bought is kept as it was said, and read by the family', async (t) => {
  const { db, home } = await family(t);
  const request = randomUUID();
  const items = [{ title: '시금치', place: 'FRIDGE', use_by: day(0), suggested: true, bought_on: day(-3) }, { title: '우유', place: 'FRIDGE', use_by: day(5), bought_on: day(0) },
    { title: '감자', place: 'PANTRY', bought_on: null }, { title: '김치', place: 'FRIDGE' }];
  const answer = await send(db, owner, home, items, request);
  const expected = [['시금치', day(0), true, day(-3)], ['우유', day(5), false, day(0)], ['감자', null, false, null], ['김치', null, false, null]];
  assert.deepEqual(answer.items.map(said), expected);
  assert.deepEqual((await fridge(db, member, home)).map(said), expected);
  assert.deepEqual(await send(db, owner, home, items, request), answer);
  // Another day is another request.
  await assert.rejects(send(db, owner, home, [{ ...items[0], bought_on: day(-1) }, ...items.slice(1)], request), code('PT409', 'CONFLICT'));
  // The first and the last day that can be said; a recommended date may be past already.
  assert.deepEqual((await send(db, owner, home, [{ title: '첫날', place: 'FRIDGE', bought_on: '2000-01-01', use_by: day(-9), suggested: true },
    { title: '끝날', place: 'FRIDGE', bought_on: '2100-12-31' }])).items.map(said), [['첫날', day(-9), true, '2000-01-01'], ['끝날', null, false, '2100-12-31']]);
  for (const wrong of ['1999-12-31', '2101-01-01', '2027-02-30', '어제', '', 'infinity', 7]) {
    await assert.rejects(send(db, owner, home, [items[0], { ...items[1], bought_on: wrong }]), invalid, String(wrong));
  }
  assert.equal((await fridge(db, owner, home)).length, 6);
  await assert.rejects(db.query("update zipmori_private.fridge_items set bought_on = '1999-12-31' where title = '김치'"), code('23514'));
});

test('food without a date is given the day later, and with it a recommended date', async (t) => {
  const { db, home } = await family(t);
  const [spinach, milk] = (await send(db, owner, home, [{ title: '시금치', place: 'FRIDGE' }, { title: '우유', place: 'FRIDGE', use_by: day(5) }])).items;
  const request = randomUUID();
  const dated = await change(db, member, home, spinach, { use_by: day(0), suggested: true, bought_on: day(-3) }, request);
  assert.deepEqual(dated, { household_id: home, id: spinach.id, title: '시금치', place: 'FRIDGE', use_by: day(0), suggested: true, bought_on: day(-3), version: 2 });
  // Once for a request, and a request says all of it.
  assert.deepEqual(await change(db, member, home, spinach, { use_by: day(0), suggested: true, bought_on: day(-3) }, request), dated);
  for (const other of [{ bought_on: day(-2) }, { suggested: false }]) {
    await assert.rejects(change(db, member, home, spinach, { use_by: day(0), suggested: true, bought_on: day(-3), ...other }, request), code('PT409', 'CONFLICT'));
  }
  // Another day, another recommended date; the printed one instead; nobody knows after all.
  const later = await change(db, owner, home, dated, { use_by: day(2), bought_on: day(-1) });
  assert.deepEqual(said(later), ['시금치', day(2), true, day(-1)]);
  const printed = await change(db, owner, home, later, { suggested: false });
  assert.deepEqual(said(printed), ['시금치', day(2), false, day(-1)]);
  const unknown = await change(db, owner, home, printed, { use_by: null, bought_on: null });
  assert.deepEqual([said(unknown), unknown.version], [['시금치', null, false, null], 5]);
  assert.deepEqual((await fridge(db, member, home)).map(said), [['우유', day(5), false, null], ['시금치', null, false, null]]);

  // A recommended date is a date, a day a real one, and only what was seen is corrected.
  for (const wrong of [{ suggested: true }, { bought_on: '1999-12-31' }, { bought_on: '2101-01-01' }]) await assert.rejects(change(db, owner, home, unknown, wrong), invalid, JSON.stringify(wrong));
  await assert.rejects(change(db, owner, home, unknown, { version: 4, bought_on: day(0) }), code('PT409', 'FRIDGE_ITEM_CHANGED'));
  await assert.rejects(change(db, outsider, home, milk, { bought_on: day(0) }), code('42501', 'FORBIDDEN'));
  assert.deepEqual((await fridge(db, member, home)).map(said), [['우유', day(5), false, null], ['시금치', null, false, null]]);
});

test('an app from before says nothing of the day: it stays, and so does a recommended date that is left as it is', async (t) => {
  const { db, home } = await family(t);
  const [spinach, milk] = (await send(db, owner, home, [{ title: '시금치', place: 'FRIDGE', use_by: day(1), suggested: true, bought_on: day(-2) },
    { title: '우유', place: 'FRIDGE', use_by: day(5), bought_on: day(-1) }])).items;
  const renamed = await changeBefore(db, member, home, spinach, { title: '포항초' });
  assert.deepEqual(said(renamed), ['포항초', day(1), true, day(-2)]);
  assert.deepEqual(said(await changeBefore(db, member, home, renamed, { use_by: day(4) })), ['포항초', day(4), false, day(-2)]);
  assert.deepEqual(said(await changeBefore(db, member, home, milk, { use_by: null })), ['우유', null, false, day(-1)]);
  // There is one command of the name: with two the server could not tell which of them is meant.
  const { rows } = await db.query(`select pg_get_function_identity_arguments(p.oid) as takes, has_function_privilege('authenticated', p.oid, 'EXECUTE') as app,
    has_function_privilege('anon', p.oid, 'EXECUTE') as anyone, has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'update_fridge_item'`);
  assert.deepEqual(rows, [{ takes: 'p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer, p_title text, p_place text, p_use_by date, p_suggested boolean, p_bought_on date',
    app: true, anyone: false, service: false }]);
});

test('what a family already has is kept, without a day', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '이어지는 가족'));
  await send(db, owner, home, [{ title: '시금치', place: 'FRIDGE', use_by: day(3), suggested: true }, { title: '김치', place: 'FRIDGE' }]);
  const before = await fridge(db, owner, home);
  await applyRest();
  const after = await fridge(db, owner, home);
  assert.deepEqual(after.map(({ bought_on: boughtOn, ...item }) => item), before);
  assert.deepEqual(after.map(said), [['시금치', day(3), true, null], ['김치', null, false, null]]);
  assert.deepEqual(said(await change(db, owner, home, after[1], { bought_on: day(-4) })), ['김치', null, false, day(-4)]);
});
