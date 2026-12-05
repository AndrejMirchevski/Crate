-- 005_crate_artists.sql
-- The artists whose albums are rated on Crate, for the "Artists on Crate" view of /new.
-- Run once in the Supabase SQL editor, after 003_album_stats.sql.
-- A view only: nothing is copied, it is computed from album_stats (and so from ratings) when queried.

create view public.crate_artists
-- security_invoker: runs with the rights of whoever queries it, so the RLS on ratings still applies.
with (security_invoker = true)
as
select
  album_artist as artist,
  count(*)::integer as album_count, -- how many of their albums are rated
  sum(rating_count)::integer as rating_count -- how many ratings those albums have together
from public.album_stats
-- album_artist is the artist credit from the album's winning snapshot (see 003), e.g.
-- "Radiohead" or "Simon & Garfunkel", spelled as MusicBrainz credits it.
group by album_artist;

comment on view public.crate_artists is
  'Artists of the rated albums, with how many albums and ratings they have on Crate.';

-- Read-only, for everyone, like album_stats.
revoke all on public.crate_artists from anon, authenticated;
grant select on public.crate_artists to anon, authenticated;
