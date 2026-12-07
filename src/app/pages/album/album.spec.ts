import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';
import { Album } from './album';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { Release, ReleaseGroupDetails } from '../../core/musicbrainz.models';
import { MusicBrainzService } from '../../core/musicbrainz.service';
import { AuthService } from '../../core/auth.service';
import { RatingsService } from '../../core/ratings.service';
import { TrackRatingsService } from '../../core/track-ratings.service';
import { ListsService } from '../../core/lists.service';

const OK_COMPUTER = 'b1392450-e666-3926-a536-22c65f834433';
const KID_A = 'b8048f24-c026-3398-b23a-b5e30716a5d5';

const album = (id: string, title: string, releases = [
  { id: 'rel-bootleg', title, status: 'Bootleg', date: '1996' },
  { id: 'rel-remaster', title, status: 'Official', date: '2009-03-24', country: 'GB' },
  { id: 'rel-original', title, status: 'Official', date: '1997-05-21', country: 'GB' },
]): ReleaseGroupDetails => ({
  id,
  title,
  'first-release-date': '1997-05-21',
  'primary-type': 'Album',
  'artist-credit': [
    { name: 'Radiohead', joinphrase: ' & ', artist: { id: 'artist-1', name: 'Radiohead' } },
    { name: 'Guest', joinphrase: '', artist: { id: 'artist-2', name: 'Guest' } },
  ],
  genres: [
    { name: 'art rock', count: 3 },
    { name: 'alternative rock', count: 10 },
  ],
  releases,
});

const release: Release = {
  id: 'rel-original',
  title: 'OK Computer',
  media: [
    {
      position: 1,
      format: 'CD',
      tracks: [
        { id: 't1', number: '1', title: 'Airbag', length: 284_000, recording: { id: 'rec-1', title: 'Airbag' } },
        { id: 't2', number: '2', title: 'Paranoid Android', length: 383_000, recording: { id: 'rec-2', title: 'Paranoid Android' } },
        { id: 't3', number: '3', title: 'Unknown Length', length: null, recording: { id: 'rec-3', title: 'Unknown Length' } },
      ],
    },
  ],
};

