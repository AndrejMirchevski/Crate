import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { SearchPage, searchTypeFromParam } from './search';
import { routes } from '../../app.routes';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { MusicBrainzService } from '../../core/musicbrainz.service';
import { ArtistSearchResponse, ReleaseGroupSearchResponse } from '../../core/musicbrainz.models';
import { ProfilesService, UserSearchResult } from '../../core/profiles.service';
import { RatingsError } from '../../core/ratings.service';

const response = (title: string): ReleaseGroupSearchResponse => ({
  count: 1,
  offset: 0,
  'release-groups': [
    {
      id: 'abc',
      title,
      'first-release-date': '2001-03-12',
      'primary-type': 'Album',
      'artist-credit': [{ name: 'Daft Punk', artist: { id: 'dp', name: 'Daft Punk' } }],
    },
  ],
});

const artists: ArtistSearchResponse = {
  count: 2,
  offset: 0,
  artists: [
    {
      id: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
      name: 'Radiohead',
      type: 'Group',
      country: 'GB',
      disambiguation: 'UK rock band',
      'life-span': { begin: '1991', ended: null },
    },
    { id: 'other', name: 'Radiohead Tribute' }, // nothing else known
  ],
};

const users: UserSearchResult[] = [
  { username: 'andrej', createdAt: '2026-12-01T10:00:00Z', ratingCount: 12, avatarPath: 'u-andrej/1733580000000.webp' },
  { username: 'sandra', createdAt: '2026-11-05T10:00:00Z', ratingCount: 1, avatarPath: null },
];

