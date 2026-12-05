import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Charts } from './charts';
import { routes } from '../../app.routes';
import { DEFAULT_FILTERS } from '../../core/chart-filters';
import { ChartAlbum, ChartsService } from '../../core/charts.service';
import { RatingsError } from '../../core/ratings.service';

const album = (n: number, extra: Partial<ChartAlbum> = {}): ChartAlbum => ({
  releaseGroupMbid: `mbid-${n}`,
  averageScore: 4.5,
  ratingCount: 3,
  title: `Album ${n}`,
  artist: `Artist ${n}`,
  year: 1997,
  type: 'Album',
  genres: ['rock'],
  ...extra,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

describe('Charts page', () => {
  let getTopAlbums: ReturnType<typeof vi.fn>;
  let getGenres: ReturnType<typeof vi.fn>;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    getTopAlbums = vi.fn(async () => [album(1), album(2)]);
    getGenres = vi.fn(async () => ['rock', 'art rock', 'jazz']);
    TestBed.configureTestingModule({
      providers: [
        // The real routes and input binding, as in app.config.ts, so the URL really drives the page.
        // No MusicBrainzService and no Supabase: if the page needed them, it would fail.
        provideRouter(routes.filter((r) => r.path === 'charts'), withComponentInputBinding()),
        { provide: ChartsService, useValue: { getTopAlbums, getGenres } },
      ],
    });
    harness = await RouterTestingHarness.create();
  });

  /** Lets pending promises finish, then waits for Angular to render. */
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await harness.fixture.whenStable();
  };
  const open = async (url: string) => {
    await harness.navigateByUrl(url, Charts);
    await settle();
  };
  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (selector: string) => el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const select = (label: string) =>
    [...el().querySelectorAll('label')].find((l) => l.textContent!.trim().startsWith(label))!.querySelector('select')!;
  const choose = async (label: string, value: string) => {
    const s = select(label);
    s.value = value;
    s.dispatchEvent(new Event('change'));
    await settle();
  };
  const url = () => TestBed.inject(Router).url;
  const lastFilters = () => getTopAlbums.mock.calls.at(-1)![0];

  describe('the chart', () => {
    it('loads the default chart for plain /charts', async () => {
      await open('/charts');
      expect(getTopAlbums).toHaveBeenCalledWith(DEFAULT_FILTERS);
    });

    it('shows rank, cover, title linking to the album, artist, year, stars, average and count', async () => {
      getTopAlbums.mockResolvedValue([album(1, { averageScore: 4.33, ratingCount: 12 }), album(2, { ratingCount: 1 })]);
      await open('/charts');
      const [first, second] = el().querySelectorAll('.chart li');

      expect(first.querySelector('.rank')!.textContent).toBe('1');
      expect(second.querySelector('.rank')!.textContent).toBe('2');
      expect(first.querySelector('img')!.getAttribute('src')).toBe(
        'https://coverartarchive.org/release-group/mbid-1/front-250',
      );
      expect(first.querySelector('.album-title')!.getAttribute('href')).toBe('/album/mbid-1');
      expect(first.querySelector('.album-title')!.textContent).toBe('Album 1');
      expect(first.querySelector('.meta')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Artist 1 · 1997');
      expect(first.querySelector('strong')!.textContent).toBe('4.33');
      // Stars only show halves: 4.33 is drawn as 4.5.
      expect(first.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('4.5 out of 5 stars');
      expect(first.querySelector('.count')!.textContent).toBe('12 ratings');
      expect(second.querySelector('.count')!.textContent).toBe('1 rating');
    });

    it('shows a placeholder when a cover fails to load', async () => {
      await open('/charts');
      el().querySelector('.chart img')!.dispatchEvent(new Event('error'));
      await settle();
      // The shared <app-cover> now shows a generated vaporwave cover instead of a grey box.
      expect(el().querySelectorAll('.chart app-cover svg').length).toBe(1);
    });

    it('sets the tab title to "Charts · Crate"', async () => {
      await open('/charts');
      expect(TestBed.inject(Title).getTitle()).toBe('Charts · Crate');
    });
  });

  describe('states', () => {
    it('shows a skeleton with a status for screen readers while loading', async () => {
      const pending = deferred<ChartAlbum[]>();
      getTopAlbums.mockReturnValue(pending.promise);
      await open('/charts');
      expect(text('[role="status"]')).toBe('Loading chart…');
      expect(el().querySelectorAll('app-release-group-list-skeleton li').length).toBe(10);

      pending.resolve([album(1)]);
      await settle();
      expect(el().querySelector('.skeleton')).toBeNull();
      expect(el().querySelectorAll('.chart li').length).toBe(1);
    });

    it('shows "No albums match these filters." when nothing matches', async () => {
      getTopAlbums.mockResolvedValue([]);
      await open('/charts?period=1955');
      expect(text('.empty')).toBe('No albums match these filters.');
    });

    it('shows an error with "Try again", which loads again', async () => {
      getTopAlbums
        .mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."))
        .mockResolvedValueOnce([album(1)]);
      await open('/charts');
      expect(text('[role="alert"]')).toBe("Can't reach the server. Check your connection.");

      el().querySelector<HTMLButtonElement>('button')!.click();
      await settle();
      expect(el().querySelectorAll('.chart li').length).toBe(1);
    });
  });

  describe('filters in the URL', () => {
    it('a shared link opens with its filters applied and shown in the dropdowns', async () => {
      await open('/charts?period=2010s&genre=art%20rock&type=album&min=5');
      expect(lastFilters()).toEqual({
        period: { kind: 'decade', start: 2010 },
        genre: 'art rock',
        type: 'album',
        minRatings: 5,
      });
      expect(select('Period').value).toBe('2010s');
      expect(select('Genre').value).toBe('art rock');
      expect(select('Type').value).toBe('album');
      expect(select('At least').value).toBe('5');
    });

    it('invalid params fall back to the defaults instead of breaking the page', async () => {
      await open('/charts?period=banana&type=single&min=3');
      expect(lastFilters()).toEqual(DEFAULT_FILTERS);
      expect(select('Period').value).toBe('all');
    });

    it('choosing a filter updates the URL and loads the chart for it', async () => {
      await open('/charts');

      await choose('Period', '1997');
      expect(url()).toBe('/charts?period=1997');
      expect(lastFilters().period).toEqual({ kind: 'year', year: 1997 });

      await choose('Genre', 'jazz');
      expect(url()).toBe('/charts?period=1997&genre=jazz');

      await choose('Type', 'ep');
      await choose('At least', '10');
      expect(url()).toBe('/charts?period=1997&genre=jazz&type=ep&min=10');
      expect(lastFilters()).toEqual({ period: { kind: 'year', year: 1997 }, genre: 'jazz', type: 'ep', minRatings: 10 });
    });

    it('choosing a default again removes it from the URL and keeps the others', async () => {
      await open('/charts?period=2010s&genre=jazz&type=album&min=2');
      await choose('Period', 'all');
      await choose('Type', 'all');
      expect(url()).toBe('/charts?genre=jazz&min=2');
      await choose('Genre', '');
      await choose('At least', '1');
      expect(url()).toBe('/charts');
    });

    it('going back to the previous URL (what the back button does) restores the previous filters', async () => {
      await open('/charts');
      await choose('Type', 'album');
      expect(lastFilters().type).toBe('album');

      // Navigate to the previous URL, as the back button would. The page follows the URL.
      await open('/charts');
      expect(lastFilters()).toEqual(DEFAULT_FILTERS);
      expect(select('Type').value).toBe('all');
    });
  });

  describe('best new releases', () => {
    it('/charts?period=new: the last 90 days, at least 2 ratings, with its own intro', async () => {
      await open('/charts?period=new');
      expect(lastFilters()).toEqual({ ...DEFAULT_FILTERS, period: { kind: 'new' }, minRatings: 2 });
      expect(select('Period').value).toBe('new');
      expect(select('At least').value).toBe('2');
      expect(text('.page-header p')).toBe(
        'Best new releases: the highest-rated albums first released in the last 90 days.',
      );
    });

    it('choosing it from the dropdown: period=new in the URL, its minimum default left out', async () => {
      await open('/charts?genre=jazz');
      await choose('Period', 'new');
      expect(url()).toBe('/charts?period=new&genre=jazz');
      expect(lastFilters()).toEqual({ period: { kind: 'new' }, genre: 'jazz', type: 'all', minRatings: 2 });

      await choose('Period', 'all'); // back to all time: back to at least 1
      expect(url()).toBe('/charts?genre=jazz');
      expect(lastFilters().minRatings).toBe(1);
    });

    it('a minimum of 1 must be written in the URL there, and is kept', async () => {
      await open('/charts?period=new');
      await choose('At least', '1');
      expect(url()).toBe('/charts?period=new&min=1');
      expect(lastFilters().minRatings).toBe(1);
    });

    it('its own empty message', async () => {
      getTopAlbums.mockResolvedValue([]);
      await open('/charts?period=new');
      expect(text('.empty')).toBe('No albums released in the last 90 days match these filters yet.');
    });
  });

  describe('genre dropdown', () => {
    it('lists the genres present in the data', async () => {
      await open('/charts');
      const options = [...select('Genre').options].map((o) => o.textContent!.trim());
      expect(options).toEqual(['All genres', 'rock', 'art rock', 'jazz']);
    });

    it('still shows a genre from a shared link that is not in the list', async () => {
      await open('/charts?genre=vaporwave');
      expect(select('Genre').value).toBe('vaporwave');
      expect(lastFilters().genre).toBe('vaporwave');
    });

    it('if the genres can’t be loaded, the chart still works', async () => {
      getGenres.mockRejectedValue(new RatingsError('Something went wrong. Please try again.'));
      await open('/charts');
      expect([...select('Genre').options].map((o) => o.value)).toEqual(['']);
      expect(el().querySelectorAll('.chart li').length).toBe(2);
    });
  });
});