describe('Album page', () => {
  let getAlbum: ReturnType<typeof vi.fn>;
  let getRelease: ReturnType<typeof vi.fn>;
  let getAlbumRatings: ReturnType<typeof vi.fn>;
  let getForRecordings: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    getAlbumRatings = vi.fn(async () => []);
    getForRecordings = vi.fn(async () => ({ stats: new Map(), mine: new Map() }));
    getAlbum = vi.fn((id: string) => of(album(id, id === KID_A ? 'Kid A' : 'OK Computer')));
    getRelease = vi.fn(() => of(release));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: MusicBrainzService, useValue: { getAlbum, getRelease } },
        // The ratings section has its own spec; here it only needs to not touch Supabase.
        { provide: RatingsService, useValue: { getAlbumRatings } },
        // Same for the song ratings in the tracklist (tracklist.spec.ts).
        { provide: TrackRatingsService, useValue: { getForRecordings } },
        // "Add to list" (add-to-list.spec.ts); logged out here, so it shows nothing.
        { provide: ListsService, useValue: {} },
        { provide: AuthService, useValue: { user: signal(null), loading: signal(false), isLoggedIn: signal(false) } },
      ],
    });
  });

  /** Creates the page for /album/:mbid. */
  const open = async (mbid: string) => {
    const fixture = TestBed.createComponent(Album);
    fixture.componentRef.setInput('mbid', mbid);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const goTo = async (next: string) => {
      fixture.componentRef.setInput('mbid', next);
      await fixture.whenStable();
    };
    return { fixture, el, goTo };
  };

  it('shows the album: title, artist links, year, type, genres (most voted first)', async () => {
    const { el } = await open(OK_COMPUTER);

    expect(getAlbum).toHaveBeenCalledWith(OK_COMPUTER);
    expect(el.querySelector('h1')!.textContent).toContain('OK Computer');
    const links = [...el.querySelectorAll('.artists a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/artist/artist-1', '/artist/artist-2']);
    expect(el.querySelector('.artists')!.textContent).toBe('Radiohead & Guest');
    expect(el.querySelector('.meta')!.textContent).toContain('1997');
    expect(el.querySelector('.meta')!.textContent).toContain('Album');
    // Genres are chips now (one per genre), still most voted first.
    expect([...el.querySelectorAll('.genres .chip')].map((c) => c.textContent!.trim())).toEqual(['alternative rock', 'art rock']);
    // The ratings section, for this album.
    expect(el.querySelector('app-album-ratings')).toBeTruthy();
    expect(getAlbumRatings).toHaveBeenCalledWith(OK_COMPUTER);
  });

  it('loads the tracklist of the earliest official release, with m:ss durations', async () => {
    const { el } = await open(OK_COMPUTER);

    expect(getRelease).toHaveBeenCalledExactlyOnceWith('rel-original');
    // Each row as [number, title, duration] (spacing between them is done with CSS). Read by
    // class: rows also contain the song's average and rating now.
    const rows = [...el.querySelectorAll('.tracks li')].map((li) =>
      ['.number', '.title', '.duration'].map((cls) => li.querySelector(cls)!.textContent!.trim()),
    );
    expect(rows).toEqual([
      ['1', 'Airbag', '4:44'],
      ['2', 'Paranoid Android', '6:23'],
      ['3', 'Unknown Length', ''],
    ]);
    expect(el.querySelector('.edition')!.textContent).toContain('1997-05-21');
    // The song ratings for the whole tracklist: one call with every recording id.
    expect(getForRecordings).toHaveBeenCalledExactlyOnceWith(['rec-1', 'rec-2', 'rec-3']);
  });

  it('shows the Cover Art Archive image, and a placeholder if it fails to load', async () => {
    const { fixture, el } = await open(OK_COMPUTER);

    const img = el.querySelector('.cover img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(`https://coverartarchive.org/release-group/${OK_COMPUTER}/front-500`);

    img.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelector('.cover img')).toBeNull();
    // The shared <app-cover> now shows a generated vaporwave cover instead of a grey box.
    expect(el.querySelector('.cover app-cover svg')).toBeTruthy();
  });

  it('shows loading states while waiting', async () => {
    const pendingAlbum = new Subject<ReleaseGroupDetails>();
    const pendingRelease = new Subject<Release>();
    getAlbum.mockReturnValue(pendingAlbum);
    getRelease.mockReturnValue(pendingRelease);
    const { fixture, el } = await open(OK_COMPUTER);
    expect(el.textContent).toContain('Loading album');

    pendingAlbum.next(album(OK_COMPUTER, 'OK Computer'));
    await fixture.whenStable();
    expect(el.querySelector('h1')!.textContent).toContain('OK Computer'); // album shown already...
    expect(el.querySelector('.tracklist')!.textContent).toContain('Loading tracklist'); // ...tracks still coming

    pendingRelease.next(release);
    await fixture.whenStable();
    expect(el.querySelectorAll('.tracks li').length).toBe(3);
  });

  it('shows skeletons in the page’s shape while loading, then none', async () => {
    const pendingAlbum = new Subject<ReleaseGroupDetails>();
    const pendingRelease = new Subject<Release>();
    getAlbum.mockReturnValue(pendingAlbum);
    getRelease.mockReturnValue(pendingRelease);
    const { fixture, el } = await open(OK_COMPUTER);

    // Whole album loading: cover, header lines and track rows, with a status for screen readers.
    expect(el.querySelector('.cover-skeleton')).toBeTruthy();
    expect(el.querySelectorAll('.tracklist .tracks li').length).toBe(10);
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Loading album…');
    expect(el.querySelector('.album')!.getAttribute('aria-hidden')).toBe('true'); // grey blocks are hidden from screen readers
    expect(el.querySelector('h1')).toBeNull();

    // Album loaded, tracklist still coming: real header, skeleton rows only in the tracklist.
    pendingAlbum.next(album(OK_COMPUTER, 'OK Computer'));
    await fixture.whenStable();
    expect(el.querySelector('.cover-skeleton')).toBeNull();
    expect(el.querySelector('h1')!.textContent).toContain('OK Computer');
    expect(el.querySelectorAll('.tracklist .skeleton-line.title').length).toBe(10);
    expect(el.querySelector('.tracklist [role="status"]')!.textContent).toContain('Loading tracklist…');

    pendingRelease.next(release);
    await fixture.whenStable();
    expect(el.querySelector('.album .skeleton, .tracklist .skeleton')).toBeNull();
  });

  it('switches album when the mbid in the URL changes', async () => {
    const { el, fixture, goTo } = await open(OK_COMPUTER);
    const img = el.querySelector('.cover img') as HTMLImageElement;
    img.dispatchEvent(new Event('error')); // first album has no cover
    await fixture.whenStable();

    await goTo(KID_A);
    expect(getAlbum).toHaveBeenLastCalledWith(KID_A);
    expect(el.querySelector('h1')!.textContent).toContain('Kid A');
    // The new album gets its own cover attempt instead of inheriting the placeholder.
    expect(el.querySelector('.cover img')!.getAttribute('src')).toContain(KID_A);
  });

  it('cancels the previous album when switching before it has loaded', async () => {
    let unsubscribed = false;
    getAlbum.mockReturnValueOnce(new Observable(() => () => (unsubscribed = true)));
    const { el, goTo } = await open(OK_COMPUTER);

    await goTo(KID_A);
    expect(unsubscribed).toBe(true);
    expect(el.querySelector('h1')!.textContent).toContain('Kid A');
  });

  it('sets the tab title to the album title once loaded, and updates it on switching', async () => {
    const title = TestBed.inject(Title);
    title.setTitle('Album · Crate'); // what the route sets on navigation
    const pending = new Subject<ReleaseGroupDetails>();
    getAlbum.mockReturnValueOnce(pending);
    const { fixture, goTo } = await open(OK_COMPUTER);
    expect(title.getTitle()).toBe('Album · Crate'); // not loaded yet: the route's title stays

    pending.next(album(OK_COMPUTER, 'OK Computer'));
    await fixture.whenStable();
    expect(title.getTitle()).toBe('OK Computer · Crate');

    await goTo(KID_A);
    expect(title.getTitle()).toBe('Kid A · Crate');
  });

  it('shows "not found" for an id that is not an MBID, without calling MusicBrainz', async () => {
    const { el } = await open('not-an-id');
    expect(el.querySelector('h1')!.textContent).toContain('Album not found');
    expect(getAlbum).not.toHaveBeenCalled();
  });

  it('shows "not found" when MusicBrainz answers 404', async () => {
    getAlbum.mockReturnValue(throwError(() => new MusicBrainzError('not-found')));
    const { el } = await open(OK_COMPUTER);
    expect(el.querySelector('h1')!.textContent).toContain('Album not found');
  });

  it('shows the MusicBrainzError message for other errors', async () => {
    getAlbum.mockReturnValue(throwError(() => new MusicBrainzError('busy')));
    const { el } = await open(OK_COMPUTER);
    expect(el.querySelector('.error')!.textContent).toContain('MusicBrainz is busy, try again in a moment.');
  });

  it('a tracklist error only affects the tracklist', async () => {
    getRelease.mockReturnValue(throwError(() => new MusicBrainzError('busy')));
    const { el } = await open(OK_COMPUTER);
    expect(el.querySelector('h1')!.textContent).toContain('OK Computer');
    expect(el.querySelector('.tracklist .error')!.textContent).toContain('MusicBrainz is busy');
  });

  it('says so when the album has no releases, without a second request', async () => {
    getAlbum.mockReturnValue(of(album(OK_COMPUTER, 'OK Computer', [])));
    const { el } = await open(OK_COMPUTER);
    expect(el.querySelector('.tracklist')!.textContent).toContain('No tracklist available');
    expect(getRelease).not.toHaveBeenCalled();
  });
});
