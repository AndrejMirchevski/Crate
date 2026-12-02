import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';
import { Home } from './home';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { MusicBrainzService } from '../../core/musicbrainz.service';
import { ReleaseGroupSearchResponse } from '../../core/musicbrainz.models';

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

describe('Home search', () => {
  let searchAlbums: ReturnType<typeof vi.fn>;

  const setup = () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: MusicBrainzService, useValue: { searchAlbums } }],
    });
    const fixture = TestBed.createComponent(Home);
    const el = fixture.nativeElement as HTMLElement;
    /**
     * "Types" a search. The search box is in the app's header and puts the text in the URL
     * (/?q=...); the router hands it to this page as the `q` input, which is what we set here.
     */
    const type = (text: string) => {
      fixture.componentRef.setInput('q', text);
      fixture.detectChanges();
    };
    return { fixture, el, type };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    searchAlbums = vi.fn();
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
});