describe('Search page', () => {
  let searchAlbums: ReturnType<typeof vi.fn>;
  let searchArtists: ReturnType<typeof vi.fn>;
  let searchUsers: ReturnType<typeof vi.fn>;

  const setup = () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: MusicBrainzService, useValue: { searchAlbums, searchArtists } },
        { provide: ProfilesService, useValue: { searchUsers } },
      ],
    });
    const fixture = TestBed.createComponent(SearchPage);
    const el = fixture.nativeElement as HTMLElement;
    /**
     * "Types" a search. The search box is in the app's header and puts the text in the URL
     * (/search?q=...); the router hands it to this page as the `q` input, which is what we set here.
     */
    const type = (text: string) => {
      fixture.componentRef.setInput('q', text);
      fixture.detectChanges();
    };
    /** Opens a tab the way the URL does (?type=...), through the `type` input. */
    const openTab = (type: string | undefined) => {
      fixture.componentRef.setInput('type', type);
      fixture.detectChanges();
    };
    /** Types, waits out the debounce, and renders. */
    const searchFor = (text: string) => {
      type(text);
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
    };
    const text = (selector: string) => el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return { fixture, el, type, openTab, searchFor, text };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    searchAlbums = vi.fn();
    searchArtists = vi.fn(() => of(artists));
    searchUsers = vi.fn(async () => users);
  });

  afterEach(() => vi.useRealTimers());

  it('debounces: only the last of several quick keystrokes is searched', () => {
    searchAlbums.mockReturnValue(of(response('Discovery')));
    const { type } = setup();

    type('dis');
    vi.advanceTimersByTime(300);
    type('disc');
    vi.advanceTimersByTime(300); // 600 ms since the first key, but only 300 since the last
    expect(searchAlbums).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(searchAlbums).toHaveBeenCalledTimes(1);
    expect(searchAlbums).toHaveBeenCalledWith('disc');
  });

  it('before searching, shows a welcome window pointing to the search box', () => {
    const { fixture, el } = setup();
    fixture.detectChanges();
    expect(el.querySelector('app-window')!.textContent).toContain('Type an artist or album in the search box above');
  });

  it('shows results as cards: cover, title link, artist, year and type, and the number found', () => {
    searchAlbums.mockReturnValue(of(response('Discovery')));
    const { fixture, el, type } = setup();
    type('disc');
    vi.advanceTimersByTime(400);
    fixture.detectChanges();

    const card = el.querySelector('.album-card')!;
    expect(card.querySelector('app-cover img')!.getAttribute('src')).toBe(
      'https://coverartarchive.org/release-group/abc/front-250',
    );
    expect(card.querySelector('h2 a')!.textContent).toBe('Discovery');
    expect(card.querySelector('.album-card__artist')!.textContent).toBe('Daft Punk');
    expect(card.querySelector('.album-card__meta')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('2001 · Album');
    // The title bar "file name" is decoration: hidden from screen readers.
    expect(card.querySelector('.win95-titlebar')!.getAttribute('aria-hidden')).toBe('true');
    expect(card.querySelector('.win95-titlebar')!.textContent).toContain('ALBUM_2001.DAT');
    expect(el.querySelector('.directory__count')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      'Directory: 1 album found',
    );
  });

  it('ignores queries shorter than 2 characters', () => {
    const { type } = setup();
    type('a');
    vi.advanceTimersByTime(500);
    expect(searchAlbums).not.toHaveBeenCalled();
  });

  it('skips a duplicate query', () => {
    searchAlbums.mockReturnValue(of(response('Discovery')));
    const { type } = setup();

    type('disc');
    vi.advanceTimersByTime(400);
    type('disc ');
    vi.advanceTimersByTime(400); // same after trim()
    expect(searchAlbums).toHaveBeenCalledTimes(1);
  });

  it('switchMap unsubscribes from the older search when a new one starts', () => {
    let firstUnsubscribed = false;
    const never = new Observable<ReleaseGroupSearchResponse>(() => () => (firstUnsubscribed = true));
    searchAlbums.mockReturnValueOnce(never).mockReturnValueOnce(new Subject());
    const { type } = setup();

    type('disc');
    vi.advanceTimersByTime(400);
    expect(firstUnsubscribed).toBe(false);

    type('disco');
    vi.advanceTimersByTime(400);
    expect(firstUnsubscribed).toBe(true);
  });

  it('shows loading, then results', () => {
    const pending = new Subject<ReleaseGroupSearchResponse>();
    searchAlbums.mockReturnValue(pending);
    const { fixture, el, type } = setup();

    type('disc');
    vi.advanceTimersByTime(400);
    fixture.detectChanges();
    // Skeleton result rows, with "Searching…" for screen readers.
    expect(el.querySelectorAll('.skeleton-result').length).toBe(5);
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Searching…');
    expect(el.querySelector('.results')!.getAttribute('aria-hidden')).toBe('true');

    pending.next(response('Discovery'));
    fixture.detectChanges();
    expect(el.querySelector('.skeleton')).toBeNull();
    expect(el.textContent).toContain('Discovery');
    expect(el.textContent).toContain('Daft Punk');
    expect(el.textContent).toContain('2001');
    expect(el.textContent).toContain('Album');
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/album/abc');
  });

  it('shows "no results"', () => {
    searchAlbums.mockReturnValue(of({ count: 0, offset: 0, 'release-groups': [] }));
    const { fixture, el, type } = setup();
    type('zzzz');
    vi.advanceTimersByTime(400);
    fixture.detectChanges();
    expect(el.textContent).toContain('No results found');
  });

  it('shows the busy message from MusicBrainzError', () => {
    searchAlbums.mockReturnValue(throwError(() => new MusicBrainzError('busy')));
    const { fixture, el, type } = setup();
    type('disc');
    vi.advanceTimersByTime(400);
    fixture.detectChanges();
    expect(el.querySelector('.error')!.textContent).toContain('MusicBrainz is busy, try again in a moment');
  });

  it('shows a generic error for unexpected errors, and can search again afterwards', () => {
    searchAlbums
      .mockReturnValueOnce(throwError(() => new Error('503')))
      .mockReturnValueOnce(of(response('Discovery')));
    const { fixture, el, type } = setup();

    type('disc');
    vi.advanceTimersByTime(400);
    fixture.detectChanges();
    expect(el.textContent).toContain('Something went wrong');

    type('disco');
    vi.advanceTimersByTime(400);
    fixture.detectChanges();
    expect(el.textContent).toContain('Discovery');
  });

  describe('tabs', () => {
    it('Albums | Artists | Users, with Albums open by default (the ARIA tabs pattern)', () => {
      const { fixture, el, text } = setup();
      fixture.detectChanges();

      const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]')];
      expect(tabs.map((t) => t.textContent!.trim())).toEqual(['Albums', 'Artists', 'Users']);
      expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
      expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]); // one Tab stop
      expect(tabs.every((t) => t.getAttribute('aria-controls') === 'search-panel')).toBe(true);
      const panel = el.querySelector('#search-panel')!;
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(panel.getAttribute('aria-labelledby')).toBe('search-tab-albums');
      expect(el.querySelector('[role="tablist"]')!.getAttribute('aria-labelledby')).toBe('search-heading');
      expect(text('h1')).toBe('Search albums');
    });

    it('?type=artists opens the Artists tab', () => {
      const { el, openTab, text } = setup();
      openTab('artists');
      expect(el.querySelector('#search-tab-artists')!.getAttribute('aria-selected')).toBe('true');
      expect(el.querySelector('#search-panel')!.getAttribute('aria-labelledby')).toBe('search-tab-artists');
      expect(text('h1')).toBe('Search artists');
      expect(text('app-window')).toContain("Type an artist's name");
    });

    it('an unknown ?type= falls back to Albums', () => {
      expect(searchTypeFromParam('songs')).toBe('albums');
      expect(searchTypeFromParam(undefined)).toBe('albums');
      expect(searchTypeFromParam('users')).toBe('users');
    });

    it('switching tabs searches again at once (no second debounce), for the new type only', () => {
      searchAlbums.mockReturnValue(of(response('Radio')));
      const { openTab, searchFor } = setup();
      searchFor('radio');
      expect(searchAlbums).toHaveBeenCalledTimes(1);

      openTab('artists');
      expect(searchArtists).toHaveBeenCalledTimes(1);
      expect(searchArtists).toHaveBeenCalledWith('radio');
      expect(searchAlbums).toHaveBeenCalledTimes(1); // the albums search isn't repeated
      expect(searchUsers).not.toHaveBeenCalled();

      openTab('users');
      expect(searchUsers).toHaveBeenCalledTimes(1);
      expect(searchUsers.mock.calls[0][0]).toBe('radio');
      expect(searchArtists).toHaveBeenCalledTimes(1);
    });

    it('switching tabs drops the search still running (switchMap)', () => {
      let albumsUnsubscribed = false;
      searchAlbums.mockReturnValue(new Observable(() => () => (albumsUnsubscribed = true)));
      const { openTab, searchFor } = setup();
      searchFor('radio');

      openTab('artists');
      expect(albumsUnsubscribed).toBe(true);
    });

    it('leaving the Users tab mid-search aborts that request', () => {
      searchUsers.mockReturnValue(new Promise(() => {})); // never answers
      const { openTab, searchFor } = setup();
      openTab('users');
      searchFor('andr');
      const signal = searchUsers.mock.calls[0][1] as AbortSignal;
      expect(signal.aborted).toBe(false);

      openTab('artists');
      expect(signal.aborted).toBe(true);
    });

    it('with a too-short query, switching tabs searches nothing', () => {
      const { openTab, searchFor } = setup();
      searchFor('a');
      openTab('artists');
      openTab('users');
      vi.advanceTimersByTime(500);
      expect(searchAlbums).not.toHaveBeenCalled();
      expect(searchArtists).not.toHaveBeenCalled();
      expect(searchUsers).not.toHaveBeenCalled();
    });

    it('clicking a tab puts it in the URL, keeping ?q=; Albums removes ?type=', () => {
      const { fixture, el, openTab } = setup();
      fixture.detectChanges();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      el.querySelector<HTMLButtonElement>('#search-tab-users')!.click();
      expect(navigate).toHaveBeenCalledWith([], { queryParams: { type: 'users' }, queryParamsHandling: 'merge' });

      openTab('users');
      el.querySelector<HTMLButtonElement>('#search-tab-albums')!.click();
      expect(navigate).toHaveBeenLastCalledWith([], { queryParams: { type: null }, queryParamsHandling: 'merge' });
    });

    it('clicking the tab that is already open does nothing', () => {
      const { fixture, el } = setup();
      fixture.detectChanges();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
      el.querySelector<HTMLButtonElement>('#search-tab-albums')!.click();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('arrow keys only move the focus (manual activation); Home/End go to the ends', () => {
      const { fixture, el } = setup();
      fixture.detectChanges();
      document.body.appendChild(el); // focus only works in the document
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
      const tab = (id: string) => el.querySelector<HTMLButtonElement>(`#search-tab-${id}`)!;
      const press = (key: string) =>
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

      tab('albums').focus();
      press('ArrowRight');
      expect(document.activeElement).toBe(tab('artists'));
      press('ArrowRight');
      expect(document.activeElement).toBe(tab('users'));
      press('ArrowRight');
      expect(document.activeElement).toBe(tab('albums')); // wraps around
      press('ArrowLeft');
      expect(document.activeElement).toBe(tab('users'));
      press('Home');
      expect(document.activeElement).toBe(tab('albums'));
      press('End');
      expect(document.activeElement).toBe(tab('users'));

      expect(navigate).not.toHaveBeenCalled(); // nothing opened, nothing searched
      expect(tab('albums').getAttribute('aria-selected')).toBe('true');
      el.remove();
    });
  });

  describe('Artists tab', () => {
    it('shows each artist: name linking to the artist page, disambiguation, type, country, life span', () => {
      const { el, openTab, searchFor, text } = setup();
      openTab('artists');
      searchFor('radiohead');

      const rows = el.querySelectorAll('.row-list > li');
      expect(rows.length).toBe(2);
      const link = rows[0].querySelector('h2 a')!;
      expect(link.textContent).toBe('Radiohead');
      expect(link.getAttribute('href')).toBe('/artist/a74b1b7f-71a5-4011-9441-d0b5e4122711');
      expect(rows[0].querySelector('.disambiguation')!.textContent).toBe('UK rock band');
      expect(rows[0].querySelector('.facts')!.textContent).toBe('Group · United Kingdom · 1991 – present');
      expect(text('.directory__count')).toBe('Directory: 2 artists found');
      expect(el.querySelector('app-window')!.textContent).toContain('ARTISTS.DIR');
    });

    it('leaves out what MusicBrainz does not know', () => {
      const { el, openTab, searchFor } = setup();
      openTab('artists');
      searchFor('radiohead');
      const row = el.querySelectorAll('.row-list > li')[1];
      expect(row.querySelector('.disambiguation')).toBeNull();
      expect(row.querySelector('.facts')).toBeNull();
    });

    it('shows skeleton rows while searching', () => {
      searchArtists.mockReturnValue(new Subject());
      const { el, openTab, searchFor } = setup();
      openTab('artists');
      searchFor('radiohead');
      expect(el.querySelectorAll('.skeleton-result').length).toBe(5);
      expect(el.querySelector('.row-list.results')).toBeTruthy(); // rows, not album cards
      expect(el.querySelector('.album-card')).toBeNull();
      expect(el.querySelector('[role="status"]')!.textContent).toContain('Searching…');
    });

    it('shows "no results" for artists', () => {
      searchArtists.mockReturnValue(of({ count: 0, offset: 0, artists: [] }));
      const { openTab, searchFor, text } = setup();
      openTab('artists');
      searchFor('zzzz');
      expect(text('app-window')).toContain('No matching artists in archive');
      expect(text('app-window')).toContain('No results found.');
    });

    it('shows the MusicBrainz error message', () => {
      searchArtists.mockReturnValue(throwError(() => new MusicBrainzError('busy')));
      const { openTab, searchFor, text } = setup();
      openTab('artists');
      searchFor('radiohead');
      expect(text('.error')).toContain('MusicBrainz is busy');
    });
  });

  describe('Users tab', () => {
    /** Users answer with a Promise: let it resolve, then render. */
    const flush = async (fixture: { detectChanges: () => void }) => {
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();
    };

    it('shows each user: name linking to the profile, member since and number of ratings', async () => {
      const { fixture, el, openTab, searchFor, text } = setup();
      openTab('users');
      searchFor('andr');
      await flush(fixture);

      const rows = el.querySelectorAll('.row-list > li');
      expect(rows.length).toBe(2);
      expect(rows[0].querySelector('h2 a')!.textContent).toBe('andrej');
      expect(rows[0].querySelector('h2 a')!.getAttribute('href')).toBe('/user/andrej');
      expect(rows[0].querySelector('.facts')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
        'Member since December 2026 · 12 ratings',
      );
      expect(rows[1].querySelector('.facts')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
        'Member since November 2026 · 1 rating',
      );
      expect(text('.directory__count')).toBe('Directory: 2 users found');
      expect(searchAlbums).not.toHaveBeenCalled(); // no MusicBrainz call for users
      expect(searchArtists).not.toHaveBeenCalled();
    });

    it('shows "no results" for users', async () => {
      searchUsers.mockResolvedValue([]);
      const { fixture, openTab, searchFor, text } = setup();
      openTab('users');
      searchFor('zzzz');
      await flush(fixture);
      expect(text('app-window')).toContain('No matching users on Crate');
    });

    it('shows the readable error from the service', async () => {
      searchUsers.mockRejectedValue(new RatingsError("Can't reach the server. Check your connection."));
      const { fixture, openTab, searchFor, text } = setup();
      openTab('users');
      searchFor('andr');
      await flush(fixture);
      expect(text('.error')).toBe("Can't reach the server. Check your connection.");
    });

    it('the welcome text asks for a username', () => {
      const { openTab, text } = setup();
      openTab('users');
      expect(text('app-window')).toContain('Type a username');
    });
  });
});

