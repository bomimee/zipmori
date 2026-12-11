-- S07-C: item and location photos (ITM002_Photo, ITM003_Photos, LOC002_Photo, LOC003_Photos).
-- Files live in the private `item-photos` bucket as `{household_id}/{photo_id}.{ext}`. A photo row
-- is reserved before the upload (PENDING) and confirmed after it (READY). Storage policies accept an
-- upload only into the caller's own reservation and serve only live photos. At most 5 photos per
-- item or location, 10 MB each. Files of deleted or abandoned photos are listed for a server-side
-- clean-up job that removes them through the Storage API (see docs/ITEM_DB.md).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-photos', 'item-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']);

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  item_id uuid,
  location_id uuid,
  object_name text not null unique,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  status text not null default 'PENDING' check (status in ('PENDING', 'READY')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  deleted_at timestamptz,
  -- Set once the clean-up job removed the file.
  purged_at timestamptz,
  constraint photos_one_target check (num_nonnulls(item_id, location_id) = 1),
  constraint photos_item_same_household foreign key (household_id, item_id)
    references public.items (household_id, id),
  constraint photos_location_same_household foreign key (household_id, location_id)
    references public.locations (household_id, id)
);
create index photos_by_item on public.photos (household_id, item_id, created_at, id);
create index photos_by_location on public.photos (household_id, location_id, created_at, id);

alter table public.photos enable row level security;
revoke all on public.photos from public, anon, authenticated;
grant select on public.photos to authenticated;
create policy read_household_photos on public.photos for select to authenticated
  using (deleted_at is null and status = 'READY' and zipmori_private.household_role(household_id) is not null);

-- Storage access to one file of the bucket, decided by its photo row:
-- 'read' a live READY photo of one's household; 'upload' one's own live reservation;
-- 'remove' a deleted photo or one's own reservation (clean-up after a failed upload).
create function zipmori_private.photo_object_access(target_name text, access text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.photos p
    where p.object_name = target_name
      and zipmori_private.household_role(p.household_id) is not null
      and case access
        when 'read' then p.deleted_at is null and p.status = 'READY'
        when 'upload' then p.deleted_at is null and p.status = 'PENDING' and p.created_by = auth.uid()
        when 'remove' then p.purged_at is null
          and (p.deleted_at is not null or (p.status = 'PENDING' and p.created_by = auth.uid()))
        else false end
  );
$$;

-- Storage removal reads the object first, so removable files are also selectable.
create policy read_item_photo on storage.objects for select to authenticated
  using (bucket_id = 'item-photos' and (zipmori_private.photo_object_access(name, 'read')
    or zipmori_private.photo_object_access(name, 'remove')));
create policy upload_item_photo on storage.objects for insert to authenticated
  with check (bucket_id = 'item-photos' and zipmori_private.photo_object_access(name, 'upload'));
create policy remove_item_photo on storage.objects for delete to authenticated
  using (bucket_id = 'item-photos' and zipmori_private.photo_object_access(name, 'remove'));

-- A deleted item or location takes its photos with it.
create function zipmori_private.retire_target_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    if tg_table_name = 'items' then
      update public.photos set deleted_at = now() where item_id = new.id and deleted_at is null;
    else
      update public.photos set deleted_at = now() where location_id = new.id and deleted_at is null;
    end if;
  end if;
  return new;
end;
$$;
create trigger retire_item_photos after update of deleted_at on public.items
  for each row execute function zipmori_private.retire_target_photos();
create trigger retire_location_photos after update of deleted_at on public.locations
  for each row execute function zipmori_private.retire_target_photos();

