// S23-K: a picture on a task, so that a child who does not read yet knows a task by it. The picture is one of a set,
// kept by its name on the task (every occurrence of a repeating task shows it) and given by the reads of the lists and
// the detail. The commands as they were called before stay: making a task that way gives it none, and editing it that
// way leaves its picture as it is.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setupBefore } from './db-harness.mjs';

const migration = '20261224000700_task_pictures.sql';
const pictures = ['BROOM', 'SPONGE', 'TOILET', 'DISHES', 'COOK', 'LAUNDRY', 'CLOTHES', 'BED', 'TRASH', 'RECYCLE', 'PLANT',
  'PET', 'SHOPPING', 'MONEY', 'BATH', 'TOOTH', 'MEDICINE', 'STUDY', 'BOOK', 'TOY', 'SHOES', 'EXERCISE', 'CAR', 'REPAIR', 'STAR'];

// The command as it was (S09), and with a picture (null: none).
const createBefore = (db, household, title, assignees, due = '2027-01-04', request = randomUUID()) =>
  rpc(db, "select public.create_task($1, $2, $3, null, 'NORMAL', $4, null, $5, null, true) as result",
    [request, household, title, due, assignees]);
const create = (db, household, title, assignees, picture, due = '2027-01-04', request = randomUUID()) =>
  rpc(db, "select public.create_task($1, $2, $3, null, 'NORMAL', $4, null, $5, null, true, $6) as result",
    [request, household, title, due, assignees, picture]);
const editBefore = (db, household, occurrence, version, title, assignees, due = '2027-01-04', request = randomUUID()) =>
  rpc(db, "select public.update_task($1, $2, $3, $4, $5, null, 'NORMAL', $6, null, $7, null, true) as result",
    [request, household, occurrence, version, title, due, assignees]);
const edit = (db, household, occurrence, version, title, assignees, picture, due = '2027-01-04', request = randomUUID()) =>
  rpc(db, "select public.update_task($1, $2, $3, $4, $5, null, 'NORMAL', $6, null, $7, null, true, $8) as result",
    [request, household, occurrence, version, title, due, assignees, picture]);
const get = async (db, household, occurrence) =>
  (await db.query('select title, picture, version from public.get_task($1, $2)', [household, occurrence])).rows[0];
const list = async (db, household) => (await db.query(
  "select title, picture from public.list_tasks($1, 'ALL', 'ALL', 'ALL', null, null, null, null, null, 50)", [household])).rows;
const home = async (db, household, view) => (await db.query(
  'select title, due_date::text as due, picture from public.list_home_tasks($1, $2, 5)', [household, view])).rows;
const lastEvent = async (db, household, occurrence) => (await db.query(
  'select kind, detail from public.list_task_events($1, $2, 1)', [household, occurrence])).rows[0];
// Read past RLS (the test runs as the database owner).
const stored = async (db) => (await db.query('select title, picture from public.tasks order by created_at, title')).rows;
// The household calendar day is the only clock the repeat reads (D-04, D-06).
const setToday = (db, day) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${day}'; $$;`);

