-- 009_username_search.sql
-- Searching users by username: one function (search_profiles) and one index for it.
-- Run once in the Supabase SQL editor, after 001-008.


-- 1. The search function -------------------------------------------------------------------------
--
-- Why a function and not a plain PostgREST query (.from('profiles').ilike(...)):
--   - "Prefix matches first" needs ORDER BY on an expression (does the username START with the
--     query?). PostgREST can only order by columns. Without it, LIMIT 20 on "contains" matches
--     could keep 20 names that merely contain the query and drop a name that starts with it.
--   - The number of ratings per user comes from the same query (a subquery per row, at most 20
--     rows, each answered by an index), so it is ONE request, not one per user.
--
-- Escaping: in LIKE, % means "any text" and _ means "any one character". The query is put into
-- a LIKE pattern, so those two (and the escape character \ itself) are escaped first: a search
-- for "a_b" finds the username "a_b", not "axb". This is done HERE, where the text becomes a
-- pattern, so it also holds for anyone calling the function directly through the API.
-- \ is LIKE's default escape character; standard_conforming_strings is on, so '\' is one
-- backslash. The \ is replaced first, otherwise the \ added before % and _ would be doubled.
--
-- Case-insensitive: usernames are stored lowercase (001's check), so the query is lowercased
-- and LIKE is enough (no ILIKE needed).
--
-- security invoker: runs with the caller's rights, so the RLS policies and grants of profiles
-- and ratings still apply (both are readable by everyone, logged in or not).
-- stable: only reads, so Postgres may treat it as a query.
create function public.search_profiles(search text)
returns table (username text, created_at timestamptz, rating_count bigint)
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
    -- Album ratings, like the profile header. Uses the index of 002's unique (user_id, ...).
    (select count(*) from public.ratings r where r.user_id = p.id) as rating_count
  from public.profiles p, term
  where term.escaped <> ''
    and p.username like '%' || term.escaped || '%'
  -- true sorts after false, so DESC puts prefix matches first; then alphabetical, which also
  -- puts an exact match first among the prefix matches (it's the shortest of them).
  order by (p.username like term.escaped || '%') desc, p.username
  limit 20;
$$;

comment on function public.search_profiles(text) is
  'Usernames containing the search text (case-insensitive, no wildcards), prefix matches first, max 20, with their number of album ratings.';

-- Usernames are public (anyone can read profiles), so logged-out visitors may search too.
revoke execute on function public.search_profiles(text) from public, anon, authenticated;
grant execute on function public.search_profiles(text) to anon, authenticated;


-- 2. Index --------------------------------------------------------------------------------------
--
-- The unique index on username (from 001) is a B-tree. A B-tree can't help with
-- LIKE '%dre%' (the start of the name is unknown, so there's no place in the sorted order to
-- start from). It can only help LIKE 'and%' when the database uses the "C" collation (or the
-- index is built with text_pattern_ops), and never LIKE '%dre%'. So without another index,
-- every search would read the whole profiles table.
--
-- A trigram index (pg_trgm) can: it splits each username into 3-letter pieces
-- ("andrej" -> "  a", " an", "and", "ndr", "dre", "rej", "ej ") and finds the names that have
-- all the pieces of the query. It serves LIKE '%...%' and LIKE '...%' alike.
--
-- Honest limits:
--   - It only helps for queries of 3+ characters; a 2-character query has no whole trigram
--     inside the name, so Postgres reads the table anyway.
--   - With today's handful of users, Postgres will rightly ignore it and read the table (that's
--     faster for a few rows). It starts to pay off with thousands of users.
--   - It makes each sign-up (an insert into profiles) slightly slower. Sign-ups are rare.
--
-- Supabase keeps extensions in the "extensions" schema.
create extension if not exists pg_trgm with schema extensions;

create index profiles_username_trgm
  on public.profiles
  using gin (username extensions.gin_trgm_ops);
