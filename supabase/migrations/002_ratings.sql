-- 002_ratings.sql
-- Album ratings and reviews. Run once in the Supabase SQL editor, after 001_profiles.sql.

-- 1. The table ---------------------------------------------------------------

create table public.ratings (
  id uuid primary key default gen_random_uuid(),
  -- Deleting a profile (i.e. the user) deletes their ratings too.
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- The MusicBrainz release group (the album) this rating is for.
  release_group_mbid uuid not null,
  -- 0.5 to 5 in steps of 0.5. numeric(2,1) stores one decimal; the check allows only .0 and .5.
  score numeric(2, 1) not null
    constraint score_half_steps check (score between 0.5 and 5 and score * 2 = trunc(score * 2)),
  -- Optional. The app stores an empty review as null.
  review text
    constraint review_length check (char_length(review) between 1 and 5000),

  -- Album snapshot: what the album was called etc. when this rating was saved.
  -- Lets charts and recommendations work from our own database, without asking
  -- MusicBrainz (1 request/second) about every album.
  album_title text not null,
  album_artist text not null,
  album_year smallint,
  album_type text,
  album_genres text[] not null default '{}',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One rating per user per album. Also makes "my rating for this album" a fast lookup.
  constraint one_rating_per_user_per_album unique (user_id, release_group_mbid)
);

comment on table public.ratings is 'Album ratings and reviews, with a snapshot of the album taken when the rating was saved.';

-- 2. Indexes -------------------------------------------------------------------

-- "All ratings for this album, newest first" (the album page).
create index ratings_by_album on public.ratings (release_group_mbid, created_at desc);
-- "All ratings by this user": covered by the unique constraint above, whose index
-- starts with user_id, so no extra index is needed.


-- 3. Keep updated_at current -------------------------------------------------

-- No security definer here: it only changes the row being written, with the rights of the
-- user writing it. search_path = '' as a habit, like in 001.
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger ratings_set_updated_at
  before update on public.ratings
  for each row execute function public.set_updated_at();


-- 4. Row Level Security ------------------------------------------------------

alter table public.ratings enable row level security;

-- Ratings and reviews are public, also for visitors who aren't logged in.
create policy "Ratings are readable by everyone"
  on public.ratings
  for select
  to anon, authenticated
  using (true);

-- You can only add a rating in your own name.
create policy "Users can add their own ratings"
  on public.ratings
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- You can only change your own ratings, and not hand them to someone else.
create policy "Users can update their own ratings"
  on public.ratings
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- You can only delete your own ratings.
create policy "Users can delete their own ratings"
  on public.ratings
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);


-- 5. Grants --------------------------------------------------------------------
-- Same idea as 001: start from nothing, grant exactly what the app needs.

revoke all on public.ratings from anon, authenticated;

grant select on public.ratings to anon, authenticated;

-- Insert: id, created_at and updated_at always come from the defaults, never from the client.
grant insert (
  user_id, release_group_mbid, score, review,
  album_title, album_artist, album_year, album_type, album_genres
) on public.ratings to authenticated;

-- Update: only the score, the review and the snapshot. A rating can't be moved to another
-- user or another album, and its dates can't be faked.
grant update (
  score, review,
  album_title, album_artist, album_year, album_type, album_genres
) on public.ratings to authenticated;

grant delete on public.ratings to authenticated;
