-- S19-E: COM002_GroupImage, the household's cover photo. It is optional and limited to 10MB by the screen spec.
-- S03's `household-photos` bucket and its policies stay: active members read the household's folder, and only its
-- admin uploads or deletes there. The table now remembers which file is the current photo.

alter table public.households
  add column photo_path text,
  add constraint households_photo_path_check check (photo_path is null or (
    photo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]{1,64}[.](jpg|jpeg|png|webp)$'
    and split_part(photo_path, '/', 1) = id::text));

-- The spec allows 10MB, like item and profile photos; S03 started this bucket at 5MB.
update storage.buckets set file_size_limit = 10485760 where id = 'household-photos';

-- COM002_GroupImage: after the admin uploads into the household's folder, that file (or null to remove the photo)
-- becomes current. The last change wins; the photo does not bump the household version, so a rename or admin
-- transfer that is being confirmed is not disturbed. Returns the previous photo's name so the app removes it.
create function public.set_household_photo(p_household_id uuid, p_object_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  previous text;
begin
  if me is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  -- Under the household lock, like rename and admin transfer: a demoted admin cannot slip a change in.
  select h.photo_path into previous from public.households h
    where h.id = p_household_id and h.deleted_at is null for update;
  if not found or zipmori_private.household_role(p_household_id) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if p_object_name is not null then
    if p_object_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]{1,64}[.](jpg|jpeg|png|webp)$'
      or split_part(p_object_name, '/', 1) <> p_household_id::text then
      raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'household-photos' and o.name = p_object_name) then
      raise exception using errcode = 'PT404', message = 'PHOTO_NOT_UPLOADED';
    end if;
  end if;
  update public.households h set photo_path = p_object_name where h.id = p_household_id;
  return nullif(previous, p_object_name);
end;
$$;

revoke all on function public.set_household_photo(uuid, text) from public, anon, service_role;
grant execute on function public.set_household_photo(uuid, text) to authenticated;
