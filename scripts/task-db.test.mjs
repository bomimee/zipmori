import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const fields = { description: null, priority: 'NORMAL', dueDate: null, dueTime: null, item: null, notify: true };
const create = (db, household, title, assignees, extra = {}, request = randomUUID()) => {
  const f = { ...fields, ...extra };
  return rpc(db, 'select public.create_task($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as result',
    [request, household, title, f.description, f.priority, f.dueDate, f.dueTime, assignees, f.item, f.notify]);
};
const update = (db, household, occurrence, version, title, assignees, extra = {}, request = randomUUID()) => {
  const f = { ...fields, ...extra };
  return rpc(db, 'select public.update_task($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) as result',
    [request, household, occurrence, version, title, f.description, f.priority, f.dueDate, f.dueTime, assignees, f.item, f.notify]);
};
const status = (db, household, occurrence, action, request = randomUUID()) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [request, household, occurrence, action]);
const remove = (db, household, occurrence, version, request = randomUUID()) =>
  rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [request, household, occurrence, version]);
const get = async (db, household, occurrence) =>
  (await db.query('select * from public.get_task($1, $2)', [household, occurrence])).rows[0];
const events = async (db, household, occurrence) =>
  (await db.query('select kind, actor_id, detail from public.list_task_events($1, $2)', [household, occurrence])).rows;
const list = async (db, household, options = {}) => {
  const o = { view: 'ALL', period: 'ALL', status: 'ALL', assignee: null, query: null, after: null, limit: 50, ...options };
  return (await db.query('select * from public.list_tasks($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [
    household, o.view, o.period, o.status, o.assignee, o.query, o.after?.date ?? null, o.after?.time ?? null, o.after?.id ?? null, o.limit,
  ])).rows;
};
const titles = (rows) => rows.map((row) => row.title);
// Dates relative to the household's today (Asia/Seoul), as the functions compute it.
const dayFrom = async (db, offset) =>
  (await db.query("select to_char((now() at time zone 'Asia/Seoul')::date + $1::integer, 'YYYY-MM-DD') as day", [offset])).rows[0].day;

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '할 일 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  return { db, home, other };
}

