-- 001_profiles.sql
-- Public profile (username) for every user. Run once in the Supabase SQL editor.

-- 1. The table ---------------------------------------------------------------

create table public.profiles (
  -- Same id as the auth user. Deleting the user deletes the profile too.
  id uuid primary key references auth.users (id) on delete cascade,
  -- 3-20 characters: lowercase letters, digits, underscore. Unique across all users.
  username text not null unique
    constraint username_format check (username ~ '^[a-z0-9_]{3,20}$'),
  created_at timestamptz not null default now()
);

comment on table public.profiles is 'Public profile for each user. Rows are created by the on_auth_user_created trigger.';


-- 2. Create the profile automatically on sign up -----------------------------

-- security definer: runs with the rights of the function's owner, not of the user signing up,
-- so it can insert even though users themselves may not (see the policies below).
-- set search_path = '': names must be fully qualified (public.profiles), so nobody can
-- trick it into using a different "profiles" table from another schema.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (new.id, lower(new.raw_user_meta_data ->> 'username'));
  return new;
end;
$$;

-- If the insert fails (username taken, wrong format, missing), the whole sign-up fails
-- and no auth user is created: there is never a user without a profile.
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- 3. Row Level Security ------------------------------------------------------

alter table public.profiles enable row level security;

-- Anyone, logged in or not, can read profiles (usernames are public: /user/:username).
create policy "Profiles are readable by everyone"
  on public.profiles
  for select
  to anon, authenticated
  using (true);

-- A logged-in user can update only their own row, and can't change it into someone else's.
create policy "Users can update their own profile"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- No insert or delete policies: with RLS on, that means nobody can insert or delete
-- through the API. Inserting is done by the trigger; deleting happens through the
-- cascade when the auth user is deleted.


-- 4. Grants --------------------------------------------------------------------
-- RLS decides WHICH ROWS a role may touch; grants decide whether the role may use the
-- table AT ALL (and which columns). Some projects grant everything on new tables
-- automatically, others grant nothing. Start from nothing and grant exactly what's needed.

revoke all on public.profiles from anon, authenticated;

grant select on public.profiles to anon, authenticated;

-- Only the username can be changed; id and created_at can't, not even on your own row.
grant update (username) on public.profiles to authenticated;
