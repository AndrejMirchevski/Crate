-- 008_lists.sql
-- User lists ("Best of 1997", "Albums for rainy days"): a title, a description and an ordered
-- list of albums, each with an optional note. Run once in the Supabase SQL editor, after
-- 007_track_ratings.sql.

-- 1. The tables ----------------------------------------------------------------

create table public.lists (
  id uuid primary key default gen_random_uuid(),
  -- Deleting a profile (i.e. the user) deletes their lists too (and, through list_items'
  -- cascade, everything in them).
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null
    constraint list_title_length check (char_length(title) between 1 and 100),
  -- Optional. The app stores an empty description as null.
  description text
    constraint list_description_length check (char_length(description) between 1 and 1000),
  created_at timestamptz not null default now(),
  -- Changes when the title or description changes (the trigger below), not when items do.
  updated_at timestamptz not null default now()
);

comment on table public.lists is 'User-made lists of albums. Public; only the owner can change them.';

create table public.list_items (
  -- Deleting a list deletes its items.
  list_id uuid not null references public.lists (id) on delete cascade,
  -- The MusicBrainz release group (the album).
  release_group_mbid uuid not null,
  -- The album's place in the list. Always set by the database (trigger below, or
  -- reorder_list_items), never sent by the client when adding. Numbers can have gaps after a
  -- removal; the app only uses their ORDER, and shows 1, 2, 3...
  position integer not null
    constraint list_item_position_positive check (position > 0),
  -- Optional. The app stores an empty note as null.
  note text
    constraint list_item_note_length check (char_length(note) between 1 and 500),

  -- Album snapshot, as in ratings (002): the list page can show every album without asking
  -- MusicBrainz (1 request/second) about each one.
  album_title text not null,
  album_artist text not null,
  album_year smallint,

  created_at timestamptz not null default now(),

  -- Each album at most once per list. Also the index for "the items of this list".
  primary key (list_id, release_group_mbid),

  -- No two items in the same place, so the order is always well defined.
  -- DEFERRABLE (initially immediate) makes Postgres check it at the END of each statement
  -- instead of after each row. Without it, the single UPDATE in reorder_list_items would fail
  -- halfway through a swap: giving item A position 2 while item B still has 2 is a duplicate
  -- for a moment, even though the finished statement has none.
  constraint list_item_unique_position unique (list_id, position) deferrable initially immediate
);

comment on table public.list_items is 'The albums in a list, in order, with a note and an album snapshot.';


-- 2. Indexes ---------------------------------------------------------------------

-- "This user's lists, newest first" (the profile page).
create index lists_by_user on public.lists (user_id, created_at desc);
-- "Items of a list in order" is covered by the unique (list_id, position) index;
-- "is this album in this list" by the primary key.


-- 3. Triggers ----------------------------------------------------------------------

-- updated_at, with the function from 002.
create trigger lists_set_updated_at
  before update on public.lists
  for each row execute function public.set_updated_at();

-- A new item goes to the end of the list. The database picks the position, so two tabs adding
-- to the same list at once can't both pick the same number:
--   1. Lock the list's row (FOR UPDATE). A second insert into the same list waits here until
--      the first one's transaction has finished.
--   2. Then read the highest position. Each statement in PL/pgSQL sees what was committed
--      before it started, so the waiting insert sees the first one's row and goes after it.
-- No security definer: this runs with the rights of the user adding the item. FOR UPDATE only
-- finds the row if that user may update the list (i.e. owns it); if not, nothing is locked, and
-- the insert policy below refuses the row anyway.
create function public.set_list_item_position()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.lists where id = new.list_id for update;
  select coalesce(max(position), 0) + 1
    into new.position
    from public.list_items
    where list_id = new.list_id;
  return new;
end;
$$;

create trigger list_items_set_position
  before insert on public.list_items
  for each row execute function public.set_list_item_position();


-- 4. Row Level Security -----------------------------------------------------------

alter table public.lists enable row level security;
alter table public.list_items enable row level security;

-- Lists are public, also for visitors who aren't logged in.
create policy "Lists are readable by everyone"
  on public.lists
  for select
  to anon, authenticated
  using (true);

create policy "Users can create their own lists"
  on public.lists
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- Only your own lists (using), and you can't hand one to someone else (with check).
create policy "Users can update their own lists"
  on public.lists
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their own lists"
  on public.lists
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Items have no user_id of their own: they belong to whoever owns their list. Each policy asks
-- the lists table. (That lookup is itself filtered by the lists policies above, which let
-- everyone read, so it always sees the list.)
create policy "List items are readable by everyone"
  on public.list_items
  for select
  to anon, authenticated
  using (true);

