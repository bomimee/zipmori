-- 집모리 QA 합성 데이터 확인 (S19-C). qa_seed.sql을 넣은 날, zipmori_seed.owner·member·guest를 정한 같은
-- 세션에서 실행한다(절차 docs/QA_SEED.md). 데이터를 바꾸지 않는다. 각 계정(authenticated, JWT subject)으로 앱과
-- 같은 조회 명령을 불러 공개 범위·상태·건수가 기대와 같은지 보고, 마지막 결과의 모든 행이 ok = true여야 한다.
-- 홈 건수·상태는 날짜에 따라 바뀌므로 seed와 같은 날(가구 시간대) 확인한다.
create temp table if not exists zipmori_seed_check (
  position integer primary key, name text not null, ok boolean not null, detail text not null
);
truncate zipmori_seed_check;

do $check$
declare
  owner_id uuid := nullif(current_setting('zipmori_seed.owner', true), '')::uuid;
  member_id uuid := nullif(current_setting('zipmori_seed.member', true), '')::uuid;
  guest_id uuid := nullif(current_setting('zipmori_seed.guest', true), '')::uuid;
  home uuid;
  roles text; names text; box_items integer; shared integer; steps text; rule text;
  guest_items integer; owner_rooms text; owner_consumables text; owner_tasks text;
  owner_deadlines text; member_deadlines text; guest_deadlines text; license text;
  owner_passport integer; member_passport integer; guest_passport integer; guest_contract integer;
  member_home text; guest_item_tasks text;
