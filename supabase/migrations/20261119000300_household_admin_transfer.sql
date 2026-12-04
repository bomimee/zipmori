-- S05-C: transfer the acting administrator's role without an administrator gap.
alter table public.household_activity drop constraint household_activity_kind_check;
alter table public.household_activity add constraint household_activity_kind_check
  check (kind in ('HOUSEHOLD_CREATED', 'MEMBER_JOINED', 'ADMIN_TRANSFERRED'));

create function public.transfer_household_admin(
  p_request_id uuid, p_household_id uuid, p_user_id uuid, p_expected_version integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_version integer;
begin
  if p_household_id is null or p_user_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(p_household_id::text || ':' || p_user_id::text || ':' || p_expected_version::text, 'sha256');

  -- Share the lock order with invitation, removal and other household commands.
  select version into current_version from public.households
    where id = p_household_id and deleted_at is null for update;
  if not found then raise exception using errcode = '42501', message = 'FORBIDDEN'; end if;

  -- A successful transfer demotes the actor. Its retry must return the receipt,
  -- even after another transfer, without modifying roles again.
  response := zipmori_private.replay(actor, 'transfer_household_admin', p_request_id, payload);
  if response is not null then return response; end if;
  if zipmori_private.household_role(p_household_id) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if p_user_id = actor then
    raise exception using errcode = '22023', message = 'CANNOT_TRANSFER_TO_SELF';
  end if;
  if current_version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'HOUSEHOLD_CHANGED';
  end if;
  perform 1 from public.household_memberships
    where household_id = p_household_id and user_id = p_user_id and role = 'MEMBER' and removed_at is null;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;

  update public.household_memberships set role = 'ADMIN'
    where household_id = p_household_id and user_id = p_user_id;
  update public.household_memberships set role = 'MEMBER'
    where household_id = p_household_id and user_id = actor;
  update public.households set version = version + 1 where id = p_household_id;
  update zipmori_private.household_invites set revoked_at = now()
    where household_id = p_household_id and issued_by = actor and revoked_at is null and consumed_at is null;
  perform zipmori_private.record_activity(p_household_id, actor, 'ADMIN_TRANSFERRED');
  response := jsonb_build_object('household_id', p_household_id, 'previous_admin_id', actor,
    'admin_id', p_user_id, 'version', current_version + 1);
  insert into zipmori_private.commands values (actor, 'transfer_household_admin', p_request_id, payload, response);
  return response;
end;
$$;

revoke all on function public.transfer_household_admin(uuid, uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.transfer_household_admin(uuid, uuid, uuid, integer) to authenticated;
