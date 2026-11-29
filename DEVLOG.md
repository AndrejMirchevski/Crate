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