// `before` runs on the database as it is before this migration.
async function family(t, before = null) {
  const { db, applyRest } = await setupBefore(t, before ? migration : null);
  const earlier = before ? await before(db) : null;
  await applyRest();
  const { household_id: house } = await asUser(db, owner, () => createHousehold(db, '그림 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, house, member);
  await addMember(db, house, guest);
  await setToday(db, '2027-01-04');
  return { db, house, other, earlier };
}

test('a task is made with a picture or none, and its lists and detail give it; every occurrence of a repeating task shows it', async (t) => {
  const { db, house } = await family(t);
  const broom = await asUser(db, owner, () => create(db, house, '거실 쓸기', [owner, member], 'BROOM'));
  const none = await asUser(db, owner, () => create(db, house, '편지 쓰기', [owner], null, '2027-01-05'));
  const before = await asUser(db, member, () => createBefore(db, house, '숙제', [member], '2027-01-06'));
  assert.deepEqual(Object.keys(broom).sort(), ['household_id', 'occurrence_id', 'task_id', 'version']);
  assert.equal(broom.version, 1);
  // The history says who it is for, as before; not the picture.
  assert.deepEqual(await asUser(db, member, () => lastEvent(db, house, broom.occurrence_id)), { kind: 'CREATED', detail: { assignees: [owner, member].sort() } });

  await asUser(db, member, async () => {
    assert.deepEqual(await get(db, house, broom.occurrence_id), { title: '거실 쓸기', picture: 'BROOM', version: 1 });
    assert.deepEqual(await get(db, house, none.occurrence_id), { title: '편지 쓰기', picture: null, version: 1 });
    assert.deepEqual(await get(db, house, before.occurrence_id), { title: '숙제', picture: null, version: 1 });
    assert.deepEqual(await list(db, house), [
      { title: '거실 쓸기', picture: 'BROOM' }, { title: '편지 쓰기', picture: null }, { title: '숙제', picture: null }]);
    assert.deepEqual(await home(db, house, 'MY'), [{ title: '거실 쓸기', due: '2027-01-04', picture: 'BROOM' }, { title: '숙제', due: '2027-01-06', picture: null }]);
    assert.deepEqual(await home(db, house, 'SHARED'), [{ title: '거실 쓸기', due: '2027-01-04', picture: 'BROOM' }]);
  });
  // Every picture of the set can be given.
  for (const picture of pictures) {
    const made = await asUser(db, guest, () => create(db, house, `그림 ${picture}`, [guest], picture, '2027-02-01'));
    assert.equal((await asUser(db, guest, () => get(db, house, made.occurrence_id))).picture, picture);
  }

  // The picture is the task's, so the occurrences a repeat makes have it, and so does the next one once this is done.
  const weekly = await asUser(db, owner, () => rpc(db,
    "select public.set_task_repeat($1, $2, $3, 1, 'WEEKLY', 1, '{1}', null, null, 0) as result", [randomUUID(), house, broom.occurrence_id]));
  assert.ok(weekly.generated > 1);
  const later = (await db.query(`select o.id from public.task_occurrences o where o.task_id = $1 and o.id <> $2
    order by o.scheduled_date desc limit 1`, [broom.task_id, broom.occurrence_id])).rows[0].id;
  await asUser(db, owner, () => rpc(db, "select public.change_task_status($1, $2, $3, 'COMPLETE') as result", [randomUUID(), house, broom.occurrence_id]));
  await asUser(db, member, async () => {
    assert.equal((await get(db, house, later)).picture, 'BROOM');
    assert.deepEqual((await home(db, house, 'SHARED')), [{ title: '거실 쓸기', due: '2027-01-11', picture: 'BROOM' }]);
  });
});

test('a picture is one of the set: a name in other letters, an empty one or one not in it is refused, and nothing is made or changed', async (t) => {
  const { db, house } = await family(t);
  const task = await asUser(db, owner, () => create(db, house, '빨래', [owner], 'LAUNDRY'));
  for (const wrong of ['broom', '', ' BROOM', 'BROOM ', 'UNICORN', '🧹']) {
    await asUser(db, owner, async () => {
      await assert.rejects(create(db, house, '청소', [owner], wrong), code('22023', 'VALIDATION_ERROR'), JSON.stringify(wrong));
      await assert.rejects(edit(db, house, task.occurrence_id, 1, '빨래', [owner], wrong), code('22023', 'VALIDATION_ERROR'), JSON.stringify(wrong));
    });
  }
  // An edit names the version it was made from, in the new form and in the one before.
  await asUser(db, owner, async () => {
    await assert.rejects(edit(db, house, task.occurrence_id, null, '청소', [owner], 'BROOM'), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(editBefore(db, house, task.occurrence_id, null, '청소', [owner]), code('22023', 'VALIDATION_ERROR'));
  });
  assert.deepEqual(await stored(db), [{ title: '빨래', picture: 'LAUNDRY' }]);
  assert.deepEqual(await asUser(db, owner, () => get(db, house, task.occurrence_id)), { title: '빨래', picture: 'LAUNDRY', version: 1 });
  // The table keeps the same rule, whoever writes.
  await assert.rejects(db.query("update public.tasks set picture = 'UNICORN'"), code('23514'));
  await assert.rejects(db.query("update public.tasks set picture = ''"), code('23514'));
});

test('the edit with a picture gives, changes and takes it off; the edit as it was leaves it; the history names a change of picture', async (t) => {
  const { db, house } = await family(t);
  const task = await asUser(db, owner, () => create(db, house, '설거지', [owner], null));
  const steps = [
    // [who, how, title, picture, what is kept, fields in the history]
    [member, 'new', '설거지', 'DISHES', 'DISHES', ['picture']],
    [owner, 'new', '저녁 설거지', 'DISHES', 'DISHES', ['title']],
    [guest, 'before', '저녁 설거지하기', undefined, 'DISHES', ['title']],
    [owner, 'before', '저녁 설거지하기', undefined, 'DISHES', []],
    [member, 'new', '저녁 설거지하기', 'COOK', 'COOK', ['picture']],
    [owner, 'new', '저녁 설거지', null, null, ['title', 'picture']],
    [guest, 'before', '설거지', undefined, null, ['title']],
    [owner, 'new', '설거지', null, null, []],
  ];
  for (const [index, [who, how, title, picture, kept, fields]] of steps.entries()) {
    const version = index + 1;
    const receipt = await asUser(db, who, () => (how === 'new'
      ? edit(db, house, task.occurrence_id, version, title, [owner], picture)
      : editBefore(db, house, task.occurrence_id, version, title, [owner])));
    assert.equal(receipt.version, version + 1);
    await asUser(db, member, async () => {
      assert.deepEqual(await get(db, house, task.occurrence_id), { title, picture: kept, version: version + 1 }, `step ${index + 1}`);
      assert.deepEqual(await lastEvent(db, house, task.occurrence_id), {
        kind: 'UPDATED', detail: { fields, assignees_added: [], assignees_removed: [] } }, `step ${index + 1}`);
    });
  }
  // An edit against an old version changes nothing, the picture included.
  await asUser(db, owner, () => assert.rejects(edit(db, house, task.occurrence_id, 3, '설거지', [owner], 'STAR'), code('PT409', 'TASK_CHANGED')));
  assert.deepEqual(await stored(db), [{ title: '설거지', picture: null }]);

  // On a repeating task the picture goes with the name: one edit of one occurrence gives it to all of them.
  const plants = await asUser(db, owner, () => create(db, house, '화분 물주기', [owner], 'PLANT'));
  await asUser(db, owner, () => rpc(db, "select public.set_task_repeat($1, $2, $3, 1, 'DAILY', 1, null, null, null, 0) as result",
    [randomUUID(), house, plants.occurrence_id]));
  const occurrences = (await db.query('select id, version from public.task_occurrences where task_id = $1 order by scheduled_date', [plants.task_id])).rows;
  assert.ok(occurrences.length > 2);
  const third = occurrences[2];
  await asUser(db, owner, () => edit(db, house, third.id, third.version, '화분 물주기', [owner], 'STAR', '2027-01-06'));
  const shown = await asUser(db, member, () => Promise.all(occurrences.map((occurrence) => get(db, house, occurrence.id))));
  assert.deepEqual([...new Set(shown.map((row) => row.picture))], ['STAR']);
});

test('the edit both ways of calling now share writes each field and names it in the history, as it did before', async (t) => {
  const { db, house } = await family(t);
  const item = await asUser(db, owner, async () => {
    const place = (await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), house, '거실', 'ROOM'])).location_id;
    return (await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
      [randomUUID(), house, place, '공기청정기', 'APPLIANCE', []])).item_id;
  });
  const task = await asUser(db, owner, () => create(db, house, '필터 교체', [owner], null));
  const read = async () => (await db.query(`select title, description, priority, notify, due_date::text as due,
      due_time::text as time, assignees, item_id as item, picture, version from public.get_task($1, $2)`,
  [house, task.occurrence_id])).rows[0];
  const steps = [
    // [what changes, fields in the history, assignees added, assignees taken off]
    [{ description: '먼지도 털기' }, ['description'], [], []],
    [{ priority: 'HIGH' }, ['priority'], [], []],
    [{ notify: false }, ['notify'], [], []],
    [{ item }, ['item'], [], []],
    [{ due: '2027-01-05' }, ['due'], [], []],
    // A new time on the same day is a change of when, as a new day is.
    [{ time: '09:30:00' }, ['due'], [], []],
    [{ assignees: [owner, member].sort() }, ['assignees'], [member], []],
    [{ assignees: [member] }, ['assignees'], [], [owner]],
    [{ picture: 'STAR' }, ['picture'], [], []],
  ];
  let now = { title: '필터 교체', description: null, priority: 'NORMAL', notify: true, due: '2027-01-04', time: null,
    assignees: [owner], item: null, picture: null };
  for (const [index, [change, fields, added, removed]] of steps.entries()) {
    now = { ...now, ...change };
    const version = index + 1;
    const receipt = await asUser(db, owner, () => rpc(db,
      'select public.update_task($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
      [randomUUID(), house, task.occurrence_id, version, now.title, now.description, now.priority, now.due, now.time,
        now.assignees, now.item, now.notify, now.picture]));
    assert.deepEqual(receipt, { household_id: house, task_id: task.task_id, occurrence_id: task.occurrence_id, version: version + 1 },
      `step ${index + 1}`);
    await asUser(db, member, async () => {
      assert.deepEqual(await read(), { ...now, version: version + 1 }, `step ${index + 1}`);
      assert.deepEqual(await lastEvent(db, house, task.occurrence_id), {
        kind: 'UPDATED', detail: { fields, assignees_added: added, assignees_removed: removed } }, `step ${index + 1}`);
    });
  }
});

