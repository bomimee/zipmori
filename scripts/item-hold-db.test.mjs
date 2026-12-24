// S23-I: who has a thing. A member says they took an item, and the household sees who has it and since when. Anyone
// of the household says it is back, or takes it over, for the holder they saw. The item itself is left as it was.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setupBefore } from './db-harness.mjs';

const migration = '20261224000400_item_holds.sql';
const room = (db, user, home, name = '거실') => asUser(db, user, async () => (await rpc(db,
  'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), home, name, 'ROOM'])).location_id);
const thing = (db, user, home, place, name) => asUser(db, user, async () => (await rpc(db,
  'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
  [randomUUID(), home, place, name, 'OTHER', []])).item_id);
const hold = (db, user, home, item, seen = null, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.hold_item($1, $2, $3, $4) as result', [request, home, item, seen]));
const release = (db, user, home, item, seen, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.release_item($1, $2, $3, $4) as result', [request, home, item, seen]));
const holds = (db, user, home, item = null) => asUser(db, user, async () =>
  (await db.query('select * from public.list_item_holds($1, $2)', [home, item])).rows);
const who = async (db, user, home) => (await holds(db, user, home)).map((row) => [row.item_name, row.holder_id]);
// The rows as they are kept, read past RLS as the database owner.
const stored = async (db, home = null) => (await db.query(`select household_id, item_id, holder_id from zipmori_private.item_holds
  where $1::uuid is null or household_id = $1 order by held_at, item_id`, [home])).rows;
const leave = (db, home, user, admin = owner) => asUser(db, admin, () =>
  rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, user]));
const service = async (db, sql, params = []) => {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
};
// An account asks to be deleted (it leaves its households), and thirty days later it is.
async function withdraw(db, user) {
  const claims = JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 30 }] });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  await asUser(db, user, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()]));
}
async function purge(db, user) {
  await db.query(`update zipmori_private.account_deletions set requested_at = requested_at - interval '31 days',
    purge_after = purge_after - interval '31 days' where user_id = $1`, [user]);
  await service(db, 'select public.purge_account_data($1)', [user]);
  await db.query('delete from auth.users where id = $1', [user]);
  await service(db, 'select public.finish_account_deletion($1)', [user]);
}
const changed = code('PT409', 'HOLDER_CHANGED');
const invalid = code('22023', 'VALIDATION_ERROR');
const missing = code('PT404', 'NOT_FOUND');
const forbidden = code('42501', 'FORBIDDEN');

// `before` runs on the database as it is before this migration: what the migration has to deal with.
async function family(t, before = null) {
  const { db, applyRest } = await setupBefore(t, before ? migration : null);
  if (before) await before(db);
  await applyRest();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const place = await room(db, owner, home);
  return { db, home, other, place };
}

