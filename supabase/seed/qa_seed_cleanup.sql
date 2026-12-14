-- 집모리 QA 합성 데이터 정리 (S19-C). zipmori_seed.owner·member·guest를 정한 같은 세션에서 실행한다(docs/QA_SEED.md).
-- 앱의 '가족 공간 나가기'(leave_household)를 손님→구성원→관리자 순서로 불러 'QA 테스트 가족'을 닫는다. 마지막
-- 사람이 나가면 가구가 닫히고(D-08 개발 기준), 세 계정은 다시 가족 공간이 없는 상태가 되어 qa_seed.sql을 다시 넣을 수
-- 있다. 행을 물리적으로 지우지는 않는다(계정·데이터 삭제 정책 D-08 결정 전). 다른 가족 공간은 건드리지 않는다.
do $cleanup$
declare
  owner_id uuid := nullif(current_setting('zipmori_seed.owner', true), '')::uuid;
  member_id uuid := nullif(current_setting('zipmori_seed.member', true), '')::uuid;
  guest_id uuid := nullif(current_setting('zipmori_seed.guest', true), '')::uuid;
  home uuid;
  account uuid;
begin
  if owner_id is null or member_id is null or guest_id is null then
    raise exception 'SEED_ACCOUNTS_REQUIRED' using hint = 'zipmori_seed.owner·member·guest를 먼저 정한다.';
  end if;
  select h.id into home from public.households h join public.household_memberships m on m.household_id = h.id
    where m.user_id = owner_id and m.role = 'ADMIN' and m.removed_at is null and h.deleted_at is null and h.name = 'QA 테스트 가족';
  if home is null then
    raise exception 'SEED_HOUSEHOLD_NOT_FOUND';
  end if;

  set local role authenticated;
  foreach account in array array[guest_id, member_id, owner_id] loop
    perform set_config('request.jwt.claim.sub', account::text, true);
    if exists (select 1 from public.list_member_profiles(home) p where p.user_id = account) then
      perform public.leave_household(gen_random_uuid(), home);
    end if;
  end loop;
  raise notice 'QA seed household % closed', home;
end
$cleanup$;
