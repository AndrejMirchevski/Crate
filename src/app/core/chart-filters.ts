/**
 * Chart filters and how they look in the URL, e.g.
 *   /charts?period=2010s&genre=art%20rock&type=album&min=2
 * Missing or invalid values fall back to the defaults, so a hand-edited or old link never breaks the page.
 */

export type Period = { kind: 'all' } | { kind: 'year'; year: number } | { kind: 'decade'; start: number };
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

/** The earliest year/decade offered (and accepted from the URL). */
export const FIRST_YEAR = 1950;

/** The raw query params, as the router gives them (each may be missing). */
export interface ChartQueryParams {
  period?: string;
  genre?: string;
  type?: string;
  min?: string;
}

/** "2026" -> year, "2010s" -> decade, anything else -> all time. */
export function parsePeriod(value: string | undefined, currentYear: number): Period {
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
  return {
    period: parsePeriod(params.period, currentYear),
    genre: genre ? genre.toLowerCase() : null, // MusicBrainz genre names are lowercase
    type,
    minRatings: (MIN_RATINGS_OPTIONS as readonly number[]).includes(min) ? (min as MinRatings) : 1,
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
    min: filters.minRatings === 1 ? null : String(filters.minRatings),
  };
}

/** Options for the period dropdown: decades and years, newest first, from FIRST_YEAR. */
export function periodOptions(currentYear: number): { decades: number[]; years: number[] } {
  const decades: number[] = [];
  for (let d = Math.floor(currentYear / 10) * 10; d >= FIRST_YEAR; d -= 10) decades.push(d);
  const years: number[] = [];
  for (let y = currentYear; y >= FIRST_YEAR; y--) years.push(y);
  return { decades, years };
}
