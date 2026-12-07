-- 011_album_of_the_day.sql
-- "Album of the day" for the home page: one function that picks today's album from our own
-- ratings and finds its highest-rated song. No MusicBrainz calls: everything it needs is in the
-- rating snapshots (002, 006) and the song ratings (007).
-- Run once in the Supabase SQL editor, after 001-010.


-- 1. Index: "the song ratings made on this album" --------------------------------------------------
-- The function looks up the songs of ONE album on every home page visit. 007 only indexed
-- track_ratings by recording and by user, so without this it would read the whole table.
create index track_ratings_by_album on public.track_ratings (release_group_mbid);


-- 2. The function -------------------------------------------------------------------------------
--
-- How the album is picked:
--   - Candidates: the top 20 of "Best new releases" (first released in the last 90 days, at least
--     2 ratings, the same rules as /charts?period=new). If there are none, the top 20 of all time
--     (at least 1 rating, like /charts). Ranked like the charts: average, then more ratings.
--   - Today's album: candidate number (day number mod number of candidates), where the day number
--     is days since 1970-01-01. So it is the same for everyone all day, and the next day it is
--     the next candidate: as long as the candidates stay the same, no album repeats until all of
--     them have had their day.
--   - "Today" is the database's date in UTC, not the visitor's, so everyone gets the same album
--     at the same moment; it changes at midnight UTC (01:00 in Central Europe in winter).
--   - The candidates are numbered by album id, NOT by rank. A new rating that changes the order
--     inside the top 20 doesn't change today's album; only an album entering or leaving the top
--     20 can (the count, and so the numbering, changes). Nothing is stored, so that can happen
--     during a day.
--
-- Highest-rated song: of the songs rated ON this album (track_ratings.release_group_mbid), the one
-- with the best average in track_stats (any song with a rating: at least 1), then more ratings.
-- Its title is the snapshot title most of those ratings agree on (as in album_stats).
-- Returns no row when nobody has rated anything yet.
--
-- Why it's cheap:
--   - One request from the browser, one row back; no MusicBrainz, so no queue and no 503s.
--   - album_stats (a view that groups all ratings) is computed ONCE: the `stats` step is
--     `materialized`, so both candidate lists read the same result instead of each running the
--     view again. That aggregation is the same work as opening /charts.
--   - The song lookup only reads this album's song ratings (the index above) and one row of
--     track_stats per song.
create function public.album_of_the_day()
returns table (
  day date,
  release_group_mbid uuid,
  album_title text,
  album_artist text,
  album_year smallint,
  album_type text,
  average_score numeric,
  rating_count integer,
  from_new_releases boolean,
  track_recording_mbid uuid,
  track_title text,
  track_average_score numeric,
  track_rating_count integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with today as (
    select (now() at time zone 'utc')::date as day
  ),
  stats as materialized (
    select
      a.release_group_mbid, a.album_title, a.album_artist, a.album_year, a.album_type,
      a.average_score, a.rating_count, a.album_release_date
    from public.album_stats a
  ),
  new_releases as (
    select s.*, true as from_new_releases
    from stats s, today t
    where s.rating_count >= 2
      and s.album_release_date between t.day - 90 and t.day
    order by s.average_score desc, s.rating_count desc, s.album_title
    limit 20
  ),
  all_time as (
    select s.*, false as from_new_releases
    from stats s
    where not exists (select 1 from new_releases)
    order by s.average_score desc, s.rating_count desc, s.album_title
    limit 20
  ),
  candidates as (
    select * from new_releases
    union all
    select * from all_time
  ),
  numbered as (
    select
      c.*,
      row_number() over (order by c.release_group_mbid) - 1 as n,
      count(*) over () as total
    from candidates c
  ),
  pick as (
    select nb.*, t.day
    from numbered nb, today t
    where nb.n = (t.day - date '1970-01-01') % nb.total
  )
  select
    p.day,
    p.release_group_mbid,
    p.album_title,
    p.album_artist,
    p.album_year,
    p.album_type,
    p.average_score,
    p.rating_count,
    p.from_new_releases,
    song.recording_mbid,
    song.track_title,
    song.average_score,
    song.rating_count
  from pick p
  -- left join: the album is still returned when none of its songs is rated yet (song is null).
  left join lateral (
    select
      ts.recording_mbid,
      ts.average_score,
      ts.rating_count,
      (
        select tr.track_title
        from public.track_ratings tr
        where tr.recording_mbid = ts.recording_mbid
          and tr.release_group_mbid = p.release_group_mbid
        group by tr.track_title
        order by count(*) desc, min(tr.created_at)
        limit 1
      ) as track_title
    from public.track_stats ts
    where ts.recording_mbid in (
      select r.recording_mbid
      from public.track_ratings r
      where r.release_group_mbid = p.release_group_mbid
    )
    order by ts.average_score desc, ts.rating_count desc, track_title
    limit 1
  ) song on true;
$$;

comment on function public.album_of_the_day() is
  'Today''s album (UTC): one of the top 20 best new releases, or of the top 20 of all time if there are none, chosen by day number; with its highest-rated song. No row when nothing is rated.';

-- security invoker: runs with the caller's rights, so the RLS on ratings and track_ratings still
-- applies (both are readable by everyone). Visitors who aren't logged in see the home page too.
revoke execute on function public.album_of_the_day() from public, anon, authenticated;
grant execute on function public.album_of_the_day() to anon, authenticated;