-- Called under the household lock: the target is a live item or location of the household.
create function zipmori_private.check_photo_target(household uuid, target_kind text, target uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if target_kind = 'ITEM' then
    perform 1 from public.items i where i.household_id = household and i.id = target and i.deleted_at is null;
  else
    perform 1 from public.locations l where l.household_id = household and l.id = target and l.deleted_at is null;
  end if;
  if not found then
    raise exception using errcode = 'PT404', message = 'TARGET_NOT_FOUND';
  end if;
end;
$$;

create function public.begin_photo_upload(
  p_request_id uuid, p_household_id uuid, p_target_kind text, p_target_id uuid, p_content_type text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  photo uuid := gen_random_uuid();
  live integer;
  object text;
begin
  if p_household_id is null or p_target_id is null or p_target_kind is null or p_target_kind not in ('ITEM', 'LOCATION')
    or p_content_type is null or p_content_type not in ('image/jpeg', 'image/png', 'image/webp') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_target_kind, p_target_id, p_content_type)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'begin_photo_upload', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_photo_target(p_household_id, p_target_kind, p_target_id);
  -- A reservation that was never completed within an hour no longer holds a slot.
  update public.photos set deleted_at = now()
    where household_id = p_household_id and status = 'PENDING' and deleted_at is null
      and created_at < now() - interval '1 hour'
      and (case when p_target_kind = 'ITEM' then item_id else location_id end) = p_target_id;
  select count(*) into live from public.photos
    where household_id = p_household_id and deleted_at is null
      and (case when p_target_kind = 'ITEM' then item_id else location_id end) = p_target_id;
  if live >= 5 then
    raise exception using errcode = '22023', message = 'PHOTO_LIMIT';
  end if;
  object := p_household_id::text || '/' || photo::text
    || case p_content_type when 'image/png' then '.png' when 'image/webp' then '.webp' else '.jpg' end;
  insert into public.photos (id, household_id, item_id, location_id, object_name, content_type, created_by)
    values (photo, p_household_id, case when p_target_kind = 'ITEM' then p_target_id end,
      case when p_target_kind = 'LOCATION' then p_target_id end, object, p_content_type, actor);
  response := jsonb_build_object('household_id', p_household_id, 'photo_id', photo, 'object_name', object);
  insert into zipmori_private.commands values (actor, 'begin_photo_upload', p_request_id, payload, response);
  return response;
end;
$$;

-- Confirms a reservation once its file is in storage; the bucket limits already checked the file.
create function public.complete_photo_upload(p_request_id uuid, p_household_id uuid, p_photo_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_photo public.photos%rowtype;
begin
  if p_household_id is null or p_photo_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_photo_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'complete_photo_upload', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_photo from public.photos
    where household_id = p_household_id and id = p_photo_id and deleted_at is null and created_by = actor for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_photo.status = 'PENDING' then
    if not exists (select 1 from storage.objects o where o.bucket_id = 'item-photos' and o.name = current_photo.object_name) then
      raise exception using errcode = '22023', message = 'PHOTO_NOT_UPLOADED';
    end if;
    update public.photos set status = 'READY', ready_at = now() where id = p_photo_id;
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'photo_id', p_photo_id, 'object_name', current_photo.object_name);
  insert into zipmori_private.commands values (actor, 'complete_photo_upload', p_request_id, payload, response);
  return response;
end;
$$;

-- Any member deletes a READY photo; a reservation only by whoever made it. The caller then
-- removes the file, which the storage policy now allows; the clean-up job covers failures.
create function public.delete_photo(p_request_id uuid, p_household_id uuid, p_photo_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_photo public.photos%rowtype;
begin
  if p_household_id is null or p_photo_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_photo_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_photo', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_photo from public.photos
    where household_id = p_household_id and id = p_photo_id and deleted_at is null
      and (status = 'READY' or created_by = actor) for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  update public.photos set deleted_at = now() where id = p_photo_id;
  response := jsonb_build_object('household_id', p_household_id, 'photo_id', p_photo_id,
    'object_name', current_photo.object_name, 'deleted', true);
  insert into zipmori_private.commands values (actor, 'delete_photo', p_request_id, payload, response);
  return response;
end;
$$;

-- READY photos of a visible item or location, oldest first. Reads run under RLS.
create function public.list_photos(p_household_id uuid, p_target_kind text, p_target_id uuid) returns table (
  id uuid, object_name text, content_type text, created_by uuid, created_at timestamptz
)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_target_id is null or p_target_kind is null or p_target_kind not in ('ITEM', 'LOCATION') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if (p_target_kind = 'ITEM' and not exists (select 1 from public.items i where i.household_id = p_household_id and i.id = p_target_id))
    or (p_target_kind = 'LOCATION' and not exists (select 1 from public.locations l where l.household_id = p_household_id and l.id = p_target_id)) then
    raise exception using errcode = 'PT404', message = 'TARGET_NOT_FOUND';
  end if;
  return query
    select p.id, p.object_name, p.content_type, p.created_by, p.created_at from public.photos p
    where p.household_id = p_household_id
      and (case when p_target_kind = 'ITEM' then p.item_id else p.location_id end) = p_target_id
    order by p.created_at, p.id;
end;
$$;

-- For the clean-up job (service role only; in `public` so the Edge Function reaches it through the
-- API): files to remove through the Storage API. These are files of deleted photos, of reservations
-- abandoned for a day, and bucket files without any photo row.
create function public.photo_cleanup_candidates(max_rows integer default 100) returns table (object_name text)
language sql stable security definer set search_path = '' as $$
  select c.object_name from (
    select p.object_name from public.photos p
      where p.purged_at is null
        and (p.deleted_at is not null or (p.status = 'PENDING' and p.created_at < now() - interval '1 day'))
    union
    select o.name from storage.objects o
      where o.bucket_id = 'item-photos' and not exists (select 1 from public.photos p where p.object_name = o.name)
  ) c
  order by c.object_name
  limit greatest(least(coalesce(max_rows, 100), 1000), 1);
$$;

-- For the clean-up job after removing files: those photos are retired and no longer listed.
create function public.mark_photo_objects_purged(names text[]) returns integer
language sql security definer set search_path = '' as $$
  with purged as (
    update public.photos set purged_at = now(), deleted_at = coalesce(deleted_at, now())
      where object_name = any(names) and purged_at is null
        and (deleted_at is not null or (status = 'PENDING' and created_at < now() - interval '1 day'))
      returning 1
  )
  select count(*)::integer from purged;
$$;

revoke all on function zipmori_private.photo_object_access(text, text), zipmori_private.retire_target_photos(),
  zipmori_private.check_photo_target(uuid, text, uuid), public.photo_cleanup_candidates(integer),
  public.mark_photo_objects_purged(text[])
  from public, anon, authenticated;
-- Storage policies evaluate the access check as the signed-in user.
grant execute on function zipmori_private.photo_object_access(text, text) to authenticated;
grant execute on function public.photo_cleanup_candidates(integer),
  public.mark_photo_objects_purged(text[]) to service_role;
revoke all on function
  public.begin_photo_upload(uuid, uuid, text, uuid, text),
  public.complete_photo_upload(uuid, uuid, uuid),
  public.delete_photo(uuid, uuid, uuid),
  public.list_photos(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function
  public.begin_photo_upload(uuid, uuid, text, uuid, text),
  public.complete_photo_upload(uuid, uuid, uuid),
  public.delete_photo(uuid, uuid, uuid),
  public.list_photos(uuid, text, uuid)
  to authenticated;
