-- Bird app minimal security policies for Supabase
-- Run this in Supabase SQL Editor.

begin;

-- Audit columns
alter table if exists public.posts
  add column if not exists created_by text;

alter table if exists public.observations
  add column if not exists created_by text;

alter table if exists public.posts
  alter column updated_at set default now();

-- Keep updated_at current on updates
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists posts_set_updated_at on public.posts;
create trigger posts_set_updated_at
before update on public.posts
for each row
execute function public.set_updated_at();

-- Enable RLS
alter table if exists public.members enable row level security;
alter table if exists public.posts enable row level security;
alter table if exists public.observations enable row level security;

-- Restrict anon role to only app tables and intended operations
revoke all on table public.members from anon;
revoke all on table public.posts from anon;
revoke all on table public.observations from anon;

grant select, insert, update, delete on table public.members to anon;
grant select, insert, update, delete on table public.posts to anon;
grant select, insert, update, delete on table public.observations to anon;

-- Policies: limit to circle-1 data
drop policy if exists members_select_circle on public.members;
create policy members_select_circle
on public.members
for select
to anon
using (circle_id = 'circle-1');

drop policy if exists members_insert_circle on public.members;
create policy members_insert_circle
on public.members
for insert
to anon
with check (circle_id = 'circle-1');

drop policy if exists members_update_circle on public.members;
create policy members_update_circle
on public.members
for update
to anon
using (circle_id = 'circle-1')
with check (circle_id = 'circle-1');

drop policy if exists members_delete_circle on public.members;
create policy members_delete_circle
on public.members
for delete
to anon
using (circle_id = 'circle-1');

drop policy if exists posts_select_circle on public.posts;
create policy posts_select_circle
on public.posts
for select
to anon
using (circle_id = 'circle-1');

drop policy if exists posts_insert_circle on public.posts;
create policy posts_insert_circle
on public.posts
for insert
to anon
with check (circle_id = 'circle-1');

drop policy if exists posts_update_circle on public.posts;
create policy posts_update_circle
on public.posts
for update
to anon
using (circle_id = 'circle-1')
with check (circle_id = 'circle-1');

drop policy if exists posts_delete_circle on public.posts;
create policy posts_delete_circle
on public.posts
for delete
to anon
using (circle_id = 'circle-1');

drop policy if exists observations_select_circle on public.observations;
create policy observations_select_circle
on public.observations
for select
to anon
using (
  exists (
    select 1
    from public.posts p
    where p.id = observations.post_id
      and p.circle_id = 'circle-1'
  )
);

drop policy if exists observations_insert_circle on public.observations;
create policy observations_insert_circle
on public.observations
for insert
to anon
with check (
  exists (
    select 1
    from public.posts p
    where p.id = observations.post_id
      and p.circle_id = 'circle-1'
  )
);

drop policy if exists observations_update_circle on public.observations;
create policy observations_update_circle
on public.observations
for update
to anon
using (
  exists (
    select 1
    from public.posts p
    where p.id = observations.post_id
      and p.circle_id = 'circle-1'
  )
)
with check (
  exists (
    select 1
    from public.posts p
    where p.id = observations.post_id
      and p.circle_id = 'circle-1'
  )
);

drop policy if exists observations_delete_circle on public.observations;
create policy observations_delete_circle
on public.observations
for delete
to anon
using (
  exists (
    select 1
    from public.posts p
    where p.id = observations.post_id
      and p.circle_id = 'circle-1'
  )
);

commit;
