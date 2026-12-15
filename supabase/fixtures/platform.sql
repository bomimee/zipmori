-- Minimal Supabase interfaces for the in-memory SQL test runner only.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema storage;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
-- The whole JWT (S18-D reads its sign-in times, `amr`).
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;
grant usage on schema auth, storage to anon, authenticated;
create table storage.buckets (
  id text primary key, name text not null, public boolean not null,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  bucket_id text not null references storage.buckets(id), name text not null,
  -- Older Storage versions keep the uploader with a foreign key that blocks deleting the Auth user (S18-D).
  owner uuid references auth.users(id), owner_id text,
  primary key (bucket_id, name)
);
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated;