create policy "Users can add items to their own lists"
  on public.list_items
  for insert
  to authenticated
  with check (
    exists (select 1 from public.lists where lists.id = list_id and lists.user_id = (select auth.uid()))
  );

-- using: you can only change items in your own lists; with check: and not move them into
-- someone else's (list_id isn't updatable anyway, see the grants; this is the second lock).
create policy "Users can update items in their own lists"
  on public.list_items
  for update
  to authenticated
  using (
    exists (select 1 from public.lists where lists.id = list_id and lists.user_id = (select auth.uid()))
  )
  with check (
    exists (select 1 from public.lists where lists.id = list_id and lists.user_id = (select auth.uid()))
  );

create policy "Users can remove items from their own lists"
  on public.list_items
  for delete
  to authenticated
  using (
    exists (select 1 from public.lists where lists.id = list_id and lists.user_id = (select auth.uid()))
  );


-- 5. Grants ---------------------------------------------------------------------
-- Same pattern as before: start from nothing, grant exactly what the app needs.

revoke all on public.lists from anon, authenticated;
revoke all on public.list_items from anon, authenticated;

grant select on public.lists to anon, authenticated;
-- id and the dates always come from the defaults.
grant insert (user_id, title, description) on public.lists to authenticated;
-- A list can't be moved to another user, and its dates can't be faked.
-- (The UPDATE privilege is also what lets the trigger and the function lock the row: FOR UPDATE
-- needs it.)
grant update (title, description) on public.lists to authenticated;
grant delete on public.lists to authenticated;

grant select on public.list_items to anon, authenticated;
-- No position: the trigger sets it. No created_at: the default.
grant insert (list_id, release_group_mbid, note, album_title, album_artist, album_year)
  on public.list_items to authenticated;
-- The note, and the position (for reorder_list_items, which runs with the caller's rights).
-- The album and its snapshot stay as they were added; to change the album, remove and add.
grant update (note, position) on public.list_items to authenticated;
grant delete on public.list_items to authenticated;


-- 6. Reordering: one call, all or nothing ------------------------------------------
--
-- The app sends the list id and ALL the list's albums in their new order. This function gives
-- them positions 1, 2, 3... in a single UPDATE.
--
-- Why it is atomic:
--   - PostgREST runs each RPC call in ONE transaction. If anything in it fails (the check
--     below, RLS, a constraint), Postgres rolls the whole transaction back: the list keeps its
--     old order. There is never a half-saved order.
--   - The positions are written by ONE statement, and the unique (list_id, position) constraint
--     is deferrable, so it is checked once that statement is done, not row by row.
--   - The list's row is locked first, so a second reorder (or an add) of the same list from
--     another tab waits until this one has finished, instead of mixing with it.
-- Doing it from the browser instead, one UPDATE per item, would be N requests: if one failed
-- (network, closed tab), some items would have new positions and others old ones, possibly
-- duplicates.
--
-- security invoker: the function runs with the rights of the user calling it, so the RLS
-- policies and grants above still apply. Someone else's list can't be locked (FOR UPDATE needs
-- the update policy) and its items can't be updated.
create function public.reorder_list_items(target_list uuid, ordered_mbids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Lock the list. Only finds it if it exists AND the caller may update it (owns it).
  perform 1 from public.lists where id = target_list for update;
  if not found then
    raise exception 'List not found, or not yours.' using errcode = 'P0002'; -- no_data_found
  end if;

  -- The new order must contain exactly the albums the list has now: none missing, none extra,
  -- none twice. Otherwise the page was out of date (e.g. an album was added or removed in
  -- another tab), and the user should reload rather than save an order for a list that no
  -- longer exists. Compared as sorted arrays; a duplicate makes the lengths differ.
  if array(select release_group_mbid from public.list_items where list_id = target_list order by 1)
     is distinct from array(select m from unnest(ordered_mbids) as m order by 1) then
    -- Our own SQLSTATE (5 characters, 'CR' for Crate), so the app can tell this case apart.
    raise exception 'The list has changed since it was loaded.' using errcode = 'CR409';
  end if;

  -- One statement: each album gets its index in the array (1-based, WITH ORDINALITY).
  update public.list_items as item
    set position = new_order.place
    from unnest(ordered_mbids) with ordinality as new_order (mbid, place)
    where item.list_id = target_list
      and item.release_group_mbid = new_order.mbid;
end;
$$;

comment on function public.reorder_list_items(uuid, uuid[]) is
  'Saves the new order of all albums in a list (positions 1..n) in one transaction.';

-- Functions are executable by everyone (PUBLIC) by default, and Supabase also grants anon and
-- authenticated. Only logged-in users need this one.
revoke execute on function public.reorder_list_items(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.reorder_list_items(uuid, uuid[]) to authenticated;
