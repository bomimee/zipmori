-- S18-N: 앱 안 공지 (user decision 2026-12-21, 방식 a). An unfavorable change to the terms or the privacy policy is
-- sent to each member by the registered email and, to a member without one (Naver sign-in), as a notice in the app.
-- The operator posts a notice from the SQL Editor (docs/APP_NOTICE_DB.md). Every signed-in account sees each running
-- notice once, over the app, and says it has read it. Notices are not per household and carry no personal data.

create table zipmori_private.app_notices (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  link_url text,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  constraint app_notices_title_check check (char_length(btrim(title)) between 1 and 80 and title !~ '[[:cntrl:]]'),
  constraint app_notices_body_check check (char_length(btrim(body)) between 1 and 4000),
  constraint app_notices_link_check check (link_url is null or link_url ~ '^https://[^[:space:]]+$'),
  constraint app_notices_period_check check (ends_at is null or ends_at > starts_at)
);
alter table zipmori_private.app_notices enable row level security;
revoke all on zipmori_private.app_notices from public, anon, authenticated, service_role;

-- Who has read which notice, and when. It goes with the account (and with the notice, if the operator removes it).
create table zipmori_private.app_notice_reads (
  notice_id uuid not null references zipmori_private.app_notices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notice_id, user_id)
);
create index app_notice_reads_user on zipmori_private.app_notice_reads (user_id);
alter table zipmori_private.app_notice_reads enable row level security;
revoke all on zipmori_private.app_notice_reads from public, anon, authenticated, service_role;

-- The running notices the caller has not read yet, oldest first.
create function public.get_my_app_notices() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'body', n.body, 'link_url', n.link_url,
        'starts_at', n.starts_at) order by n.starts_at, n.id)
    from zipmori_private.app_notices n
    where n.starts_at <= now() and (n.ends_at is null or n.ends_at > now())
      and not exists (select 1 from zipmori_private.app_notice_reads r where r.notice_id = n.id and r.user_id = me)
  ), '[]'::jsonb);
end;
$$;

-- The caller has read a notice that has started (an ended one too: it was shown before it ended). Again is the same.
create function public.read_app_notice(p_notice_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  seen timestamptz;
begin
  if me is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if p_notice_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if not exists (select 1 from zipmori_private.app_notices n where n.id = p_notice_id and n.starts_at <= now()) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  insert into zipmori_private.app_notice_reads (notice_id, user_id) values (p_notice_id, me) on conflict do nothing;
  select r.read_at into seen from zipmori_private.app_notice_reads r where r.notice_id = p_notice_id and r.user_id = me;
  return jsonb_build_object('notice_id', p_notice_id, 'read_at', seen);
end;
$$;

revoke all on function public.get_my_app_notices(), public.read_app_notice(uuid) from public, anon, service_role;
grant execute on function public.get_my_app_notices(), public.read_app_notice(uuid) to authenticated;
