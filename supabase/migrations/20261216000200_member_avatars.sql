-- S21-B: each person's character avatar (docs/DECISIONS.md, 디자인 방향). Like the nickname, one avatar serves every
-- household. Null means not chosen yet: the app draws a default one from the user ID.

-- Exactly these five parts, each one of the listed choices. The app keeps the same lists (src/features/avatar/avatarOptions.ts).
create function zipmori_private.valid_avatar_style(style jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(style) = 'object'
    and (select array_agg(k order by k collate "C") from jsonb_object_keys(style) k)
      = array['accessory', 'hair', 'hair_color', 'outfit', 'skin']
    and jsonb_typeof(style -> 'hair') = 'string' and style ->> 'hair' in ('short', 'long', 'bun', 'spiky', 'bob')
    and jsonb_typeof(style -> 'hair_color') = 'string'
    and style ->> 'hair_color' in ('black', 'brown', 'chestnut', 'ash', 'ginger')
    and jsonb_typeof(style -> 'skin') = 'string' and style ->> 'skin' in ('fair', 'light', 'warm', 'tan', 'deep')
    and jsonb_typeof(style -> 'outfit') = 'string'
    and style ->> 'outfit' in ('terracotta', 'sage', 'mustard', 'sky', 'plum')
    and jsonb_typeof(style -> 'accessory') = 'string'
    and style ->> 'accessory' in ('none', 'ribbon', 'glasses', 'cap', 'flower'), false);
$$;

alter table public.profiles
  add column avatar_style jsonb,
  add constraint profiles_avatar_style_check
    check (avatar_style is null or zipmori_private.valid_avatar_style(avatar_style));

-- The caller's avatar; null (SQL or JSON) puts the default back. The last save wins, like the nickname.
create function public.set_my_avatar(p_style jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  style jsonb := case when p_style = 'null'::jsonb then null else p_style end;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if style is not null and not zipmori_private.valid_avatar_style(style) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  update public.profiles p set avatar_style = style, updated_at = now() where p.user_id = auth.uid();
  return style;
end;
$$;

-- Avatars of the active members of a household the caller belongs to, in joining order, as list_member_profiles.
create function public.list_member_avatars(p_household_id uuid)
returns table (user_id uuid, avatar_style jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query select m.user_id, p.avatar_style
    from public.household_memberships m join public.profiles p on p.user_id = m.user_id
    where m.household_id = p_household_id and m.removed_at is null
    order by m.joined_at, m.user_id;
end;
$$;

revoke all on function zipmori_private.valid_avatar_style(jsonb) from public, anon;
revoke all on function public.set_my_avatar(jsonb), public.list_member_avatars(uuid) from public, anon, service_role;
grant execute on function public.set_my_avatar(jsonb), public.list_member_avatars(uuid) to authenticated;
