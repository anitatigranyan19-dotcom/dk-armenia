\set ON_ERROR_STOP on
begin;

create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema storage;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table auth.users(id uuid primary key, deleted_at timestamptz);
grant usage on schema auth, storage to anon, authenticated;
insert into auth.users(id) values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000003');

create table public.archive_admins(user_id uuid primary key references auth.users);
insert into public.archive_admins values ('00000000-0000-0000-0000-000000000001');
create table public.buildings(id bigint primary key, name text);
create table public.building_history(id bigint primary key);
create table public.settings(id bigint primary key);
create table storage.objects(id bigint primary key, bucket_id text);
alter table public.archive_admins enable row level security;
alter table public.buildings enable row level security;
alter table public.building_history enable row level security;
alter table public.settings enable row level security;
alter table storage.objects enable row level security;

create policy "public read buildings" on public.buildings for select using (true);
create policy "authenticated insert buildings" on public.buildings for insert to authenticated with check (true);
create policy "authenticated update buildings" on public.buildings for update to authenticated using (true);
create policy "authenticated delete buildings" on public.buildings for delete to authenticated using (true);
create policy "public read settings" on public.settings for select using (true);
create policy "authenticated write settings" on public.settings for all to authenticated using (true);
create policy "authenticated read building_history" on public.building_history for select to authenticated using (true);
create policy "authenticated write building_history" on public.building_history for all to authenticated using (true);
create policy "authenticated upload archive photos" on storage.objects for insert to authenticated with check (true);
create policy "authenticated update archive photos" on storage.objects for update to authenticated using (true);
create policy "authenticated delete archive photos" on storage.objects for delete to authenticated using (true);
create policy "public read archive photos" on storage.objects for select using (bucket_id = 'archive-photos');

do $fixture$
declare
  target text;
begin
  foreach target in array array['photos','fieldwork_reports','visits','sources','tags','building_tags'] loop
    execute format('create table public.%I(id bigint primary key)',target);
    execute format('alter table public.%I enable row level security',target);
    execute format('create policy public_read on public.%I for select using (true)',target);
    execute format('create policy %I on public.%I for all to authenticated using (true)','authenticated write '||target,target);
  end loop;
end;
$fixture$;
grant select,insert,update,delete on all tables in schema public to anon,authenticated;
grant select,insert,update,delete on storage.objects to anon,authenticated;
insert into public.buildings values (1,'Building to keep');
insert into storage.objects values (1,'archive-photos');

\ir ../supabase/migrations/20261217154421_archive_permissions_revisions_and_routes.sql

insert into public.archive_editors(user_id) values ('00000000-0000-0000-0000-000000000002');
set role anon;
do $assert$
begin
  if (select count(*) from public.buildings)<>1 then raise exception 'anonymous catalog read failed'; end if;
  if has_table_privilege('anon','public.buildings','INSERT') or has_function_privilege('anon','public.archive_access_role()','EXECUTE')
    then raise exception 'anonymous account has edit permissions'; end if;
end;
$assert$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
do $assert$
begin
  if public.archive_access_role() is not null then raise exception 'unregistered account has archive privileges'; end if;
  update public.buildings set name='Unexpected update' where id=1;
  if found then raise exception 'unregistered account edited a building'; end if;
  delete from storage.objects where id=1;
  if found then raise exception 'unregistered account removed a photo'; end if;
  insert into public.archive_routes(id,route,mutation_id) values ('test-route','{"stops":["1","2"]}',gen_random_uuid());
end;
$assert$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $assert$
begin
  if public.archive_access_role() <> 'editor' then raise exception 'editor role not recognized'; end if;
  update public.buildings set name='Editor changed this' where id=1;
  if not found then raise exception 'editor edit failed'; end if;
  delete from public.buildings where id=1;
  if found then raise exception 'editor deleted a building'; end if;
  if exists(select from public.archive_routes where id='test-route') then raise exception 'other account route is visible'; end if;
  update public.archive_routes set route=null where id='test-route';
  if found then raise exception 'other account route could be changed'; end if;
end;
$assert$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $assert$
begin
  if public.archive_access_role() <> 'admin' then raise exception 'existing admin was not preserved'; end if;
  insert into public.settings values(1);
  if has_table_privilege('authenticated','public.building_history','UPDATE') then raise exception 'audit log can be edited directly'; end if;
end;
$assert$;
reset role;
rollback;
