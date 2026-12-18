-- S18-J: each person chooses what the people in their households see next to their name: their 집모리 avatar (S21-B)
-- or their profile photo (SET-001). Setting a photo (album, camera or a social login picture) shows it; removing it
-- goes back to the avatar. While the avatar is chosen, the photo stays with its owner: nobody else can read it.

alter table public.profiles
  add column face text not null default 'avatar',
  add constraint profiles_face_check check (face in ('avatar', 'photo') and (face = 'avatar' or avatar_path is not null));
-- Until now the household list showed a photo whenever there was one: those people keep showing it.
update public.profiles p set face = 'photo' where p.avatar_path is not null;

-- Other people read the current photo only while its owner shows it.
create or replace function zipmori_private.profile_photo_readable(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select zipmori_private.profile_photo_owner(object_name) = auth.uid() or exists (
    select 1 from public.profiles p
    where p.avatar_path = object_name and p.face = 'photo' and p.user_id = zipmori_private.profile_photo_owner(object_name)
      and zipmori_private.shares_household(p.user_id));
$$;

-- SET001_BTN_EditPhoto, as before; a new photo is also what the household sees, and none puts the avatar back.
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
    set avatar_path = p_object_name, face = case when p_object_name is null then 'avatar' else 'photo' end, updated_at = now()
    where p.user_id = me;
  return nullif(previous, p_object_name);
end;
$$;

-- The caller's choice: 'avatar' or 'photo' (only with a photo). The last save wins, like the nickname.
create function public.set_my_face(p_face text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  photo text;
begin
  if me is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if p_face is null or p_face not in ('avatar', 'photo') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  select p.avatar_path into photo from public.profiles p where p.user_id = me for update;
  if p_face = 'photo' and photo is null then
    raise exception using errcode = '22023', message = 'PHOTO_REQUIRED';
  end if;
  update public.profiles p set face = p_face, updated_at = now() where p.user_id = me;
  return p_face;
end;
$$;

-- Names and photos of the active members, as before; a photo only for the people who show it.
create or replace function public.list_member_profiles(p_household_id uuid)
returns table (user_id uuid, display_name text, avatar_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query select m.user_id, p.display_name, case when p.face = 'photo' then p.avatar_path end
    from public.household_memberships m join public.profiles p on p.user_id = m.user_id
    where m.household_id = p_household_id and m.removed_at is null
    order by m.joined_at, m.user_id;
end;
$$;

revoke all on function public.set_my_face(text) from public, anon, service_role;
grant execute on function public.set_my_face(text) to authenticated;
