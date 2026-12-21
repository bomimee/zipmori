-- S18-L-C: an account that said it is under 14 and still has no guardian's consent 7 days after that answer is
-- deleted (user decision 2026-12-21; the 7 days are a temporary assumption). Nothing new runs for it: the daily
-- account-purge asks due_account_deletions first, which now hands such accounts to the withdrawal purge (S18-D) by
-- writing their deletion row, due at once. They are then deleted in the same run, with the same steps, files and log
-- (S18-E) as a finished withdrawal, and there is no restore. A consent that arrives before that run keeps the account.

-- How long a child waits for a guardian's consent, in one place (the age answer shows the deadline it gives).
create function zipmori_private.guardian_consent_wait() returns interval
language sql immutable set search_path = '' as $$
  select interval '7 days';
$$;

-- The accounts waiting for a guardian, by when they answered.
create index profiles_waiting_for_guardian on public.profiles (age_group_set_at)
  where age_group = 'UNDER_14' and guardian_consented_at is null;

-- The answer, now with the deadline while a child waits for a guardian (null otherwise).
create or replace function zipmori_private.age_answer(account uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('age_group', p.age_group, 'guardian_consented_at', p.guardian_consented_at,
    'delete_after', case when p.age_group = 'UNDER_14' and p.guardian_consented_at is null
      then p.age_group_set_at + zipmori_private.guardian_consent_wait() end)
  from public.profiles p where p.user_id = account;
$$;

create or replace function public.get_my_age_group() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  return coalesce(zipmori_private.age_answer(auth.uid()),
    jsonb_build_object('age_group', null, 'guardian_consented_at', null, 'delete_after', null));
end;
$$;

-- The children whose wait is over go to the purge: a deletion row due now, requested at the deadline, or, for one
-- already waiting out a withdrawal, that row due now. Each account is taken like a withdrawal step and checked again
-- under the lock of its profile row, which using a 아이 초대 also takes before it records a consent. So a consent
-- either lands first and keeps the account, or comes after the account is due and deleted. Returns how many it handed.
create function zipmori_private.schedule_unconsented_deletions() returns integer
language plpgsql set search_path = '' as $$
declare
  candidate record;
  deadline timestamptz;
  pending zipmori_private.account_deletions%rowtype;
  handed integer := 0;
begin
  for candidate in
    select p.user_id from public.profiles p
    where p.age_group = 'UNDER_14' and p.guardian_consented_at is null
      and p.age_group_set_at + zipmori_private.guardian_consent_wait() < now()
      and not exists (select 1 from zipmori_private.account_deletions d
        where d.user_id = p.user_id and (d.purged_at is not null or d.purge_after <= now()))
    order by p.user_id
  loop
    perform zipmori_private.lock_account_deletion(candidate.user_id);
    select p.age_group_set_at + zipmori_private.guardian_consent_wait() into deadline
      from public.profiles p
      where p.user_id = candidate.user_id and p.age_group = 'UNDER_14' and p.guardian_consented_at is null
      for update;
    continue when not found or deadline >= now();
    select * into pending from zipmori_private.account_deletions d where d.user_id = candidate.user_id for update;
    if not found then
      insert into zipmori_private.account_deletions (user_id, requested_at, purge_after)
        values (candidate.user_id, deadline, now());
      handed := handed + 1;
    elsif pending.purged_at is null and pending.purge_after > now() and pending.requested_at < now() then
      update zipmori_private.account_deletions d set purge_after = now() where d.user_id = candidate.user_id;
      handed := handed + 1;
    end if;
  end loop;
  return handed;
end;
$$;

-- account-purge (service_role): the accounts due, oldest first, including any left half done. The children whose
-- wait for a guardian is over are handed over first, so they are due in this same run.
create or replace function public.due_account_deletions(max_rows integer) returns table (user_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  perform zipmori_private.schedule_unconsented_deletions();
  return query
    select d.user_id from zipmori_private.account_deletions d
    where d.purge_after <= now()
    order by d.purge_after, d.user_id
    limit greatest(1, least(coalesce(max_rows, 20), 100));
end;
$$;

revoke all on function zipmori_private.guardian_consent_wait(), zipmori_private.schedule_unconsented_deletions()
  from public, anon, authenticated, service_role;
