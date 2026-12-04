-- S05: administrator-only household management commands.

create function public.rename_household(p_request_id uuid, p_household_id uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  normalized_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  payload bytea;
  response jsonb;
  current_household public.households%rowtype;
begin
  if normalized_name is null or char_length(normalized_name) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(p_household_id::text || ':' || normalized_name, 'sha256');
  response := zipmori_private.replay(actor, 'rename_household', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_household from public.households
    where id = p_household_id and deleted_at is null for update;
  if not found or zipmori_private.household_role(p_household_id) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  update public.households set name = normalized_name, version = version + 1
    where id = p_household_id;
  response := jsonb_build_object('household_id', p_household_id, 'name', normalized_name, 'version', current_household.version + 1);
  insert into zipmori_private.commands values (actor, 'rename_household', p_request_id, payload, response);
  return response;
end;
$$;

create function public.revoke_household_invite(p_request_id uuid, p_household_id uuid, p_invite_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea := extensions.digest(p_household_id::text || ':' || p_invite_id::text, 'sha256');
  response jsonb;
begin
  response := zipmori_private.replay(actor, 'revoke_household_invite', p_request_id, payload);
  if response is not null then return response; end if;
  perform 1 from public.households where id = p_household_id and deleted_at is null for update;
  if not found or zipmori_private.household_role(p_household_id) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  update zipmori_private.household_invites set revoked_at = now()
    where id = p_invite_id and household_id = p_household_id
      and revoked_at is null and consumed_at is null;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  response := jsonb_build_object('household_id', p_household_id, 'invite_id', p_invite_id, 'revoked', true);
  insert into zipmori_private.commands values (actor, 'revoke_household_invite', p_request_id, payload, response);
  return response;
end;
$$;

create function public.remove_household_member(p_request_id uuid, p_household_id uuid, p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea := extensions.digest(p_household_id::text || ':' || p_user_id::text, 'sha256');
  response jsonb;
  target_role text;
begin
  response := zipmori_private.replay(actor, 'remove_household_member', p_request_id, payload);
  if response is not null then return response; end if;
  perform 1 from public.households where id = p_household_id and deleted_at is null for update;
  if not found or zipmori_private.household_role(p_household_id) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if p_user_id = actor then raise exception using errcode = '22023', message = 'CANNOT_REMOVE_SELF'; end if;
  select role into target_role from public.household_memberships
    where household_id = p_household_id and user_id = p_user_id and removed_at is null;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if target_role = 'ADMIN' then raise exception using errcode = '22023', message = 'TRANSFER_ADMIN_FIRST'; end if;
  update public.household_memberships set removed_at = now()
    where household_id = p_household_id and user_id = p_user_id and removed_at is null;
  response := jsonb_build_object('household_id', p_household_id, 'user_id', p_user_id, 'removed', true);
  insert into zipmori_private.commands values (actor, 'remove_household_member', p_request_id, payload, response);
  return response;
end;
$$;

revoke all on function public.rename_household(uuid, uuid, text), public.revoke_household_invite(uuid, uuid, uuid),
  public.remove_household_member(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.rename_household(uuid, uuid, text), public.revoke_household_invite(uuid, uuid, uuid),
  public.remove_household_member(uuid, uuid, uuid) to authenticated;
