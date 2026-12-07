-- 010_profile_personalization.sql
-- A bio and a profile picture for every user: two columns on profiles, a Storage bucket for the
-- pictures, the Storage policies, and search_profiles (009) returning the picture too.
-- Run once in the Supabase SQL editor, after 001-009.


-- 1. Columns on profiles -------------------------------------------------------------------------

alter table public.profiles
  -- Optional. Empty text is stored as null (the app sends null), so "no bio" has one form.
  -- char_length counts characters; the app counts UTF-16 units (an emoji is 2 there, 1 here),
  -- so the app's limit is never looser than this one.
  add column bio text
    constraint bio_length check (bio is null or char_length(bio) between 1 and 300),

  -- Where the picture is in the "avatars" bucket, e.g. '<user id>/1733580000000.webp'.
  -- null = no picture (the app draws one from the username).
  -- The check pins it to the owner's own folder and to the names the app creates. The app builds
  -- the picture's URL from this text, so without the check a user could store e.g.
  -- '../../something' and make everyone's browser load some other address on our Supabase domain.
  -- (A check constraint may use other columns of the same row, here id.)
  add column avatar_path text
    constraint avatar_path_format check (
      avatar_path is null
      or avatar_path ~ ('^' || id::text || '/[0-9]{1,16}\.(webp|jpg)$')
    );

comment on column public.profiles.bio is 'Optional, up to 300 characters, shown on the profile as plain text.';
comment on column public.profiles.avatar_path is 'Path of the profile picture in the avatars bucket (<user id>/<version>.webp|jpg), or null.';

-- Grants: 001 granted SELECT on the whole table, which covers new columns too, so everyone can
-- already read bio and avatar_path. UPDATE was granted per column (only username), so the new
-- columns need their own grant. RLS (001's "Users can update their own profile") still decides
-- WHICH row: only your own. Together: a user can change these two columns of their own row and
-- nothing else (not id, not created_at, not anyone else's bio).
grant update (bio, avatar_path) on public.profiles to authenticated;


-- 2. The Storage bucket --------------------------------------------------------------------------
--
-- Buckets are rows in storage.buckets, so it can be created here instead of in the dashboard.
--   public = true: anyone can DOWNLOAD a file by its URL (/storage/v1/object/public/avatars/...),
--     without a policy and without logging in. Profile pictures are public, like usernames.
--     Public only means reading; uploading, replacing and deleting still go through the
--     policies below.
--   file_size_limit: the app uploads a 256x256 picture (about 10-40 kB). The 5 MB limit in the
--     app applies to the file the user PICKS, before it is shrunk. 512 kB here means the bucket
--     can't be used to store big files by calling the API directly.
--   allowed_mime_types: only what the app uploads (WebP, or JPEG where the browser can't make WebP).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp', 'image/jpeg']);


-- 3. Storage policies ----------------------------------------------------------------------------
--
-- Files are rows in storage.objects; RLS is already on for that table (Supabase sets it up).
-- Each file's `name` is its path inside the bucket, e.g. '<user id>/1733580000000.webp'.
-- storage.foldername(name) splits the path into its folders: {'<user id>'}. So
--   (storage.foldername(name))[1] = (select auth.uid())::text
-- means "the first folder is the logged-in user's own id". Every policy checks the bucket too,
-- because storage.objects holds the files of ALL buckets.
-- (select auth.uid()) instead of auth.uid(): Postgres runs it once per query, not once per row.
--
-- With no policy for anon, logged-out visitors can't upload, change or delete anything.
-- Downloads don't need a policy: the bucket is public (see above).

-- Upload: only into your own folder. WITH CHECK looks at the new row (the file being created).
create policy "Users can upload their own avatar"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Replace (overwrite or move a file): USING picks which existing files you may touch (yours),
-- WITH CHECK what they may become (still in your folder), so a file can't be moved to someone
-- else's folder. The app doesn't replace files today (each new picture gets a new name, see the
-- app's ProfilesService), but the rule holds for anyone calling the API.
create policy "Users can replace their own avatar"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Delete: only files in your own folder.
create policy "Users can delete their own avatar"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Select through the API (listing files, and Storage needs it to find a file before deleting or
-- overwriting it): only your own folder. Public downloads don't use this policy, so this doesn't
-- hide anyone's picture; it only stops the API from listing everyone's files.
create policy "Users can see their own avatar files"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );


-- 4. search_profiles also returns the picture ---------------------------------------------------
--
-- So the Users search shows pictures without one extra request per user. A function's result
-- columns can't be changed with "create or replace", so it is dropped and created again (same
-- body as 009 plus p.avatar_path), and its grants are given again (dropping removes them).
drop function public.search_profiles(text);

create function public.search_profiles(search text)
returns table (username text, created_at timestamptz, rating_count bigint, avatar_path text)
language sql
stable
security invoker
set search_path = ''
as $$
  with term as (
    select replace(replace(replace(lower(trim(search)), '\', '\\'), '%', '\%'), '_', '\_') as escaped
  )
  select
    p.username,
    p.created_at,
    (select count(*) from public.ratings r where r.user_id = p.id) as rating_count,
    p.avatar_path
  from public.profiles p, term
  where term.escaped <> ''
    and p.username like '%' || term.escaped || '%'
  order by (p.username like term.escaped || '%') desc, p.username
  limit 20;
$$;

comment on function public.search_profiles(text) is
  'Usernames containing the search text (case-insensitive, no wildcards), prefix matches first, max 20, with their number of album ratings and their picture.';

revoke execute on function public.search_profiles(text) from public, anon, authenticated;
grant execute on function public.search_profiles(text) to anon, authenticated;
