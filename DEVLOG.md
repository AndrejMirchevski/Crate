# Devlog

## 2026-11-27

- Created the Angular project (SCSS, routing, no SSR).
- Pushed to GitHub. Had to merge GitHub's auto-generated README with the local repo.

## 2026-11-29

- Proposal approved.
- Connected the repo to Netlify.
- The first deploy failed because the publish directory was `dist/` instead of
  `dist/crate/browser`. Fixed by adding `netlify.toml` with the correct publish path.
- Added `_redirects` so deep links (e.g. refreshing on `/album/123`) serve
  `index.html` instead of a 404.
- Made the Netlify project public, because new Netlify projects start private.
- Page skeleton: generated empty page components (home, album, artist, user,
  charts, for-you, not-found) with the Angular CLI and added routes with page
  titles. `**` goes last and shows not-found. Replaced the welcome page with a
  simple nav and a router-outlet.
- MusicBrainz service (`core/musicbrainz.service.ts`): all MusicBrainz calls go
  through one request queue so the app never exceeds 1 request/second. A
  `Subject` collects the requests and `concatMap` sends them one at a time; each
  one waits for the response and a 1100 ms timer before the next goes out. A
  failed request doesn't stop the queue. Unit-tested with fake timers.
- Album search on the home page: search input with `debounceTime(400)`,
  queries under 2 characters ignored, `distinctUntilChanged`, and `switchMap` so
  a new search cancels the older one. State is kept in signals (`toSignal`),
  with loading, no-results and error states.
- Known gap: `switchMap` skips a search still waiting in the queue, but a
  request already sent to MusicBrainz is not cancelled (its response is just
  ignored), so it still uses up its slot.
