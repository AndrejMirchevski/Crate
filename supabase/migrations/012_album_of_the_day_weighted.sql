-- 012_album_of_the_day_weighted.sql
-- "Album of the day" becomes a weighted pick: better albums come up more often, instead of every
-- candidate taking its turn. Replaces the function from 011; the candidates, the highest-rated
-- song and the columns returned are unchanged, so the app needs no change.
-- Run once in the Supabase SQL editor, after 011.
--
-- 1. Each candidate gets a weight:
--
--      weight = max( max(average - 2, 0)^2 * ln(1 + number of ratings),  0.1 )
--
--    - (average - 2)^2: quality counts the most. Squared, so a 5.0 (3^2 = 9) weighs 9 times as
--      much as a 3.0 (1^2 = 1) with the same number of ratings.
--    - max(..., 0): without it the square would grow again BELOW 2 stars, and a 0.5 album
--      ((-1.5)^2 = 2.25) would be picked more often than a 3.0 one.
--    - ln(1 + count): more ratings, more trust, but slowly: 2 ratings give 1.10, 10 give 2.40,
--      100 give 4.62. So a popular album can't take over just by being popular.
--    - at least 0.1: every candidate keeps a small chance (albums at 2 stars or below).
--    An album's chance is its weight divided by the sum of all the candidates' weights.
--
-- 2. The draw: md5 of today's date (UTC, "YYYY-MM-DD"), its first 8 hex digits read as a number
--    and divided by 2^32, gives r between 0 and 1. It looks random, but the same date always
--    gives the same r, so everyone gets the same album and nothing has to be stored.
--
-- 3. The walk: line the candidates up (by album id) and add up their weights; today's album is
--    the first one whose running total passes r * total. Each album covers a stretch of the line
--    as long as its weight, so the chance of landing on it is exactly weight / total.
--
-- Unlike 011, days are independent draws: the same album can come up several days in a row.
-- And because the weights decide where each stretch ends, a rating added, changed or removed on
-- ANY candidate during the day can change today's album (in 011 only a change of which albums
-- are in the top 20 could).


create or replace function public.album_of_the_day()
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
  weighted as (
    select
      c.*,
      greatest(
        power(greatest(c.average_score - 2, 0), 2) * ln(1 + c.rating_count::numeric),
        0.1
      ) as weight
    from candidates c
  ),
  cumulative as (
    select
      w.*,
      sum(w.weight) over (order by w.release_group_mbid) as running_total, -- up to and including this one
      sum(w.weight) over () as total
    from weighted w
  ),
  draw as (
    -- to_char, not day::text: the text of a date depends on the DateStyle setting.
    -- ('x' || hex)::bit(32)::bigint reads 8 hex digits as a number from 0 to 2^32 - 1.
    select
      t.day,
      ('x' || substr(md5(to_char(t.day, 'YYYY-MM-DD')), 1, 8))::bit(32)::bigint / 4294967296.0 as r
    from today t
  ),
  pick as (
    select c.*, d.day
    from cumulative c, draw d
    where c.running_total > d.r * c.total
    order by c.release_group_mbid
    limit 1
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
  'Today''s album (UTC): a draw seeded by the date among the top 20 best new releases (else the top 20 of all time), weighted by max(max(average - 2, 0)^2 * ln(1 + ratings), 0.1); with its highest-rated song. No row when nothing is rated.';

-- "create or replace" keeps the grants from 011 (anon and authenticated may execute it).
