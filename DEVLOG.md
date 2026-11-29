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
