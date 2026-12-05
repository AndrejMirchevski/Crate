-- 006_album_release_date.sql
-- The album's first release date in the rating snapshot, for "Best new releases" on the charts.
-- Run once in the Supabase SQL editor, after 005_crate_artists.sql.
--
-- Ratings saved before this migration have no date (null) until they are saved again, so
-- those albums are missing from "Best new releases" until then. Nothing can fill them in
-- from SQL: the dates are in MusicBrainz, not in our database.

-- 1. The column -----------------------------------------------------------------

alter table public.ratings add column album_release_date date;

comment on column public.ratings.album_release_date is
  'Snapshot: the album''s first release date, only when MusicBrainz has a full date (otherwise null).';

-- The client may write it with a rating and change it with the rest of the snapshot
-- (the column-level grants from 002 list every column the client may write).
grant insert (album_release_date), update (album_release_date) on public.ratings to authenticated;


-- 2. album_stats with the release date --------------------------------------------
-- Same view as in 003, plus album_release_date as the LAST column: create or replace only
-- allows adding columns at the end, and it keeps the grants and the views built on top of
-- album_stats (chart_genres, crate_artists).
--
-- The date gets its own vote instead of joining the snapshot vote. Ratings saved before this
-- migration have no date, so as part of the snapshot they would outvote newer ratings that do
-- (3 old ratings without a date beat 1 new one with it). Here only ratings WITH a date vote,
-- and the date most of them agree on wins (on a tie, the one that was there first), so one
-- fake date can't move an album once the honest one has more votes.

create or replace view public.album_stats
with (security_invoker = true)
as
with snapshot_votes as (
  select
    release_group_mbid,
    album_title,
    album_artist,
    album_year,
    album_type,
    album_genres,
    count(*) as votes,
    min(created_at) as first_seen
  from public.ratings
  group by release_group_mbid, album_title, album_artist, album_year, album_type, album_genres
),
winning_snapshot as (
  select distinct on (release_group_mbid)
    release_group_mbid,
    album_title,
    album_artist,
    album_year,
    album_type,
    album_genres
  from snapshot_votes
  order by release_group_mbid, votes desc, first_seen asc
),
scores as (
  select
    release_group_mbid,
    round(avg(score), 2) as average_score,
    count(*)::integer as rating_count
  from public.ratings
  group by release_group_mbid
),
release_date_votes as (
  select
    release_group_mbid,
    album_release_date,
    count(*) as votes,
    min(created_at) as first_seen
  from public.ratings
  where album_release_date is not null
  group by release_group_mbid, album_release_date
),
winning_release_date as (
  select distinct on (release_group_mbid)
    release_group_mbid,
    album_release_date
  from release_date_votes
  order by release_group_mbid, votes desc, first_seen asc
)
select
  s.release_group_mbid,
  s.average_score,
  s.rating_count,
  w.album_title,
  w.album_artist,
  w.album_year,
  w.album_type,
  w.album_genres,
  d.album_release_date -- null when no rating has a date yet
from scores s
join winning_snapshot w using (release_group_mbid)
-- left join: albums without a date stay in album_stats (they're only left out of "new releases").
left join winning_release_date d using (release_group_mbid);