test('the reads made again count the steps as before: a deleted step, finished or not, is not counted', async (t) => {
  const { db, house } = await family(t);
  const task = await asUser(db, owner, () => create(db, house, '대청소', [owner], 'BROOM'));
  const ids = [];
  await asUser(db, owner, async () => {
    for (const title of ['창문', '바닥', '현관', '욕실']) {
      ids.push((await rpc(db, 'select public.add_task_step($1, $2, $3, $4, null, null) as result',
        [randomUUID(), house, task.occurrence_id, title])).step_id);
    }
    for (const id of ids.slice(0, 2)) {
      await rpc(db, "select public.change_task_step($1, $2, $3, 'COMPLETE') as result", [randomUUID(), house, id]);
    }
  });
  // Read past RLS: the version each step has now.
  const version = async (id) => (await db.query('select version from public.task_steps where id = $1', [id])).rows[0].version;
  const [finished, , open] = ids;
  for (const id of [finished, open]) {
    const at = await version(id);
    await asUser(db, owner, () => rpc(db, 'select public.delete_task_step($1, $2, $3, $4) as result', [randomUUID(), house, id, at]));
  }
  await asUser(db, owner, async () => {
    const counts = 'step_count, done_step_count';
    const counted = { step_count: 2, done_step_count: 1 };
    assert.deepEqual((await db.query(`select ${counts} from public.list_tasks($1, 'ALL', 'ALL', 'ALL', null, null, null, null, null, 50)`,
      [house])).rows, [counted]);
    assert.deepEqual((await db.query(`select ${counts} from public.get_task($1, $2)`, [house, task.occurrence_id])).rows, [counted]);
    assert.deepEqual((await db.query(`select ${counts} from public.list_home_tasks($1, 'MY', 5)`, [house])).rows, [counted]);
  });
});