test('TC-011: two assignees are linked to one task; nobody, outsiders and removed members cannot be assigned', async (t) => {
  const { db, home, other } = await family(t);
  await asUser(db, owner, async () => {
    const request = randomUUID();
    const receipt = await create(db, home, '  분리수거  ', [member, owner, member], { description: ' 화요일 ', dueDate: await dayFrom(db, 0) }, request);
    assert.deepEqual(Object.keys(receipt).sort(), ['household_id', 'occurrence_id', 'task_id', 'version']);
    assert.deepEqual(await create(db, home, '분리수거', [owner, member], { description: '화요일', dueDate: await dayFrom(db, 0) }, request), receipt,
      'a retry with the same input (assignees in any order) returns the first receipt');
    await assert.rejects(create(db, home, '다른 이름', [owner], {}, request), code('PT409', 'CONFLICT'));
    const task = await get(db, home, receipt.occurrence_id);
    assert.deepEqual([task.title, task.description, task.priority, task.status, task.notify, task.version],
      ['분리수거', '화요일', 'NORMAL', 'READY', true, 1]);
    assert.deepEqual(task.assignees, [owner, member].sort());
    assert.equal((await db.query('select count(*)::int as n from public.tasks')).rows[0].n, 1);

    await assert.rejects(create(db, home, '빈 담당', []), code('22023', 'ASSIGNEE_REQUIRED'));
    await assert.rejects(create(db, home, '담당 없음', null), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(create(db, home, '빈 값 담당', [owner, null]), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(create(db, home, '다른 가족 담당', [owner, outsider]), code('22023', 'ASSIGNEE_NOT_MEMBER'));
    await assert.rejects(create(db, home, '없는 사람', [randomUUID()]), code('22023', 'ASSIGNEE_NOT_MEMBER'));
    for (const [title, extra] of [['   ', {}], ['가'.repeat(101), {}], ['설명', { description: '가'.repeat(1001) }],
      ['우선', { priority: 'URGENT' }], ['시간만', { dueTime: '09:00' }], ['알림', { notify: null }]]) {
      await assert.rejects(create(db, home, title, [owner], extra), code('22023', 'VALIDATION_ERROR'));
    }
    await assert.rejects(create(db, home, '스물한 명', Array.from({ length: 21 }, () => randomUUID())), code('22023', 'VALIDATION_ERROR'));
    assert.equal((await create(db, home, '📌'.repeat(100), [owner], { priority: 'HIGH', dueDate: await dayFrom(db, 1), dueTime: '09:30' })).version, 1);
  });

  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await asUser(db, owner, async () => {
    await assert.rejects(create(db, home, '탈퇴자 담당', [guest]), code('22023', 'ASSIGNEE_NOT_MEMBER'));
  });
  await asUser(db, outsider, async () => {
    await assert.rejects(create(db, home, '남의 집', [outsider]), code('42501'));
    await assert.rejects(create(db, other, '우리 집', [outsider, owner]), code('22023', 'ASSIGNEE_NOT_MEMBER'));
  });
});

test('tasks stay inside their household; links to items of other households and direct writes are refused', async (t) => {
  const { db, home, other } = await family(t);
  const { occurrence_id: occurrence } = await asUser(db, owner, () => create(db, home, '필터 교체', [owner]));
  const foreignItem = await asUser(db, outsider, async () => {
    const place = (await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), other, '방', 'ROOM'])).location_id;
    return (await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
      [randomUUID(), other, place, '공기청정기', 'APPLIANCE', []])).item_id;
  });
  await asUser(db, owner, async () => {
    await assert.rejects(create(db, home, '남의 물건', [owner], { item: foreignItem }), code('PT404', 'ITEM_NOT_FOUND'));
    for (const table of ['tasks', 'task_occurrences', 'task_assignees', 'task_events']) {
      await assert.rejects(db.query(`delete from public.${table}`), code('42501'));
    }
    await assert.rejects(db.query("insert into public.tasks (household_id, title) values ($1, 'x')", [home]), code('42501'));
  });
  await assert.rejects(db.query('insert into public.task_occurrences (household_id, task_id) select $1, id from public.tasks', [other]), code('23503'));
  await asUser(db, outsider, async () => {
    for (const table of ['tasks', 'task_occurrences', 'task_assignees', 'task_events']) {
      assert.deepEqual((await db.query(`select * from public.${table}`)).rows, [], table);
    }
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(get(db, home, occurrence), code('42501'));
    await assert.rejects(events(db, home, occurrence), code('42501'));
    await assert.rejects(status(db, home, occurrence, 'COMPLETE'), code('42501'));
    await assert.rejects(status(db, other, occurrence, 'COMPLETE'), code('PT404'));
  });
  await asUser(db, null, async () => {
    await assert.rejects(create(db, home, 'anon', [owner]), code('42501'));
    await assert.rejects(db.query('select * from public.tasks'), code('42501'));
  });
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  await asUser(db, member, async () => {
    assert.deepEqual((await db.query('select * from public.task_occurrences')).rows, []);
    await assert.rejects(status(db, home, occurrence, 'START'), code('42501'));
  });
});

