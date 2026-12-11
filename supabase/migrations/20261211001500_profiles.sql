-- S18-A: profiles (SET-001) shared with the people in your households, profile photos, and leaving a household.
-- Account deletion (D-08) is a separate step.

-- SET001_Nickname is 1~30 characters, stored trimmed. The sign-up name (auth metadata) becomes the first one.
alter table public.profiles drop constraint profiles_display_name_check;
update public.profiles p set display_name = nullif(btrim(left(btrim(p.display_name), 30)), '') where p.display_name is not null;
alter table public.profiles
  add constraint profiles_display_name_check
    check (display_name = btrim(display_name) and char_length(display_name) between 1 and 30),
  -- SET001_ProfileImage: one current photo, in the owner's own folder of `profile-photos`.
  add column avatar_path text,
  add column updated_at timestamptz not null default now(),
  add constraint profiles_avatar_path_check check (avatar_path is null or (
    avatar_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]{1,64}[.](jpg|jpeg|png|webp)$'
    and split_part(avatar_path, '/', 1) = user_id::text));
-- Writes go through update_my_profile / set_profile_photo, which validate them.
revoke update on public.profiles from authenticated;

create function zipmori_private.sign_up_name(metadata jsonb) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(left(btrim(metadata ->> 'display_name'), 30)), '');
$$;
create or replace function zipmori_private.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, display_name) values (new.id, zipmori_private.sign_up_name(new.raw_user_meta_data));
  return new;
end;
$$;
update public.profiles p set display_name = zipmori_private.sign_up_name(u.raw_user_meta_data)
  from auth.users u where u.id = p.user_id and p.display_name is null and zipmori_private.sign_up_name(u.raw_user_meta_data) is not null;