test('a member says they have a thing; the household sees who has it and since when, the latest first; it is put back', async (t) => {
  const { db, home, place } = await family(t);
  const scissors = await thing(db, owner, home, place, '가위');
  const charger = await thing(db, owner, home, place, '충전기');
  const tape = await thing(db, owner, home, place, '테이프');
  // What a mark must leave alone: the item, its history, the family's activity, the inboxes and the hearts.
  const untouched = async () => (await db.query(`select
      (select jsonb_agg(to_jsonb(i) order by i.id) from public.items i) as items,
      (select count(*) from public.item_events)::int as events,
      (select count(*) from public.household_activity)::int as activity,
      (select count(*) from public.notifications)::int as notices,
      (select count(*) from zipmori_private.heart_awards)::int as hearts`)).rows[0];
  const before = await untouched();
  assert.equal(before.items.length, 3);
  assert.deepEqual(await holds(db, owner, home), []);

  const taken = await hold(db, member, home, scissors);
  assert.deepEqual({ ...taken, held_at: null }, { household_id: home, item_id: scissors, holder_id: member, held_at: null });
  const [row, ...rest] = await holds(db, guest, home);
  assert.deepEqual([{ ...row, held_at: null }, rest], [{ item_id: scissors, item_name: '가위', holder_id: member, held_at: null }, []]);
  assert.equal(row.held_at.getTime(), new Date(taken.held_at).getTime(), 'since the moment the answer gave');
  assert.ok(Math.abs(Date.now() - row.held_at.getTime()) < 60_000, 'which is now');

  await hold(db, guest, home, charger);
  await hold(db, owner, home, tape);
  assert.deepEqual(await who(db, member, home), [['테이프', owner], ['충전기', guest], ['가위', member]], 'the latest first');
  // The order is by when each was taken, however the rows are found.
  await db.query("update zipmori_private.item_holds set held_at = held_at + interval '1 hour' where item_id = $1", [charger]);
  assert.deepEqual(await who(db, member, home), [['충전기', guest], ['테이프', owner], ['가위', member]]);
  // One thing asked for: that one, or nothing.
  assert.deepEqual((await holds(db, owner, home, charger)).map((entry) => [entry.item_id, entry.holder_id]), [[charger, guest]]);
  assert.deepEqual((await holds(db, owner, home, scissors)).map((entry) => [entry.item_id, entry.holder_id]), [[scissors, member]]);
  assert.deepEqual(await holds(db, owner, home, randomUUID()), []);

  // Back in its place: said by whoever has it, or by anyone else for them.
  assert.deepEqual(await release(db, member, home, scissors, member), { household_id: home, item_id: scissors, holder_id: null });
  assert.deepEqual(await who(db, owner, home), [['충전기', guest], ['테이프', owner]]);
  assert.deepEqual(await holds(db, owner, home, scissors), []);
  await release(db, member, home, charger, guest);
  await release(db, guest, home, tape, owner);
  assert.deepEqual(await stored(db), []);
  assert.deepEqual(await untouched(), before);
  // And taken again, by someone else.
  await hold(db, guest, home, scissors);
  assert.deepEqual(await who(db, owner, home), [['가위', guest]]);
});

test('a thing is taken over and put back only for the holder the caller saw', async (t) => {
  const { db, home, place } = await family(t);
  const scissors = await thing(db, owner, home, place, '가위');
  // Nobody has it: there is nobody to take it over from, and nothing to put back.
  await assert.rejects(hold(db, guest, home, scissors, member), changed);
  await assert.rejects(release(db, guest, home, scissors, member), changed);
  await assert.rejects(release(db, guest, home, scissors, guest), changed);
  assert.deepEqual(await stored(db), []);

  await hold(db, member, home, scissors);
  const kept = [{ household_id: home, item_id: scissors, holder_id: member }];
  // Someone who did not see the member having it: refused, and it stays the member's.
  await assert.rejects(hold(db, guest, home, scissors), changed);
  await assert.rejects(hold(db, guest, home, scissors, owner), changed);
  await assert.rejects(release(db, guest, home, scissors, owner), changed);
  await assert.rejects(release(db, guest, home, scissors, guest), changed);
  // Whoever has it has nothing to take: not as nobody's, and nobody takes a thing from themselves.
  await assert.rejects(hold(db, member, home, scissors), changed);
  await assert.rejects(hold(db, member, home, scissors, member), invalid);
  await assert.rejects(hold(db, guest, home, scissors, guest), invalid);
  assert.deepEqual(await stored(db), kept);

  // Taken over from the one seen: it is the guest's, since now.
  await db.query("update zipmori_private.item_holds set held_at = held_at - interval '2 days'");
  const over = await hold(db, guest, home, scissors, member);
  assert.deepEqual({ ...over, held_at: null }, { household_id: home, item_id: scissors, holder_id: guest, held_at: null });
  const [row, ...rest] = await holds(db, owner, home);
  assert.deepEqual([row.holder_id, row.held_at.getTime(), rest], [guest, new Date(over.held_at).getTime(), []]);
  assert.ok(Date.now() - row.held_at.getTime() < 60_000, 'not since the member took it');
  // Whoever still thinks the member has it is too late.
  await assert.rejects(release(db, owner, home, scissors, member), changed);
  await assert.rejects(hold(db, owner, home, scissors, member), changed);
  assert.deepEqual(await stored(db), [{ household_id: home, item_id: scissors, holder_id: guest }]);
  await release(db, owner, home, scissors, guest);
  await assert.rejects(release(db, owner, home, scissors, guest), changed, 'it is back already');

  // What is asked names the household and the thing, and for a put-back whose it was.
  for (const [household, item] of [[null, scissors], [home, null]]) {
    await assert.rejects(hold(db, member, household, item), invalid);
    await assert.rejects(release(db, member, household, item, guest), invalid);
  }
  await assert.rejects(release(db, member, home, scissors, null), invalid);
  await assert.rejects(hold(db, member, home, scissors, null, null), invalid);
  await assert.rejects(release(db, member, home, scissors, guest, null), invalid);
  assert.deepEqual(await stored(db), []);
});

