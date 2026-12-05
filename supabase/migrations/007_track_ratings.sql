-- 007_track_ratings.sql
-- Song (track) ratings, separate from album ratings. Run once in the Supabase SQL editor,
-- after 006_album_release_date.sql.
--
-- A song is identified by its MusicBrainz RECORDING id, not its track id. A track is one
-- position on one edition (the 1997 CD, the 2009 remaster, the vinyl... each has its own
-- track ids); a recording is the piece of audio itself, shared by every edition (and by
-- compilations) that contains it. So a rating counts for the song wherever it appears.

-- 1. The table ---------------------------------------------------------------

create table public.track_ratings (
  id uuid primary key default gen_random_uuid(),
  -- Deleting a profile (i.e. the user) deletes their track ratings too.
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- The song: a MusicBrainz recording.
  recording_mbid uuid not null,
  -- The album (release group) it was rated on, for the link on the profile page. Fixed after
  -- the first save (see the grants): the same recording can be on several albums.
  release_group_mbid uuid not null,
  -- Same rule as album ratings: 0.5 to 5 in steps of 0.5.
  score numeric(2, 1) not null
    constraint track_score_half_steps check (score between 0.5 and 5 and score * 2 = trunc(score * 2)),

  -- Snapshot, so the profile page can list songs without asking MusicBrainz.
  track_title text not null,
  album_title text not null,
  -- The album's artist credit, as in ratings.album_artist (the release request we make has no
  -- per-track credits, so on a compilation this is e.g. "Various Artists").
  album_artist text not null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One rating per user per song. Also the index for "my rating of these songs".
  constraint one_track_rating_per_user_per_recording unique (user_id, recording_mbid)
);

comment on table public.track_ratings is
  'Song ratings, by MusicBrainz recording, with a small snapshot taken when first rated.';

-- 2. Indexes -------------------------------------------------------------------

-- "Average of these songs" (album page, through track_stats).
create index track_ratings_by_recording on public.track_ratings (recording_mbid);
-- "All track ratings by this user": covered by the unique constraint (starts with user_id).

-- 3. Keep updated_at current (the trigger function from 002) ----------------------

create trigger track_ratings_set_updated_at
  before update on public.track_ratings
  for each row execute function public.set_updated_at();


-- 4. Row Level Security ------------------------------------------------------
-- The same four policies as ratings in 002.

alter table public.track_ratings enable row level security;

-- Track ratings are public, also for visitors who aren't logged in (averages, profiles).
create policy "Track ratings are readable by everyone"
  on public.track_ratings
  for select
  to anon, authenticated
  using (true);

-- You can only add a track rating in your own name.
create policy "Users can add their own track ratings"
  on public.track_ratings
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- You can only change your own track ratings (using), and not hand them to someone else (with check).
create policy "Users can update their own track ratings"
  on public.track_ratings
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- You can only delete your own track ratings.
create policy "Users can delete their own track ratings"
  on public.track_ratings
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);


-- 5. Grants --------------------------------------------------------------------

revoke all on public.track_ratings from anon, authenticated;

grant select on public.track_ratings to anon, authenticated;

-- Insert: id and the dates always come from the defaults.
grant insert (
  user_id, recording_mbid, release_group_mbid, score,
  track_title, album_title, album_artist
) on public.track_ratings to authenticated;

-- Update: only the score. The user and the song can't change, and neither can the album it
-- was rated on or its snapshot, so the album link and the titles on the profile always belong
-- together (rating the same song again on a compilation keeps the original album).
grant update (score) on public.track_ratings to authenticated;

grant delete on public.track_ratings to authenticated;


-- 6. track_stats: average and count per song ------------------------------------

create view public.track_stats
-- security_invoker, as in 003: the view runs with the rights of whoever queries it, so the
-- RLS on track_ratings still applies.
with (security_invoker = true)
as
select
  recording_mbid,
  round(avg(score), 2) as average_score,
  count(*)::integer as rating_count
from public.track_ratings
group by recording_mbid;

comment on view public.track_stats is 'Average score and rating count per song (recording).';

revoke all on public.track_stats from anon, authenticated;
grant select on public.track_stats to anon, authenticated;
