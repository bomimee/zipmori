-- S24-J-B: a photo of a receipt says what was bought (user decision 2026-12-30: "1번으로 일단 진행할게", the Claude API
-- behind the `receipt-reader` Edge Function). Every photo read costs the operator money, so one account reads up to 10
-- a day and everyone together up to 100. All that is kept is which account read a photo on which day: not the photo,
-- not what was on it. The rows of a day go when the first photo of a later day is read, and with the account.

create table zipmori_private.receipt_reads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  read_on date not null
);
create index receipt_reads_user on zipmori_private.receipt_reads (user_id);
alter table zipmori_private.receipt_reads enable row level security;
revoke all on zipmori_private.receipt_reads from public, anon, authenticated, service_role;

-- Asked by the function, as the person, before a photo leaves for the API: a member of the household who said they are
-- 14 or over (a child's photos are not sent to the API), within both limits. The day is Korea's. The answer's `read_id` is
-- what the function gives back when the API could not be reached.
create function public.begin_receipt_read(p_household_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  today date := (now() at time zone 'Asia/Seoul')::date;
  kept uuid;
begin
  if me is null then raise exception using errcode = '28000', message = 'UNAUTHENTICATED'; end if;
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  if (select p.age_group from public.profiles p where p.user_id = me) is distinct from 'AT_LEAST_14' then
    raise exception using errcode = 'PT403', message = 'RECEIPT_AGE';
  end if;
  -- One after another, so that photos sent at the same moment cannot share the last place.
  perform pg_advisory_xact_lock(hashtextextended('receipt_reads', 0));
  delete from zipmori_private.receipt_reads r where r.read_on < today;
  if (select count(*) from zipmori_private.receipt_reads r where r.user_id = me) >= 10 then
    raise exception using errcode = 'PT429', message = 'RECEIPT_LIMIT';
  end if;
  if (select count(*) from zipmori_private.receipt_reads) >= 100 then
    raise exception using errcode = 'PT429', message = 'RECEIPT_BUSY';
  end if;
  insert into zipmori_private.receipt_reads (user_id, read_on) values (me, today) returning id into kept;
  return jsonb_build_object('read_id', kept);
end;
$$;

-- A photo that was not read after all does not count. Only the function may say so.
create function public.release_receipt_read(p_read_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from zipmori_private.receipt_reads r where r.id = p_read_id;
  return found;
end;
$$;

revoke all on function public.begin_receipt_read(uuid), public.release_receipt_read(uuid) from public, anon, authenticated, service_role;
grant execute on function public.begin_receipt_read(uuid) to authenticated;
grant execute on function public.release_receipt_read(uuid) to service_role;
