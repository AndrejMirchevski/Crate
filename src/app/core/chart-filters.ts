import { addDays, toIsoDate } from './new-releases';

/**
 * Chart filters and how they look in the URL, e.g.
 *   /charts?period=2010s&genre=art%20rock&type=album&min=2
 *   /charts?period=new          best new releases (first released in the last 90 days)
 * Missing or invalid values fall back to the defaults, so a hand-edited or old link never breaks the page.
 */

/** 'new' = first released in the last NEW_RELEASES_CHART_DAYS days (needs the snapshot's release date). */
export type Period =
  | { kind: 'all' }
  | { kind: 'new' }
  | { kind: 'year'; year: number }
  | { kind: 'decade'; start: number };

/** How many days back "Best new releases" looks. */
export const NEW_RELEASES_CHART_DAYS = 90;

export type ChartType = 'all' | 'album' | 'ep';
export const MIN_RATINGS_OPTIONS = [1, 2, 5, 10] as const;
export type MinRatings = (typeof MIN_RATINGS_OPTIONS)[number];

export interface ChartFilters {
  period: Period;
  genre: string | null;
  type: ChartType;
  minRatings: MinRatings;
}

export const DEFAULT_FILTERS: ChartFilters = { period: { kind: 'all' }, genre: null, type: 'all', minRatings: 1 };

/**
 * The minimum number of ratings when the URL doesn't say. "Best new releases" asks for 2: new
 * albums have few ratings, and with 1 a single 5-star rating would put any album on top.
 */
export function defaultMinRatings(period: Period): MinRatings {
  return period.kind === 'new' ? 2 : 1;
}

/** The earliest year/decade offered (and accepted from the URL). */
export const FIRST_YEAR = 1950;

/** The raw query params, as the router gives them (each may be missing). */
export interface ChartQueryParams {
  period?: string;
  genre?: string;
  type?: string;
  min?: string;
}

/** "new" -> new releases, "2026" -> year, "2010s" -> decade, anything else -> all time. */
export function parsePeriod(value: string | undefined, currentYear: number): Period {
  if (value === 'new') return { kind: 'new' };
  const year = /^(\d{4})$/.exec(value ?? '');
  if (year) {
    const n = Number(year[1]);
    if (n >= FIRST_YEAR && n <= currentYear) return { kind: 'year', year: n };
  }
  const decade = /^(\d{3}0)s$/.exec(value ?? '');
  if (decade) {
    const n = Number(decade[1]);
    if (n >= FIRST_YEAR && n <= currentYear) return { kind: 'decade', start: n };
  }
  return { kind: 'all' };
}

export function periodToParam(period: Period): string | null {
  switch (period.kind) {
    case 'new':
      return 'new';
    case 'year':
      return String(period.year);
    case 'decade':
      return `${period.start}s`;
    default:
      return null;
  }
}

export function parseFilters(params: ChartQueryParams, currentYear: number): ChartFilters {
  const type = params.type === 'album' || params.type === 'ep' ? params.type : 'all';
  const min = Number(params.min);
  const genre = params.genre?.trim();
  const period = parsePeriod(params.period, currentYear);
  return {
    period,
    genre: genre ? genre.toLowerCase() : null, // MusicBrainz genre names are lowercase
    type,
    minRatings: (MIN_RATINGS_OPTIONS as readonly number[]).includes(min) ? (min as MinRatings) : defaultMinRatings(period),
  };
}

/**
 * Filters -> query params. Defaults become null, which the router removes from the URL,
 * so the plain /charts link is the default chart.
 */
export function filtersToParams(filters: ChartFilters): Record<string, string | null> {
  return {
    period: periodToParam(filters.period),
    genre: filters.genre,
    type: filters.type === 'all' ? null : filters.type,
    // The default depends on the period: /charts?period=new means at least 2, so 1 must be written out there.
    min: filters.minRatings === defaultMinRatings(filters.period) ? null : String(filters.minRatings),
  };
}

/**
 * The filters after choosing another period. A minimum the user chose stays; a minimum that was
 * only the old period's default becomes the new period's default. So choosing "Best new releases"
 * goes to at least 2 ratings, and going back to "All time" returns to 1.
 */
export function changePeriod(filters: ChartFilters, period: Period): ChartFilters {
  const userChoseMin = filters.minRatings !== defaultMinRatings(filters.period);
  return { ...filters, period, minRatings: userChoseMin ? filters.minRatings : defaultMinRatings(period) };
}

/** The days "Best new releases" covers, ending today: both ends included, as "YYYY-MM-DD". */
export function newReleasesChartWindow(today: Date): { from: string; to: string } {
  const to = toIsoDate(today);
  return { from: addDays(to, -NEW_RELEASES_CHART_DAYS), to };
}

/** Options for the period dropdown: decades and years, newest first, from FIRST_YEAR. */
export function periodOptions(currentYear: number): { decades: number[]; years: number[] } {
  const decades: number[] = [];
  for (let d = Math.floor(currentYear / 10) * 10; d >= FIRST_YEAR; d -= 10) decades.push(d);
  const years: number[] = [];
  for (let y = currentYear; y >= FIRST_YEAR; y--) years.push(y);
  return { decades, years };
}