-- Whether the caller shares an active household with `other` (or is `other`).
create function zipmori_private.shares_household(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select other = auth.uid() or exists (
    select 1 from public.household_memberships mine
    join public.households h on h.id = mine.household_id and h.deleted_at is null
    join public.household_memberships theirs on theirs.household_id = mine.household_id
      and theirs.user_id = other and theirs.removed_at is null
    where mine.user_id = auth.uid() and mine.removed_at is null);
$$;

-- Profile photos: private, 10MB (SET-001), `<user id>/<name>.<ext>`. Only the owner writes their folder; the
-- people in their households read the current photo only, never older or abandoned files.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']);
create function zipmori_private.profile_photo_owner(object_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]{1,64}[.](jpg|jpeg|png|webp)$'
    then split_part(object_name, '/', 1)::uuid end;
$$;
create function zipmori_private.profile_photo_readable(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select zipmori_private.profile_photo_owner(object_name) = auth.uid() or exists (
    select 1 from public.profiles p
    where p.avatar_path = object_name and p.user_id = zipmori_private.profile_photo_owner(object_name)
      and zipmori_private.shares_household(p.user_id));
$$;
create policy read_profile_photo on storage.objects for select to authenticated
  using (bucket_id = 'profile-photos' and zipmori_private.profile_photo_readable(name));
create policy upload_profile_photo on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos' and zipmori_private.profile_photo_owner(name) = (select auth.uid()));
create policy remove_profile_photo on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos' and zipmori_private.profile_photo_owner(name) = (select auth.uid()));

-- SET-001: the caller's own profile. Email and sign-up date come from the session, not from here.
create function public.get_my_profile()
returns table (display_name text, avatar_path text, created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  return query select p.display_name, p.avatar_path, p.created_at, p.updated_at from public.profiles p where p.user_id = auth.uid();
end;
$$;

-- SET001_BTN_Save: one nickname for every household (MVP policy); the last save wins.
create function public.update_my_profile(p_display_name text)
returns table (display_name text, avatar_path text, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  nickname text := btrim(p_display_name);
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if nickname is null or char_length(nickname) not between 1 and 30 or nickname ~ '[[:cntrl:]]' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  update public.profiles p set display_name = nickname, updated_at = now() where p.user_id = auth.uid();
  return query select * from public.get_my_profile();
end;
$$;

-- SET001_BTN_EditPhoto: after the upload, the new photo (or null to remove it) becomes current. Returns the
-- previous photo's name so the app removes that file.
create function public.set_profile_photo(p_object_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  previous text;
begin
  if me is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if p_object_name is not null then
    if zipmori_private.profile_photo_owner(p_object_name) is distinct from me then
      raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'profile-photos' and o.name = p_object_name) then
      raise exception using errcode = 'PT404', message = 'PHOTO_NOT_UPLOADED';
    end if;
  end if;
  select p.avatar_path into previous from public.profiles p where p.user_id = me for update;
  update public.profiles p set avatar_path = p_object_name, updated_at = now() where p.user_id = me;
  return nullif(previous, p_object_name);
end;
$$;

-- Names and photos of the active members of a household the caller belongs to, in joining order.
create function public.list_member_profiles(p_household_id uuid)
returns table (user_id uuid, display_name text, avatar_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query select m.user_id, p.display_name, p.avatar_path
    from public.household_memberships m join public.profiles p on p.user_id = m.user_id
    where m.household_id = p_household_id and m.removed_at is null
    order by m.joined_at, m.user_id;
end;
$$;

-- Leaving a household (D-08): access and pending pushes end at once, open assignments are released by the existing
-- member-removal triggers, finished history stays. The admin hands over first; the last person closes it.
alter table public.household_activity drop constraint household_activity_kind_check;
alter table public.household_activity add constraint household_activity_kind_check
  check (kind in ('HOUSEHOLD_CREATED', 'MEMBER_JOINED', 'ADMIN_TRANSFERRED', 'MEMBER_LEFT'));
create function public.leave_household(p_request_id uuid, p_household_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea := extensions.digest(coalesce(p_household_id::text, ''), 'sha256');
  response jsonb;
  previous_hash bytea;
  my_role text;
  others integer;
begin
  -- A retry gets the first receipt even though the caller is no longer a member (the shared replay hides
  -- receipts of households you cannot read); it only repeats the ID they sent.
  select c.payload_hash, c.result into previous_hash, response from zipmori_private.commands c
    where (c.actor_id, c.command, c.request_id) = (actor, 'leave_household', p_request_id);
  if found then
    if previous_hash <> payload then raise exception using errcode = 'PT409', message = 'CONFLICT'; end if;
    return response;
  end if;
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  perform 1 from public.households where id = p_household_id and deleted_at is null for update;
  if not found then raise exception using errcode = '42501', message = 'NOT_MEMBER'; end if;
  select m.role into my_role from public.household_memberships m
    where m.household_id = p_household_id and m.user_id = actor and m.removed_at is null;
  if not found or my_role is null then raise exception using errcode = '42501', message = 'NOT_MEMBER'; end if;
  select count(*) into others from public.household_memberships m
    where m.household_id = p_household_id and m.user_id <> actor and m.removed_at is null;
  if my_role = 'ADMIN' and others > 0 then raise exception using errcode = '22023', message = 'TRANSFER_ADMIN_FIRST'; end if;
  update public.household_memberships set removed_at = now()
    where household_id = p_household_id and user_id = actor and removed_at is null;
  perform zipmori_private.record_activity(p_household_id, actor, 'MEMBER_LEFT');
  if others = 0 then
    update public.households set deleted_at = now(), version = version + 1 where id = p_household_id;
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'left', true, 'closed', others = 0);
  insert into zipmori_private.commands values (actor, 'leave_household', p_request_id, payload, response);
  return response;
end;
$$;

revoke all on function zipmori_private.sign_up_name(jsonb), zipmori_private.shares_household(uuid),
  zipmori_private.profile_photo_owner(text), zipmori_private.profile_photo_readable(text) from public, anon;
grant execute on function zipmori_private.profile_photo_owner(text), zipmori_private.profile_photo_readable(text) to authenticated;
revoke all on function public.get_my_profile(), public.update_my_profile(text), public.set_profile_photo(text),
  public.list_member_profiles(uuid), public.leave_household(uuid, uuid) from public, anon, service_role;
grant execute on function public.get_my_profile(), public.update_my_profile(text), public.set_profile_photo(text),
  public.list_member_profiles(uuid), public.leave_household(uuid, uuid) to authenticated;
