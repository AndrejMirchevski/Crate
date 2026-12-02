import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';
import { Artist } from './artist';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import {
  ArtistDetails,
  ArtistReleaseGroup,
  ReleaseGroupBrowseResponse,
  ReleaseGroupType,
} from '../../core/musicbrainz.models';
import { MusicBrainzService } from '../../core/musicbrainz.service';

const RADIOHEAD = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const BJORK = '87c5dedd-371d-4a53-9f7f-80522fb7f3cb';

const artist = (id: string, name: string, extra: Partial<ArtistDetails> = {}): ArtistDetails => ({
  id,
  name,
  type: 'Group',
  country: 'GB',
  'life-span': { begin: '1985', ended: false },
  genres: [
    { name: 'art rock', count: 15 },
    { name: 'alternative rock', count: 28 },
  ],
  ...extra,
});

const rg = (id: string, type: string, date: string, secondary: string[] = []): ArtistReleaseGroup => ({
  id,
  title: `Title ${id}`,
  'primary-type': type,
  'first-release-date': date,
  'secondary-types': secondary,
});

const browse = (groups: ArtistReleaseGroup[], total = groups.length): ReleaseGroupBrowseResponse => ({
  'release-group-count': total,
  'release-group-offset': 0,
  'release-groups': groups,
});

const ALBUMS_AND_EPS = [
  rg('ok-computer', 'Album', '1997-05-21'),
  rg('in-rainbows', 'Album', '2007-10-10'),
  rg('i-might-be-wrong', 'Album', '2001-11-12', ['Live']),
  rg('best-of', 'Album', '2008-06-02', ['Compilation']),
  rg('my-iron-lung', 'EP', '1994-09-26'),
];
const SINGLES = [rg('creep', 'Single', '1992-09-21'), rg('karma-police', 'Single', '1997-08-25')];

