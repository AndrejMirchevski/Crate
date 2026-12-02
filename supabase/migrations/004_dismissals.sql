-- 004_dismissals.sql
-- Albums a user marked "Not interested" on the recommendations page. Run once in the
-- Supabase SQL editor, after 003_album_stats.sql.

create table public.dismissals (
  user_id uuid not null references public.profiles (id) on delete cascade,
  release_group_mbid uuid not null,
  created_at timestamptz not null default now(),
  -- Each album at most once per user. Also the index for "my dismissals".
  primary key (user_id, release_group_mbid)
);

comment on table public.dismissals is 'Albums a user does not want recommended. Private to that user.';


-- Row Level Security: everything is private. No policy for anon, and every policy
-- only matches your own rows.

alter table public.dismissals enable row level security;

create policy "Users can read their own dismissals"
  on public.dismissals
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can add their own dismissals"
  on public.dismissals
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- Not used by the app yet ("undo"), but part of "only your own: read/insert/delete".
create policy "Users can delete their own dismissals"
  on public.dismissals
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- No update policy and no update grant: a dismissal is added or removed, never changed.


-- Grants: same pattern as before. anon gets nothing at all.

revoke all on public.dismissals from anon, authenticated;

grant select, delete on public.dismissals to authenticated;
-- created_at always comes from the default.
grant insert (user_id, release_group_mbid) on public.dismissals to authenticated;
