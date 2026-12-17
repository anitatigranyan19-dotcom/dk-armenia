-- Refuse to tighten access if no registered administrator can still sign in.
do $migration$
begin
  if not exists (
    select 1 from public.archive_admins a join auth.users u on u.id = a.user_id
    where u.deleted_at is null
  ) then
    raise exception 'An active archive administrator must be registered before changing permissions';
  end if;
end;
$migration$;

create table public.archive_editors (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.archive_editors enable row level security;
revoke all on public.archive_editors from public, anon, authenticated;

create function public.archive_access_role()
returns text
language sql stable security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.archive_admins where user_id = auth.uid()) then 'admin'
    when exists (select 1 from public.archive_editors where user_id = auth.uid()) then 'editor'
  end
$$;
revoke all on function public.archive_access_role() from public, anon;
grant execute on function public.archive_access_role() to authenticated;

drop policy "authenticated insert buildings" on public.buildings;
drop policy "authenticated update buildings" on public.buildings;
drop policy "authenticated delete buildings" on public.buildings;
create policy archive_editors_insert on public.buildings for insert to authenticated
  with check ((select public.archive_access_role()) in ('admin','editor'));
create policy archive_editors_update on public.buildings for update to authenticated
  using ((select public.archive_access_role()) in ('admin','editor'))
  with check ((select public.archive_access_role()) in ('admin','editor'));
create policy archive_admins_delete on public.buildings for delete to authenticated
  using ((select public.archive_access_role()) = 'admin');

do $policies$
declare
  target text;
begin
  foreach target in array array['photos','fieldwork_reports','visits','sources','tags','building_tags'] loop
    execute format('drop policy %I on public.%I', 'authenticated write ' || target, target);
    execute format(
      'create policy archive_editors_write on public.%I for all to authenticated
        using ((select public.archive_access_role()) in (''admin'', ''editor''))
        with check ((select public.archive_access_role()) in (''admin'', ''editor''))',
      target
    );
  end loop;
end;
$policies$;

drop policy "authenticated write settings" on public.settings;
create policy archive_admins_write_settings on public.settings for all to authenticated
  using ((select public.archive_access_role()) = 'admin')
  with check ((select public.archive_access_role()) = 'admin');

drop policy "authenticated read building_history" on public.building_history;
drop policy "authenticated write building_history" on public.building_history;
create policy archive_admins_read_history on public.building_history for select to authenticated
  using ((select public.archive_access_role()) = 'admin');
revoke insert, update, delete, truncate, references, trigger on public.building_history from public, anon, authenticated;

revoke insert, update, delete, truncate, references, trigger on
  public.buildings, public.photos, public.settings, public.fieldwork_reports,
  public.visits, public.sources, public.tags, public.building_tags from public, anon;

drop policy "authenticated upload archive photos" on storage.objects;
drop policy "authenticated update archive photos" on storage.objects;
drop policy "authenticated delete archive photos" on storage.objects;
create policy archive_editors_upload_photos on storage.objects for insert to authenticated
  with check (bucket_id = 'archive-photos' and (select public.archive_access_role()) in ('admin','editor'));
create policy archive_editors_update_photos on storage.objects for update to authenticated
  using (bucket_id = 'archive-photos' and (select public.archive_access_role()) in ('admin','editor'))
  with check (bucket_id = 'archive-photos' and (select public.archive_access_role()) in ('admin','editor'));
create policy archive_admins_delete_photos on storage.objects for delete to authenticated
  using (bucket_id = 'archive-photos' and (select public.archive_access_role()) = 'admin');

-- Nullable columns keep version 2 database snapshots compatible with restore.
alter table public.buildings
  add column archive_client_id uuid unique,
  add column archive_edit_id uuid;
alter table public.fieldwork_reports add column archive_client_id uuid unique;

create table public.archive_routes (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9-]{1,64}$'),
  route jsonb,
  revision bigint not null default 1 check (revision > 0),
  mutation_id uuid not null,
  primary key (owner_id, id),
  check (route is null or (
    jsonb_typeof(route) = 'object'
    and length(route::text) <= 65536
    and coalesce(jsonb_typeof(route->'stops') = 'array', false)
  ))
);
alter table public.archive_routes enable row level security;
revoke all on public.archive_routes from public, anon, authenticated;
grant select, insert, update on public.archive_routes to authenticated;
create policy route_owners_read on public.archive_routes for select to authenticated
  using (owner_id = (select auth.uid()));
create policy route_owners_insert on public.archive_routes for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy route_owners_update on public.archive_routes for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