test('the same request answers the same and a request with another picture is refused; one recorded before the migration still answers', async (t) => {
  const made = randomUUID();
  const edited = randomUUID();
  const { db, house, earlier } = await family(t, async (before) => {
    const { household_id: older } = await asUser(before, owner, () => createHousehold(before, '먼저 온 가족'));
    const task = await asUser(before, owner, () => createBefore(before, older, '분리수거', [owner], '2027-01-04', made));
    const changed = await asUser(before, owner, () => editBefore(before, older, task.occurrence_id, 1, '분리수거 내놓기', [owner], '2027-01-04', edited));
    return { older, task, changed };
  });
  const { older, task, changed } = earlier;
  await asUser(db, owner, async () => {
    // The commands as they were called before answer the requests they recorded.
    assert.deepEqual(await createBefore(db, older, '분리수거', [owner], '2027-01-04', made), task);
    assert.deepEqual(await editBefore(db, older, task.occurrence_id, 1, '분리수거 내놓기', [owner], '2027-01-04', edited), changed);
    // Made without a picture, the request is the same as the one with none; an edit that says its picture is another.
    assert.deepEqual(await create(db, older, '분리수거', [owner], null, '2027-01-04', made), task);
    await assert.rejects(create(db, older, '분리수거', [owner], 'RECYCLE', '2027-01-04', made), code('PT409', 'CONFLICT'));
    await assert.rejects(edit(db, older, task.occurrence_id, 1, '분리수거 내놓기', [owner], null, '2027-01-04', edited), code('PT409', 'CONFLICT'));
  });
  assert.deepEqual(await asUser(db, owner, () => get(db, older, task.occurrence_id)), { title: '분리수거 내놓기', picture: null, version: 2 });

  const request = randomUUID();
  const first = await asUser(db, owner, () => create(db, house, '양치', [member], 'TOOTH', '2027-01-04', request));
  await asUser(db, owner, async () => {
    assert.deepEqual(await create(db, house, '양치', [member], 'TOOTH', '2027-01-04', request), first);
    await assert.rejects(create(db, house, '양치', [member], 'BATH', '2027-01-04', request), code('PT409', 'CONFLICT'));
    await assert.rejects(create(db, house, '양치', [member], null, '2027-01-04', request), code('PT409', 'CONFLICT'));
    await assert.rejects(createBefore(db, house, '양치', [member], '2027-01-04', request), code('PT409', 'CONFLICT'));
  });
  const again = randomUUID();
  const second = await asUser(db, member, () => edit(db, house, first.occurrence_id, 1, '양치', [member], 'BATH', '2027-01-04', again));
  await asUser(db, member, async () => {
    assert.deepEqual(await edit(db, house, first.occurrence_id, 1, '양치', [member], 'BATH', '2027-01-04', again), second);
    await assert.rejects(edit(db, house, first.occurrence_id, 1, '양치', [member], 'TOOTH', '2027-01-04', again), code('PT409', 'CONFLICT'));
    await assert.rejects(edit(db, house, first.occurrence_id, 1, '양치', [member], null, '2027-01-04', again), code('PT409', 'CONFLICT'));
    await assert.rejects(editBefore(db, house, first.occurrence_id, 1, '양치', [member], '2027-01-04', again), code('PT409', 'CONFLICT'));
  });
  assert.deepEqual(await asUser(db, member, () => get(db, house, first.occurrence_id)), { title: '양치', picture: 'BATH', version: 2 });
  assert.equal((await db.query("select count(*)::integer as n from public.tasks where title = '양치'")).rows[0].n, 1);
});