test('start, complete and reopen change status once; duplicate completion and stale edits are refused', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: occurrence } = await asUser(db, owner, () => create(db, home, '화분 물주기', [owner, member]));

  await asUser(db, member, async () => {
    const start = randomUUID();
    const started = await status(db, home, occurrence, 'START', start);
    assert.deepEqual(started, { household_id: home, occurrence_id: occurrence, status: 'IN_PROGRESS', version: 2 });
    assert.deepEqual(await status(db, home, occurrence, 'START', start), started, 'a retried tap returns the receipt');
    await assert.rejects(status(db, home, occurrence, 'START'), code('PT409', 'ALREADY_STARTED'));
    await assert.rejects(status(db, home, occurrence, 'REOPEN'), code('PT409', 'NOT_DONE'));
    await assert.rejects(status(db, home, occurrence, 'FINISH'), code('22023', 'VALIDATION_ERROR'));
  });
  // Two family members complete it: the first wins, the second learns it is already done.
  const done = await asUser(db, owner, () => status(db, home, occurrence, 'COMPLETE'));
  assert.equal(done.status, 'DONE');
  await asUser(db, member, async () => {
    await assert.rejects(status(db, home, occurrence, 'COMPLETE'), code('PT409', 'ALREADY_DONE'));
    await assert.rejects(status(db, home, occurrence, 'START'), code('PT409', 'ALREADY_DONE'));
    const task = await get(db, home, occurrence);
    assert.deepEqual([task.status, task.completed_by, task.started_by, task.overdue, task.version], ['DONE', owner, member, false, 3]);
    // An edit form opened before the completion must re-read first.
    await assert.rejects(update(db, home, occurrence, 2, '화분 물주기', [member]), code('PT409', 'TASK_CHANGED'));
    const reopened = await status(db, home, occurrence, 'REOPEN');
    assert.deepEqual([reopened.status, reopened.version], ['IN_PROGRESS', 4]);
    const after = await get(db, home, occurrence);
    assert.deepEqual([after.completed_at, after.completed_by], [null, null]);
  });
  // Completing straight from READY (TSK001_BTN_Complete) and reopening goes back to READY.
  await asUser(db, guest, async () => {
    const { occurrence_id: quick } = await create(db, home, '우편함 확인', [guest]);
    assert.equal((await status(db, home, quick, 'COMPLETE')).status, 'DONE');
    assert.equal((await status(db, home, quick, 'REOPEN')).status, 'READY');
  });

  await asUser(db, owner, async () => {
    const request = randomUUID();
    const edited = await update(db, home, occurrence, 4, '화분 물주기 (베란다)', [member, guest], { priority: 'HIGH', dueDate: await dayFrom(db, 2) }, request);
    assert.equal(edited.version, 5);
    assert.deepEqual(await update(db, home, occurrence, 4, '화분 물주기 (베란다)', [guest, member], { priority: 'HIGH', dueDate: await dayFrom(db, 2) }, request), edited);
    const task = await get(db, home, occurrence);
    assert.deepEqual([task.title, task.priority, task.assignees, task.status], ['화분 물주기 (베란다)', 'HIGH', [member, guest].sort(), 'IN_PROGRESS']);
    await assert.rejects(update(db, home, occurrence, 5, '담당 없음', []), code('22023', 'ASSIGNEE_REQUIRED'));
    await assert.rejects(remove(db, home, occurrence, 4), code('PT409', 'TASK_CHANGED'));
    const history = await events(db, home, occurrence);
    assert.deepEqual(history.map((row) => row.kind), ['UPDATED', 'REOPENED', 'COMPLETED', 'STARTED', 'CREATED']);
    assert.deepEqual(history[0].detail, {
      fields: ['title', 'priority', 'due', 'assignees'], assignees_added: [guest], assignees_removed: [owner],
    });
    assert.deepEqual(history.slice(1, 4).map((row) => [row.actor_id, row.detail.from, row.detail.to]),
      [[member, 'DONE', 'IN_PROGRESS'], [owner, 'IN_PROGRESS', 'DONE'], [member, 'READY', 'IN_PROGRESS']]);

    const deleted = await remove(db, home, occurrence, 5);
    assert.deepEqual(deleted, { household_id: home, occurrence_id: occurrence, deleted: true });
    await assert.rejects(get(db, home, occurrence), code('PT404'));
    await assert.rejects(status(db, home, occurrence, 'COMPLETE'), code('PT404'));
    assert.deepEqual(titles(await list(db, home)), ['우편함 확인']);
  });
});

