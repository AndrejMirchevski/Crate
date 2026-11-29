import { ReleaseSummary } from './musicbrainz.models';
import { formatDuration, isMbid, pickRelease } from './musicbrainz.utils';

const release = (id: string, status: string | null, date?: string): ReleaseSummary => ({
  id,
  title: id,
  status,
  date,
});

describe('pickRelease', () => {
  it('returns undefined for no releases', () => {
    expect(pickRelease([])).toBeUndefined();
  });

  it('prefers an official release over an earlier non-official one', () => {
    const picked = pickRelease([
      release('bootleg', 'Bootleg', '1990'),
      release('promo', 'Promotion', '1991'),
      release('official', 'Official', '1997'),
    ]);
    expect(picked?.id).toBe('official');
  });

  it('takes the earliest official release', () => {
    const picked = pickRelease([
      release('remaster', 'Official', '2009-06-08'),
      release('original', 'Official', '1997-05-21'),
      release('deluxe', 'Official', '2017-06-23'),
    ]);
    expect(picked?.id).toBe('original');
  });

  it('puts releases without a date last', () => {
    const picked = pickRelease([
      release('no-date', 'Official'),
      release('empty-date', 'Official', ''),
      release('dated', 'Official', '2005'),
    ]);
    expect(picked?.id).toBe('dated');
  });

  it('counts a year-only date as earlier than a full date in that year', () => {
    const picked = pickRelease([release('full', 'Official', '1997-05-21'), release('year', 'Official', '1997')]);
    expect(picked?.id).toBe('year');
  });

  it('falls back to the earliest of all releases when none is official', () => {
    const picked = pickRelease([release('b', 'Bootleg', '2001'), release('a', null, '1999')]);
    expect(picked?.id).toBe('a');
  });

  it('keeps the first one on a tie, and when nothing has a date', () => {
    expect(pickRelease([release('first', 'Official', '2000'), release('second', 'Official', '2000')])?.id).toBe(
      'first',
    );
    expect(pickRelease([release('first', 'Official'), release('second', 'Official')])?.id).toBe('first');
  });
});

describe('formatDuration', () => {
  it('formats milliseconds as m:ss', () => {
    expect(formatDuration(225_000)).toBe('3:45');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(5_000)).toBe('0:05');
    expect(formatDuration(4_500_000)).toBe('75:00'); // long tracks stay in minutes
  });

  it('rounds to the nearest second', () => {
    expect(formatDuration(59_600)).toBe('1:00');
    expect(formatDuration(59_400)).toBe('0:59');
  });

  it('is empty when the length is unknown', () => {
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(undefined)).toBe('');
  });
});

describe('isMbid', () => {
  it('accepts a UUID and rejects anything else', () => {
    expect(isMbid('b1392450-e666-3926-a536-22c65f834433')).toBe(true);
    expect(isMbid('B1392450-E666-3926-A536-22C65F834433')).toBe(true);
    expect(isMbid('abc')).toBe(false);
    expect(isMbid('../release-group/b1392450-e666-3926-a536-22c65f834433')).toBe(false);
    expect(isMbid('')).toBe(false);
  });
});
