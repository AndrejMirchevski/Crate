import {
  DEFAULT_NEW_RELEASES_FILTERS,
  addDays,
  isExactDateInWindow,
  newReleasesFiltersToParams,
  parseNewReleasesFilters,
  releaseWindow,
  toIsoDate,
} from './new-releases';

describe('new releases filters', () => {
  it('defaults: artists on Crate, albums', () => {
    expect(parseNewReleasesFilters({})).toEqual({ view: 'crate', type: 'album' });
    expect(DEFAULT_NEW_RELEASES_FILTERS).toEqual({ view: 'crate', type: 'album' });
  });

  it('reads view and type from the URL', () => {
    expect(parseNewReleasesFilters({ view: 'all', type: 'ep' })).toEqual({ view: 'all', type: 'ep' });
  });

  it('invalid values fall back to the defaults', () => {
    expect(parseNewReleasesFilters({ view: 'everything', type: 'single' })).toEqual({ view: 'crate', type: 'album' });
  });

  it('leaves defaults out of the URL', () => {
    expect(newReleasesFiltersToParams({ view: 'crate', type: 'album' })).toEqual({ view: null, type: null });
    expect(newReleasesFiltersToParams({ view: 'all', type: 'ep' })).toEqual({ view: 'all', type: 'ep' });
  });
});

describe('dates', () => {
  it('toIsoDate uses the local calendar date', () => {
    expect(toIsoDate(new Date(2026, 11, 5, 23, 59))).toBe('2026-12-05');
    expect(toIsoDate(new Date(2026, 0, 1, 0, 1))).toBe('2026-01-01');
  });

  it('addDays rolls over months and years', () => {
    expect(addDays('2026-12-05', -14)).toBe('2026-11-21');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-10', -60)).toBe('2026-11-11');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29'); // leap year
  });

  it('releaseWindow: 60 days for artists on Crate, 14 for all, ending today', () => {
    const today = new Date(2026, 11, 5);
    expect(releaseWindow('crate', today)).toEqual({ from: '2026-10-06', to: '2026-12-05' });
    expect(releaseWindow('all', today)).toEqual({ from: '2026-11-21', to: '2026-12-05' });
  });

  describe('isExactDateInWindow', () => {
    const window = { from: '2026-11-21', to: '2026-12-05' };

    it('accepts full dates inside the window, both ends included', () => {
      expect(isExactDateInWindow('2026-11-21', window)).toBe(true);
      expect(isExactDateInWindow('2026-11-30', window)).toBe(true);
      expect(isExactDateInWindow('2026-12-05', window)).toBe(true);
    });

    it('rejects dates outside the window (including announced future dates)', () => {
      expect(isExactDateInWindow('2026-11-20', window)).toBe(false);
      expect(isExactDateInWindow('2026-12-06', window)).toBe(false);
    });

    it('rejects partial and missing dates, which MusicBrainz search also matches', () => {
      expect(isExactDateInWindow('2026', window)).toBe(false);
      expect(isExactDateInWindow('2026-12', window)).toBe(false);
      expect(isExactDateInWindow('', window)).toBe(false);
      expect(isExactDateInWindow(undefined, window)).toBe(false);
    });
  });
});