test('TSK-001 views, periods, statuses, overdue, search and paging in due order', async (t) => {
  const { db, home } = await family(t);
  const ids = await asUser(db, owner, async () => {
    const make = async (title, assignees, offset, extra = {}) =>
      (await create(db, home, title, assignees, { dueDate: offset === null ? null : await dayFrom(db, offset), ...extra })).occurrence_id;
    const result = {
      late: await make('어제 마감', [owner], -1),
      lateDone: await make('어제 끝냄', [owner, member], -1, { dueTime: '12:00' }),
      today: await make('오늘 장보기', [owner, member], 0, { description: '우유와 계란' }),
      todayEarly: await make('오늘 새벽 일', [member], 0, { dueTime: '00:00' }),
      todayLate: await make('오늘 밤 일', [owner], 0, { dueTime: '23:59:59' }),
      soon: await make('사흘 뒤 청소', [member], 3),
      later: await make('열흘 뒤 점검', [owner], 10),
      someday: await make('언젠가 정리', [owner, member], null),
    };
    await status(db, home, result.lateDone, 'COMPLETE');
    await status(db, home, result.soon, 'START');
    return result;
  });
  await asUser(db, member, async () => {
    const all = await list(db, home);
    // Same day: timed work first, then work without a time.
    assert.deepEqual(titles(all), ['어제 끝냄', '어제 마감', '오늘 새벽 일', '오늘 밤 일', '오늘 장보기', '사흘 뒤 청소', '열흘 뒤 점검', '언젠가 정리']);
    assert.ok(all.every((row) => row.total_count === 8));
    const overdue = Object.fromEntries(all.map((row) => [row.title, row.overdue]));
    assert.deepEqual(overdue, {
      '어제 마감': true, '어제 끝냄': false, '오늘 장보기': false, '오늘 새벽 일': true, '오늘 밤 일': false,
      '사흘 뒤 청소': false, '열흘 뒤 점검': false, '언젠가 정리': false,
    }, 'OVERDUE is a flag for unfinished work past its date or time, never a stored status');
    assert.deepEqual(titles(await list(db, home, { period: 'TODAY' })), ['어제 마감', '오늘 새벽 일', '오늘 밤 일', '오늘 장보기']);
    assert.deepEqual(titles(await list(db, home, { period: 'WEEK' })), ['어제 마감', '오늘 새벽 일', '오늘 밤 일', '오늘 장보기', '사흘 뒤 청소']);
    assert.deepEqual(titles(await list(db, home, { status: 'OVERDUE' })), ['어제 마감', '오늘 새벽 일']);
    assert.deepEqual(titles(await list(db, home, { status: 'DONE' })), ['어제 끝냄']);
    assert.deepEqual(titles(await list(db, home, { status: 'IN_PROGRESS' })), ['사흘 뒤 청소']);
    assert.deepEqual(titles(await list(db, home, { status: 'READY', period: 'TODAY' })), ['어제 마감', '오늘 새벽 일', '오늘 밤 일', '오늘 장보기']);
    assert.deepEqual(titles(await list(db, home, { view: 'MY' })), ['어제 끝냄', '오늘 새벽 일', '오늘 장보기', '사흘 뒤 청소', '언젠가 정리']);
    assert.deepEqual(titles(await list(db, home, { view: 'SHARED' })), ['어제 끝냄', '오늘 장보기', '언젠가 정리']);
    assert.deepEqual(titles(await list(db, home, { assignee: owner, period: 'WEEK' })), ['어제 마감', '오늘 밤 일', '오늘 장보기']);
    assert.deepEqual(titles(await list(db, home, { query: ' 계란 ' })), ['오늘 장보기']);

    const first = await list(db, home, { limit: 3 });
    const last = first.at(-1);
    const next = await list(db, home, { limit: 3, after: { date: last.due_date ?? 'infinity', time: last.due_time ?? '24:00', id: last.occurrence_id } });
    assert.deepEqual(titles(first), ['어제 끝냄', '어제 마감', '오늘 새벽 일']);
    assert.deepEqual(titles(next), ['오늘 밤 일', '오늘 장보기', '사흘 뒤 청소']);
    const tail = await list(db, home, { limit: 3, after: { date: '2999-01-01', time: '24:00', id: ids.later } });
    assert.deepEqual(titles(tail), ['언젠가 정리']);
    for (const bad of [{ view: 'MINE' }, { period: 'MONTH' }, { status: 'LATE' }, { limit: 51 }, { query: '가'.repeat(101) }]) {
      await assert.rejects(list(db, home, bad), code('22023', 'VALIDATION_ERROR'));
    }
    await assert.rejects(db.query('select * from public.list_tasks($1, $2, $3, $4, null, null, $5, null, $6, 50)',
      [home, 'ALL', 'ALL', 'ALL', await dayFrom(db, 0), ids.today]), code('22023', 'VALIDATION_ERROR'));
  });
});

test('a removed member leaves every open task at once; completed history keeps them', async (t) => {
  const { db, home } = await family(t);
  const { open, done, mine } = await asUser(db, owner, async () => {
    const result = {
      open: (await create(db, home, '빨래 개기', [member, guest])).occurrence_id,
      done: (await create(db, home, '설거지', [member])).occurrence_id,
      mine: (await create(db, home, '혼자 할 일', [member])).occurrence_id,
    };
    await status(db, home, result.done, 'COMPLETE');
    return result;
  });
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  await asUser(db, owner, async () => {
    assert.deepEqual((await get(db, home, open)).assignees, [guest]);
    assert.deepEqual((await get(db, home, done)).assignees, [member]);
    const orphan = await get(db, home, mine);
    assert.deepEqual([orphan.assignees, orphan.version], [[], 2], 'left without anyone: shown as needing a new assignee');
    const [latest] = await events(db, home, mine);
    assert.deepEqual([latest.kind, latest.actor_id, latest.detail], ['UNASSIGNED', owner, { user_id: member, reason: 'MEMBER_REMOVED' }]);
    // Editing such a task needs an active assignee again.
    await assert.rejects(update(db, home, mine, 2, '혼자 할 일', [member]), code('22023', 'ASSIGNEE_NOT_MEMBER'));
    assert.equal((await update(db, home, mine, 2, '혼자 할 일', [owner])).version, 3);
  });
});