test("only a thing the household has can be taken; a deleted one is in nobody's hands; a household marks a hundred at most", async (t) => {
  const { db, home, other, place } = await family(t);
  const scissors = await thing(db, owner, home, place, '가위');
  const charger = await thing(db, owner, home, place, '충전기');
  const shed = await room(db, outsider, other, '창고');
  const ladder = await thing(db, outsider, other, shed, '사다리');
  await assert.rejects(hold(db, member, home, randomUUID()), missing);
  await assert.rejects(release(db, member, home, randomUUID(), guest), missing);
  // A thing of another household is not one of this, and that household is not the caller's.
  await assert.rejects(hold(db, member, home, ladder), missing);
  await assert.rejects(hold(db, member, other, ladder), forbidden);
  await assert.rejects(hold(db, member, other, scissors), forbidden);
  await hold(db, outsider, other, ladder);
  await assert.rejects(hold(db, member, home, ladder, outsider), missing);
  await assert.rejects(release(db, member, home, ladder, outsider), missing);
  await assert.rejects(release(db, member, other, ladder, outsider), forbidden);
  assert.deepEqual([await who(db, owner, home), await who(db, outsider, other)], [[], [['사다리', outsider]]]);

  // Renaming, moving and checking the item leave the mark, and the item's own changes go on as before.
  await hold(db, member, home, scissors);
  const kitchen = await room(db, owner, home, '주방');
  await asUser(db, guest, async () => {
    await rpc(db, 'select public.update_item($1, $2, $3, 1, $4, $5, $6, 1, null, null, null, null, $7) as result',
      [randomUUID(), home, scissors, place, '주방 가위', 'KITCHEN', []]);
    await rpc(db, 'select public.move_item($1, $2, $3, 2, $4) as result', [randomUUID(), home, scissors, kitchen]);
    await rpc(db, 'select public.verify_item_location($1, $2, $3, $4) as result', [randomUUID(), home, scissors, kitchen]);
  });
  assert.deepEqual(await who(db, owner, home), [['주방 가위', member]]);
  // Deleted: in nobody's hands, and there is nothing to take or put back.
  await hold(db, guest, home, charger);
  await asUser(db, owner, () => rpc(db, 'select public.delete_item($1, $2, $3, 3) as result', [randomUUID(), home, scissors]));
  assert.deepEqual(await stored(db, home), [{ household_id: home, item_id: charger, holder_id: guest }]);
  assert.deepEqual(await who(db, owner, home), [['충전기', guest]]);
  await assert.rejects(hold(db, guest, home, scissors), missing);
  await assert.rejects(release(db, guest, home, scissors, member), missing);
  // Only being deleted does that: any other change of the charger leaves its mark.
  await asUser(db, owner, () => rpc(db, 'select public.move_item($1, $2, $3, 1, $4) as result', [randomUUID(), home, charger, kitchen]));
  assert.deepEqual(await who(db, owner, home), [['충전기', guest]]);
  // Nor does a write that leaves it not deleted.
  await db.query('update public.items set deleted_at = deleted_at where id = $1', [charger]);
  assert.deepEqual(await who(db, owner, home), [['충전기', guest]]);
  await release(db, owner, home, charger, guest);

  // A hundred marks at a time in a household, counted in that household only.
  const full = code('PT409', 'HOLDS_FULL');
  const many = (await db.query(`insert into public.items (household_id, location_id, name)
    select $1, $2, '물건 ' || n from generate_series(1, 101) n returning id`, [home, place])).rows.map((entry) => entry.id);
  await db.query(`insert into zipmori_private.item_holds (household_id, item_id, holder_id, held_at)
    select $1, id, $3, now() from unnest($2::uuid[]) id`, [home, many.slice(0, 99), member]);
  await hold(db, guest, home, many[99]);
  assert.equal((await stored(db, home)).length, 100);
  await assert.rejects(hold(db, guest, home, many[100]), full);
  await assert.rejects(hold(db, owner, home, charger), full);
  // Taking one over adds none, and the other household has room of its own.
  await hold(db, owner, home, many[0], member);
  const toolbox = await thing(db, outsider, other, shed, '공구함');
  await hold(db, outsider, other, toolbox);
  assert.deepEqual([(await stored(db, home)).length, (await stored(db, other)).length], [100, 2]);
  // One put back, or one deleted, makes room for one.
  await release(db, guest, home, many[1], member);
  await hold(db, guest, home, many[100]);
  await assert.rejects(hold(db, owner, home, charger), full);
  await asUser(db, owner, () => rpc(db, 'select public.delete_item($1, $2, $3, 1) as result', [randomUUID(), home, many[2]]));
  await hold(db, owner, home, charger);
  assert.equal((await stored(db, home)).length, 100);
});

