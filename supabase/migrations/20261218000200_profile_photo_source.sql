-- S18-K: where the profile photo came from. The profile screen offers the avatar and each photo by its source
-- ('카카오 프로필 사진', 'Google 프로필 사진', '내가 올린 사진') and shows which one the household sees.
-- One photo slot stays: a new photo, uploaded or copied from a social login, replaces the last one, as before.

-- A source only with a photo, and only the known ones. A photo without one is a photo of unknown source: those from
-- before this migration (the album, the camera or S18-J's import button, which did not record it) stay so.
alter table public.profiles add column photo_source text,
  add constraint profiles_photo_source_check check (
    photo_source is null or avatar_path is not null and photo_source in ('upload', 'google', 'kakao', 'naver'));

-- The album and camera photo (S18-A, S18-J), replaced in place: the same checks and face rule, now with its source.
create or replace function public.set_profile_photo(p_object_name text) returns text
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
  update public.profiles p
    set avatar_path = p_object_name, face = case when p_object_name is null then 'avatar' else 'photo' end,
      photo_source = case when p_object_name is null then null else 'upload' end, updated_at = now()
    where p.user_id = me;
  return nullif(previous, p_object_name);
end;
$$;

-- A social login's picture, copied by the app into the same private bucket: the same checks, the photo is shown, and
-- the login it came from is kept. The source is a label for the owner's screen; the file is checked like any upload.
create function public.set_social_profile_photo(p_object_name text, p_provider text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  previous text;
begin
  if me is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if p_provider is null or p_provider not in ('google', 'kakao', 'naver') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.profile_photo_owner(p_object_name) is distinct from me then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'profile-photos' and o.name = p_object_name) then
    raise exception using errcode = 'PT404', message = 'PHOTO_NOT_UPLOADED';
  end if;
  select p.avatar_path into previous from public.profiles p where p.user_id = me for update;
  update public.profiles p
    set avatar_path = p_object_name, face = 'photo', photo_source = p_provider, updated_at = now()
    where p.user_id = me;
  return nullif(previous, p_object_name);
end;
$$;

revoke all on function public.set_social_profile_photo(text, text) from public, anon, service_role;
grant execute on function public.set_social_profile_photo(text, text) to authenticated;
