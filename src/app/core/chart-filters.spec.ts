import {
  ChartFilters,
  DEFAULT_FILTERS,
  changePeriod,
  defaultMinRatings,
  filtersToParams,
  newReleasesChartWindow,
  parseFilters,
  parsePeriod,
  periodOptions,
  periodToParam,
} from './chart-filters';

const YEAR = 2026;

describe('chart filters', () => {
  describe('parsePeriod', () => {
    it('reads a year, a decade, or all time', () => {
      expect(parsePeriod('2026', YEAR)).toEqual({ kind: 'year', year: 2026 });
      expect(parsePeriod('1997', YEAR)).toEqual({ kind: 'year', year: 1997 });
      expect(parsePeriod('2010s', YEAR)).toEqual({ kind: 'decade', start: 2010 });
      expect(parsePeriod(undefined, YEAR)).toEqual({ kind: 'all' });
    });

    it('treats anything invalid or out of range as all time', () => {
      for (const value of ['2027', '1949', '2015s', '201s', '20100s', 'abc', '', '1990s; drop table']) {
        expect(parsePeriod(value, YEAR)).toEqual({ kind: 'all' });
      }
    });

    it('turns back into the same URL value', () => {
      for (const value of ['2026', '1997', '2010s', '1950s']) {
        expect(periodToParam(parsePeriod(value, YEAR))).toBe(value);
      }
      expect(periodToParam({ kind: 'all' })).toBeNull();
    });
  });

  describe('parseFilters', () => {
    it('reads all four filters from the query params', () => {
      expect(parseFilters({ period: '2010s', genre: 'Art Rock', type: 'ep', min: '5' }, YEAR)).toEqual({
        period: { kind: 'decade', start: 2010 },
        genre: 'art rock', // MusicBrainz genres are lowercase
        type: 'ep',
        minRatings: 5,
      });
    });

    it('uses the defaults for missing or invalid values', () => {
      expect(parseFilters({}, YEAR)).toEqual(DEFAULT_FILTERS);
      expect(parseFilters({ period: 'x', genre: '   ', type: 'single', min: '3' }, YEAR)).toEqual(DEFAULT_FILTERS);
    });
  });

  describe('filtersToParams', () => {
    it('leaves defaults out of the URL (null), so /charts alone is the default chart', () => {
      expect(filtersToParams(DEFAULT_FILTERS)).toEqual({ period: null, genre: null, type: null, min: null });
    });

    it('round-trips: params -> filters -> params', () => {
      const params = { period: '1997', genre: 'trip hop', type: 'album', min: '10' };
      expect(filtersToParams(parseFilters(params, YEAR))).toEqual(params);
    });
  });

  describe('best new releases (period=new)', () => {
    const NEW: ChartFilters = { ...DEFAULT_FILTERS, period: { kind: 'new' }, minRatings: 2 };

    it('reads and writes period=new', () => {
      expect(parsePeriod('new', YEAR)).toEqual({ kind: 'new' });
      expect(periodToParam({ kind: 'new' })).toBe('new');
    });

    it('has its own minimum-ratings default: 2 (all time, years and decades: 1)', () => {
      expect(defaultMinRatings({ kind: 'new' })).toBe(2);
      expect(defaultMinRatings({ kind: 'all' })).toBe(1);
      expect(defaultMinRatings({ kind: 'year', year: 2026 })).toBe(1);
      expect(parseFilters({ period: 'new' }, YEAR)).toEqual(NEW);
      expect(parseFilters({ period: 'new', min: '7' }, YEAR).minRatings).toBe(2); // invalid -> its default
    });

    it('leaves its own default out of the URL, but writes min=1 there', () => {
      expect(filtersToParams(NEW)).toEqual({ period: 'new', genre: null, type: null, min: null });
      expect(filtersToParams({ ...NEW, minRatings: 1 })).toEqual({ period: 'new', genre: null, type: null, min: '1' });
      expect(parseFilters({ period: 'new', min: '1' }, YEAR).minRatings).toBe(1); // round-trips
    });

    it('changing the period moves a default minimum to the new default, but keeps a chosen one', () => {
      expect(changePeriod(DEFAULT_FILTERS, { kind: 'new' }).minRatings).toBe(2);
      expect(changePeriod(NEW, { kind: 'all' }).minRatings).toBe(1);
      expect(changePeriod({ ...DEFAULT_FILTERS, minRatings: 5 }, { kind: 'new' }).minRatings).toBe(5);
      expect(changePeriod({ ...NEW, minRatings: 1 }, { kind: 'all' }).minRatings).toBe(1);
      // The other filters stay.
      expect(changePeriod({ ...DEFAULT_FILTERS, genre: 'jazz', type: 'ep' }, { kind: 'new' })).toEqual({
        period: { kind: 'new' },
        genre: 'jazz',
        type: 'ep',
        minRatings: 2,
      });
    });

    it('covers the last 90 days, ending today', () => {
      expect(newReleasesChartWindow(new Date(2026, 11, 5))).toEqual({ from: '2026-09-06', to: '2026-12-05' });
      expect(newReleasesChartWindow(new Date(2027, 0, 15))).toEqual({ from: '2026-10-17', to: '2027-01-15' });
    });
  });

  it('periodOptions lists decades and years, newest first, down to 1950', () => {
    const { decades, years } = periodOptions(YEAR);
    expect(decades[0]).toBe(2020);
    expect(decades.at(-1)).toBe(1950);
    expect(decades).toHaveLength(8);
    expect(years[0]).toBe(2026);
    expect(years.at(-1)).toBe(1950);
  });
});