test('a request sent again answers as before; with anything changed it is refused', async (t) => {
  const { db, home, other, place } = await family(t);
  // Two of the family are in another household too.
  await addMember(db, other, member, outsider);
  await addMember(db, other, owner, outsider);
  const scissors = await thing(db, owner, home, place, '가위');
  const charger = await thing(db, owner, home, place, '충전기');
  const conflict = code('PT409', 'CONFLICT');
  const request = randomUUID();
  const taken = await hold(db, member, home, scissors, null, request);
  assert.deepEqual(await hold(db, member, home, scissors, null, request), taken);
  // Put back and taken by someone else since: the request still gets its answer, and nothing is done again.
  await release(db, member, home, scissors, member);
  await hold(db, guest, home, scissors);
  assert.deepEqual(await hold(db, member, home, scissors, null, request), taken);
  assert.deepEqual(await stored(db), [{ household_id: home, item_id: scissors, holder_id: guest }]);
  await assert.rejects(hold(db, member, home, charger, null, request), conflict);
  await assert.rejects(hold(db, member, home, scissors, guest, request), conflict);
  await assert.rejects(hold(db, member, other, scissors, null, request), conflict, 'asked of their other household');
  // The same id is another request for the other command, and for another person.
  await assert.rejects(release(db, member, home, scissors, member, request), changed);
  await assert.rejects(hold(db, owner, home, scissors, null, request), changed);
  assert.deepEqual(await stored(db), [{ household_id: home, item_id: scissors, holder_id: guest }]);

  const putBack = randomUUID();
  const back = await release(db, owner, home, scissors, guest, putBack);
  await hold(db, guest, home, scissors);
  assert.deepEqual(await release(db, owner, home, scissors, guest, putBack), back);
  assert.deepEqual(await stored(db), [{ household_id: home, item_id: scissors, holder_id: guest }], 'it is not put back a second time');
  await assert.rejects(release(db, owner, home, scissors, member, putBack), conflict);
  await assert.rejects(release(db, owner, home, charger, guest, putBack), conflict);
  await assert.rejects(release(db, owner, other, scissors, guest, putBack), conflict, 'asked of their other household');
  // Asked of the other command with the same id and the same words, it is a request of its own: the owner takes it over.
  assert.equal((await hold(db, owner, home, scissors, guest, putBack)).holder_id, owner);
  const kept = [{ household_id: home, item_id: scissors, holder_id: owner }];
  assert.deepEqual(await stored(db), kept);

  // A thing deleted since: the requests about it still get their answers, and nothing new is asked of it.
  const tape = await thing(db, owner, home, place, '테이프');
  const [first, second] = [randomUUID(), randomUUID()];
  const had = await hold(db, guest, home, tape, null, first);
  const gave = await release(db, guest, home, tape, guest, second);
  await asUser(db, owner, () => rpc(db, 'select public.delete_item($1, $2, $3, 1) as result', [randomUUID(), home, tape]));
  assert.deepEqual([await hold(db, guest, home, tape, null, first), await release(db, guest, home, tape, guest, second)], [had, gave]);
  await assert.rejects(hold(db, guest, home, tape), missing);
  assert.deepEqual(await stored(db), kept);

  // Someone who left gets no old answer.
  await leave(db, home, member);
  await assert.rejects(hold(db, member, home, scissors, null, request), forbidden);
  // A receipt that cannot be written undoes the mark.
  await db.exec(`create function zipmori_private.refuse_receipt() returns trigger language plpgsql as $$
    begin raise exception 'receipt refused'; end; $$;
    create trigger refuse_receipt before insert on zipmori_private.commands for each row execute function zipmori_private.refuse_receipt();`);
  await assert.rejects(hold(db, owner, home, charger), /receipt refused/);
  await assert.rejects(hold(db, guest, home, scissors, owner), /receipt refused/);
  await assert.rejects(release(db, guest, home, scissors, owner), /receipt refused/);
  assert.deepEqual(await stored(db), kept);
});

