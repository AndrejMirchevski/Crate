import { inject } from '@angular/core';
import { CanMatchFn, Router } from '@angular/router';

/**
 * Search used to live on the home page (/?q=radiohead&type=artists); it is now /search.
 * Old links (shared, bookmarked, in the history) still work: on the home route, a URL with ?q= or
 * ?type= is sent to /search with the same query params.
 *
 * A canMatch guard, because it runs BEFORE the route is used: the home page isn't created (and
 * doesn't ask the database for the album of the day) for a URL that is only passing through.
 *
 * Returning a UrlTree (rather than a RedirectCommand with options) lets the router pick the
 * history behaviour, which is the right one in each case:
 *   - page load or Back/Forward: the browser already shows /?q=..., so that entry is REPLACED.
 *     Otherwise Back from /search would land on /?q=... and be sent forward again.
 *   - a click inside the app: /?q=... never reached the address bar, so /search is ADDED, and
 *     Back returns to the page the click came from.
 */
export const redirectOldSearchLinks: CanMatchFn = (_route, _segments, snapshot) => {
  const params = snapshot.queryParams;
  if (params['q'] === undefined && params['type'] === undefined) return true;
  return inject(Router).createUrlTree(['/search'], { queryParams: params });
};
