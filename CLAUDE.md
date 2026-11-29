# CLAUDE.md

Instructions for the AI assistant working in this project.

## Project

**Crate** is an album rating site (similar to RateYourMusic), built for the
Internet Programming course at UACS.

- **Frontend:** Angular 22 + TypeScript, SCSS, routing, no SSR
- **Music data:** MusicBrainz API (limit: 1 request/second) + Cover Art Archive
- **Accounts and ratings:** Supabase
- **Hosting:** Netlify (`netlify.toml` publishes `dist/crate/browser`; `_redirects` handles deep links)

## How to work

- **One small feature at a time.** Never generate the whole app, or several
  features, at once. Finish a feature, explain it, then stop and wait.
- **Explain every change.** After each change, list the files touched and say
  what changed and why, clearly enough that the author can understand and
  defend it in class. Point out Angular/RxJS concepts that are being used.
- **Don't commit or push.** The author reviews and commits all changes
  themselves. Never run `git commit`, `git push`, or anything that rewrites
  git history.

## Architecture rules

### MusicBrainz access
- **All** MusicBrainz calls go through **one** service (e.g. `MusicBrainzService`).
- That service owns a **request queue** that enforces the 1 request/second limit.
- Components (and other services) **never** call MusicBrainz directly with
  `HttpClient`; they go through that service.
- Cover Art Archive URLs/calls belong in a service too, never inline in components.

### State and async
- Use **Angular signals** (`signal`, `computed`, `effect`) for state.
- Use **RxJS** for request timing: queueing, throttling, debouncing,
  cancellation.
- **No NgRx** or other state management libraries.

## Off-limits

- **Don't write the recommendation scoring logic.** The author writes it
  themselves. You may build the code around it (e.g. a placeholder function
  or interface the author fills in), but not the scoring algorithm itself.

## Devlog

`DEVLOG.md` tracks progress by date. Don't edit it unless asked to.