test('a task someone may not see keeps its picture from them; a deadline\'s task is still made, with none', async (t) => {
  const { db, house } = await family(t);
  const deadline = await asUser(db, owner, () => rpc(db,
    'select public.create_deadline($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
    [randomUUID(), house, 'OTHER', '깜짝 선물', '2027-03-01', null, null, null, null, null, null, 'PRIVATE', []]));
  // The deadline's command makes its task with the command as it was called before (S13).
  const prep = await asUser(db, owner, () => rpc(db,
    'select public.create_deadline_task($1, $2, $3, $4, null, $5, $7, null, $6, true) as result',
    [randomUUID(), house, deadline.deadline_id, '선물 포장', 'NORMAL', [owner], '2027-02-01']));
  assert.deepEqual(await asUser(db, owner, () => get(db, house, prep.occurrence_id)), { title: '선물 포장', picture: null, version: 1 });
  await asUser(db, owner, () => edit(db, house, prep.occurrence_id, 1, '선물 포장', [owner], 'STAR', '2027-02-01'));
  assert.deepEqual(await asUser(db, owner, () => get(db, house, prep.occurrence_id)), { title: '선물 포장', picture: 'STAR', version: 2 });
  await asUser(db, member, async () => {
    assert.deepEqual(await list(db, house), []);
    assert.deepEqual(await home(db, house, 'MY'), []);
    await assert.rejects(get(db, house, prep.occurrence_id), code('PT404', 'NOT_FOUND'));
    await assert.rejects(edit(db, house, prep.occurrence_id, 2, '선물 포장', [owner], 'TOY', '2027-02-01'), code('PT404', 'NOT_FOUND'));
    await assert.rejects(editBefore(db, house, prep.occurrence_id, 2, '선물', [owner], '2027-02-01'), code('PT404', 'NOT_FOUND'));
  });
  assert.deepEqual(await stored(db), [{ title: '선물 포장', picture: 'STAR' }]);
});

