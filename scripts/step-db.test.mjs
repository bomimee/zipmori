import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const createTask = (db, household, title, assignees) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, null, null, $5, null, true) as result',
    [randomUUID(), household, title, 'NORMAL', assignees]);
const status = (db, household, occurrence, action, request = randomUUID()) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [request, household, occurrence, action]);
const add = (db, household, occurrence, title, assignee = null, description = null, request = randomUUID()) =>
  rpc(db, 'select public.add_task_step($1, $2, $3, $4, $5, $6) as result', [request, household, occurrence, title, description, assignee]);
const edit = (db, household, step, version, title, assignee = null, description = null, request = randomUUID()) =>
  rpc(db, 'select public.update_task_step($1, $2, $3, $4, $5, $6, $7) as result', [request, household, step, version, title, description, assignee]);
const mark = (db, household, step, action, request = randomUUID()) =>
  rpc(db, 'select public.change_task_step($1, $2, $3, $4) as result', [request, household, step, action]);
const drop = (db, household, step, version, request = randomUUID()) =>
  rpc(db, 'select public.delete_task_step($1, $2, $3, $4) as result', [request, household, step, version]);
const reorder = (db, household, occurrence, ids, request = randomUUID()) =>
  rpc(db, 'select public.reorder_task_steps($1, $2, $3, $4) as result', [request, household, occurrence, ids]);
const steps = async (db, household, occurrence) =>
  (await db.query('select * from public.list_task_steps($1, $2)', [household, occurrence])).rows;
const get = async (db, household, occurrence) =>
  (await db.query('select * from public.get_task($1, $2)', [household, occurrence])).rows[0];
const kinds = async (db, household, occurrence) =>
  (await db.query('select kind from public.list_task_events($1, $2)', [household, occurrence])).rows.map((row) => row.kind).reverse();

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '단계 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { occurrence_id: occurrence } = await asUser(db, owner, () => createTask(db, home, '대청소', [owner, member]));
  return { db, home, other, occurrence };
}

test('TC-012: progress is N/A without steps, follows each finished step, and the parent completes only after all of them, explicitly', async (t) => {
  const { db, home, occurrence } = await family(t);
  const [first, second, third] = await asUser(db, owner, async () => {
    const parent = await get(db, home, occurrence);
    assert.deepEqual([parent.step_count, parent.done_step_count], [0, 0], 'no steps: progress N/A');
    const added = [await add(db, home, occurrence, '  창문 닦기 ', member, ' 거실 먼저 ')];
    assert.deepEqual([added[0].step_count, added[0].done_step_count, added[0].version], [1, 0, 1]);
    added.push(await add(db, home, occurrence, '바닥 청소'), await add(db, home, occurrence, '분리수거'));
    const listed = await steps(db, home, occurrence);
    assert.deepEqual(listed.map((row) => [row.title, row.step_position, row.assignee_id, row.description]),
      [['창문 닦기', 1, member, '거실 먼저'], ['바닥 청소', 2, null, null], ['분리수거', 3, null, null]]);
    await assert.rejects(status(db, home, occurrence, 'COMPLETE'), code('PT409', 'STEPS_REMAINING'));
    return added;
  });
  const request = randomUUID();
  const done = await asUser(db, member, () => mark(db, home, first.step_id, 'COMPLETE', request));
  assert.deepEqual([done.done_step_count, done.step_count, done.parent_status], [1, 3, 'IN_PROGRESS']);
  assert.deepEqual(await asUser(db, member, () => mark(db, home, first.step_id, 'COMPLETE', request)), done, 'a retry returns the first receipt');
  await asUser(db, owner, async () => {
    await assert.rejects(mark(db, home, first.step_id, 'COMPLETE'), code('PT409', 'STEP_ALREADY_DONE'));
    const parent = await get(db, home, occurrence);
    assert.deepEqual([parent.status, parent.started_by, parent.done_step_count], ['IN_PROGRESS', member, 1]);
    await mark(db, home, second.step_id, 'COMPLETE');
    const last = await mark(db, home, third.step_id, 'COMPLETE');
    assert.deepEqual([last.done_step_count, last.step_count, last.parent_status], [3, 3, 'IN_PROGRESS']);
    assert.equal((await get(db, home, occurrence)).status, 'IN_PROGRESS', 'finishing every step never completes the parent');
    assert.equal((await status(db, home, occurrence, 'COMPLETE')).status, 'DONE');

    for (const attempt of [
      () => add(db, home, occurrence, '더 하기'),
      () => edit(db, home, second.step_id, 2, '바꾸기'),
      () => mark(db, home, second.step_id, 'REOPEN'),
      () => drop(db, home, second.step_id, 2),
      () => reorder(db, home, occurrence, [third.step_id, second.step_id, first.step_id]),
    ]) await assert.rejects(attempt(), code('PT409', 'PARENT_DONE'));

    assert.equal((await status(db, home, occurrence, 'REOPEN')).status, 'IN_PROGRESS');
    assert.equal((await get(db, home, occurrence)).done_step_count, 3, 'reopening the parent keeps the finished steps');
    assert.equal((await mark(db, home, second.step_id, 'REOPEN')).done_step_count, 2);
    await assert.rejects(mark(db, home, second.step_id, 'REOPEN'), code('PT409', 'STEP_NOT_DONE'));
    await assert.rejects(status(db, home, occurrence, 'COMPLETE'), code('PT409', 'STEPS_REMAINING'));
    assert.deepEqual(await kinds(db, home, occurrence), [
      'CREATED', 'STEP_ADDED', 'STEP_ADDED', 'STEP_ADDED', 'STARTED', 'STEP_COMPLETED', 'STEP_COMPLETED', 'STEP_COMPLETED',
      'COMPLETED', 'REOPENED', 'STEP_REOPENED',
    ]);
  });
});