describe('Artist page', () => {
  let getArtist: ReturnType<typeof vi.fn>;
  let getArtistReleaseGroups: ReturnType<typeof vi.fn>;
  /** What the mock answers for the albums/EPs browse and for the singles browse. */
  let albumsResponse: () => Observable<ReleaseGroupBrowseResponse>;
  let singlesResponse: () => Observable<ReleaseGroupBrowseResponse>;

  beforeEach(() => {
    getArtist = vi.fn((id: string) =>
      of(id === BJORK ? artist(id, 'Björk', { type: 'Person', country: 'IS' }) : artist(id, 'Radiohead')),
    );
    albumsResponse = () => of(browse(ALBUMS_AND_EPS));
    singlesResponse = () => of(browse(SINGLES));
    getArtistReleaseGroups = vi.fn((_mbid: string, types: ReleaseGroupType[]) =>
      types.includes('single') ? singlesResponse() : albumsResponse(),
    );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: MusicBrainzService, useValue: { getArtist, getArtistReleaseGroups } },
      ],
    });
  });

  const open = async (mbid: string) => {
    const fixture = TestBed.createComponent(Artist);
    fixture.componentRef.setInput('mbid', mbid);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const goTo = async (next: string) => {
      fixture.componentRef.setInput('mbid', next);
      await fixture.whenStable();
    };
    const click = async (buttonText: string) => {
      const button = [...el.querySelectorAll('button')].find((b) => b.textContent!.includes(buttonText));
      if (!button) throw new Error(`No "${buttonText}" button`);
      button.click();
      await fixture.whenStable();
    };
    return { fixture, el, goTo, click };
  };

  const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const singlesCalls = () => getArtistReleaseGroups.mock.calls.filter(([, types]) => types.includes('single'));

  describe('header', () => {
    it('shows name, type and country, years active, genres (most voted first)', async () => {
      const { el } = await open(RADIOHEAD);
      expect(text(el.querySelector('h1'))).toBe('Radiohead');
      const meta = [...el.querySelectorAll('.artist .meta')].map(text);
      expect(meta).toEqual(['Group · United Kingdom', 'Active: 1985 – present']);
      // Genres are chips now (one per genre), still most voted first.
      expect([...el.querySelectorAll('.genres .chip')].map((c) => text(c))).toEqual(['alternative rock', 'art rock']);
    });

    it('labels a person’s dates as birth and death, not years active', async () => {
      const { el } = await open(BJORK);
      expect(text(el.querySelector('.artist'))).toContain('Person · Iceland');
      expect(text(el.querySelector('.artist'))).toContain('Born – died: 1985 – present');
    });

    it('shows "loading" first, then the artist', async () => {
      const pending = new Subject<ArtistDetails>();
      getArtist.mockReturnValue(pending);
      const { fixture, el } = await open(RADIOHEAD);
      expect(text(el)).toContain('Loading artist');
      // Skeleton header and discography rows, hidden from screen readers (they get the status text).
      expect(el.querySelector('.artist .skeleton-line.heading')).toBeTruthy();
      expect(el.querySelector('.artist')!.getAttribute('aria-hidden')).toBe('true');
      expect(el.querySelectorAll('.discography app-release-group-list-skeleton li').length).toBe(5);
      expect(el.querySelector('h1')).toBeNull();

      pending.next(artist(RADIOHEAD, 'Radiohead'));
      await fixture.whenStable();
      expect(text(el.querySelector('h1'))).toBe('Radiohead');
      expect(el.querySelector('.artist .skeleton')).toBeNull();
    });
  });

  describe('albums and EPs', () => {
    it('are requested with type album|ep, at the same time as the artist', async () => {
      getArtist.mockReturnValue(new Subject()); // artist hasn't answered
      albumsResponse = () => new Subject();
      await open(RADIOHEAD);

      expect(getArtist).toHaveBeenCalledWith(RADIOHEAD);
      expect(getArtistReleaseGroups).toHaveBeenCalledExactlyOnceWith(RADIOHEAD, ['album', 'ep']);
    });

    it('are split into sections (studio, live, compilations, EPs), newest first, linking to the album', async () => {
      const { el } = await open(RADIOHEAD);
      const discography = el.querySelector('.discography')!;
      expect([...discography.querySelectorAll('h3')].map(text)).toEqual([
        'Studio albums',
        'Live',
        'Compilations',
        'EPs',
      ]);

      const studio = discography.querySelectorAll('app-release-group-list')[0];
      const links = [...studio.querySelectorAll('a')];
      expect(links.map((a) => a.getAttribute('href'))).toEqual(['/album/in-rainbows', '/album/ok-computer']);
      expect(text(links[0].querySelector('.title'))).toBe('Title in-rainbows');
      expect(text(links[0].querySelector('.year'))).toBe('2007');
    });

    it('show small covers, and a placeholder for one that fails', async () => {
      const { fixture, el } = await open(RADIOHEAD);
      const imgs = [...el.querySelectorAll('.discography img')] as HTMLImageElement[];
      expect(imgs.length).toBe(5);
      expect(imgs[0].getAttribute('src')).toBe('https://coverartarchive.org/release-group/in-rainbows/front-250');

      imgs[0].dispatchEvent(new Event('error'));
      await fixture.whenStable();
      expect(el.querySelectorAll('.discography img').length).toBe(4);
      // The shared <app-cover> now shows a generated vaporwave cover instead of a grey box.
      expect(el.querySelectorAll('.discography app-cover svg').length).toBe(1);
    });

    it('note when there are more than the 100 loaded', async () => {
      albumsResponse = () => of(browse(ALBUMS_AND_EPS, 120));
      const { el } = await open(RADIOHEAD);
      expect(text(el.querySelector('.discography .note'))).toContain('Showing 5 of 120 albums and EPs');
    });

    it('have no note when everything was loaded', async () => {
      const { el } = await open(RADIOHEAD);
      expect(el.querySelector('.discography .note')).toBeNull();
    });

    it('say so when there are none', async () => {
      albumsResponse = () => of(browse([]));
      const { el } = await open(RADIOHEAD);
      expect(text(el.querySelector('.discography'))).toContain('No albums or EPs found');
    });

    it('show "loading" while the header is already there', async () => {
      albumsResponse = () => new Subject();
      const { el } = await open(RADIOHEAD);
      expect(text(el.querySelector('h1'))).toBe('Radiohead');
      expect(text(el.querySelector('.discography [role="status"]'))).toBe('Loading discography…');
      expect(el.querySelectorAll('.discography app-release-group-list-skeleton li').length).toBe(5);
    });

    it('an error only affects the discography', async () => {
      albumsResponse = () => throwError(() => new MusicBrainzError('busy'));
      const { el } = await open(RADIOHEAD);
      expect(text(el.querySelector('h1'))).toBe('Radiohead');
      expect(text(el.querySelector('.discography .error'))).toContain('MusicBrainz is busy');
    });
  });

  describe('singles', () => {
    it('are not requested until "Show singles" is clicked', async () => {
      const { el } = await open(RADIOHEAD);
      expect(singlesCalls().length).toBe(0);
      expect(el.querySelector('.singles app-release-group-list')).toBeNull();
      expect(text(el.querySelector('.singles button'))).toBe('Show singles');
    });

    it('load with type=single on click, newest first', async () => {
      const { el, click } = await open(RADIOHEAD);
      await click('Show singles');

      expect(singlesCalls()).toEqual([[RADIOHEAD, ['single']]]);
      const links = [...el.querySelectorAll('.singles a')].map((a) => a.getAttribute('href'));
      expect(links).toEqual(['/album/karma-police', '/album/creep']);
      expect(el.querySelector('.singles button')).toBeNull(); // button gone once shown
    });

    it('show "loading" while waiting', async () => {
      const pending = new Subject<ReleaseGroupBrowseResponse>();
      singlesResponse = () => pending;
      const { fixture, el, click } = await open(RADIOHEAD);
      await click('Show singles');
      expect(text(el.querySelector('.singles [role="status"]'))).toBe('Loading singles…');
      expect(el.querySelectorAll('.singles app-release-group-list-skeleton li').length).toBe(3);

      pending.next(browse(SINGLES));
      await fixture.whenStable();
      expect(el.querySelector('.singles .skeleton')).toBeNull();
      expect(el.querySelectorAll('.singles li').length).toBe(2);
    });

    it('note when there are more than the 100 loaded', async () => {
      singlesResponse = () => of(browse(SINGLES, 354));
      const { el, click } = await open(RADIOHEAD);
      await click('Show singles');
      expect(text(el.querySelector('.singles .note'))).toContain('Showing 2 of 354 singles');
    });

    it('say so when there are none', async () => {
      singlesResponse = () => of(browse([]));
      const { el, click } = await open(RADIOHEAD);
      await click('Show singles');
      expect(text(el.querySelector('.singles'))).toContain('No singles found');
    });

    it('show an error with "Try again", which sends a new request', async () => {
      singlesResponse = () => throwError(() => new MusicBrainzError('busy'));
      const { el, click } = await open(RADIOHEAD);
      await click('Show singles');
      expect(text(el.querySelector('.singles .error'))).toContain('MusicBrainz is busy');

      singlesResponse = () => of(browse(SINGLES));
      await click('Try again');
      expect(singlesCalls().length).toBe(2);
      expect(el.querySelectorAll('.singles li').length).toBe(2);
    });

    it('are hidden again on another artist, and the old request is cancelled', async () => {
      let cancelled = false;
      singlesResponse = () => new Observable(() => () => (cancelled = true));
      const { el, click, goTo } = await open(RADIOHEAD);
      await click('Show singles');

      singlesResponse = () => of(browse(SINGLES));
      await goTo(BJORK);
      expect(cancelled).toBe(true);
      expect(text(el.querySelector('.singles button'))).toBe('Show singles');
      expect(singlesCalls().length).toBe(1); // nothing requested for the new artist yet
    });
  });

  describe('not found and errors', () => {
    it('shows "not found" for an id that is not an MBID, without calling MusicBrainz', async () => {
      const { el } = await open('nope');
      expect(text(el.querySelector('h1'))).toBe('Artist not found');
      expect(getArtist).not.toHaveBeenCalled();
      expect(getArtistReleaseGroups).not.toHaveBeenCalled();
    });

    it('shows "not found" when MusicBrainz answers 404', async () => {
      getArtist.mockReturnValue(throwError(() => new MusicBrainzError('not-found')));
      const { el } = await open(RADIOHEAD);
      expect(text(el.querySelector('h1'))).toBe('Artist not found');
    });

    it('shows the MusicBrainzError message for other errors', async () => {
      getArtist.mockReturnValue(throwError(() => new MusicBrainzError('offline')));
      const { el } = await open(RADIOHEAD);
      expect(text(el.querySelector('.error'))).toBe("You're offline. Check your connection.");
    });
  });

  describe('navigation', () => {
    it('switches artist when the mbid changes, cancelling both old requests', async () => {
      let artistCancelled = false;
      let discographyCancelled = false;
      getArtist.mockReturnValueOnce(new Observable(() => () => (artistCancelled = true)));
      albumsResponse = () => new Observable(() => () => (discographyCancelled = true));
      const { el, goTo } = await open(RADIOHEAD);

      albumsResponse = () => of(browse(ALBUMS_AND_EPS));
      await goTo(BJORK);
      expect(artistCancelled).toBe(true);
      expect(discographyCancelled).toBe(true);
      expect(text(el.querySelector('h1'))).toBe('Björk');
    });

    it('sets the tab title to the artist name once loaded', async () => {
      const title = TestBed.inject(Title);
      const { goTo } = await open(RADIOHEAD);
      expect(title.getTitle()).toBe('Radiohead · Crate');

      await goTo(BJORK);
      expect(title.getTitle()).toBe('Björk · Crate');
    });
  });
});