test('a failed receipt write rolls back task creation, edits and status changes', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: occurrence } = await asUser(db, owner, () => create(db, home, '롤백', [owner]));
  await db.exec(`create function public.test_fail_task_receipt() returns trigger language plpgsql as $$
    begin if new.command like '%task%' then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_task_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_task_receipt();`);
  await asUser(db, owner, async () => {
    await assert.rejects(create(db, home, '새 할 일', [owner, member]), code('P0001'));
    await assert.rejects(update(db, home, occurrence, 1, '바뀐 이름', [member]), code('P0001'));
    await assert.rejects(status(db, home, occurrence, 'COMPLETE'), code('P0001'));
    await assert.rejects(remove(db, home, occurrence, 1), code('P0001'));
    const task = await get(db, home, occurrence);
    assert.deepEqual([task.title, task.status, task.version, task.assignees], ['롤백', 'READY', 1, [owner]]);
    assert.deepEqual((await events(db, home, occurrence)).map((row) => row.kind), ['CREATED']);
  });
  assert.equal((await db.query('select count(*)::int as n from public.tasks')).rows[0].n, 1);
});

test('one visibility hook hides a task from every read and every command (the seam S13 narrows)', async (t) => {
  const { db, home } = await family(t);
  const [open, hidden] = await asUser(db, owner, async () => [
    await create(db, home, '공개', [owner, member]),
    await create(db, home, '비공개', [owner, member]),
  ]);
  // Stand-in for a later sensitive source: only task_visible changes, nothing else.
  await db.exec(`create or replace function zipmori_private.task_visible(household uuid, task uuid) returns boolean
    language sql stable security definer set search_path = '' as $$
      select zipmori_private.household_role(household) is not null
        and exists (select 1 from public.tasks t where t.household_id = household and t.id = task
          and t.deleted_at is null and t.title <> '비공개');
    $$;`);
  await asUser(db, member, async () => {
    assert.deepEqual(titles(await list(db, home)), ['공개']);
    await assert.rejects(get(db, home, hidden.occurrence_id), code('PT404', 'NOT_FOUND'));
    await assert.rejects(events(db, home, hidden.occurrence_id), code('PT404', 'NOT_FOUND'));
    assert.equal((await db.query('select count(*)::int as n from public.task_assignees where occurrence_id = $1', [hidden.occurrence_id])).rows[0].n, 0);
    await assert.rejects(status(db, home, hidden.occurrence_id, 'COMPLETE'), code('PT404', 'NOT_FOUND'));
    await assert.rejects(update(db, home, hidden.occurrence_id, 1, '바꿈', [member]), code('PT404', 'NOT_FOUND'));
    await assert.rejects(remove(db, home, hidden.occurrence_id, 1), code('PT404', 'NOT_FOUND'));
    assert.equal((await status(db, home, open.occurrence_id, 'COMPLETE')).status, 'DONE');
  });
  const stored = (await db.query('select status, version from public.task_occurrences where id = $1', [hidden.occurrence_id])).rows[0];
  assert.deepEqual(stored, { status: 'READY', version: 1 }, 'the hidden task is untouched');
});

test('a linked item is named while it lives; once deleted the task keeps working without it', async (t) => {
  const { db, home } = await family(t);
  await asUser(db, owner, async () => {
    const place = (await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), home, '거실', 'ROOM'])).location_id;
    const item = (await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
      [randomUUID(), home, place, '공기청정기', 'APPLIANCE', []])).item_id;
    const { occurrence_id: occurrence } = await create(db, home, '필터 교체', [owner], { item });
    assert.deepEqual([(await get(db, home, occurrence)).item_id, (await get(db, home, occurrence)).item_name], [item, '공기청정기']);

    await rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), home, item, 1]);
    const orphaned = await get(db, home, occurrence);
    assert.deepEqual([orphaned.item_id, orphaned.item_name], [item, null], 'the link stays as history but no deleted name is shown');
    await assert.rejects(update(db, home, occurrence, 1, '필터 교체', [owner], { item }), code('PT404', 'ITEM_NOT_FOUND'));
    assert.equal((await update(db, home, occurrence, 1, '필터 교체', [owner, member])).version, 2);
    assert.equal((await get(db, home, occurrence)).item_id, null);
    assert.equal((await status(db, home, occurrence, 'COMPLETE')).status, 'DONE');
  });
});
