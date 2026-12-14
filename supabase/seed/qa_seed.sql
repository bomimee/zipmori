-- 집모리 QA 합성 데이터 (S19-C). 실제 가족 데이터가 아니며 운영 프로젝트에는 넣지 않는다.
-- 절차·확인·정리는 docs/QA_SEED.md. 마이그레이션 20261211001500까지 적용된 DB에서, 가족 공간이 없는
-- 새 테스트 계정 세 개로만 실행한다. 같은 세션에서 먼저 계정 ID를 정한다.
--   select set_config('zipmori_seed.owner', '<관리자 계정 UUID>', false),
--          set_config('zipmori_seed.member', '<구성원 계정 UUID>', false),
--          set_config('zipmori_seed.guest', '<손님 계정 UUID>', false);
-- 모든 데이터는 앱이 부르는 공개 명령을 그 계정(authenticated, JWT subject)으로 불러 만든다. 권한·검증·
-- 활동 기록·알림 예약 규칙이 실제 사용과 같게 적용된다. 한 문장(DO 블록)이라 하나라도 실패하면 아무것도
-- 남지 않는다. 날짜는 실행한 날(가구 시간대 Asia/Seoul)을 기준으로 정한다.
do $seed$
declare
  owner_id uuid := nullif(current_setting('zipmori_seed.owner', true), '')::uuid;
  member_id uuid := nullif(current_setting('zipmori_seed.member', true), '')::uuid;
  guest_id uuid := nullif(current_setting('zipmori_seed.guest', true), '')::uuid;
  today date := (now() at time zone 'Asia/Seoul')::date;
  next_monday date;
  token text;
  home uuid;
  living uuid; utility uuid; tv_stand uuid; box uuid;
  purifier uuid; water uuid;
  cleaning uuid; recycling uuid; bulb uuid; first_step uuid;
  insurance uuid;
