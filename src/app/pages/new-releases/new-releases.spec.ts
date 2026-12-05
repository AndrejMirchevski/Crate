import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { NewReleases } from './new-releases';
import { routes } from '../../app.routes';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { NewRelease, NewReleasesResult, NewReleasesService } from '../../core/new-releases.service';

const release = (n: number, extra: Partial<NewRelease> = {}): NewRelease => ({
  mbid: `mbid-${n}`,
  title: `Album ${n}`,
  artists: [{ name: `Artist ${n}`, joinphrase: '', artist: { id: `artist-${n}`, name: `Artist ${n}` } }],
  date: '2026-12-04',
  type: 'Album',
  secondaryTypes: [],
  genres: [],
  crate: null,
  ...extra,
});

const result = (releases: NewRelease[], extra: Partial<NewReleasesResult> = {}): NewReleasesResult => ({
  releases,
  totalMatches: releases.length,
  artistCount: 30,
  ...extra,
});

describe('New releases page', () => {
  let getNewReleases: ReturnType<typeof vi.fn>;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    // Only Date is faked (today = 5 Dec 2026); setTimeout stays real for settle().
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 5, 12, 0));
    getNewReleases = vi.fn((): Observable<NewReleasesResult> => of(result([release(1), release(2)])));
    TestBed.configureTestingModule({
      providers: [
        // The real routes and input binding, as in app.config.ts, so the URL really drives the page.
        provideRouter(routes.filter((r) => r.path === 'new'), withComponentInputBinding()),
        { provide: NewReleasesService, useValue: { getNewReleases } },
      ],
    });
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => vi.useRealTimers());

  /** Lets pending promises finish, then waits for Angular to render. */
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await harness.fixture.whenStable();
  };
  const open = async (url: string) => {
    await harness.navigateByUrl(url, NewReleases);
    await settle();
  };
  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (selector: string, root: ParentNode = el()) =>
    root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const select = (label: string) =>
    [...el().querySelectorAll('label')].find((l) => l.textContent!.trim().startsWith(label))!.querySelector('select')!;
  const choose = async (label: string, value: string) => {
    const s = select(label);
    s.value = value;
    s.dispatchEvent(new Event('change'));
    await settle();
  };
  const url = () => TestBed.inject(Router).url;
  const lastCall = () => getNewReleases.mock.calls.at(-1)!;
  const titles = () => [...el().querySelectorAll('.album-title')].map((a) => a.textContent!.trim());

  describe('filters in the URL', () => {
    it('plain /new: artists on Crate, albums, the last 60 days', async () => {
      await open('/new');
      expect(lastCall()).toEqual([{ view: 'crate', type: 'album' }, { from: '2026-10-06', to: '2026-12-05' }]);
      expect(select('Show').value).toBe('crate');
      expect(select('Type').value).toBe('album');
      expect(text('.page-header p')).toBe(
        'New albums by artists rated on Crate, first released 6 Oct 2026 – 5 Dec 2026 (the last 60 days).',
      );
    });

    it('/new?view=all&type=ep: all new EPs, the last 14 days', async () => {
      await open('/new?view=all&type=ep');
      expect(lastCall()).toEqual([{ view: 'all', type: 'ep' }, { from: '2026-11-21', to: '2026-12-05' }]);
      expect(select('Show').value).toBe('all');
      expect(select('Type').value).toBe('ep');
      expect(text('.page-header p')).toBe(
        'All new EPs on MusicBrainz, first released 21 Nov 2026 – 5 Dec 2026 (the last 14 days).',
      );
    });

    it('invalid params fall back to the defaults', async () => {
      await open('/new?view=nope&type=single');
      expect(lastCall()[0]).toEqual({ view: 'crate', type: 'album' });
    });

    it('changing a dropdown changes the URL (defaults left out) and reloads', async () => {
      await open('/new');
      await choose('Show', 'all');
      expect(url()).toBe('/new?view=all');
      expect(lastCall()[0]).toEqual({ view: 'all', type: 'album' });

      await choose('Type', 'ep');
      expect(url()).toBe('/new?view=all&type=ep');

      await choose('Show', 'crate');
      expect(url()).toBe('/new?type=ep');
    });
  });

  describe('the cards', () => {
    it('show cover, title linking to the album, artists linking to their pages, date and type', async () => {
      getNewReleases.mockReturnValue(
        of(
          result([
            release(1, {
              artists: [
                { name: 'Thom Yorke', joinphrase: ' & ', artist: { id: 'ty', name: 'Thom Yorke' } },
                { name: 'Radiohead', joinphrase: '', artist: { id: 'rh', name: 'Radiohead' } },
              ],
              secondaryTypes: ['Live'],
            }),
          ]),
        ),
      );
      await open('/new');
      const card = el().querySelector('.releases li')!;
      expect(card.querySelector('img')!.getAttribute('src')).toBe(
        'https://coverartarchive.org/release-group/mbid-1/front-250',
      );
      expect(card.querySelector('.album-title')!.getAttribute('href')).toBe('/album/mbid-1');
      expect(text('.album-card__artist', card)).toBe('Thom Yorke & Radiohead');
      expect([...card.querySelectorAll('.album-card__artist a')].map((a) => a.getAttribute('href'))).toEqual([
        '/artist/ty',
        '/artist/rh',
      ]);
      expect(text('.album-card__meta', card)).toBe('4 Dec 2026 · Album · Live');
      expect(card.querySelector('time')!.getAttribute('datetime')).toBe('2026-12-04');
    });

    it('show genres as chips, only when there are any', async () => {
      getNewReleases.mockReturnValue(of(result([release(1, { genres: ['shoegaze', 'dream pop'] }), release(2)])));
      await open('/new');
      const [first, second] = el().querySelectorAll('.releases li');
      expect([...first.querySelectorAll('.chip')].map((c) => c.textContent!.trim())).toEqual(['shoegaze', 'dream pop']);
      expect(second.querySelector('.chips')).toBeNull();
    });

    it('show the Crate average when someone rated it', async () => {
      getNewReleases.mockReturnValue(
        of(result([release(1, { crate: { averageScore: 4.25, ratingCount: 1 } }), release(2)])),
      );
      await open('/new');
      const [rated, unrated] = el().querySelectorAll('.releases li');
      expect(text('.crate-score strong', rated)).toBe('4.25');
      expect(text('.crate-score .count', rated)).toBe('1 rating');
      expect(rated.querySelector('app-star-rating')).toBeTruthy();
      expect(unrated.querySelector('.crate-score')).toBeNull();
    });

    it('says some are missing when MusicBrainz has more matches than it returned', async () => {
      getNewReleases.mockReturnValue(of(result([release(1)], { totalMatches: 1318 })));
      await open('/new?view=all');
      expect(text('.note')).toContain('MusicBrainz found 1,318 matches but returns at most 100 at a time');
    });

    it('no such note when everything was returned', async () => {
      await open('/new');
      expect(el().querySelector('.note')).toBeNull();
    });
  });

  it('links to the best-rated new releases chart', async () => {
    await open('/new?view=all&type=ep');
    const link = el().querySelector<HTMLAnchorElement>('.chart-link')!;
    expect(link.textContent!.trim()).toBe('See the best-rated new releases →');
    expect(link.getAttribute('href')).toBe('/charts?period=new');
  });

  describe('states', () => {
    it('shows skeleton cards while loading, with a status for screen readers', async () => {
      getNewReleases.mockReturnValue(new Subject<NewReleasesResult>());
      await open('/new');
      expect(text('[role="status"]')).toBe('Loading new releases…');
      expect(el().querySelectorAll('.skeleton-card').length).toBe(6);
    });

    it('"Artists on Crate" empty: suggests all new releases, keeping the type', async () => {
      getNewReleases.mockReturnValue(of(result([])));
      await open('/new?type=ep');
      expect(text('.empty')).toBe('No new EPs by artists rated on Crate in the last 60 days.');
      const link = el().querySelector<HTMLAnchorElement>('.dialog a')!;
      expect(link.textContent!.trim()).toBe('Show all new releases');
      expect(link.getAttribute('href')).toBe('/new?view=all&type=ep');
    });

    it('"Artists on Crate" with nobody rated yet: says so, and also suggests all new releases', async () => {
      getNewReleases.mockReturnValue(of(result([], { artistCount: 0 })));
      await open('/new');
      expect(text('.empty')).toBe('Nobody has rated an album on Crate yet, so there are no artists to follow.');
      expect(el().querySelector('.dialog a')!.getAttribute('href')).toBe('/new?view=all');
    });

    it('"All new releases" empty: no suggestion', async () => {
      getNewReleases.mockReturnValue(of(result([], { artistCount: null })));
      await open('/new?view=all');
      expect(text('.empty')).toBe('No new albums found in the last 14 days.');
      expect(el().querySelector('.dialog a')).toBeNull();
    });

    it('shows an error with "Try again", which loads again', async () => {
      getNewReleases.mockReturnValueOnce(throwError(() => new MusicBrainzError('busy')));
      await open('/new');
      expect(text('[role="alert"]')).toBe('MusicBrainz is busy, try again in a moment.');

      el().querySelector<HTMLButtonElement>('.dialog button')!.click();
      await settle();
      expect(titles()).toEqual(['Album 1', 'Album 2']);
    });
  });
});
