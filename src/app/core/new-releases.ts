/**
 * New releases page: filters, how they look in the URL, and the date window. Pure functions only.
 *   /new                    albums by artists rated on Crate, last 60 days (the defaults)
 *   /new?view=all&type=ep   all new EPs, last 14 days
 * Missing or invalid values fall back to the defaults, like the chart filters.
 */

/** 'crate': only artists rated on Crate. 'all': everything MusicBrainz has. */
export type NewReleasesView = 'crate' | 'all';
export type NewReleasesType = 'album' | 'ep';

export interface NewReleasesFilters {
  view: NewReleasesView;
  type: NewReleasesType;
}

export const DEFAULT_NEW_RELEASES_FILTERS: NewReleasesFilters = { view: 'crate', type: 'album' };

/**
 * How many days back each view looks. "Artists on Crate" is a much smaller set of artists,
 * so it looks further back to have something to show.
 */
export const LOOKBACK_DAYS: Record<NewReleasesView, number> = { crate: 60, all: 14 };

/** A range of days, both ends included, as "YYYY-MM-DD". */
export interface DateWindow {
  from: string;
  to: string;
}

/** The raw query params, as the router gives them (each may be missing). */
export interface NewReleasesQueryParams {
  view?: string;
  type?: string;
}

export function parseNewReleasesFilters(params: NewReleasesQueryParams): NewReleasesFilters {
  return {
    view: params.view === 'all' ? 'all' : 'crate',
    type: params.type === 'ep' ? 'ep' : 'album',
  };
}

/** Filters -> query params. Defaults become null, which the router leaves out of the URL. */
export function newReleasesFiltersToParams(filters: NewReleasesFilters): Record<string, string | null> {
  return {
    view: filters.view === DEFAULT_NEW_RELEASES_FILTERS.view ? null : filters.view,
    type: filters.type === DEFAULT_NEW_RELEASES_FILTERS.type ? null : filters.type,
  };
}

/** A date as "YYYY-MM-DD" in the user's own time zone (toISOString would use UTC). */
export function toIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "2026-12-31" + 1 -> "2027-01-01". Works on the calendar date, so time zones don't matter. */
export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return toIsoDate(new Date(year, month - 1, day + days)); // Date rolls over months and years itself
}

/** The view's window, ending today: e.g. 14 days -> 21 Nov to 5 Dec. */
export function releaseWindow(view: NewReleasesView, today: Date): DateWindow {
  const to = toIsoDate(today);
  return { from: addDays(to, -LOOKBACK_DAYS[view]), to };
}

/**
 * True only for a full date (YYYY-MM-DD) inside the window. MusicBrainz's search also matches
 * "2026" or "2026-11" when that period overlaps the window, but such a date doesn't tell us the
 * album is actually new. ISO dates compare correctly as plain strings.
 */
export function isExactDateInWindow(date: string | undefined, window: DateWindow): boolean {
  return !!date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= window.from && date <= window.to;
}