begin
  if owner_id is null or member_id is null or guest_id is null then
    raise exception 'SEED_ACCOUNTS_REQUIRED' using hint = 'zipmori_seed.owner·member·guest를 먼저 정한다.';
  end if;
  select h.id into home from public.households h join public.household_memberships m on m.household_id = h.id
    where m.user_id = owner_id and m.role = 'ADMIN' and m.removed_at is null and h.deleted_at is null and h.name = 'QA 테스트 가족';
  if home is null then
    raise exception 'SEED_HOUSEHOLD_NOT_FOUND';
  end if;

  -- Stored facts (read as the running admin role).
  select string_agg(case m.user_id when owner_id then 'owner' when member_id then 'member' when guest_id then 'guest' else 'other' end
      || ':' || m.role, ',' order by m.joined_at) into roles
    from public.household_memberships m where m.household_id = home and m.removed_at is null;
  select string_agg(p.display_name, ',' order by p.display_name collate "C") into names
    from public.profiles p where p.user_id in (owner_id, member_id, guest_id);
  select count(*)::integer into shared from public.task_assignees a join public.task_occurrences o on o.id = a.occurrence_id
    join public.tasks t on t.id = o.task_id where t.household_id = home and t.title = '거실 정리' and t.deleted_at is null;
  select count(*)::text || ' steps, ' || count(s.completed_at)::text || ' done' into steps
    from public.task_steps s join public.task_occurrences o on o.id = s.occurrence_id join public.tasks t on t.id = o.task_id
    where t.household_id = home and t.title = '대청소' and s.deleted_at is null;
  select r.frequency || ' ' || array_to_string(r.weekdays, ',') into rule
    from public.task_rules r join public.tasks t on t.id = r.task_id
    where t.household_id = home and t.title = '분리수거' and r.cutoff is null;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  select string_agg(l.name, ',' order by l.name collate "C") into owner_rooms from public.list_locations(home) l;
  select count(*)::integer into box_items from public.list_items(home, null, null,
    (select l.id from public.list_locations(home, (select x.id from public.list_locations(home) x where x.name = '다용도실')) l where l.name = '이사 상자 1'),
    true, 'NAME', null, null, null, 50);
  select string_agg(c.name || ':' || c.status, ',' order by c.name collate "C") into owner_consumables from public.list_consumables(home) c;
  select string_agg(t.title || ':' || t.status, ',' order by t.title collate "C") into owner_tasks from public.list_tasks(home) t;
  select string_agg(d.title, ',' order by d.title collate "C") into owner_deadlines from public.list_deadlines(home) d;
  select d.status into license from public.list_deadlines(home) d where d.title = '운전면허 적성검사';
  select count(*)::integer into owner_passport from public.search_household(home, '여권');

  perform set_config('request.jwt.claim.sub', member_id::text, true);
  select string_agg(d.title, ',' order by d.title collate "C") into member_deadlines from public.list_deadlines(home) d;
  select count(*)::integer into member_passport from public.search_household(home, '여권');
  select s.today_task_count || '/' || s.overdue_task_count || '/' || s.replace_count || '/' || s.expiry_count into member_home
    from public.get_home_summary(home) s;

  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  select count(*)::integer into guest_items from public.list_items(home, null, null, null, true, 'NAME', null, null, null, 50);
  select string_agg(d.title, ',' order by d.title collate "C") into guest_deadlines from public.list_deadlines(home) d;
  select count(*)::integer into guest_passport from public.search_household(home, '여권');
  select count(*)::integer into guest_contract from public.search_household(home, '전월세');
  select string_agg(t.title || ':' || t.status, ',' order by t.title collate "C") into guest_item_tasks
    from public.list_item_tasks(home, (select i.id from public.items i where i.household_id = home and i.name = '공기청정기')) t;
  reset role;

  insert into zipmori_seed_check values
    (1, 'members (FAM-001·002)', roles = 'owner:ADMIN,member:MEMBER,guest:MEMBER' and names = 'QA 관리자,QA 구성원,QA 손님',
      coalesce(roles, '-') || ' / ' || coalesce(names, '-')),
    (2, 'rooms (LOC-001)', owner_rooms = '거실,다용도실,안방', coalesce(owner_rooms, '-')),
    (3, 'box of ten (ITM-004, TC-006)', box_items = 10, coalesce(box_items, 0)::text),
    (4, 'items seen by guest (ITM-001)', guest_items = 13, coalesce(guest_items, 0)::text),
    (5, 'consumables due and late (CNS-001)', owner_consumables = '공기청정기 필터:DUE_SOON,정수기 필터:OVERDUE', coalesce(owner_consumables, '-')),
    (6, 'tasks (TSK-001)', owner_tasks = '거실 정리:READY,공기청정기 필터 청소:READY,대청소:IN_PROGRESS,보험 갱신 견적 비교:READY,분리수거:READY,분리수거 봉투 사기:READY,전구 교체:DONE',
      coalesce(owner_tasks, '-')),
    (7, 'two assignees (TC-011)', shared = 2, shared::text),
    (8, 'steps and progress (TC-012)', steps = '3 steps, 1 done', coalesce(steps, '-')),
    (9, 'weekly on Monday (TC-013)', rule = 'WEEKLY 1', coalesce(rule, '-')),
    (10, 'deadlines seen by owner (P-05)', owner_deadlines = '운전면허 적성검사,자동차 보험,전월세 계약', coalesce(owner_deadlines, '-')),
    (11, 'deadlines seen by member (P-05)', member_deadlines = '여권,운전면허 적성검사,자동차 보험,전월세 계약', coalesce(member_deadlines, '-')),
    (12, 'deadlines seen by guest (P-05)', guest_deadlines = '운전면허 적성검사,자동차 보험', coalesce(guest_deadlines, '-')),
    (13, 'past date saved as expired (TC-015)', license = 'EXPIRED', coalesce(license, '-')),
    (14, 'private deadline not searchable by others (COM-003)', member_passport = 1 and owner_passport = 0 and guest_passport = 0
      and guest_contract = 0, format('여권 member %s owner %s guest %s, 전월세 guest %s', member_passport, owner_passport, guest_passport, guest_contract)),
    (15, 'home counts today/late/replace/expiry (HOM-001)', member_home = '1/1/2/2', coalesce(member_home, '-')),
    (16, 'tasks linked to an item (ITM-003, QA-02)', coalesce(guest_item_tasks = '공기청정기 필터 청소:READY', false), coalesce(guest_item_tasks, '-'));
end
$check$;

select name, ok, detail from zipmori_seed_check order by position;