begin
  if owner_id is null or member_id is null or guest_id is null then
    raise exception 'SEED_ACCOUNTS_REQUIRED' using hint = 'zipmori_seed.owner·member·guest를 먼저 정한다.';
  end if;
  if owner_id = member_id or owner_id = guest_id or member_id = guest_id then
    raise exception 'SEED_ACCOUNTS_NOT_DISTINCT';
  end if;
  if (select count(*) from auth.users u where u.id in (owner_id, member_id, guest_id)) <> 3 then
    raise exception 'SEED_ACCOUNTS_NOT_FOUND';
  end if;
  -- Only fresh test accounts: never adds rows to anyone's existing family space.
  if exists (
    select 1 from public.household_memberships m join public.households h on h.id = m.household_id
    where m.user_id in (owner_id, member_id, guest_id) and m.removed_at is null and h.deleted_at is null
  ) then
    raise exception 'SEED_ACCOUNTS_NOT_FRESH' using hint = '가족 공간이 없는 새 테스트 계정만 쓴다(정리는 qa_seed_cleanup.sql).';
  end if;
  next_monday := today + (8 - extract(isodow from today)::integer);

  set local role authenticated;

  -- COM-002·FAM-002: the owner creates the family space and invites two accounts (real invite tokens).
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.update_my_profile('QA 관리자');
  home := (public.create_household(gen_random_uuid(), 'QA 테스트 가족')->>'household_id')::uuid;
  token := md5(random()::text) || md5(random()::text);
  perform public.issue_household_invite(gen_random_uuid(), home, token);
  perform set_config('request.jwt.claim.sub', member_id::text, true);
  perform public.join_household(gen_random_uuid(), token);
  perform public.update_my_profile('QA 구성원');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  token := md5(random()::text) || md5(random()::text);
  perform public.issue_household_invite(gen_random_uuid(), home, token);
  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  perform public.join_household(gen_random_uuid(), token);
  perform public.update_my_profile('QA 손님');

  -- LOC-001~003: rooms, furniture and a box (TC-005·007 move the box elsewhere by hand).
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  living := (public.create_location(gen_random_uuid(), home, null, '거실', 'ROOM', null)->>'location_id')::uuid;
  perform public.create_location(gen_random_uuid(), home, null, '안방', 'ROOM', null);
  utility := (public.create_location(gen_random_uuid(), home, null, '다용도실', 'ROOM', null)->>'location_id')::uuid;
  tv_stand := (public.create_location(gen_random_uuid(), home, living, 'TV장', 'FURNITURE', null)->>'location_id')::uuid;
  box := (public.create_location(gen_random_uuid(), home, utility, '이사 상자 1', 'BOX', null)->>'location_id')::uuid;

  -- ITM-001~004: items in rooms and ten in the box (TC-003·006).
  purifier := (public.create_item(gen_random_uuid(), home, living, '공기청정기', 'APPLIANCE', 1, null, null, null, null,
    array['필터'])->>'item_id')::uuid;
  water := (public.create_item(gen_random_uuid(), home, utility, '정수기', 'KITCHEN', 1, null, null, null, null, null)->>'item_id')::uuid;
  perform public.create_item(gen_random_uuid(), home, tv_stand, '리모컨', 'APPLIANCE', 2, null, null, null, null, null);
  perform set_config('request.jwt.claim.sub', member_id::text, true);
  perform public.create_items_in_box(gen_random_uuid(), home, box,
    array['전기포트', '머그컵', '수건', '건전지', '멀티탭', '보조배터리', '우산', '손전등', '줄자', '테이프'], 'LIVING');

  -- CNS-001~003: one replacement due in 5 days (assigned to the member), one 2 days late.
  perform public.create_consumable(gen_random_uuid(), home, purifier, '공기청정기 필터', today - 85, 3, 'MONTH', today + 5,
    member_id, array[3, 0], null, null, null);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.create_consumable(gen_random_uuid(), home, water, '정수기 필터', today - 184, 6, 'MONTH', today - 2,
    null, array[7], null, null, null);

  -- TSK-001~005: shared (TC-011), weekly repeat on Mondays (TC-013), steps (TC-012), overdue and done tasks.
  perform public.create_task(gen_random_uuid(), home, '거실 정리', null, 'NORMAL', today, null, array[owner_id, member_id], null, true);
  cleaning := (public.create_task(gen_random_uuid(), home, '대청소', null, 'HIGH', today + 2, null, array[owner_id], null, true)
    ->>'occurrence_id')::uuid;
  first_step := (public.add_task_step(gen_random_uuid(), home, cleaning, '창문 닦기', null, owner_id)->>'step_id')::uuid;
  perform public.add_task_step(gen_random_uuid(), home, cleaning, '바닥 청소', null, member_id);
  perform public.add_task_step(gen_random_uuid(), home, cleaning, '화장실 청소', null, null);
  perform public.change_task_step(gen_random_uuid(), home, first_step, 'COMPLETE');
  bulb := (public.create_task(gen_random_uuid(), home, '전구 교체', null, 'LOW', today - 3, null, array[owner_id], null, false)
    ->>'occurrence_id')::uuid;
  perform public.change_task_status(gen_random_uuid(), home, bulb, 'COMPLETE');
  -- ITM003_LinkedTasks (S19-D): a task linked to the purifier, with no due date so the home counts stay the same.
  perform public.create_task(gen_random_uuid(), home, '공기청정기 필터 청소', null, 'NORMAL', null, null, array[member_id], purifier, true);
  perform set_config('request.jwt.claim.sub', member_id::text, true);
  recycling := (public.create_task(gen_random_uuid(), home, '분리수거', null, 'NORMAL', next_monday, '20:00', array[member_id], null, true)
    ->>'occurrence_id')::uuid;
  perform public.set_task_repeat(gen_random_uuid(), home, recycling, 1, 'WEEKLY', 1, array[1], null, null, 0);
  perform public.create_task(gen_random_uuid(), home, '분리수거 봉투 사기', null, 'NORMAL', today - 1, null, array[guest_id], null, true);

  -- EXP-001~003: shared, selected-members-only, private (P-05) and already expired (TC-015) deadlines.
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  insurance := (public.create_deadline(gen_random_uuid(), home, 'INSURANCE', '자동차 보험', today + 20, null, owner_id, 1, 'YEAR',
    array[30, 7, 0], null, 'HOUSEHOLD', null)->>'deadline_id')::uuid;
  perform public.create_deadline_task(gen_random_uuid(), home, insurance, '보험 갱신 견적 비교', null, 'NORMAL', today + 10, null,
    array[owner_id], true);
  perform public.create_deadline(gen_random_uuid(), home, 'CONTRACT', '전월세 계약', today + 200, null, owner_id, 2, 'YEAR',
    array[30, 7, 0], null, 'SELECTED', array[member_id]);
  perform public.create_deadline(gen_random_uuid(), home, 'DOCUMENT', '운전면허 적성검사', today - 3, owner_id, owner_id, null, null,
    array[0], null, 'HOUSEHOLD', null);
  perform set_config('request.jwt.claim.sub', member_id::text, true);
  perform public.create_deadline(gen_random_uuid(), home, 'DOCUMENT', '여권', today + 40, member_id, member_id, 10, 'YEAR',
    array[30], null, 'PRIVATE', null);

  raise notice 'QA seed household %', home;
end
$seed$;
