# Crate

Crate is an album rating site: rate and review albums and songs, make lists, and get recommendations based on your ratings.
Music data comes from MusicBrainz; accounts and ratings are stored in Supabase.

**Live:** https://crate-albums.netlify.app

> _Screenshot to be added._
<!-- Save it as docs/screenshot.png, then replace the line above with: ![Crate home page](docs/screenshot.png) -->

## Features

- **Home page:** album of the day (a daily draw weighted by rating) and featured reviews.
- **Search:** albums, artists and users.
- **Album and artist pages:** tracklist and discography with cover art.
- **Ratings:** albums and individual songs, in half stars.
- **Reviews:** written reviews that others can like.
- **Profiles:** bio, profile picture, rated albums, rated songs and lists.
- **Lists:** ordered album lists with notes, reordered by drag and drop or buttons.
- **Charts:** top albums filtered by period, genre, type and number of ratings, including best new releases.
- **New releases:** recent albums and EPs, by artists rated on Crate or from everyone.
- **Recommendations:** for logged-in users, after 10 album ratings.

## Tech stack

| Technology | Why |
| --- | --- |
| Angular 22, TypeScript, SCSS (no SSR) | Components and routing. Signals hold state; RxJS handles request timing: queueing, debouncing and cancellation. No state management library. |
| MusicBrainz API, Cover Art Archive | Open music database and cover images, no API key needed. MusicBrainz allows 1 request per second. |
| Supabase (Postgres, Auth, Storage) | Accounts, ratings and profile pictures without running a server. Access rules live in the database. |
| Netlify | Builds and hosts the static app from the repository. |

## Architecture

### MusicBrainz layer

All MusicBrainz calls go through one service, `MusicBrainzService`. A request passes through:

memory cache → sharing of identical in-flight requests → IndexedDB cache → retry → queue → `HttpClient`

- The queue sends one request at a time, at least 1.1 s apart.
- Busy responses (503) and network errors are retried up to 3 times; each retry rejoins the queue.
- Successful responses are cached (searches for 10 minutes, album and artist details for 7 days), so repeat visits don't wait in the queue.

### Supabase

- Every table has Row Level Security: the database, not the app, decides who can change what. Column grants limit which fields the browser can write.
- Each album rating stores a **snapshot** of the album (title, artist, year, type, genres, release date). Charts, profiles and the home page can then be built from our own database without calling MusicBrainz.
- Views and SQL functions compute the charts, the album of the day and the featured reviews.

### Theme

The look is Windows 95 windows over a vaporwave background. Colours, fonts, bevels and decoration settings are CSS custom properties in `src/styles/_theme.scss`, which components use instead of fixed values.

## Running it locally

**Prerequisites:** Node 24 (24.15 or newer; Netlify builds with 24.16.0), npm, and a Supabase project if you want your own database.

```bash
npm install
```

**Configuration:** `src/environments/environment.ts` holds the Supabase URL and the **publishable** key (`sb_publishable_…`). It is committed and points to the live project, so local changes affect real data. For your own database, replace both values. Never put the secret key (`sb_secret_…`) there: it bypasses Row Level Security.

**Database setup** (only for your own Supabase project):

1. In the SQL editor, run the files in `supabase/migrations/` one at a time, in order, 001 to 014.
2. `009` enables the `pg_trgm` extension (used for username search).
3. `010` creates the public `avatars` storage bucket and its access policies, so don't create it by hand.
4. Turn off email confirmation in the Auth settings: the app expects sign-up to log the user in straight away.

**Run and test:**

```bash
npx ng serve   # http://localhost:4200
npx ng test    # unit tests (Vitest)
```

The tests don't cover the SQL (policies, triggers and functions).

## Known limitations

**MusicBrainz data**

- The album page picks its tracklist from at most 25 editions, so "earliest official" means earliest of those.
- Big discographies and new-release searches are cut at 100 results; artist search shows the first 25.
- New releases and recommendations depend on tags and genres, which are often missing, especially for new albums.
- Album snapshots store artist names, not ids. New releases therefore match by name (another artist with the same name can appear), and the home page's artist link opens a search.
- A request already sent to MusicBrainz isn't cancelled; its response is ignored.

**Ratings and snapshots**

- Snapshots come from the browser and don't update when MusicBrainz changes. The charts show the version most ratings agree on.
- Ratings saved before release dates were added don't count as new releases until saved again.
- The rating counts on profiles and in user search include albums only.
- Songs on compilations can show the album's credit (e.g. "Various Artists") as the artist.

**Other**

- The album of the day isn't stored: it can repeat on consecutive days, and can change during a day when ratings change.
- A review added to an old rating counts from the rating's date, so it may not be featured.
- Long rating lists aren't paged.

## How it was built

I built Crate using Claude Code as my AI coding assistant. I came up with
the idea, decided every feature, and designed the Windows 95 / vaporwave
look. I planned each feature, wrote the instructions for it, reviewed the
code, and tested it against the real database on desktop and phone before
committing it. When something didn't work or felt wrong, I found it and
directed the fix: I measured why the site was slow, chose to keep two
requests per album after testing a single-request version, replaced the
evenly rotating album of the day with a weighted pick, and limited new
releases to artists rated on Crate after seeing how noisy the raw data
was. I set up and run the Supabase database and the Netlify deployment.

[CLAUDE.md](CLAUDE.md) shows the rules I gave the AI, and
[DEVLOG.md](DEVLOG.md) records the full history, including mistakes.
