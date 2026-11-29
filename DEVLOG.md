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