test('only signed-in members of the household; the new commands and the reads made again are for signed-in accounts alone', async (t) => {
  // Supabase gives new functions in public to anon, authenticated and service_role by default. The test platform
  // does not, so that is set up first to see the migration take it back.
  const { db, house, other } = await family(t, (before) => before.exec([
    'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role',
    'alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role',
  ].join('; ')));
  const task = await asUser(db, owner, () => create(db, house, '신발 정리', [owner], 'SHOES'));
  await asUser(db, outsider, async () => {
    await assert.rejects(create(db, house, '신발', [outsider], 'SHOES'), code('42501'));
    await assert.rejects(edit(db, house, task.occurrence_id, 1, '신발', [owner], 'TOY'), code('42501'));
    await assert.rejects(get(db, house, task.occurrence_id), code('42501'));
    await assert.rejects(list(db, house), code('42501'));
    await assert.rejects(home(db, house, 'MY'), code('42501'));
    // In their own household the task is not there.
    await assert.rejects(edit(db, other, task.occurrence_id, 1, '신발', [outsider], 'TOY'), code('PT404', 'NOT_FOUND'));
  });
  await asUser(db, null, async () => {
    await assert.rejects(create(db, house, '신발', [owner], 'SHOES'), code('42501'));
    await assert.rejects(list(db, house), code('42501'));
  });
  await asUser(db, member, async () => {
    // The helpers are for the commands alone.
    await assert.rejects(db.query("select zipmori_private.check_task_picture('BROOM')"), code('42501'));
    await assert.rejects(db.query(`select zipmori_private.save_task_edit($1, $2, $3, 1, '신발', null, 'NORMAL', null, null, $4, null, true, 'TOY', false)`,
      [randomUUID(), house, task.occurrence_id, [owner]]), code('42501'));
  });
  assert.deepEqual(await asUser(db, member, () => get(db, house, task.occurrence_id)), { title: '신발 정리', picture: 'SHOES', version: 1 });

  const signatures = {
    create: 'public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean,text)',
    createBefore: 'public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean)',
    edit: 'public.update_task(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text)',
    editBefore: 'public.update_task(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean)',
    list: 'public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)',
    detail: 'public.get_task(uuid,uuid)',
    home: 'public.list_home_tasks(uuid,text,integer)',
    check: 'zipmori_private.check_task_picture(text)',
    save: 'zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
  };
  const rights = {};
  for (const [name, signature] of Object.entries(signatures)) {
    const { rows } = await db.query(`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config,
        has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as app,
        has_function_privilege('service_role', p.oid, 'execute') as service,
        exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE') as everyone
      from pg_proc p where p.oid = to_regprocedure($1)`, [signature]);
    rights[name] = rows[0];
  }
  const shape = (definer, volatility, app) => ({ definer, volatility, config: ['search_path=""'], anon: false, app, service: false, everyone: false });
  assert.deepEqual(rights, {
    create: shape(true, 'v', true), createBefore: shape(true, 'v', true),
    edit: shape(true, 'v', true), editBefore: shape(true, 'v', true),
    list: shape(false, 's', true), detail: shape(false, 's', true), home: shape(false, 's', true),
    check: shape(false, 'i', false), save: shape(false, 'v', false),
  });
});