test("leaving the household takes a member's marks away, and nothing kept names an account that is deleted", async (t) => {
  const { db, home, other, place } = await family(t);
  const scissors = await thing(db, owner, home, place, '가위');
  const charger = await thing(db, owner, home, place, '충전기');
  const tape = await thing(db, owner, home, place, '테이프');
  const shed = await room(db, outsider, other, '창고');
  const ladder = await thing(db, outsider, other, shed, '사다리');
  await addMember(db, other, guest, outsider);
  await hold(db, member, home, scissors);
  await hold(db, guest, home, charger);
  await hold(db, guest, home, tape);
  await hold(db, guest, other, ladder);
  // A write that leaves the members in the household takes nothing away.
  await db.query('update public.household_memberships set removed_at = removed_at where household_id = $1', [home]);
  assert.equal((await stored(db, home)).length, 3);

  await leave(db, home, guest);
  assert.deepEqual(await who(db, owner, home), [['가위', member]], 'what the one who left had is in nobody\'s hands');
  assert.deepEqual(await who(db, outsider, other), [['사다리', guest]], 'what they have in another household stays theirs');
  await assert.rejects(holds(db, guest, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(hold(db, guest, home, charger), forbidden);
  await assert.rejects(release(db, guest, home, scissors, member), forbidden);
  // Coming back brings nothing back; they take things as anyone does.
  await addMember(db, home, guest);
  assert.deepEqual(await who(db, guest, home), [['가위', member]]);
  await hold(db, guest, home, charger);
  await hold(db, guest, home, tape);
  // The others act on what the guest has: one is put back for them, the other taken over.
  await release(db, owner, home, charger, guest);
  await hold(db, member, home, tape, guest);
  await hold(db, guest, home, charger);
  assert.deepEqual(await who(db, owner, home), [['충전기', guest], ['테이프', member], ['가위', member]]);

  // An account that asks to be deleted leaves its households, and its marks go with that.
  await withdraw(db, guest);
  assert.deepEqual([await who(db, owner, home), await who(db, outsider, other)], [[['테이프', member], ['가위', member]], []]);
  await purge(db, guest);
  // Nothing these commands keep names it: no mark, no answer of its own, and none of the others' answers.
  const named = (await db.query(`select
      (select count(*) from zipmori_private.item_holds h where h.holder_id = $1)::int as marks,
      (select count(*) from zipmori_private.commands c where c.command in ('hold_item', 'release_item')
        and (c.actor_id = $1 or c.result::text like '%' || $1::text || '%'))::int as answers,
      (select count(*) from zipmori_private.commands c where c.command in ('hold_item', 'release_item'))::int as kept`,
    [guest])).rows[0];
  assert.deepEqual(named, { marks: 0, answers: 0, kept: 3 });
  assert.deepEqual(await who(db, owner, home), [['테이프', member], ['가위', member]]);
  await release(db, owner, home, tape, member);

  // A household that is deleted takes its marks with it, whatever the order the rows go in.
  await hold(db, outsider, other, ladder);
  await db.query('select zipmori_private.purge_household($1)', [other]);
  assert.deepEqual(await stored(db), [{ household_id: home, item_id: scissors, holder_id: member }]);
  await db.query('select zipmori_private.purge_household($1)', [home]);
  assert.deepEqual(await stored(db), []);
});

test('only the signed-in members of the household read and change who has what', async (t) => {
  // Supabase gives new functions and tables to anon, authenticated and service_role by default. The test platform
  // does not, so that is set up first to see the migration take it back.
  const { db, home, other, place } = await family(t, (before) => before.exec([
    'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role',
    'alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role',
    'alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role',
  ].join('; ')));
  const scissors = await thing(db, owner, home, place, '가위');
  const charger = await thing(db, owner, home, place, '충전기');
  await hold(db, member, home, scissors);
  const kept = await stored(db);
  const denied = code('42501');
  for (const user of [outsider, null]) {
    const refused = user ? forbidden : denied;
    await assert.rejects(holds(db, user, home), denied);
    await assert.rejects(holds(db, user, home, scissors), denied);
    await assert.rejects(hold(db, user, home, charger), refused);
    await assert.rejects(hold(db, user, home, scissors, member), refused);
    await assert.rejects(release(db, user, home, scissors, member), refused);
  }
  assert.deepEqual(await stored(db), kept);
  await assert.rejects(holds(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(holds(db, owner, null), invalid);
  await assert.rejects(holds(db, owner, randomUUID()), code('42501', 'NOT_MEMBER'));
  assert.deepEqual(await holds(db, outsider, other), [], 'their own household has its own');
  // One household's thing is not read through another.
  assert.deepEqual(await holds(db, outsider, other, scissors), []);

  // The app's roles reach the marks only through the commands.
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query(`select has_table_privilege($1, 'zipmori_private.item_holds',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as any`, [role])).rows;
    assert.equal(any, false, role);
  }
  await asUser(db, owner, () => assert.rejects(db.query('select * from zipmori_private.item_holds'), denied));
  const [{ secured, policies }] = (await db.query(`select c.relrowsecurity as secured,
    (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.item_holds'::regclass`)).rows;
  assert.deepEqual({ secured, policies }, { secured: true, policies: 0 });
  const flags = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      p.provolatile as volatility, pg_get_function_result(p.oid) as result,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'zipmori_private') and p.proname = any($1) order by 1`,
  [['hold_item', 'release_item', 'list_item_holds', 'drop_deleted_item_hold', 'drop_removed_member_holds']])).rows;
  const command = { definer: true, config: ['search_path=""'], anon: false, signed_in: true, service: false };
  const helper = { definer: true, config: ['search_path=""'], anon: false, signed_in: false, service: false, volatility: 'v', result: 'trigger' };
  assert.deepEqual(flags, [
    { fn: 'hold_item(uuid,uuid,uuid,uuid)', ...command, volatility: 'v', result: 'jsonb' },
    { fn: 'list_item_holds(uuid,uuid)', ...command, volatility: 's',
      result: 'TABLE(item_id uuid, item_name text, holder_id uuid, held_at timestamp with time zone)' },
    { fn: 'release_item(uuid,uuid,uuid,uuid)', ...command, volatility: 'v', result: 'jsonb' },
    { fn: 'zipmori_private.drop_deleted_item_hold()', ...helper },
    { fn: 'zipmori_private.drop_removed_member_holds()', ...helper },
  ]);
  // One holder for an item; a mark goes with its household and its item, and its holder is a member.
  assert.deepEqual((await db.query(`select c.conname as name, c.contype as kind, c.confdeltype as rule from pg_constraint c
    where c.conrelid = 'zipmori_private.item_holds'::regclass order by 1`)).rows, [
    { name: 'item_holds_holder_member', kind: 'f', rule: 'a' }, { name: 'item_holds_household_id_fkey', kind: 'f', rule: 'c' },
    { name: 'item_holds_item', kind: 'f', rule: 'c' }, { name: 'item_holds_pkey', kind: 'p', rule: ' ' }]);
  // Found by its item, by household in the order shown, and by holder.
  assert.deepEqual((await db.query(`select indexdef from pg_indexes where schemaname = 'zipmori_private' and tablename = 'item_holds'
    order by indexname`)).rows.map((entry) => entry.indexdef), [
    'CREATE INDEX item_holds_by_holder ON zipmori_private.item_holds USING btree (household_id, holder_id)',
    'CREATE INDEX item_holds_by_household ON zipmori_private.item_holds USING btree (household_id, held_at DESC)',
    'CREATE UNIQUE INDEX item_holds_pkey ON zipmori_private.item_holds USING btree (item_id)',
  ]);
  // The marks of a deleted thing and of a member who left go when that is written.
  assert.deepEqual((await db.query(`select pg_get_triggerdef(t.oid) as made, t.tgenabled as enabled from pg_trigger t
    where t.tgname in ('drop_deleted_item_hold', 'drop_removed_member_holds') order by t.tgname`)).rows, [
    { made: 'CREATE TRIGGER drop_deleted_item_hold AFTER UPDATE OF deleted_at ON public.items FOR EACH ROW '
      + 'EXECUTE FUNCTION zipmori_private.drop_deleted_item_hold()', enabled: 'O' },
    { made: 'CREATE TRIGGER drop_removed_member_holds AFTER UPDATE OF removed_at ON public.household_memberships FOR EACH ROW '
      + 'EXECUTE FUNCTION zipmori_private.drop_removed_member_holds()', enabled: 'O' },
  ]);
  await assert.rejects(db.query('insert into zipmori_private.item_holds (household_id, item_id, holder_id, held_at) values ($1, $2, $3, now())',
    [home, scissors, guest]), code('23505'));
  await assert.rejects(db.query('insert into zipmori_private.item_holds (household_id, item_id, holder_id, held_at) values ($1, $2, $3, now())',
    [home, charger, outsider]), code('23503'), 'someone of another household');
  await assert.rejects(db.query('insert into zipmori_private.item_holds (household_id, item_id, holder_id, held_at) values ($1, $2, $3, now())',
    [other, charger, outsider]), code('23503'), 'a thing of another household');
  for (const column of ['household_id', 'item_id', 'holder_id', 'held_at']) {
    await assert.rejects(db.query(`update zipmori_private.item_holds set ${column} = null`), code('23502'), column);
  }
});

test('the things and the people kept before are left as they were', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const place = await room(db, owner, home);
  const scissors = await thing(db, owner, home, place, '가위');
  const charger = await thing(db, member, home, place, '충전기');
  const kept = async () => (await db.query(`select
    (select jsonb_agg(to_jsonb(i) order by i.id) from public.items i) as items,
    (select jsonb_agg(to_jsonb(m) order by m.user_id) from public.household_memberships m) as people`)).rows[0];
  const before = await kept();
  await applyRest();
  assert.deepEqual(await kept(), before);
  assert.deepEqual(await holds(db, owner, home), []);
  // With no marks, deleting an item and leaving the household go as they did.
  await asUser(db, owner, () => rpc(db, 'select public.delete_item($1, $2, $3, 1) as result', [randomUUID(), home, scissors]));
  await leave(db, home, guest);
  assert.deepEqual(await stored(db), []);
  await hold(db, member, home, charger);
  assert.deepEqual(await who(db, owner, home), [['충전기', member]]);
});
