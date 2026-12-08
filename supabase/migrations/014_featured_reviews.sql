-- 014_featured_reviews.sql
-- "Featured reviews" on the home page: the 5 best recent reviews. Run once in the Supabase SQL
-- editor, after 013_review_likes.sql.
--
-- Which reviews can be featured: written in the last 14 days (the rating's created_at, the same date
-- the app shows) and at least 150 characters long.
--
-- 1. Each of them gets a score:
--
--      score = 3 * ln(1 + likes)                    likes
--            + least(length, 1000) / 1000           length, capped: 0.15 to 1
--            + 1 - age / 14 days                    recency: 1 just written, 0 at 14 days
--
--    - Likes weigh the most. One like is already 3 * ln 2 = 2.08, more than length and recency can
--      ever make up between two reviews (at most 0.85 + 1 = 1.85). So a review with a like always
--      ranks above one without, and length and recency only decide between reviews with the
--      same number of likes. The logarithm makes each extra like count a bit less (1 like 2.08,
--      2 likes 3.30, 5 likes 5.38, 10 likes 7.19), so a handful of friends can't make one review
--      unbeatable.
--    - Length is capped at 1000 characters: a long review earns a little, an essay earns no more.
--    - Recency goes down evenly over the 14 days, so a new review gets its turn.
--
--    Example (today, four reviews):
--      A: 2 likes, 400 characters, 3 days old   3.30 + 0.40 + 0.79 = 4.48
--      B: 0 likes, 1800 characters, today       0    + 1.00 + 1.00 = 2.00
--      C: 1 like,  160 characters, 13 days old  2.08 + 0.16 + 0.07 = 2.31
--      D: 2 likes, 900 characters, 1 day old    3.30 + 0.90 + 0.93 = 5.12  (same user as A)
--    Ranking: D, A, C, B. But D and A are by the same user, so A is skipped (see 2):
--    featured are D, C, B.
--
-- 2. At most one review per user and one per album: go down the ranking and take a review only if
--    its user and its album haven't been taken yet, until there are 5. This needs a loop
--    (plpgsql), because whether a review can be taken depends on the ones taken before it. Doing
--    it with two window functions ("best per user", then "best per album") would drop too much:
--    if user A's best review loses its album to user B, A's next-best review, on another album,
--    should get the place, and two filters in a row never look at it.
--
-- 3. Also returned: like count and whether the person asking liked it (auth.uid(), null when
--    logged out), so the home page needs ONE request for everything.


-- The ratings with a review from the last few days, newest first. Partial index: ratings without a
-- review (most of them) aren't in it at all. Without it, Postgres would read every rating to find
-- the recent ones (with few ratings it does that anyway, rightly; this is for later).
create index ratings_recent_reviews on public.ratings (created_at desc) where review is not null;


create function public.featured_reviews()
returns table (
  rating_id uuid,
  user_id uuid,
  username text,
  avatar_path text,
  release_group_mbid uuid,
  album_title text,
  album_artist text,
  score numeric,
  review text,
  created_at timestamptz,
  like_count integer,
  liked_by_me boolean,
  featured_score numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
-- (Above: the output columns are also variables in here, with the same names as table columns
-- (user_id, score, ...). The directive tells plpgsql that a bare name means the column. The query
-- also writes every column with a table alias, and its own names (like_total, my_like, points)
-- differ from the output columns, so nothing can be read the wrong way.)
declare
  candidate record;
  taken_users uuid[] := '{}';
  taken_albums uuid[] := '{}';
  taken integer := 0;
begin
  for candidate in
    with recent as (
      select
        r.id, r.user_id, r.release_group_mbid, r.album_title, r.album_artist, r.score, r.review,
        r.created_at, p.username, p.avatar_path,
        (select count(*) from public.review_likes l where l.rating_id = r.id)::integer as like_total,
        exists (
          select 1 from public.review_likes l
          where l.rating_id = r.id and l.user_id = (select auth.uid())
        ) as my_like
      from public.ratings r
      join public.profiles p on p.id = r.user_id
      where r.review is not null
        and r.created_at > now() - interval '14 days'
        and char_length(r.review) >= 150
    )
    select
      rc.*,
      -- All numeric (ln of a numeric, extract gives numeric), so round(..., 3) works.
      round(
        3 * ln(1 + rc.like_total::numeric)
        + least(char_length(rc.review), 1000) / 1000.0
        + 1 - extract(epoch from now() - rc.created_at) / extract(epoch from interval '14 days'),
        3
      ) as points
    from recent rc
    -- Ties: the newer review, then the id, so the order is always the same.
    order by points desc, rc.created_at desc, rc.id
  loop
    continue when candidate.user_id = any(taken_users)
               or candidate.release_group_mbid = any(taken_albums);

    taken_users := taken_users || candidate.user_id;
    taken_albums := taken_albums || candidate.release_group_mbid;

    rating_id := candidate.id;
    user_id := candidate.user_id;
    username := candidate.username;
    avatar_path := candidate.avatar_path;
    release_group_mbid := candidate.release_group_mbid;
    album_title := candidate.album_title;
    album_artist := candidate.album_artist;
    score := candidate.score;
    review := candidate.review;
    created_at := candidate.created_at;
    like_count := candidate.like_total;
    liked_by_me := candidate.my_like;
    featured_score := candidate.points;
    return next; -- adds this row to the result; rows come out in ranking order

    taken := taken + 1;
    exit when taken = 5;
  end loop;
end;
$$;

comment on function public.featured_reviews() is
  'The 5 best reviews of the last 14 days (150+ characters), at most one per user and one per album. Score: 3 * ln(1 + likes) + least(length, 1000) / 1000 + (1 - age / 14 days).';

-- security invoker: RLS and the grants on ratings, profiles and review_likes still apply (all three
-- are readable by everyone). Executable by anon too: the home page works logged out.
revoke execute on function public.featured_reviews() from public, anon, authenticated;
grant execute on function public.featured_reviews() to anon, authenticated;
