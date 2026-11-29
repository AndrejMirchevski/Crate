import { ReleaseSummary } from './musicbrainz.models';
import {
  countryName,
  formatDuration,
  formatLifeSpan,
  groupDiscography,
  isMbid,
  pickRelease,
  sortNewestFirst,
} from './musicbrainz.utils';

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

describe('groupDiscography', () => {
  const rg = (id: string, type: string | null | undefined, date?: string, secondary: string[] = []) => ({
    id,
    title: id,
    'primary-type': type,
    'first-release-date': date,
    'secondary-types': secondary,
  });

  const titlesAndIds = (sections: ReturnType<typeof groupDiscography>) =>
    sections.map((s) => [s.title, s.releaseGroups.map((r) => r.id)]);

  it('splits albums by secondary type, in a fixed order, leaving out empty sections', () => {
    const sections = groupDiscography([
      rg('ep', 'EP', '2001'),
      rg('studio', 'Album', '2000'),
      rg('live', 'Album', '2002', ['Live']),
      rg('best-of', 'Album', '2003', ['Compilation']),
      rg('remixes', 'Album', '2004', ['Remix']),
    ]);
    expect(titlesAndIds(sections)).toEqual([
      ['Studio albums', ['studio']],
      ['Live', ['live']],
      ['Compilations', ['best-of']],
      ['Other', ['remixes']],
      ['EPs', ['ep']],
    ]);
  });

  it('puts soundtracks in their own section', () => {
    expect(titlesAndIds(groupDiscography([rg('ost', 'Album', '2005', ['Soundtrack'])]))).toEqual([
      ['Soundtracks', ['ost']],
    ]);
  });

  it('with several secondary types: Live beats Compilation beats Soundtrack', () => {
    const sections = groupDiscography([
      rg('live-comp', 'Album', '2001', ['Compilation', 'Live']),
      rg('comp-ost', 'Album', '2002', ['Soundtrack', 'Compilation']),
    ]);
    expect(titlesAndIds(sections)).toEqual([
      ['Live', ['live-comp']],
      ['Compilations', ['comp-ost']],
    ]);
  });

  it('treats a missing secondary-types field like an empty one (studio album)', () => {
    const studio = { id: 'x', title: 'x', 'primary-type': 'Album' };
    expect(groupDiscography([studio])[0].title).toBe('Studio albums');
  });

  it('puts EPs in one section whatever their secondary types', () => {
    expect(titlesAndIds(groupDiscography([rg('live-ep', 'EP', '2001', ['Live'])]))).toEqual([['EPs', ['live-ep']]]);
  });

  it('puts unexpected primary types (not requested, but possible) under Other', () => {
    expect(titlesAndIds(groupDiscography([rg('b', 'Broadcast', '2001'), rg('n', null, '2000')]))).toEqual([
      ['Other', ['b', 'n']],
    ]);
  });

  it('sorts each section newest first, undated last', () => {
    const [albums] = groupDiscography([
      rg('1997', 'Album', '1997-05-21'),
      rg('undated', 'Album'),
      rg('2007', 'Album', '2007-10-10'),
      rg('2000', 'Album', '2000'),
    ]);
    expect(albums.releaseGroups.map((r) => r.id)).toEqual(['2007', '2000', '1997', 'undated']);
  });

  it('does not reorder the input array (it may be a cached response)', () => {
    const input = [rg('old', 'Album', '1990'), rg('new', 'Album', '2020')];
    groupDiscography(input);
    expect(input.map((r) => r.id)).toEqual(['old', 'new']);
  });

  it('sortNewestFirst returns a sorted copy', () => {
    const input = [rg('old', 'Single', '1990'), rg('new', 'Single', '2020')];
    expect(sortNewestFirst(input).map((r) => r.id)).toEqual(['new', 'old']);
    expect(input.map((r) => r.id)).toEqual(['old', 'new']);
  });

  it('returns no sections for an empty discography', () => {
    expect(groupDiscography([])).toEqual([]);
  });
});

describe('formatLifeSpan', () => {
  it('formats begin and end years', () => {
    expect(formatLifeSpan({ begin: '1985', end: '2010-06-01', ended: true })).toBe('1985 – 2010');
    expect(formatLifeSpan({ begin: '1985-01-01', ended: false })).toBe('1985 – present');
    expect(formatLifeSpan({ begin: '1985', ended: true })).toBe('1985 – ?');
    expect(formatLifeSpan({ end: '2010', ended: true })).toBe('? – 2010');
  });

  it('is empty when nothing is known', () => {
    expect(formatLifeSpan(undefined)).toBe('');
    expect(formatLifeSpan({ begin: null, end: null, ended: false })).toBe('');
  });
});

describe('countryName', () => {
  it('turns ISO codes into English names, and falls back to the code', () => {
    expect(countryName('GB')).toBe('United Kingdom');
    expect(countryName('MK')).toBe('North Macedonia');
    expect(countryName('not a code')).toBe('not a code');
    expect(countryName(null)).toBe('');
  });
});
