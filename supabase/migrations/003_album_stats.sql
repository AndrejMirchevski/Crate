-- 003_album_stats.sql
-- Per-album statistics for the charts page. Run once in the Supabase SQL editor, after 002_ratings.sql.
-- Views only: no data is copied, everything is computed from public.ratings when queried.

-- 1. album_stats: one row per rated album ------------------------------------

create view public.album_stats
-- security_invoker: the view runs with the rights of whoever queries it, so the RLS
-- policies on public.ratings still apply. (Without it, a view runs as its owner and
-- would bypass RLS.)
with (security_invoker = true)
as
with snapshot_votes as (
  -- Every rating carries a snapshot of the album. Group identical snapshots and count
  -- how many ratings "vote" for each version.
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
  -- DISTINCT ON keeps the FIRST row per album in the ORDER BY below:
  -- the version with the most votes; on a tie, the one that was there first.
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
)
select
  s.release_group_mbid,
  s.average_score,
  s.rating_count,
  w.album_title,
  w.album_artist,
  w.album_year,
  w.album_type,
  w.album_genres
from scores s
join winning_snapshot w using (release_group_mbid);

comment on view public.album_stats is
  'Average score and rating count per album, with the snapshot most ratings agree on.';


-- 2. chart_genres: the genres that occur in album_stats, for the genre filter -----------

create view public.chart_genres
with (security_invoker = true)
as
select genre, count(*)::integer as album_count
from public.album_stats, unnest(album_genres) as genre
group by genre;

comment on view public.chart_genres is 'Genres of the rated albums, with how many albums have each.';


-- 3. Grants --------------------------------------------------------------------
-- Read-only, for everyone (charts are public). The RLS on ratings, applied through
-- security_invoker, already allows anon and authenticated to read every rating.

revoke all on public.album_stats, public.chart_genres from anon, authenticated;
grant select on public.album_stats, public.chart_genres to anon, authenticated;