- Rate limiting and errors in `MusicBrainzService`: a 503 is retried up to 3
  times, waiting for the `Retry-After` header (capped at 30 s) or otherwise
  backing off 2 s, 4 s, 8 s. The retry wraps the queue instead of living inside
  it, so each retry is a new job at the back of the queue and keeps the
  1 request/second limit; the wait happens outside the queue so it doesn't
  block other searches. Status 0 (network/CORS error) counts as a 503. 404 and
  400 are not retried. Callers only ever get a `MusicBrainzError` with a
  user-readable message, which the home page shows ("MusicBrainz is busy, try
  again in a moment."). If the browser is offline (`navigator.onLine` is false)
  a status-0 error becomes kind `offline` ("You're offline. Check your
  connection.") and is not retried.
- Known limit: `Retry-After` is only readable if MusicBrainz exposes it over
  CORS; otherwise the 2/4/8 s backoff is always used.
- Caching in `MusicBrainzService`: successful responses are cached in memory by
  full URL, with a TTL parameter on `get()` (searches 10 min via
  `SEARCH_TTL_MS`; `DETAILS_TTL_MS` = 7 days is ready for the album/artist
  methods that don't exist yet). The layers are cache -> in-flight sharing ->
  retry -> queue -> HttpClient. The cache is outermost so a hit never enters the
  queue and doesn't use up a 1.1 s slot, and it sits outside the retry so it only
  sees the final result. `defer` does the cache lookup at subscribe time, `tap`
  stores only successes (errors are never cached), and `share()` + `finalize`
  make simultaneous identical requests share one HTTP call and one set of
  retries. `searchAlbums` lowercases the query so "Discovery" and "discovery"
  share one cache entry.
- My mistake while testing the cache: the test "after all retries fail, nothing
  is cached either" failed. The service was right and the test was wrong: the
  last failed attempt had just been sent, so the new request was still waiting
  out the 1.1 s queue gap. Fixed by advancing the timers by `MIN_GAP_MS` before
  checking.
- Known limits of the cache: expired entries are only removed when the same URL
  is requested again (memory grows slowly with many different searches), cached
  objects are shared rather than copied, and it is lost on reload (IndexedDB
  comes later).
- Album page at `/album/:mbid`. Two new service methods, both cached for 7 days
  (`DETAILS_TTL_MS`): `getAlbum` (release group with artist credits, genres and
  releases) and `getRelease` (one release with its tracklist). One page makes
  two MusicBrainz requests in sequence, because a release group has no
  tracklist of its own: first the album, then the chosen release. The queue puts
  them at least 1.1 s apart, so the album info shows first and the tracklist a
  moment later. A revisit within 7 days makes no requests. The cover comes from
  the Cover Art Archive as a plain `<img>` (a different service, so not through
  the queue), with a placeholder if it fails to load.
- `pickRelease` chooses the edition for the tracklist: official releases first
  (falls back to all if none is official), then the earliest date; undated
  releases go last and ties keep MusicBrainz's order.
- The mbid comes from the route as a signal `input()`
  (`withComponentInputBinding`), and `toObservable` + `switchMap` reload the page
  when it changes, so moving from one album to another works and cancels the
  old request. An id that isn't a UUID shows "not found" without asking
  MusicBrainz. The tab title becomes "<album title> · Crate" once the album has
  loaded. There's a placeholder box for ratings (Supabase, later).
- Known limit: the release-group lookup returns at most 25 releases (checked on
  the real API: OK Computer has many more but only 25 came back), so "earliest
  official" means earliest of those 25. The fix would be a paged browse request
  (`/release?release-group=...`), which costs extra queue slots.
- My test mistakes on the album page: the artist line had an extra space,
  because line breaks in the template ended up next to the join phrase (" & ").
  This was a real (if invisible) bug in the template, fixed by putting the
  `@for` on one line. A tracklist test expected spaces between the `<span>`s,
  which Angular removes (the spacing is done with CSS); that one was wrong in
  the test, which now reads each span separately.
- While checking the real API by hand, the second request, sent right after
  the first, failed (most likely a rate-limit answer); repeating it gave 200.
  This is the case the retry logic is for.
- Artist page at `/artist/:mbid`: header (name, type, country, life span,
  genres) and discography grouped by primary type, newest first, with small
  Cover Art Archive covers (lazy-loaded, placeholder on error) linking to the
  album page. Same patterns as the album page (route input, `switchMap`,
  loading/not-found/error states, tab title). Two MusicBrainz requests, the
  artist and the release-group browse, which don't depend on each other: both
  are queued at once and the queue sends them 1.1 s apart (vs. the album page,
  where the second has to wait for the first answer). For a person, the dates
  are labelled "Born – died" because MusicBrainz's life span means birth and
  death there, not years active. `groupDiscography` sorts copies, because the
  input is a cached response and `.sort()` changes the array in place.
- What the real data showed: a browse request for Radiohead returned
  `release-group-count: 587`, and the first 100 were 54 singles, 28 albums,
  13 EPs and 5 broadcasts, in no useful order. So with `limit=100` important
  albums can be missing for big artists; the page only said "Showing 100 of
  587 releases". Fixed in the next change.
- Discography fix: the main browse now uses `type=album|ep`, so the 100-item
  page is filled with albums and EPs instead of singles. Albums are split by
  `secondary-types` into Studio albums, Live, Compilations, Soundtracks and
  Other (Live beats Compilation beats Soundtrack when there are several); EPs
  stay one section. Singles are a separate `type=single` browse that is only
  requested when the user clicks "Show singles" (through the queue like
  everything else, with "Try again" on error, and hidden again on another
  artist). Each type combination is its own cache entry. The "Showing X of Y"
  note is kept per request. The list of covers, titles and years moved into a
  small `ReleaseGroupList` component, because the discography and the singles
  both use it. Broadcasts are no longer shown, since they aren't in `album|ep`.
- Checking this against the real API: one `type=album|ep` request returned 200
  with `secondary-types` (e.g. `["Compilation"]`), so the filter works. My next
  requests got "The MusicBrainz web server is currently busy" because I sent
  them too close together, so I stopped. It's still unconfirmed whether
  Radiohead's albums and EPs fit in one page of 100.

## 2026-12-01

- Accounts with Supabase (no ratings yet). Installed `@supabase/supabase-js`;
  the project URL and publishable key are in `src/environments/environment.ts`
  (one file: dev and production use the same project; the publishable key is
  meant to be public, RLS protects the data). `SupabaseService` is the only
  file that imports supabase-js, same rule as MusicBrainz.
- Database (`supabase/migrations/001_profiles.sql`, run in the SQL editor):
  `profiles` table (id -> auth.users with cascade delete, unique username
  checked against `^[a-z0-9_]{3,20}$`, created_at). A `security definer`
  trigger creates the profile from the sign-up metadata; if it fails, the
  whole sign-up fails, so there's never a user without a profile. RLS: anyone
  can read profiles, a user can update only their own row (`using` + `with
  check` on `auth.uid() = id`), no insert/delete policies so nobody can do
  that through the API. Explicit grants: `revoke all`, then `select` for
  anon/authenticated and column-level `update (username)` for authenticated.
- `AuthService` with signals (`user`, `profile`, `loading`, `isLoggedIn`)
  driven by `onAuthStateChange`. Its first event restores the session saved
  in localStorage, which is how a refresh keeps you logged in. Profile loading
  is started with `setTimeout`, because Supabase warns that calling it inside
  the callback can deadlock, and a version counter stops a slow profile load
  from overwriting a newer state (e.g. logging out meanwhile). After a
  successful log in the user is set immediately, so an instant redirect to
  /for-you isn't bounced by the guard. Usernames are checked before sign-up,
  because a failed trigger only gives a generic "Database error saving new
  user"; Supabase error codes are mapped to clear messages.
- /login and /signup pages with reactive forms. `authGuard` on /for-you waits
  for the saved session, then redirects to /login?returnUrl=...;
  `safeReturnUrl` only allows paths inside the app. `guestGuard` on /login and
  /signup sends logged-in users to the home page. The nav shows "Log in", or
  the username (linking to /user/:username) and "Log out", and nothing while
  the session is being checked, so "Log in" doesn't flash on refresh.
- Tested against the real Supabase project: sign up, refresh, log out/in,
  taken username and the /for-you guard all work, and the profile row is
  created.
- The initial bundle grew to 554 kB, over Angular's 500 kB warning budget,
  because supabase-js is needed at startup (the nav must know whether the user
  is logged in). Raised the warning budget to 700 kB in `angular.json`, with a
  comment explaining why.
- My test mistake: the nav test expected "andrej Log out" with a space, but
  Angular removes the whitespace between the `<a>` and the `<button>` (the
  gap comes from CSS). The same mistake as on the album page; the test now
  checks the link and the button separately.
- Not done yet: the album and artist pages still build Cover Art Archive URLs
  in components, which breaks the CLAUDE.md rule. Moving them into a service is
  the next commit.
- `CoverArtService` (`core/cover-art.service.ts`): the Cover Art Archive URLs
  are now built in one service, as CLAUDE.md requires, instead of inline in the
  album page and `ReleaseGroupList`. `releaseGroupFront(mbid, size)` takes
  250 or 500 and encodes the id. No behaviour change. The images still load
  through a plain `<img>`, so they don't use the MusicBrainz queue.
- Performance, step 0 (measure): dev-only timing logs in `MusicBrainzService`
  (`musicbrainz.debug.ts`, on with `isDevMode()`, so off in production). For
  each request: cache hit/shared/miss, requests ahead in the queue, queue
  wait, MusicBrainz response time, status and retries. Real logs from my home
  network: MusicBrainz answers in 0.05–0.3 s; the time goes to the ~1.1 s
  queue gap on pages with two requests, and to 503s that cost a 2 s backoff.
  The 503s came even when nothing had been sent for ~6 s, so they are
  MusicBrainz's own load limiting, not us sending too fast.
- Performance, step 1: the first retry after a 503 no longer waits 2 s. It
  rejoins the queue straight away, and the queue still keeps it at least
  1.1 s after the failed request, so the 1 request/second rule holds. Later
  retries wait 2 s, then 4 s (was 2/4/8 s); Retry-After still wins. This saves
  about 0.9 s per 503 when nothing else is queued (search, the album page's
  first request). It doesn't help when another request is already waiting
  (the artist page in the logs): the retry waits behind it either way, and
  only queue priority could change that.
- Fixed a mistake in my log format: a retry cancelled while waiting was
  counted as "0 retries". It now counts retries scheduled. My test mistake:
  I expected a retry to show "0 ahead", but it waits behind its own failed
  attempt, which is still in its 1.1 s gap, so "1 ahead" was correct.
- Performance, step 2: persistent cache in IndexedDB (`core/persistent-cache.ts`),
  written with the plain IndexedDB API (no new runtime dependency). Layers are
  now memory cache -> in-flight sharing -> stored cache -> retry -> queue. A
  reload or later visit reads the stored response instead of asking
  MusicBrainz, so it doesn't wait in the queue and can't hit a 503. Same TTLs as
  before (searches 10 min, album/artist 7 days); a stored hit is also put in
  memory with its original expiry. Only successes are stored. The lookup sits
  inside the shared observable, so identical calls during a slow lookup still
  make one request, and leaving during the lookup sends nothing. Expired rows
  are deleted on every page load, so the database doesn't keep growing. If
  IndexedDB can't be used (unsupported, blocked, broken), it acts as an empty
  cache and the app works as before. `PersistentCache` is an abstract class
  used as the injection token, so tests use an in-memory fake; the IndexedDB
  class itself is tested with `fake-indexeddb` (dev dependency only, because
  jsdom has no IndexedDB).
- Performance, step 3 (experiment, no code): could the album page manage with
  ONE request instead of two (release-group lookup, then the chosen release)?
  Tried the release browse
  `/release?release-group={mbid}&inc=recordings artist-credits release-groups genres&limit=100`
  with five real requests. It does contain everything the page shows,
  including the release group's genres. Findings:
  - MusicBrainz cuts browse responses with recordings at about 500 tracks, not
    at the limit: OK Computer returned 31 of 39 editions (483 tracks) even
    with `limit=100`. Big albums are always incomplete (the current lookup
    also stops, at 25 editions).
  - `inc=genres` puts genres and credits on every recording, about 1.2 kB per
    track, which is most of the size: 150 kB (American Football, 7 editions)
    to 870 kB (OK Computer) uncompressed, 12–88 kB over the network.
    Dropping it would also drop the album's genres.
  - The single response takes 0.4–0.9 s (vs ~0.2 s now), so the tracklist
    would appear sooner (~0.4–0.9 s instead of ~1.3 s) but the header later
    (instead of ~0.2 s).
  Decision: keep two requests. The gain is only on first visits (the
  IndexedDB cache makes revisits instant anyway), and it would store 5–30x more
  data per album. Skeleton loading states are the cheaper way to deal with the
  ~1.1 s tracklist wait.
- Performance, step 4: skeleton loading states instead of "Loading…" text,
  on the search results, the album page (whole page, then only the tracklist)
  and the artist page (header, discography, singles). Grey blocks in the shape
  and size of the real content (250px cover, h1, track rows, 64px list
  covers), so nothing jumps when the data arrives. One global `.skeleton` style
  (`src/styles/_skeleton.scss`) with a shimmer that is switched off when the OS
  asks for reduced motion. For screen readers, the blocks are `aria-hidden` and
  a `role="status"` element keeps the "Loading…" text in a visually hidden
  span. A `ReleaseGroupListSkeleton` component is used in the artist page's
  three lists; the album page defines its tracklist skeleton once in an
  `<ng-template>` and shows it twice with `NgTemplateOutlet`. This doesn't make
  loading faster: it makes the unavoidable ~1.1 s waits look shorter.
- Album ratings and reviews. Database (`supabase/migrations/002_ratings.sql`,
  run in the SQL editor): `ratings` table with score 0.5–5 in half steps
  (`numeric(2,1)` plus a check), optional review up to 5000 characters, a
  unique constraint so there is one rating per user per album, an index for
  "this album's ratings, newest first", and a trigger that keeps `updated_at`
  current. RLS: anyone can read; insert, update and delete only where
  `auth.uid() = user_id` (`with check` on insert/update so a rating can't be
  created in or handed to someone else's name). Grants as in 001, but by
  column: `id` and the dates always come from the database, and an update can
  only change the score, review and snapshot, not the user or the album. That
  is also why saving doesn't use Supabase's `upsert` (it rewrites every column
  on conflict, which the grant refuses): `RatingsService.save` does "update,
  else insert" itself.
- Album snapshot on each rating (title, artist, year, type, top 10 genres), so
  charts and recommendations can query our own database instead of asking
  MusicBrainz about every album at 1 request/second. It lives on the rating,
  not in a shared albums table, because the browser would have to write that
  table and RLS can't stop a user from overwriting an album everyone sees.
  Costs: some duplication, it can go stale, and it comes from the client.
- Two tabs saving at once: the unique constraint guarantees one rating. If both
  insert, the second gets a duplicate error (`23505`) and the service updates
  instead; if one tab deleted, the other's update finds nothing and inserts.
  Otherwise the last save wins.
- `RatingsService` (getAlbumRatings with usernames through the profiles foreign
  key, getMyRating, save, delete, summarize). A reusable `StarRating` component
  in `src/app/shared/`: half stars with the mouse (invisible left/right halves),
  one ARIA slider for the keyboard (arrows ±0.5, Home/End), and a read-only
  mode for display. The album page's ratings section (`AlbumRatings`) shows the
  average and count, the form (prefilled when editing, Save disabled without a
  score, "Saving…", errors as alerts, delete with confirmation), "Log in to
  rate" with `returnUrl` when logged out, and reviews newest first. The list
  and the form are `linkedSignal`s: they follow each load but can be changed
  locally after saving or deleting, so there's no reload.
- Tested against the real Supabase project: rating, editing, deleting, the
  average with two accounts and the logged-out view all work. I also tried
  signing up a second account with an email that was already used; Supabase
  correctly refused it (one email = one account).
- My mistakes: (1) a bug in `describeScore`, which said "1 out of 5 star"
  instead of "1 out of 5 stars"; I found it while writing its test. (2) A test
  timing mistake: `fixture.whenStable()` only waits for work Angular knows
  about, not for the code after `await save(...)` in the component, so the
  "Saved." test read the page too early. The test helper now lets pending
  promises finish (one `setTimeout` tick) before `whenStable()`.

## 2026-12-02

- User profile page at `/user/:username`. `ProfilesService.getByUsername`
  looks the profile up (usernames are stored lowercase, so it's
  case-insensitive; a name that can never exist is "not found" without asking
  the database), and `RatingsService.getUserRatings` loads that user's ratings.
  The header shows member since, number of ratings and the average score given.
  The list uses the album snapshot saved with each rating (title, artist, year),
  so it makes no MusicBrainz calls and doesn't wait in the queue. Covers come
  from `CoverArtService`. Sorting: newest first (default), highest score,
  lowest score (ties newest first); `sortRatings` sorts a copy. Reviews longer
  than 240 characters are collapsed to 3 lines with "Show more" / "Show less"
  (`aria-expanded`), and are shown as text, never HTML. On my own profile the
  heading is "Your ratings". Tab title is "<username> · Crate".
- The page loads the profile first and then the ratings (it needs the
  profile's id), each with `switchMap`, so switching to another user drops the
  old requests. States: skeleton (whole page, then only the ratings), not
  found, "No ratings yet.", and separate errors with "Try again" for the
  profile and for the ratings. I chose two requests over one joined query,
  because a join can't tell "user doesn't exist" from "user has no ratings".
- Tested against the real Supabase project: it works. Known limits: the average
  is computed in the browser, and a very long ratings list isn't paged.
- Charts page at `/charts`: the top 100 albums on Crate, from our own database
  only (no MusicBrainz calls). Database (`supabase/migrations/003_album_stats.sql`):
  a view `album_stats` with each album's average (2 decimals), rating count and
  snapshot, and a small view `chart_genres` (the genres of the rated albums,
  for the genre filter). Both use `security_invoker = true`, so the RLS on
  `ratings` still applies (a normal view runs as its owner and would bypass
  it); `revoke all`, then `grant select` to anon and authenticated.
- "Most common snapshot": ratings are grouped by album plus all snapshot
  columns, so each group counts how many ratings "vote" for that version;
  `DISTINCT ON (release_group_mbid)` with `ORDER BY votes DESC, first_seen ASC`
  keeps the version with the most votes (ties: the one that appeared first).
  So one fake snapshot can't change what everyone sees once the honest one has
  more ratings. Limits: with one rating that rating's snapshot is shown, and a
  1–1 tie goes to whoever rated first. I voted on the whole snapshot instead of
  per column with `mode()`, because `mode()` could mix title and artist from
  different ratings and breaks ties alphabetically (a fake "AAA…" title would
  win). The cost: honest snapshots whose genres changed over time split
  their votes.
- `ChartsService.getTopAlbums(filters)`: sorted by average, then more ratings,
  then title; at most 100. Filters: period (a year, a decade as year ≥ 2010 and
  ≤ 2019, or all time), genre (`contains`, i.e. `@>`), type (Album/EP) and
  minimum ratings (1, 2, 5, 10). The filters live in the URL
  (`?period=2010s&genre=art%20rock&type=album&min=2`): the page reads them as
  route inputs and changing a dropdown navigates to the new URL, so the URL is
  the only source of truth. Shared links, refresh and back all work; defaults
  are left out of the URL, and invalid params fall back to the defaults. The
  dropdowns mark the chosen `<option>` with `[selected]`, because a `[value]`
  on the `<select>` can be set before `@for` has created the options. Stars are
  rounded to the nearest half, with the exact average next to them.
- Tests for the filter functions, the service (each filter becomes the right
  query step) and the page with Angular's `RouterTestingHarness`, so URL
  syncing is tested with a real router. One test name corrected: it said "the
  browser back button" but navigates to the previous URL, which is what back
  does.
- Tested against the real Supabase project: it works. I first named the
  migration 004 by mistake (there was no 003) and renamed it to 003.
- Recommendations at `/for-you` (logged-in users only). Steps: load my ratings
  (with the snapshot's genres, now included in `getUserRatings`) and my
  dismissals from Supabase, build a taste profile, find candidate albums, score
  and rank them, show the top 10. Below 5 ratings the page says "Rate X more
  albums to get recommendations" and makes no MusicBrainz calls.
- Taste profile (`taste-profile.ts`, a pure function): my average score; genre
  weights where each rating adds (score − my average) to its album's genres,
  then liked genres are scaled so my favourite is +1 and disliked ones so the
  worst is −1 (separately, so one strongly disliked genre doesn't shrink the
  liked ones); liked artists = artists I rate above my own average, each with my
  favourite album by them; and the albums I've rated.
- Candidates (`CandidatesService`): other studio albums/EPs by my top 3 liked
  artists (the artist browse, now with `inc=genres` and shared with the artist
  page's cache), well-known albums tagged with my top 3 genres (one MusicBrainz
  search), and Crate albums averaging 3.5+ from `album_stats`. Albums found by
  several sources are merged; rated and dismissed albums are left out; a source
  that fails is skipped. Snapshots store the artist's name, not their id, so the
  id comes from `getAlbum` on my favourite album by them (usually already cached).
  A first visit makes at most 7 MusicBrainz requests (3 album lookups, 3 browses,
  1 search; about 8 s through the queue, fewer when cached) and a repeat visit
  within 7 days makes none.
- What real requests showed about tag search: MusicBrainz sorts by text
  relevance, not popularity, so "shoegaze" returned obscure releases whose only
  tag was shoegaze (all top 100 had 1–2 votes). Requiring at least 5 editions
  (`releases:[5 TO 9999]`) gave real shoegaze bands (Catherine Wheel, Nothing,
  Swervedriver).
- Scoring (`recommendation-scoring.ts`): genre match (sum of my weights for the
  album's first 5 genres) + 2 for a liked artist + 0.5 per star the Crate
  average is above 3 (with 2+ ratings). Albums already rated or scoring below
  0.5 are dropped; at most 2 per artist in the ranking. The reason is the part
  that added the most: "Because you rated In Rainbows 5★", "Matches your taste
  for shoegaze and dream pop", or "Rated 4.5★ by 3 people on Crate". All weights
  are named constants at the top of the file. Worked example in the tests: Kid A
  2.23, Heaven or Las Vegas 1.67, Pet Sounds 1.0, Discovery not recommended.
- Dismissals (`supabase/migrations/004_dismissals.sql`): user + album, private
  (RLS: read, insert, delete only your own; anon gets nothing). "Not interested"
  hides the album at once, saves it, and the 11th recommendation moves up; if
  saving fails it comes back with an error message.
- Mistakes found by the tests: one strongly disliked genre made every liked
  genre too weak to count (fixed by scaling liked and disliked separately); MusicBrainz
  errors on this page showed "Something went wrong" instead of their own message;
  a worked example imported from a spec file ran that file's tests twice (moved
  to `taste-profile.fixtures.ts`); and a Python edit broke the escaping in
  `luceneQuote` (fixed, and tested).
- Not yet confirmed with a real request: that the artist browse returns genres
  with `inc=genres` (MusicBrainz answered 503 every time I tried).
- Restyle, step 1 (Windows 95 windows over a vaporwave background, after
  `design-reference/crate_95.html`). Plain SCSS. Every colour, font, bevel,
  shadow, size and decoration setting is a CSS custom property in
  `src/styles/_theme.scss`; components only use the variables, so the theme can
  be swapped in one file. Base styles (`_base.scss`): explicit page colours plus
  `<meta name="color-scheme" content="only light">` against forced dark modes,
  Space Mono body text, Playfair Display titles, Win95 buttons and sunken fields,
  a two-colour focus ring (navy for grey windows, yellow for the dark
  background), and every animation switched off under `prefers-reduced-motion`.
  Reusable classes in `_win95.scss` (window, title bar, control boxes, insets,
  buttons). Fonts load once in `index.html` with `display=swap`.
- Contrast was calculated, not guessed: every text colour used meets WCAG AA.
  The reference's white text on its pink/cyan title bar is only 2.5:1 and 1.9:1,
  so the title bar uses darker versions of the same hues (lowest 5.8:1). The
  bottom of the page gradient is too light for white text (3.6:1), so all
  content sits in windows.
- Decorations are separate and easy to remove: `<app-vapor-background>` (striped
  sun, grid floor, scanlines at 8% like crate_95, not vapordisc_95's 22%),
  `<app-window>` (a window with a title bar; the input is `caption`, not
  `title`, because a static title="..." would also become a tooltip) and
  `<app-cover>` (the real cover, or a generated vaporwave SVG with the album
  title when it fails to load; each instance gets its own gradient ids).
- App shell: the nav is a Win95 window with the title bar "CRATE.EXE", logo,
  the brand ("Crate" spaced out with CSS letter-spacing, so screen readers say
  "Crate" rather than five letters), a search box and real links (Charts, For
  you, user menu, with `aria-current` on the current page). The home page is restyled as the
  reference: a directory heading, album cards as windows (cover, title,
  artist, year/type), skeleton cards, and the welcome, empty and error states as
  small dialog windows.
- One behaviour change, needed for the search box in the header: the search
  text now lives in the URL (`/?q=...`) and the home page reads it as a route
  input, so searches can be shared and survive a refresh. Typing on the home
  page replaces the URL (no history per keystroke). The home tests now set the
  `q` input instead of typing into the page's own input.
- Checked with screenshots in headless Chrome at 1280, 768 and 375 px (375
  through a 375px-wide iframe, because Chrome windows can't be that narrow).
  Found and fixed: the reference's grid floor tilts towards the viewer, so part
  of it ends up behind the "eye" and it rendered as a few broken lines (even the
  reference itself); the floor now recedes away from the viewer instead. And at
  375px the header's grid areas only existed from 640px up, and `1fr` columns
  couldn't shrink below their content (fixed with `minmax(0, 1fr)`).
- Fixes before committing step 1: the name is just "CRATE" (no "95" in the
  logo or title bar). The bottom taskbar from the reference (Start button,
  window tab, clock) is removed completely, with its styles, the clock code and
  the page padding it needed. Colours now depend on where an element is, not
  on the page: the theme defines context variables (`--text`, `--text-muted`,
  `--link`, `--link-hover`, `--text-error`, chip and star colours) with
  dark-background values on `:root`, and `.win95-window`/`.win95-inset` switch
  them to window values; CSS inheritance does the rest. So links are light
  cyan on the dark background and navy in windows, and muted text is light
  lavender on the dark background and grey only in windows. The hard-coded
  greys in the other pages' styles now use these variables. Genre tags on the
  album and artist pages are chips (opaque, readable anywhere); the two tests
  that read them as one comma-separated string now read the chips. Scanlines,
  sun and grid are all in the background layer, under the content, so nothing
  is drawn over windows or form fields.
- Contrast on the dark background, measured against every colour a pixel
  behind the text can have (gradient, glows, sun bands, grid lines): with the
  reference's background even white text fell to 2.9:1 where a grid line
  crosses the bright pink bottom (the background is fixed, so the bottom of
  the screen is always pink). Fixed by ending the gradient in a darker magenta
  (#5a0f4f), a fainter sun (22%) and fainter grid lines (25%/28%). Worst cases
  now: text 6.6, muted 4.9, links 5.2, link hover 6.5, errors 4.7.
- Restyle, step 2: every page in the Windows 95 style. Album: one window with
  the cover, title, artists, year/type in a dark inset and genre chips; below
  it the tracklist (a white inset with rows) and the ratings, side by side from
  1024px. Ratings: an "AVG RATING" score box, the form in a grooved Windows
  group box, each review a white inset card. Artist: profile window and
  discography/singles windows with section labels in the pixel font. Profile,
  charts (filters in their own window; rank, cover, title, stars and score
  per row) and recommendations as windows with row lists. Log in and sign up
  are small centred windows. Not found, errors, empty and locked states are
  dialog windows ("ERROR_404.SYS", "LOCKED.SYS"...). Skeletons have the same
  window shapes. Shared page classes (dialogs, row lists, score box, page
  header, .error/.muted) live in `src/styles/_layout.scss`.
- All covers now go through `<app-cover>`, so a missing cover is a generated
  vaporwave picture everywhere instead of a grey box; the five pages' own
  "cover failed" code is gone. Four tests that looked for the old grey
  placeholder now look for the generated cover.
- Stars restyled: each star is an SVG shape with an outline, drawn twice (the
  empty star, with the filled one on top cut to 0/50/100%). The outline makes
  empty stars clearly visible on both backgrounds: black on window grey
  (11.5:1), lavender on the dark background (at least 4.9:1); filled vs empty
  is 7.3:1 in windows and 17.9:1 on dark. Same structure, so the star tests
  still pass; one new test checks that the stars are real SVG shapes.
- Contrast: the pink score number was only 3.6:1 on the dark background
  (measured; the pixel font at that size isn't "large text"), so it uses a
  lighter pink (4.7:1).
- Checked with screenshots at 1280, 768 and 375px (album, artist, charts, log
  in, not found). For 375px, a temporary same-origin frame page in `public/`
  (deleted afterwards), so the page inside runs on the same timeline as the
  screenshot and has its data. Not checked visually because they need a
  logged-in user: the recommendations page, your own profile and the rating
  form (covered by the tests).
- The initial bundle warning budget is now 800 kB (676 kB after this step), with
  a comment in `angular.json`: the theme and decorations are global CSS and all
  pages load eagerly; lazy-loading the pages would bring it down.

## 2026-12-05

- Recommendations now unlock at 10 ratings instead of 5, as my proposal says.
- New releases, experiment first (two real requests). A release-group search for
  albums and EPs with `firstreleasedate:[2026-11-21 TO 2026-12-05]` matched
  2,887, but 97 of the 100 returned had only a year ("2026") as their date:
  MusicBrainz treats a partial date as the whole period, so "2026" matches any
  range inside 2026. All 100 were EPs (every score was 100, so the order is
  arbitrary), 98 had one edition, 1 had tags, and almost all were obscure.
  "Minimum editions" (used for recommendations) can't fix this, because a new
  album usually has one edition. Fix, checked with a second request: also
  exclude everything that overlaps the rest of the year
  (`NOT firstreleasedate:[2026-01-01 TO 2026-11-20] AND NOT
  firstreleasedate:[2026-12-06 TO 2026-12-31]`). A year-only date overlaps
  those ranges and is dropped; an exact date in the window doesn't. With
  `primarytype:album AND status:official` that gave 1,318 matches and 100 of
  100 exact dates in the window, official, albums. Better names, but one
  uploader still had 25 of the 100.
- New releases page at `/new` (in the nav). Two views, in the URL like the
  charts (`?view=all&type=ep`, defaults left out): "Artists on Crate" (default,
  last 60 days), which adds `artist:"..."` for the 30 most-rated artists on
  Crate to the query, and "All new releases" (last 14 days). Albums by default,
  EPs as the other type. The page shows the date range. One MusicBrainz request
  per view and type (`searchNewReleases`, through the queue, cached 30 minutes);
  the window ends today, so the URL and the cache entry change every day. The
  browser also drops dates that aren't a full YYYY-MM-DD inside the window
  (e.g. "2026-11" when all of November is inside the 60 days), and sorts newest
  first. Cards (the home page's card styles, now shared in
  `src/styles/_album-card.scss`; the filter styles moved to `_layout.scss`):
  cover, title link, artist links, release date, type, up to 3 tags as chips
  when there are any, and the Crate average when someone rated it.
- Database (`supabase/migrations/005_crate_artists.sql`): a view
  `crate_artists` (artist, number of rated albums, number of ratings) from
  `album_stats`, `security_invoker` like the others. `ChartsService` got
  `getTopArtists` (most ratings first) and `getAlbumScores` (averages for a
  list of albums, one `in (...)` query). `NewReleasesService` chains it: artists
  -> search -> date filter -> averages. If nobody has rated anything there's no
  MusicBrainz request; if the averages fail, the albums are shown without them.
- Known limits: artists are matched by NAME, because snapshots don't store
  artist ids, so another artist with the same name (or a credit containing it,
  e.g. a "Radiohead Tribute Band") also shows up. MusicBrainz returns at most
  100 matches in no useful order, so with more matches some are missing (the
  page says so). New albums rarely have tags yet, so there is no genre filter.
- Best new releases on the charts (`/charts?period=new`): albums first
  released in the last 90 days, ranked from `album_stats` (no MusicBrainz
  calls). The snapshot only had the year, so "the last 90 days" couldn't be
  answered; I chose to store the date rather than approximate by year (which in
  December would mean the whole year). Migration
  `006_album_release_date.sql`: a nullable `album_release_date date` on
  ratings (insert/update grants for it), saved only when MusicBrainz has a full
  YYYY-MM-DD ("1997" or "1997-05" can't say whether an album is new), and
  `album_stats` recreated with `create or replace` and the date as its last
  column (allowed only at the end; keeps the grants and the views built on it).
- The date has its own vote instead of being part of the snapshot vote: ratings
  from before 006 have no date, so as part of the snapshot three old undated
  ratings would outvote one new dated rating. Only ratings with a date vote on
  it; most votes wins, ties go to the earliest. Albums without a date stay in
  `album_stats` (left join) and are only missing from this chart.
- In the period dropdown as "Best new releases (90 days)". It has its own
  minimum-ratings default, 2 (otherwise one 5-star rating puts any new album on
  top); everything else stays at 1. Since the default depends on the period,
  `min=1` is written in the URL for period=new. `changePeriod`: a minimum that
  was only the old period's default becomes the new period's default, one the
  user chose is kept. Its own intro and empty message.
- Known limit: ratings saved before 006 have no date until they are saved
  again, so older ratings of recent albums don't count yet. There's no way to
  fill them in from SQL; the dates are in MusicBrainz.
- Two fixes on `/new`: a link "See the best-rated new releases →" to
  `/charts?period=new`, and no more junk chips ("1-4 wochen", "offizielle
  charts", "hardnheavy"). The chips were raw user tags; now only MusicBrainz's
  curated `genres` field is shown, and without it there are no chips. Neither of
  my two saved search responses contains a `genres` field, so in practice the
  chips don't appear on this page.
- Song (track) ratings, separate from album ratings. Database
  (`supabase/migrations/007_track_ratings.sql`): `track_ratings` with user,
  `recording_mbid`, the album it was rated on (`release_group_mbid`), score 0.5–5
  in half steps (same check as albums), a small snapshot (track title, album title,
  album artist) and the dates; one rating per user per recording (unique
  constraint), the `set_updated_at` trigger from 002, and an index on
  `recording_mbid`. RLS like `ratings`: anyone can read; insert, update and delete
  only where `auth.uid() = user_id` (`with check` on insert and update, so a rating
  can't be created in or moved to someone else's name). Grants: insert only the
  columns the client should send, and update ONLY `score`, so the album and the
  snapshot stay the ones it was first rated with (the album link and the titles on
  the profile always belong together). A `track_stats` view (average + count per
  recording), `security_invoker` like `album_stats`.
- Why the recording id and not the track id: in MusicBrainz a track is one
  position on one edition (the 1997 CD, the remaster, the vinyl each have their
  own track ids), while a recording is the song itself, shared by every edition
  and compilation that contains it. So a rating counts wherever the song appears,
  and it doesn't disappear when the album page picks a different edition for the
  tracklist. Live versions and remixes are separate recordings, which is right:
  they're different versions. The release lookup already asks for
  `inc=recordings`, so the recording ids were in the (cached) responses already;
  only the `Track` model was missing them.
- `TrackRatingsService` (separate from `RatingsService`; it only touches
  `track_ratings` and `track_stats`): `getForRecordings` loads a whole tracklist's
  ratings with `in (...)`: one query for the averages and one for my scores, sent
  at the same time, however many tracks there are (when logged out only the
  first). `save` updates the score and inserts only if there was nothing to update
  (no `upsert`, for the same grant reason as albums; a `23505` from another tab
  becomes an update), `delete`, and `getUserTrackRatings` for the profile.
- Album page: the tracklist moved into its own `Tracklist` component. Each song
  shows its Crate average ("★ 3.8 (4)", with a full sentence for screen readers)
  and, logged in, small star inputs (the `StarRating` slider, labelled "Your rating
  of <song>") and a × button to clear it. A change shows at once (optimistic, a
  `linkedSignal`) and the average is recalculated in the browser with my new score
  (`withMyScore`). Saving is one RxJS pipeline: `groupBy` song, then
  `debounceTime(500)` so a burst of arrow presses becomes one save, then
  `concatMap` so one song's saves run in order (an older save can't finish last and
  overwrite a newer one). A failed save puts the confirmed score back and says
  which song failed. Leaving the page completes the Subject instead of
  unsubscribing, which makes `debounceTime` send its waiting value, so a change
  made just before leaving isn't lost. Clearing moves keyboard focus to that row's
  stars, because the × button disappears.
- Layout: a CSS container query on the tracklist itself (it's full width on
  phones but half the page from 1024px). Narrow: two lines per song (number,
  title, duration / my stars, average); from 36rem: one line with fixed-width
  columns. Checked with screenshots of a temporary preview page (deleted
  afterwards) at 375, 640, 900 and 1280px, logged in and out. Found and fixed: the
  averages didn't line up in rows with a × button (the rating cell now has a fixed
  width), "★ 5.0 (12)" overflowed its column on one-line rows, and the track number
  was centred next to a long, wrapping title instead of at its first line.
- Profile page: "Albums" and "Tracks" tabs under the ratings heading (the ARIA
  tabs pattern: one Tab stop, Left/Right/Home/End switch, `aria-selected`,
  `aria-controls`, panels with `role="tabpanel"`), styled like Windows property
  sheet tabs. Song rows: cover, song title (not a link, there is no song page),
  artist, album link, stars and date. Both lists load together, so switching is
  instant; the sort dropdown is shared, and `sortRatings` is now generic so songs
  sort by the same rules as albums. The tab isn't in the URL (unlike the charts'
  filters).
- Tests for the service (two queries for a whole tracklist, update-then-insert,
  the 23505 case, never touching `ratings`), the tracklist (instant display,
  keyboard bursts saved once, saves in order, failure rollback, clear + focus,
  saving on leave, `withMyScore`) and the profile tabs (keyboard, ARIA links,
  sorting, empty and error states). The existing album tests now read track rows
  by class, and one profile test clicked the first button in the ratings window,
  which is now a tab.
- Known limits: the snapshot's artist is the album's credit (the release request
  has no per-track credits), so songs on compilations say e.g. "Various Artists".
  Rating a song on a second album keeps the first album in the snapshot. The
  profile header's "N ratings" still counts album ratings only. Not yet tested
  against the real Supabase project (007 still has to be run).

## 2026-12-07

- Migration 007 was run on the real Supabase project; song ratings work and are committed.
- User lists (the last feature from my proposal). Database
  (`supabase/migrations/008_lists.sql`): `lists` (owner, title 1–100 characters, optional
  description up to 1000, dates, `updated_at` trigger from 002) and `list_items` (list,
  album, position, optional note up to 500, and a snapshot of title, artist and year so
  the list page makes no MusicBrainz calls). Primary key (list, album), so an album is in
  a list at most once. Deleting a user deletes their lists; deleting a list deletes its
  items (cascades). RLS: everyone can read; only the owner can insert, update or delete.
  Items have no user id of their own, so their policies check ownership through the list
  (`exists (select 1 from lists where id = list_id and user_id = auth.uid())`). Grants as
  before, by column: the client can't send a position, the dates, or move a list to
  another user.
- Positions: `unique (list_id, position)`, so the order is always well defined. It is
  `deferrable initially immediate`, which makes Postgres check it at the end of each
  statement instead of after each row; otherwise swapping two items in one UPDATE fails
  halfway (both briefly have the same number). A new item gets max + 1 from a trigger
  that first locks the list's row (`for update`), so two tabs adding at the same moment
  wait for each other instead of picking the same number.
- Reordering is one call: `reorder_list_items(list, ordered album ids)`, a Postgres
  function. Why it's atomic: PostgREST runs each RPC call in one transaction, so if
  anything fails the whole thing is rolled back and the list keeps its old order; the
  positions are written by a single UPDATE (`unnest ... with ordinality` gives each album
  its index); and the list row is locked first, so a second reorder or an add waits. It
  first checks that the ids are exactly the list's albums (none missing, extra or twice);
  if not, the page was out of date and it raises our own error code `CR409`. `security
  invoker`, so RLS and the grants still apply: someone else's list can't be locked or
  changed. The alternative, one UPDATE per item from the browser, could stop halfway.
- `ListsService` (the only place that knows the two tables): get a list with its owner and
  items, a user's lists (with count and first album, for the cover), my lists with "is
  this album in it" (one query: the filter on `list_items.release_group_mbid` only filters
  the embedded items, not the lists), create, edit, add album (`23505` = already there,
  not an error), remove album, edit note, reorder. `ListsError` with a `kind` so the page
  can tell "changed in another tab" apart.
- List page `/list/:id`: title, owner link, count, date, description, and the numbered
  albums (cover, title link, artist, year, note). The owner can edit the title and
  description, add/edit notes, remove albums and reorder, by drag and drop (Angular CDK,
  `@angular/cdk`, only the ⠿ handle starts a drag) or with ▲/▼ buttons for the keyboard.
  A move shows at once (a `linkedSignal`) and is saved by an RxJS pipeline: `debounce`
  (a drop saves at once, button clicks wait 600 ms, so five clicks are one save), then
  `concatMap` (one save at a time, in order). Nothing is saved if the order is back to
  what the server has. A failed save puts the confirmed order back; for `CR409` there's a
  "Reload" button. Removing waits until a pending order is saved (that order still
  contains the album). Leaving the page completes the Subject, so a last move is still
  saved (same trick as the song ratings). Focus stays on the moved album's button after a
  move, moves to the next Remove after a removal, and a hidden live region announces
  "Moved X to position 2 of 5". Skeleton, not-found and error dialogs, empty state.
- The route is lazy-loaded (`loadComponent`): the CDK made the initial bundle 813 kB, over
  the 800 kB budget. Now drag and drop is only in the list page's chunk (84 kB) and the
  initial bundle is 732 kB.
- Profile: a third tab, "Lists" (the keyboard wrapping now goes through three tabs). On
  my own profile, "New list" opens a small form; creating opens the new list's page. No
  sort dropdown on this tab: lists are newest first.
- Album page: "Add to list" (logged in only) opens a panel with my lists, loaded only when
  opened: "Add" or "✓ In this list" for each, and "Create and add" for a new list. If the
  list is created but adding fails, the list still appears so I can try "Add" again.
- Layout at 375px, checked with screenshots of a temporary preview page (deleted
  afterwards): the handle, number and cover left too little room, so each row is now a CSS
  grid where the note and buttons get the full width on phones and sit under the title
  from 640px.
- Tests: the reorder helpers (`moveItem`, `inOrder`, `sameOrder`), the service (one RPC
  call with the whole order, no position on insert, error kinds), the list page (owner vs
  visitor, burst of clicks saved once, drop saved at once, saves in order, rollback,
  Reload, save on leave, focus, remove, notes, title), the profile's Lists tab and "Add
  to list". My test mistakes: a disabled "Move up" can't be clicked until the page has
  re-rendered, and again Angular removing the whitespace between a link and the text
  after it.
- Known limits: not yet tested against the real Supabase project (008 still has to be
  run). A list's `updated_at` only changes with its title or description, not with its
  items. Snapshots don't update if MusicBrainz changes an album's title. Dragging works
  with mouse and touch; keyboard users use the buttons.
- Follow-ups the same day:
  - "Delete list" for the owner on the list page. It asks first ("Delete this list? This
    can't be undone.", with focus on Cancel, the safe choice), then deletes with one
    request (the items go with it through `on delete cascade`) and opens my profile on the
    Lists tab. If RLS hides the list (not mine), nothing is deleted and no error comes
    back, so the service asks for the deleted row and says so when there isn't one. The
    button is disabled while a new order or a removal is still being saved, because that
    save would fail on a deleted list.
  - To open the profile on a tab, it now reads `?tab=lists` (or `tracks`) as a route input.
    The input is called `tabParam` with the alias `tab`, because `tab` is already the
    signal for the open tab, which is now a `linkedSignal` that starts from the URL.
    Clicking a tab still doesn't change the URL. Unknown values fall back to Albums.
  - The heading above the profile's tabs said "Your ratings" above all three tabs; it
    now says "Your profile" or "<username>'s profile" (its id is now `profile-heading`,
    since the tabs are labelled by it). The test was updated.
- Migration 008 was run on the real Supabase project; lists work and are committed.
- Search for artists and users, not just albums. The home page has tabs Albums | Artists |
  Users, and the tab is in the URL like the charts' filters (`/?q=radiohead&type=artists`;
  albums is the default and left out; an unknown type falls back to albums). The heading,
  the welcome text, the count ("25 artists found") and the empty dialog follow the tab.
- The pipeline: `combineLatest` of the debounced text (`debounceTime(400)`, trim,
  `distinctUntilChanged`, as before) and the tab, then `switchMap`. Only the text is
  debounced, so a tab switch searches at once with the text already typed, and `switchMap`
  drops the old search, so only the new type is searched. Under 2 characters nothing is
  searched on any tab.
- Artists: `MusicBrainzService.searchArtists` (`/artist?query=...`, lowercased, through the
  queue, cached 10 minutes like album searches). Each row has the name (linking to
  `/artist/:mbid`), the disambiguation ("UK rock band") and "Group · United Kingdom · 1991 –
  present", leaving out what MusicBrainz doesn't know. It reuses `formatLifeSpan` and
  `countryName` from the artist page.
- Users: `ProfilesService.searchUsers` calls a database function `search_profiles`
  (`supabase/migrations/009_username_search.sql`). It is a function and not a plain query
  because "prefix matches first" needs an ORDER BY on an expression (does the name START
  with the query?), which PostgREST can't do. Without it, LIMIT 20 could keep names that only
  contain the query and drop one that starts with it. The same query counts each user's album
  ratings with a subquery (at most 20 rows, each using the index of 002's unique
  (user_id, ...)), so it is one request, not one per user. Each row has the username (linking
  to `/user/:username`), "Member since December 2026" and the number of ratings.
- Escaping: in LIKE, `%` means "any text" and `_` "any one character". The function escapes
  `\`, `%` and `_` (in that order: the `\` first, so the ones added before `%` and `_` aren't
  doubled) before building the pattern, so "a_b" finds only "a_b", not "axb". It's done in
  SQL, where the text becomes a pattern, so it also holds for anyone calling the function
  directly. The service also lowercases (usernames are stored lowercase, so LIKE is enough),
  ignores a leading "@", and answers `[]` without asking when the query has a character no
  username can contain (space, `%`, "!"). `security invoker`, so RLS and grants still apply;
  executable by anon too, because usernames are public, so the tab works logged out.
- Index (also in 009): a trigram GIN index (`pg_trgm`, `gin_trgm_ops`) on `username`. The
  existing unique B-tree index can't help with `LIKE '%dre%'`. A trigram index splits names
  into 3-letter pieces and serves both `'%...%'` and `'...%'`. Limits: it only helps for 3+
  characters, it makes sign-ups slightly slower, and with a handful of users Postgres
  rightly reads the whole table instead. It starts to pay off with thousands of users.
- Cancelling: the Supabase request returns a Promise, so the page wraps it in an Observable
  whose teardown calls `AbortController.abort()` (passed to supabase-js with
  `.abortSignal()`). When `switchMap` drops a user search (new text, other tab), the HTTP
  request itself is cancelled, not only its answer ignored. (MusicBrainz requests still in
  the queue are skipped as before.)
- Tabs use the ARIA tabs pattern, but with MANUAL activation, unlike the profile: arrow keys
  and Home/End only move the focus, and Enter/Space opens the tab. Each tab sends a request
  (MusicBrainz: 1 per second), so arrowing past Artists on the way to Users shouldn't spend
  one. The tabs are Win95 buttons on the dark background; the open one is pressed in, like
  the nav's current page. Clicking a tab is a normal navigation (Back returns to the previous
  tab) that keeps `?q=`.
- The header search box: placeholder "Search albums, artists or users…" (and the same label).
  On the home page it now merges the query params, so typing on the Users tab stays there.
  From another page it doesn't, so e.g. the charts' `?period=` isn't carried over.
- Skeletons: album cards on the Albums tab, rows in an `ARTISTS.DIR`/`USERS.DIR` window on the
  others. Empty dialogs per tab ("No matching artists in archive"), and the error dialog shows
  MusicBrainz's or Supabase's readable message.
- Tests: `searchArtists` (URL, lowercase, waits in the queue, 10-minute cache, separate from
  album searches), `searchUsers` (one RPC, mapping, lowercase/@, `_` sent as is, impossible
  characters not sent, abort signal, errors), the tabs (ARIA, keyboard without navigating,
  immediate search on switch for that type only, the old search dropped, the user request
  aborted, short queries), the result rows, states and errors, the URL with the real router
  (`?type=` opens the tab; clicking changes `?type=` and keeps `?q=`), and the header keeping
  `?type=`.
- Checked with screenshots at 1280 and 375px (a real artist search). Until 009 is run, the
  Users tab shows the error dialog, because the function doesn't exist yet.
- Known limits: MusicBrainz returns the first 25 artists by relevance, with no "more"
  button. The rating count is album ratings only, like the profile header. The escaping in
  SQL can't be unit-tested here. To check it after running 009:
  `select * from search_profiles('a_b');` should only return names containing "a_b".
- Profile personalization: a bio and a profile picture. Database and Storage
  (`supabase/migrations/010_profile_personalization.sql`): `profiles` gets `bio` (optional,
  1–300 characters, empty is stored as null) and `avatar_path` (nullable). A check pins
  `avatar_path` to `<own user id>/<digits>.webp|jpg`, because the app builds the picture's URL
  from it; without the check, a user could store e.g. `../../x` and point everyone's browser at
  another address. Grants: `select` was already table-wide (covers new columns); `update
  (bio, avatar_path)` is new and 001's RLS policy still limits it to your own row.
- A public bucket `avatars`, created in SQL (`storage.buckets`), with a 512 kB limit and only
  WebP/JPEG allowed: the app uploads 256×256 pictures (10–40 kB), so the 5 MB limit is only for
  the file the user picks. Public means anyone can download by URL; uploading, replacing and
  deleting go through four policies on `storage.objects` (insert, update, delete, select), each
  checking the bucket and `(storage.foldername(name))[1] = auth.uid()`: the first folder of the
  path must be your own user id. Select is needed by Storage to delete files and to list them;
  it's limited to your own folder so the API can't list everyone's files (public downloads don't
  use it).
- `search_profiles` (009) also returns `avatar_path`. A function's result columns can't be changed
  with `create or replace`, so 010 drops it, creates it again and repeats the grants.
- Image processing in the browser (`core/avatar-image.ts`): check the type (JPEG/PNG/WebP) and
  size (5 MB) before reading the file, decode with `createImageBitmap` (`imageOrientation:
  'from-image'` turns phone photos the right way up), draw the centred square onto a 256×256
  canvas (crop and resize in one `drawImage`), then WebP, or JPEG where the browser can't make
  WebP. A browser that can't encode a type silently returns a PNG, so the blob's type is checked.
  A white background is painted first so transparent PNGs don't turn black as JPEG. Since a new
  image is drawn, what gets uploaded is never the user's file itself, which also drops EXIF data
  such as the GPS location of a phone photo.
- Saving (`ProfilesService.updateMyProfile`): upload first, under a new name
  (`<user id>/<Date.now()>.webp`), then ONE update of bio and `avatar_path` together, then delete
  my older pictures. The new name is the cache-busting: a new picture means a new URL, so nothing
  cached can show the old one, and each file can be cached for a year. If the profile update
  fails, the new file is deleted again. Old files are deleted by version ("older than the current
  one"), not "all but this one", so a second tab uploading at the same moment keeps its newer
  file. If deleting fails the save still counts; the files only take up space until the next
  change. Afterwards `AuthService.profileChanged` updates the nav's picture at once.
- `<app-avatar>` (`shared/avatar`): the picture, or a generated vaporwave square with the
  username's first letter (three presets picked by a hash of the username, like `<app-cover>`;
  `hashText` is now shared). It switches to the generated one if the picture fails to load, so
  there's never a broken image. `AvatarService` builds the public URL from the path (the only
  place that knows it, like `CoverArtService`) without creating a Supabase client. Decorative by
  default (`alt=""`, `aria-hidden`) because the username is always next to it; it gets a label
  where it stands alone (the edit form's preview). The letter has a dark outline so it reads on
  every background (outline against the sun 18.2:1, against the purple 6.0:1). Sizes 1.5, 2.5 and 6rem are
  theme variables.
- Shown on the profile header (large, with the bio: escaped, line breaks kept with
  `white-space: pre-line`), in the nav next to my username, on album reviews, in user search
  results and next to the list owner. The pictures come from the queries that already load the
  usernames (`profiles(username, avatar_path)` in the ratings and list queries, and
  `search_profiles`), so there is no extra request per user. Skeletons have avatar squares.
- "Edit profile" on my own profile (`pages/user/profile-editor`): picture and bio in one form
  with one Save. Picking a file prepares it at once and shows a preview (a `blob:` URL, freed
  again when it's replaced or the form closes); nothing is uploaded until Save. Picks go through a
  `Subject` + `switchMap`, so if a second file is picked while the first is being prepared, only
  the second counts. "Remove picture", a bio counter (linked with `aria-describedby`), a hint
  with formats and size, a `role="status"` line, and errors as alerts (wrong type, too big,
  unreadable, upload failed). The picture controls are a `fieldset` with the legend "Picture",
  which is also a Win95 group box. Focus goes to the first control on open and back to "Edit
  profile" on close. After saving, the header shows the new profile through a `linkedSignal`
  (`shownProfile`), without reloading the page; changing `profile` itself would have reloaded the
  ratings and lists.
- Checked in a real browser with a temporary preview page and fake data (deleted afterwards),
  at 1280 and 375px. The image pipeline turned a 1200×800 red|green|blue test image into a 770-byte
  256×256 WebP showing only the middle 800×800 (red, green, blue in 1:2:1), so the crop is right.
  Found and fixed: at 375px the bio sat in a narrow column next to the picture (about 12
  characters per line); on phones it now goes under the picture across the whole width
  (CSS grid areas), and next to it from 640px.
- Tests: the image checks, the crop arithmetic, WebP/JPEG fallback and the canvas steps with fake
  `createImageBitmap`/`getContext`/`toBlob` (jsdom has no canvas), `AvatarService`, the avatar
  component (picture, fallback on error, generated letter, labels, unique ids), the service
  (upload before update, one update, clean-up of older files only, rollback of the upload, error
  messages, bio normalizing) and the edit form (counter, preview, errors, `switchMap`, save,
  remove, focus, freeing the preview URL), plus the profile page (header picture and bio, edit
  and cancel, saved without a reload). My test mistake: the letter on a generated avatar is SVG
  text, so `textContent` read the nav link as "Aandrej". Screen readers skip it (it's
  `aria-hidden`), so the list page test now reads text without `aria-hidden` parts and the nav
  test reads the username's own span.
- Known limits: not yet tested against the real Supabase project (010 still has to be run, and
  until then every query that asks for `avatar_path` fails). Very large images are decoded in
  full before shrinking (5 MB of PNG can be a lot of pixels). JPEG fallback is only tested with
  fakes, because Chrome makes WebP. The rating count in search and the profile header is still
  album ratings only.
- Migration 010 was run on the real Supabase project; bios and profile pictures work and are committed.
- A real home page, step 1 of 3: "Album of the day". Search moved from `/` to `/search` (same
  `?q=` and `?type=`, same page, now `SearchPage` in `pages/search`). The header's search box goes
  there; it only shows the search text on `/search`. Old links (`/?q=...`, `/?type=...`) are sent to
  `/search` with the same query params by a `canMatch` guard (`redirectOldSearchLinks`), which runs
  before the home page is created. It returns a plain `UrlTree`, so the router chooses the history
  behaviour: on a page load or Back/Forward the old entry is replaced (otherwise Back from /search
  would land on /?q= and be sent forward again); after a click inside the app /search is added, so
  Back returns to the previous page. The "Search for an album" links on other pages now go to
  `/search`.
- Database (`supabase/migrations/011_album_of_the_day.sql`): one function, `album_of_the_day()`.
  Candidates are the top 20 best new releases (last 90 days, at least 2 ratings, the same rules as
  `/charts?period=new`), or, if there are none, the top 20 of all time. Today's album is candidate
  number (days since 1970-01-01 mod number of candidates). "Today" is the database's date in UTC, so
  everyone gets the same album at the same moment, and it changes at midnight UTC. The candidates are
  numbered by album id, not by rank, so a rating that only reorders the top 20 doesn't change today's
  album, and on consecutive days the next candidate comes up (no repeats while the top 20 stays the
  same). The function also returns the highest-rated song: of the songs rated on that album, the
  best average in `track_stats`, then more ratings, with the track title most of those ratings agree
  on. Plus an index on `track_ratings (release_group_mbid)`, since 007 had none for "this album's
  song ratings". `security invoker`, executable by anon too (the home page works logged out).
- Why it's cheap: one request from the browser and one row back, no MusicBrainz (so no queue and
  no 503s). `album_stats` is computed once (a `materialized` CTE that both candidate lists read),
  which is the same work as opening /charts, and the song lookup only reads that album's song ratings.
- Home page (`pages/home`): an `ALBUM_OF_THE_DAY.WAV` window after crate_95's "disc of the day":
  the cover as a sleeve with a record sliding out of it and spinning, the "Album of the day" tag,
  the title (link to the album), the artist, year and type, where it was picked from, the Crate
  average in the same score box as the album page, the highest-rated song with its stars (or "No
  songs rated yet — be the first", linking to the album) and "Rate this album". The state comes from
  `toObservable(reloads)` + `switchMap` + `defer`, like the charts, with a skeleton, an empty state
  ("Nothing rated yet", pointing to the search) and an error dialog with "Try again". Below it, a
  placeholder window for "Featured reviews" (step 3).
- The record: two elements, because sliding and spinning both use `transform` and one element can
  only run one transform animation at a time. The outer one slides out (0.9 s), the inner one
  spins (6 s per turn, starting after the slide). The resting styles are the end state, so with
  reduced motion (every animation is off, `_base.scss`) the record just sits half out of the
  sleeve. Anything that moves on its own for more than 5 s needs a way to stop it (WCAG 2.2.2), so
  there's a "Pause record" / "Spin record" button, hidden when reduced motion is on. The record is
  `aria-hidden`. New colours and sizes are theme variables; contrast on the panel was calculated
  (lowest: muted text 11.5:1, the pink tag 7.9:1).
- Artist link: the snapshot has the artist's name, not their MusicBrainz id, so the artist opens an
  artist search (`/search?q=Radiohead&type=artists`) instead of the artist page. Getting the id would
  cost a MusicBrainz request on every first visit to the home page. Its link text for screen readers
  is "Search artists for Radiohead".
- Bundle: measured three ways. Home and search both lazy: 763.7 kB initial; both eager: 773.1 kB;
  home eager and search lazy: 762.7 kB. Only search is lazy-loaded (its own 12 kB chunk). Lazy-
  loading the home page saves about the same few kB, but it's the page most visits start on, and
  it would add a request before the page appears.
- Checked with screenshots of the real app and temporary fake data (removed afterwards) at 375,
  768, 1024 and 1280px, with and without reduced motion, plus loading, empty, no-song and a very
  long title. Found and fixed: at 768px the details column next to the record was too narrow (two
  columns now start at 1024px), and a very long title took 7 lines on a phone at 2rem (smaller
  below 640px). An old link (`/?type=users`) opened the Users tab on /search in the real browser.
- Tests: the service (one RPC, mapping, no song, no row, errors), the guard (redirect, kept params,
  plain home page untouched, history replaced on page load and Back, added after a click, using
  Angular's fake `Location`), the home page (every field and link, half stars, source text,
  singular/plural, no song, pause/spin, empty, error + Try again, the placeholder), the search page
  under its new URL (including an old link through the real routes), and the header going to
  /search. My test mistake: an apostrophe in a test name ("home page's") ended the string.
- Known limits: not tested against the real Supabase project yet (011 has to be run; until then
  the home page shows the error dialog). To check it: `select * from album_of_the_day();`. Nothing
  is stored, so if an album enters or leaves the top 20 during the day, the album of the day can
  change. The best song only counts songs rated on this album, not on a compilation that has the same
  recording. Ratings from before 006 have no release date, so they don't count as new releases.
- Migration 011 was run on the real Supabase project; the home page and album of the day work and
  are committed.
- Album of the day is now a weighted pick (`supabase/migrations/012_album_of_the_day_weighted.sql`,
  `create or replace`, so the grants stay and the app doesn't change). Same candidates and same
  highest-rated song as 011; only the choice is different. Each candidate's weight is
  `max(max(average - 2, 0)^2 * ln(1 + ratings), 0.1)`, and its chance is its weight divided by the
  sum of the weights. Quality counts most (squared), more ratings help slowly (the logarithm), and
  0.1 keeps every candidate possible. The `max(average - 2, 0)` fixes a flaw in the first idea,
  `(average - 2)^2`: below 2 stars the square grows again, so a 0.5 album would have weighed more
  than a 3.0 one.
- The draw: the first 8 hex digits of `md5('YYYY-MM-DD')` (UTC date) divided by 2^32 give a number
  r from 0 to 1, the same for everyone that day. The candidates are lined up by album id with a
  running total of their weights (a window function), and the first whose running total passes
  r * total wins. Weights are `numeric`, so the sums are exact.
- Example: ROSEBUD 5.00 (2 ratings) weighs 9 * ln 3 = 9.89, Perfecth 3.00 (2 ratings) 1 * ln 3 =
  1.10. If they are the only candidates: 90% and 10%, about 9 days out of 10 for ROSEBUD.
- Trade-offs: days are independent draws, so an album can repeat on consecutive days (011 never
  did while the top 20 stayed the same). And any rating added, changed or removed on a candidate
  moves the boundaries, so today's album can change during the day; 011 only changed if an album
  entered or left the top 20. Storing each day's pick would prevent that.
- Tests: no change. The app's tests fake the database function and its columns are the same; the
  weighting is only in SQL and has no automated test.
- Migration 012 was run on the real Supabase project; the weighted album of the day works.

## 2026-12-08

- A real home page, step 2 of 3: likes on reviews. Database (`supabase/migrations/013_review_likes.sql`):
  `review_likes` (user, rating, created_at), primary key (user, rating) so one like per user per review.
  Deleting a user or a rating deletes its likes (cascades). An index on `rating_id` for the counts (the
  primary key starts with `user_id`, so it can't help there). RLS: everyone can read; insert and delete
  only your own (`auth.uid() = user_id`); no update. Grants as before: `insert (user_id, rating_id)`, so
  the date comes from the database.
- "You can't like your own review" and "only reviews with text" depend on the RATING's row, which a
  check constraint can't see (it only sees its own row), so a `before insert` trigger looks the rating up
  and raises our own codes (`CR403`, `CR422`, `CR404` if it's gone). If an author clears their review
  text, an `after update of review` trigger deletes its likes (a later review starts from 0). Both
  triggers are `security definer`: the delete removes OTHER users' likes, which RLS wouldn't let the
  author do, and the check reads the rating `for share`, which needs update rights on it. That lock
  closes a race: a like and the author clearing the text at the same moment. The author's update waits
  for the like to commit (then deletes it), or the like waits for the update (then sees no text and is
  refused). Trigger functions can't be called directly, and each does one fixed thing.
- Counts in the same query as the reviews: `like_count:review_likes(count)` (PostgREST counts embedded
  rows), plus, when logged in, `my_like:review_likes(user_id)` filtered with `.eq('my_like.user_id', me)`.
  That filter only narrows the embedded rows, so every review comes back with `[]` or my like. One request
  for the whole album or profile, never one per review.
- Gotcha: with `review_likes` linking `ratings` and `profiles`, PostgREST sees two ways from ratings to
  profiles (the reviewer, and "the people who liked it"), so the plain `profiles(...)` embed would fail
  as ambiguous. It now names the foreign key: `profiles!ratings_user_id_fkey(...)`.
- `ReviewLikesService` (like, unlike; the only place that writes the table). Liking twice (`23505`, e.g.
  in another tab) isn't an error.
- `<app-like-button>` (`shared/like-button`), on album page reviews and profile reviews:
  - Logged in, someone else's review: a real `<button>` with `aria-pressed` (so Enter and Space work and a
    screen reader says "pressed"), and the count next to it. Its name stays "Like" in both states.
    `aria-label` says whose review ("Like maria’s review", "Like review of OK Computer") and starts with
    the visible "Like" (WCAG 2.5.3). Pressed looks sunken, like the search tabs, with a magenta heart
    (theme variable `--like-heart`, 5.0:1 on the button grey, 6.8:1 pressed).
  - My own review: only "♥ N likes", once there are any. Logged out: the count and "Log in to like" (back
    to the same page), hidden while the session is being checked.
  - A click shows at once (two `linkedSignal`s: shown and confirmed), and the count is the loaded count
    with my like swapped. Saving is the tracklist's pipeline: `debounceTime(400)` (like-unlike-like is one
    save; like-unlike is none), then `concatMap` (saves in order). A failed save goes back to the
    confirmed state with an alert, unless I clicked again since. Leaving completes the Subject, so a last
    click is still saved.
- Whether I liked a review depends on who is looking, so the album and profile ratings now also reload
  on log in and log out. To avoid loading once as "logged out" and again on every refresh, they wait
  while the saved session is checked (`viewerId` in `auth.service.ts`: an id, null, or undefined = not
  known yet).
- Checked at 375px with a scratch page using the built global styles (pressed, not pressed, error, own
  review, logged out): the row wraps and the error goes on its own line.
- Tests: the service (insert/delete, 23505, error codes), `RatingsService` (the count and my like in the
  same request, nothing about my like when logged out, the named foreign key), the button (pressed state,
  instant count, one save per burst, none for a round trip, order, rollback, not undoing a newer click,
  save on leave, own review, logged out) and both pages (where the button appears, waiting for the
  session, reloading on log in/out). The SQL triggers have no automated test.
- Known limits: not yet tested against the real Supabase project (013 has to be run; until then every
  ratings query fails, because it asks for `review_likes`). To check after running it: liking my own
  review should fail with CR403, and `select conname from pg_constraint where conrelid = 'public.ratings'::regclass;`
  should list `ratings_user_id_fkey`. Editing a review's text keeps its likes. No list of who liked a review.
- Migration 013 was run on the real Supabase project; review likes work and are committed.
- A real home page, step 3 of 3: featured reviews, replacing the placeholder window. Database
  (`supabase/migrations/014_featured_reviews.sql`): a function `featured_reviews()` that returns the 5
  best reviews from the last 14 days (by the rating's `created_at`, the date the app shows) with at least
  150 characters. Score = `3 * ln(1 + likes) + least(length, 1000) / 1000 + (1 - age / 14 days)`. Likes
  weigh the most: one like (2.08) is already more than length and recency can make up between two
  reviews (at most 0.85 + 1), so a liked review always beats an unliked one, and length and recency
  decide between reviews with the same likes. The logarithm makes each extra like count a bit less.
  Length is capped at 1000 characters, so an essay doesn't win just by being long.
- Example from the migration: A (2 likes, 400 chars, 3 days) 4.48, B (0 likes, 1800 chars, today) 2.00,
  C (1 like, 160 chars, 13 days) 2.31, D (2 likes, 900 chars, 1 day, same user as A) 5.12. Ranking D, A,
  C, B; A is skipped because D is by the same user, so D, C, B are featured.
- One review per user and per album: a `plpgsql` loop goes down the ranking and takes a review only if
  its user and album haven't been taken yet, until there are 5. A loop, because whether a review can be
  taken depends on the ones taken before it. Two window-function filters in a row ("best per user",
  then "best per album") would drop a user whose best review lost its album to someone else, even if
  they had another good review. The function also returns the like count and whether the person asking
  liked it (`auth.uid()`), so the home page makes ONE request. `security invoker`, executable by anon.
  A partial index on `ratings (created_at desc) where review is not null` for "recent reviews".
- Checked the SQL in a throwaway local Postgres 18 (initdb in a temp folder, a minimal stub of the
  tables and `auth.uid()`, deleted afterwards): the example gives exactly 5.124, 2.311, 2.000 with A
  skipped; when another user takes D's album, A comes back in D's place; with 15 eligible reviews only 5
  come back; "liked by me" follows the viewer.
- `FeaturedReviewsService` (one RPC) and `<app-featured-reviews>` (`pages/home/featured-reviews`), its
  own component so its loading, error and empty states don't depend on the album of the day's. Each
  review is a white inset card: avatar, username link, time ago (with the full date as a tooltip),
  cover, album title link, artist, stars, the review, and the Like button from step 2. Loads like the
  album page's reviews: `toObservable` of (viewer, reloads) + `switchMap`, waiting while the saved
  session is checked and loading again on log in and log out. Skeleton cards, an error with "Try
  again", and "No featured reviews yet — write one!" (linking to the search) when nothing qualifies.
- "Read more" cuts by characters (`reviewExcerpt`: 280 characters, at the last space, with "…"), not
  with CSS `line-clamp` like the profile. A line clamp can't tell whether it cut anything: at 1280px a
  300-character review fits in 3 lines and "Read more" would open nothing. And with a clamp the whole
  text is still in the page, so a screen reader reads it all anyway. Now the rest really isn't there
  until "Read more", and `aria-expanded` is true. The button says which review it opens ("Read more" +
  a visually hidden "of maria’s review"). `Array.from` counts characters, so an emoji isn't cut in half.
- `timeAgo` (`core/time-ago.ts`): "just now", "5 minutes ago", "yesterday", "last week", "3 months
  ago", with the browser's `Intl.RelativeTimeFormat` for the words and plurals. Rounds down; a date in the
  future (device clock behind) is "just now". Worked out once per load, not on every render.
- `.link-button` ("Show more" / "Read more") moved from the profile's styles to `_layout.scss`, since
  two pages use it now. No visual change.
- Checked with screenshots of the built app and temporary fake data in the service (removed
  afterwards) at 375px (in a 375px iframe) and 1280px: a long username, a very long album title, line
  breaks and a 160-character word all wrap inside the cards.
- Tests: the service (one RPC, mapping, order, empty, errors), `timeAgo`, `reviewExcerpt`, the
  component (every field and link, order, excerpt and Read more/Show less with ARIA, only that review
  opens, Like/own review/logged out, waiting for the session, reloading on log in/out, empty, error +
  Try again) and the home page (the window is always there, also when the album of the day fails). My
  test mistake: the test's `review()` helper makes a new `createdAt` on every call, so comparing with a
  second call failed by a few milliseconds; the test now builds the review once.
- Initial bundle 775.6 kB (800 kB budget).
- Known limits: not yet tested against the real Supabase project (014 has to be run; until then the
  window shows the error). To check: `select username, album_title, like_count, featured_score from
  featured_reviews();`. The excerpt counts characters, not lines, so a short review with many line
  breaks is shown whole and can be tall. A review added later to an old rating counts from the
  rating's date, so it may never be featured. The time ago doesn't update while the page stays open.

## 2026-12-09

- Migration 014 was run on the real Supabase project; featured reviews were tested and committed.
- Cleared all test users and data before the first public deploy.
- Pinned `NODE_VERSION = "24.16.0"` in `netlify.toml`, so Netlify builds with a known Node version.
- The site is now at https://crate-albums.netlify.app.
- Replaced the generated Angular CLI README with a project README.