test('steps stay numbered without gaps through deletes and reorders; stale orders, versions and finished steps are refused', async (t) => {
  const { db, home, occurrence } = await family(t);
  await asUser(db, owner, async () => {
    const ids = [];
    for (const title of ['A', 'B', 'C', 'D']) ids.push((await add(db, home, occurrence, title)).step_id);
    const [a, b, c, d] = ids;
    await reorder(db, home, occurrence, [d, a, c, b]);
    assert.deepEqual((await steps(db, home, occurrence)).map((row) => [row.title, row.step_position]), [['D', 1], ['A', 2], ['C', 3], ['B', 4]]);
    const removed = await drop(db, home, a, 1);
    assert.deepEqual([removed.deleted, removed.step_count], [true, 3]);
    assert.deepEqual((await steps(db, home, occurrence)).map((row) => [row.title, row.step_position]), [['D', 1], ['C', 2], ['B', 3]]);
    await assert.rejects(reorder(db, home, occurrence, [a, b, c, d]), code('PT409', 'STEPS_CHANGED'), 'an order read before the delete');
    await assert.rejects(reorder(db, home, occurrence, [b, c]), code('PT409', 'STEPS_CHANGED'));
    await assert.rejects(reorder(db, home, occurrence, [b, b, c]), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(drop(db, home, a, 2), code('PT404', 'STEP_NOT_FOUND'));

    assert.equal((await edit(db, home, b, 1, '  B 다듬기 ', member, '메모')).version, 2);
    await assert.rejects(edit(db, home, b, 1, '오래된 수정'), code('PT409', 'STEP_CHANGED'));
    await assert.rejects(drop(db, home, b, 1), code('PT409', 'STEP_CHANGED'));
    await mark(db, home, c, 'COMPLETE');
    await assert.rejects(edit(db, home, c, 2, '완료 후 수정'), code('PT409', 'STEP_DONE'));
    for (const [title, description] of [['   ', null], ['가'.repeat(101), null], ['설명', '가'.repeat(1001)]]) {
      await assert.rejects(add(db, home, occurrence, title, null, description), code('22023', 'VALIDATION_ERROR'));
    }
    assert.equal((await add(db, home, occurrence, '📌'.repeat(100))).step_count, 4);
    for (let index = 5; index <= 50; index += 1) await add(db, home, occurrence, `단계 ${index}`);
    await assert.rejects(add(db, home, occurrence, '쉰한 번째'), code('22023', 'STEP_LIMIT'));
    const [row] = (await db.query("select step_count, done_step_count from public.list_tasks($1, 'ALL', 'ALL', 'ALL', null, null, null, null, null, 50)", [home])).rows;
    assert.deepEqual(row, { step_count: 50, done_step_count: 1 });
  });
});

test('step assignees are active members; a removed member leaves open steps to the parent assignees', async (t) => {
  const { db, home, other, occurrence } = await family(t);
  const [open, finished] = await asUser(db, owner, async () => {
    await assert.rejects(add(db, home, occurrence, '남에게', outsider), code('22023', 'ASSIGNEE_NOT_MEMBER'));
    const openStep = await add(db, home, occurrence, '열린 단계', guest);
    const doneStep = await add(db, home, occurrence, '끝난 단계', guest);
    await mark(db, home, doneStep.step_id, 'COMPLETE');
    return [openStep, doneStep];
  });
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await asUser(db, owner, async () => {
    const listed = await steps(db, home, occurrence);
    assert.deepEqual(listed.map((row) => [row.title, row.assignee_id]), [['열린 단계', null], ['끝난 단계', guest]]);
    const events = (await db.query('select kind, detail from public.list_task_events($1, $2)', [home, occurrence])).rows;
    assert.ok(events.some((row) => row.kind === 'UNASSIGNED' && row.detail.step_id === open.step_id && row.detail.user_id === guest));
    assert.ok(!events.some((row) => row.kind === 'UNASSIGNED' && row.detail.step_id === finished.step_id));
    await assert.rejects(edit(db, home, open.step_id, 2, '다시 배정', guest), code('22023', 'ASSIGNEE_NOT_MEMBER'));
  });
  await asUser(db, outsider, async () => {
    await assert.rejects(add(db, home, occurrence, '침입'), code('42501'));
    await assert.rejects(mark(db, home, open.step_id, 'COMPLETE'), code('42501'));
    await assert.rejects(steps(db, home, occurrence), code('42501'));
    await assert.rejects(mark(db, other, open.step_id, 'COMPLETE'), code('PT404', 'STEP_NOT_FOUND'));
    assert.deepEqual((await db.query('select * from public.task_steps')).rows, []);
  });
  await asUser(db, owner, async () => {
    await assert.rejects(db.query("insert into public.task_steps (household_id, occurrence_id, title, position) values ($1, $2, 'x', 9)", [home, occurrence]), code('42501'));
    await assert.rejects(db.query('update public.task_steps set title = $1', ['x']), code('42501'));
  });
  await asUser(db, null, async () => {
    await assert.rejects(add(db, home, occurrence, 'anon'), code('42501'));
  });
});

test('the task visibility hook hides steps and refuses step commands; a failed receipt rolls step commands back', async (t) => {
  const { db, home, occurrence } = await family(t);
  const step = await asUser(db, owner, () => add(db, home, occurrence, '숨길 단계'));
  await db.exec(`create function public.test_fail_step_receipt() returns trigger language plpgsql as $$
    begin if new.command like '%step%' then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_step_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_step_receipt();`);
  await asUser(db, owner, async () => {
    await assert.rejects(add(db, home, occurrence, '새 단계'), code('P0001'));
    await assert.rejects(edit(db, home, step.step_id, 1, '바뀐 단계'), code('P0001'));
    await assert.rejects(mark(db, home, step.step_id, 'COMPLETE'), code('P0001'));
    await assert.rejects(drop(db, home, step.step_id, 1), code('P0001'));
    await assert.rejects(reorder(db, home, occurrence, [step.step_id]), code('P0001'));
    const listed = await steps(db, home, occurrence);
    assert.deepEqual(listed.map((row) => [row.title, row.version, row.completed_at]), [['숨길 단계', 1, null]]);
    const parent = await get(db, home, occurrence);
    assert.deepEqual([parent.status, parent.version], ['READY', 1], 'a rolled-back step completion does not start the parent');
  });
  await db.exec(`create or replace function zipmori_private.task_visible(household uuid, task uuid) returns boolean
    language sql stable security definer set search_path = '' as $$ select false; $$;`);
  await asUser(db, member, async () => {
    assert.deepEqual((await db.query('select * from public.task_steps')).rows, []);
    await assert.rejects(steps(db, home, occurrence), code('PT404', 'NOT_FOUND'));
    await assert.rejects(mark(db, home, step.step_id, 'COMPLETE'), code('PT404', 'NOT_FOUND'));
    await assert.rejects(add(db, home, occurrence, '보이지 않는 곳'), code('PT404', 'NOT_FOUND'));
  });
});