test('the column and its rule, and what the reads give: their columns as before, then the picture (and the rhythm of S24-I)', async (t) => {
  const { db } = await family(t);
  const column = (await db.query(`select format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as required, a.atthasdef as defaulted
    from pg_attribute a where a.attrelid = 'public.tasks'::regclass and a.attname = 'picture' and not a.attisdropped`)).rows;
  assert.deepEqual(column, [{ type: 'text', required: false, defaulted: false }]);
  const rule = (await db.query(`select pg_get_constraintdef(c.oid) as def from pg_constraint c
    where c.conrelid = 'public.tasks'::regclass and c.conname = 'tasks_picture_check'`)).rows;
  assert.deepEqual(rule, [{ def: `CHECK ((picture = ANY (ARRAY[${pictures.map((picture) => `'${picture}'::text`).join(', ')}])))` }]);
  const results = (await db.query(`select p.proname as name, pg_get_function_result(p.oid) as result from pg_proc p
    where p.oid in (to_regprocedure('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)'),
      to_regprocedure('public.get_task(uuid,uuid)'), to_regprocedure('public.list_home_tasks(uuid,text,integer)')) order by 1`)).rows;
  assert.deepEqual(results, [
    { name: 'get_task', result: 'TABLE(occurrence_id uuid, task_id uuid, title text, description text, priority text, notify boolean, '
      + 'due_date date, due_time time without time zone, status text, overdue boolean, assignees uuid[], item_id uuid, item_name text, '
      + 'started_at timestamp with time zone, started_by uuid, completed_at timestamp with time zone, completed_by uuid, created_by uuid, '
      + 'created_at timestamp with time zone, updated_at timestamp with time zone, version integer, step_count integer, '
      + 'done_step_count integer, repeat jsonb, picture text)' },
    { name: 'list_home_tasks', result: 'TABLE(occurrence_id uuid, task_id uuid, title text, priority text, due_date date, '
      + 'due_time time without time zone, status text, overdue boolean, assignees uuid[], step_count integer, done_step_count integer, '
      + 'repeating boolean, total_count integer, picture text)' },
    { name: 'list_tasks', result: 'TABLE(occurrence_id uuid, task_id uuid, title text, priority text, due_date date, '
      + 'due_time time without time zone, status text, overdue boolean, assignees uuid[], item_id uuid, version integer, '
      + 'updated_at timestamp with time zone, total_count integer, step_count integer, done_step_count integer, repeating boolean, picture text, rhythm jsonb)' },
  ]);
  // The arguments of the reads and their defaults are as they were.
  const args = (await db.query(`select p.proname as name, pg_get_function_arguments(p.oid) as args from pg_proc p
    where p.oid in (to_regprocedure('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)'),
      to_regprocedure('public.list_home_tasks(uuid,text,integer)')) order by 1`)).rows;
  assert.deepEqual(args, [
    { name: 'list_home_tasks', args: 'p_household_id uuid, p_view text, p_limit integer DEFAULT 5' },
    { name: 'list_tasks', args: "p_household_id uuid, p_view text DEFAULT 'ALL'::text, p_period text DEFAULT 'ALL'::text, "
      + "p_status text DEFAULT 'ALL'::text, p_assignee uuid DEFAULT NULL::uuid, p_query text DEFAULT NULL::text, "
      + 'p_after_due_date date DEFAULT NULL::date, p_after_due_time time without time zone DEFAULT NULL::time without time zone, '
      + 'p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50' },
  ]);
});

test('what was there stays: the tasks made before have none and read as before', async (t) => {
  const { db, earlier } = await family(t, async (before) => {
    const { household_id: older } = await asUser(before, owner, () => createHousehold(before, '먼저 온 가족'));
    await addMember(before, older, member);
    const task = await asUser(before, owner, () => createBefore(before, older, '장보기', [owner, member]));
    const shown = await asUser(before, member, () => before.query('select * from public.get_task($1, $2)', [older, task.occurrence_id]));
    const listed = await asUser(before, member, () => before.query(
      "select * from public.list_tasks($1, 'ALL', 'ALL', 'ALL', null, null, null, null, null, 50)", [older]));
    const homed = await asUser(before, member, () => before.query('select * from public.list_home_tasks($1, $2, 5)', [older, 'SHARED']));
    return { older, task, shown: shown.rows, listed: listed.rows, homed: homed.rows };
  });
  const { older, task } = earlier;
  await asUser(db, member, async () => {
    const shown = (await db.query('select * from public.get_task($1, $2)', [older, task.occurrence_id])).rows;
    const listed = (await db.query("select * from public.list_tasks($1, 'ALL', 'ALL', 'ALL', null, null, null, null, null, 50)", [older])).rows;
    const homed = (await db.query('select * from public.list_home_tasks($1, $2, 5)', [older, 'SHARED'])).rows;
    assert.deepEqual(shown, earlier.shown.map((row) => ({ ...row, picture: null })));
    assert.deepEqual(listed, earlier.listed.map((row) => ({ ...row, picture: null, rhythm: null })));
    assert.deepEqual(homed, earlier.homed.map((row) => ({ ...row, picture: null })));
  });
  assert.deepEqual(await stored(db), [{ title: '장보기', picture: null }]);
});
