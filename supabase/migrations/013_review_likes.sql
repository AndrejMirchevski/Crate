-- 013_review_likes.sql
-- Likes on reviews (album ratings that have review text). Run once in the Supabase SQL editor,
-- after 012_album_of_the_day_weighted.sql.

-- 1. The table ---------------------------------------------------------------------

create table public.review_likes (
  -- Deleting a profile (i.e. the user, see 001) deletes their likes.
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Deleting a rating deletes the likes on its review.
  rating_id uuid not null references public.ratings (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- One like per user per review. Also the index for "which of these reviews did I like".
  primary key (user_id, rating_id)
);

comment on table public.review_likes is 'Who liked which review. Public; you can only add or remove your own likes.';

-- "How many likes does this review have" (the count on every review), and what the cascade
-- from ratings uses to find a deleted rating's likes. The primary key starts with user_id, so it
-- can't help with either.
create index review_likes_by_rating on public.review_likes (rating_id);


-- 2. Rules a policy can't express ---------------------------------------------------------
--
-- "You can't like your own review" and "only reviews with text can be liked" depend on the
-- RATING's row, not on the like's own columns, so a check constraint can't say them (a check
-- only sees its own row). A trigger can look the rating up.
--
-- Race: someone likes a review at the same moment its author clears the review text. Without a
-- lock, the like could check "has text" just before the author's update commits, and end up on
-- a rating without a review. So the trigger reads the rating FOR SHARE: the author's UPDATE has
-- to wait until the like's transaction has finished (and its delete trigger below then sees and
-- removes the like), and a like that comes second waits for the UPDATE and then sees the new row
-- (no review) and is refused.
--
-- security definer: FOR SHARE needs the UPDATE privilege on ratings, and the RLS update policy
-- only matches your OWN ratings, so as the liker it would find nothing. The function runs as its
-- owner instead. It is safe because it does one fixed thing: read one rating by id (ratings are
-- public anyway) and refuse or allow the insert. It can't be called directly: Postgres only runs a
-- function that returns `trigger` as a trigger. search_path = '' like the others, so every name is
-- written in full and nothing can be swapped in.
create function public.check_review_like()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  author uuid;
  has_review boolean;
begin
  select r.user_id, r.review is not null
    into author, has_review
    from public.ratings as r
    where r.id = new.rating_id
    for share;

  -- Our own SQLSTATEs ('CR' for Crate, like CR409 in 008), so the app can tell the cases apart.
  if not found then
    raise exception 'That review no longer exists.' using errcode = 'CR404';
  end if;
  if author = new.user_id then
    raise exception 'You can''t like your own review.' using errcode = 'CR403';
  end if;
  if not has_review then
    raise exception 'Only reviews with text can be liked.' using errcode = 'CR422';
  end if;
  return new;
end;
$$;

create trigger review_likes_check
  before insert on public.review_likes
  for each row execute function public.check_review_like();

-- When an author removes their review text (keeping only the score), it is no longer a review,
-- so its likes go. If they write a new review later, it starts from 0 likes.
-- security definer: this runs as the AUTHOR (their update fired it), but the likes belong to other
-- users, and the delete policy below only lets you delete your own likes. RLS would quietly
-- delete nothing. Again one fixed statement, only for the row that was just updated.
create function public.remove_likes_without_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.review_likes where rating_id = new.id;
  return null; -- ignored for AFTER triggers
end;
$$;

-- `update of review` + the WHEN clause: only fires when a review actually becomes empty, not on
-- every score change.
create trigger ratings_remove_likes_without_review
  after update of review on public.ratings
  for each row
  when (old.review is not null and new.review is null)
  execute function public.remove_likes_without_review();


-- 3. Row Level Security -----------------------------------------------------------------

alter table public.review_likes enable row level security;

-- Likes are public (the counts are shown to everyone, also logged out).
create policy "Review likes are readable by everyone"
  on public.review_likes
  for select
  to anon, authenticated
  using (true);

-- You can only like in your own name. (Whose review it is, is the trigger's job.)
create policy "Users can add their own likes"
  on public.review_likes
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- "Unlike": only your own likes.
create policy "Users can remove their own likes"
  on public.review_likes
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- No update policy and no update grant: a like is added or removed, never changed.


-- 4. Grants -------------------------------------------------------------------------------
-- Same pattern as before: start from nothing, grant exactly what the app needs.

revoke all on public.review_likes from anon, authenticated;

grant select on public.review_likes to anon, authenticated;
-- created_at always comes from the default.
grant insert (user_id, rating_id) on public.review_likes to authenticated;
grant delete on public.review_likes to authenticated;