/** The same page with the real routes and router: the URL really drives the tabs. */
describe('Search page with the router', () => {
  let harness: RouterTestingHarness;
  let searchArtists: ReturnType<typeof vi.fn>;
  let searchUsers: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    searchArtists = vi.fn(() => of(artists));
    searchUsers = vi.fn(async () => users);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes.filter((r) => r.path === '' || r.path === 'search'), withComponentInputBinding()),
        { provide: MusicBrainzService, useValue: { searchAlbums: vi.fn(() => of(response('Radio'))), searchArtists } },
        { provide: ProfilesService, useValue: { searchUsers } },
      ],
    });
    harness = await RouterTestingHarness.create();
  });

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await harness.fixture.whenStable();
  };
  const el = () => harness.routeNativeElement as HTMLElement;
  const url = () => TestBed.inject(Router).url;
  const clickTab = async (id: string) => {
    el().querySelector<HTMLButtonElement>(`#search-tab-${id}`)!.click();
    await settle();
  };

  it('/search?q=...&type=artists opens Artists and searches artists', async () => {
    await harness.navigateByUrl('/search?q=radiohead&type=artists', SearchPage);
    await new Promise((resolve) => setTimeout(resolve, 450)); // the 400 ms debounce, for real
    await settle();

    expect(el().querySelector('#search-tab-artists')!.getAttribute('aria-selected')).toBe('true');
    expect(searchArtists).toHaveBeenCalledWith('radiohead');
    expect(el().querySelector('.row-list a')!.textContent).toBe('Radiohead');
  });

  it('an old link to the search on the home page (/?q=...&type=...) opens /search with the same search', async () => {
    await harness.navigateByUrl('/?q=radiohead&type=artists', SearchPage);
    expect(url()).toBe('/search?q=radiohead&type=artists');
    expect(el().querySelector('#search-tab-artists')!.getAttribute('aria-selected')).toBe('true');
  });

  it('clicking tabs changes ?type= and keeps ?q=; Albums removes ?type=', async () => {
    await harness.navigateByUrl('/search?q=radiohead', SearchPage);
    await settle();

    await clickTab('users');
    expect(url()).toBe('/search?q=radiohead&type=users');
    expect(el().querySelector('#search-tab-users')!.getAttribute('aria-selected')).toBe('true');

    await clickTab('artists');
    expect(url()).toBe('/search?q=radiohead&type=artists');

    await clickTab('albums');
    expect(url()).toBe('/search?q=radiohead');
    expect(el().querySelector('#search-tab-albums')!.getAttribute('aria-selected')).toBe('true');
  });
});
