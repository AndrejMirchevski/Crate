import { TestBed } from '@angular/core/testing';
import { ChartFilters, DEFAULT_FILTERS } from './chart-filters';
import { CHART_LIMIT, ChartsService } from './charts.service';
import { SupabaseService } from './supabase.service';

type Step = [method: string, args: unknown[]];

describe('ChartsService', () => {
  let queries: { table: string; steps: Step[] }[];
  let answer: { data: unknown; error: unknown };
  let service: ChartsService;

  beforeEach(() => {
    queries = [];
    answer = { data: [], error: null };
    const from = vi.fn((table: string) => {
      const query = { table, steps: [] as Step[] };
      queries.push(query);
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gte', 'lte', 'contains', 'in', 'order', 'limit']) {
        builder[method] = (...args: unknown[]) => (query.steps.push([method, args]), builder);
      }
      builder['then'] = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(answer).then(resolve, reject);
      return builder;
    });
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { client: { from } } }] });
    service = TestBed.inject(ChartsService);
  });

  /** The filter steps of the last query (everything except select/order/limit). */
  const filterSteps = () =>
    queries.at(-1)!.steps.filter(([m]) => !['select', 'order', 'limit'].includes(m));
  const filters = (change: Partial<ChartFilters>): ChartFilters => ({ ...DEFAULT_FILTERS, ...change });

  describe('getTopAlbums', () => {
    it('reads album_stats, highest average first, ties by more ratings, at most 100', async () => {
      await service.getTopAlbums(DEFAULT_FILTERS);
      const query = queries[0];
      expect(query.table).toBe('album_stats');
      expect(query.steps.filter(([m]) => m === 'order').map(([, a]) => a)).toEqual([
        ['average_score', { ascending: false }],
        ['rating_count', { ascending: false }],
        ['album_title', { ascending: true }],
      ]);
      expect(query.steps.find(([m]) => m === 'limit')![1]).toEqual([CHART_LIMIT]);
      expect(CHART_LIMIT).toBe(100);
    });

    it('with the default filters, only requires at least 1 rating', async () => {
      await service.getTopAlbums(DEFAULT_FILTERS);
      expect(filterSteps()).toEqual([['gte', ['rating_count', 1]]]);
    });

    it('filters by a year', async () => {
      await service.getTopAlbums(filters({ period: { kind: 'year', year: 1997 } }));
      expect(filterSteps()).toContainEqual(['eq', ['album_year', 1997]]);
    });

    it('filters by a decade: from its first to its last year', async () => {
      await service.getTopAlbums(filters({ period: { kind: 'decade', start: 2010 } }));
      expect(filterSteps()).toContainEqual(['gte', ['album_year', 2010]]);
      expect(filterSteps()).toContainEqual(['lte', ['album_year', 2019]]);
    });

    it('best new releases: first released in the last 90 days, ending today', async () => {
      await service.getTopAlbums(filters({ period: { kind: 'new' }, minRatings: 2 }), new Date(2026, 11, 5));
      expect(filterSteps()).toEqual([
        ['gte', ['rating_count', 2]],
        ['gte', ['album_release_date', '2026-09-06']],
        ['lte', ['album_release_date', '2026-12-05']], // no announced future albums
      ]);
    });

    it('filters by type, as MusicBrainz writes it ("Album", "EP")', async () => {
      await service.getTopAlbums(filters({ type: 'album' }));
      expect(filterSteps()).toContainEqual(['eq', ['album_type', 'Album']]);
      await service.getTopAlbums(filters({ type: 'ep' }));
      expect(filterSteps()).toContainEqual(['eq', ['album_type', 'EP']]);
    });

    it('filters by genre: the album’s genre list must contain it', async () => {
      await service.getTopAlbums(filters({ genre: 'art rock' }));
      expect(filterSteps()).toContainEqual(['contains', ['album_genres', ['art rock']]]);
    });

    it('filters by minimum number of ratings', async () => {
      await service.getTopAlbums(filters({ minRatings: 5 }));
      expect(filterSteps()).toContainEqual(['gte', ['rating_count', 5]]);
    });

    it('combines all filters', async () => {
      await service.getTopAlbums({
        period: { kind: 'decade', start: 1990 },
        genre: 'trip hop',
        type: 'album',
        minRatings: 2,
      });
      expect(filterSteps()).toEqual([
        ['gte', ['rating_count', 2]],
        ['gte', ['album_year', 1990]],
        ['lte', ['album_year', 1999]],
        ['eq', ['album_type', 'Album']],
        ['contains', ['album_genres', ['trip hop']]],
      ]);
    });

    it('maps rows (numeric average arriving as a string, missing genres)', async () => {
      answer = {
        data: [
          {
            release_group_mbid: 'mbid-1',
            average_score: '4.33',
            rating_count: 3,
            album_title: 'OK Computer',
            album_artist: 'Radiohead',
            album_year: 1997,
            album_type: 'Album',
            album_genres: null,
          },
        ],
        error: null,
      };
      expect(await service.getTopAlbums(DEFAULT_FILTERS)).toEqual([
        {
          releaseGroupMbid: 'mbid-1',
          averageScore: 4.33,
          ratingCount: 3,
          title: 'OK Computer',
          artist: 'Radiohead',
          year: 1997,
          type: 'Album',
          genres: [],
        },
      ]);
    });

    it('throws a readable error', async () => {
      answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
      await expect(service.getTopAlbums(DEFAULT_FILTERS)).rejects.toThrow(
        "Can't reach the server. Check your connection.",
      );
    });
  });

  describe('getGenres', () => {
    it('reads chart_genres, most common first', async () => {
      answer = { data: [{ genre: 'rock', album_count: 9 }, { genre: 'jazz', album_count: 2 }], error: null };
      expect(await service.getGenres()).toEqual(['rock', 'jazz']);
      expect(queries[0].table).toBe('chart_genres');
      expect(queries[0].steps.filter(([m]) => m === 'order')[0][1]).toEqual(['album_count', { ascending: false }]);
    });

    it('throws a readable error', async () => {
      answer = { data: null, error: { code: 'XX000' } };
      await expect(service.getGenres()).rejects.toThrow('Something went wrong. Please try again.');
    });
  });

  describe('getTopArtists', () => {
    it('reads crate_artists: most ratings first, then most albums, then name, up to the limit', async () => {
      answer = { data: [{ artist: 'Radiohead' }, { artist: 'Slowdive' }], error: null };
      expect(await service.getTopArtists(30)).toEqual(['Radiohead', 'Slowdive']);
      const query = queries[0];
      expect(query.table).toBe('crate_artists');
      expect(query.steps.filter(([m]) => m === 'order').map(([, a]) => a)).toEqual([
        ['rating_count', { ascending: false }],
        ['album_count', { ascending: false }],
        ['artist', { ascending: true }],
      ]);
      expect(query.steps.find(([m]) => m === 'limit')![1]).toEqual([30]);
    });

    it('throws a readable error', async () => {
      answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
      await expect(service.getTopArtists(30)).rejects.toThrow("Can't reach the server. Check your connection.");
    });
  });

  describe('getAlbumScores', () => {
    it('reads these albums from album_stats in one query, by MBID', async () => {
      answer = {
        data: [{ release_group_mbid: 'a', average_score: '4.25', rating_count: 4 }],
        error: null,
      };
      const scores = await service.getAlbumScores(['a', 'b']);
      expect(queries).toHaveLength(1);
      expect(queries[0].table).toBe('album_stats');
      expect(filterSteps()).toEqual([['in', ['release_group_mbid', ['a', 'b']]]]);
      expect(scores.get('a')).toEqual({ averageScore: 4.25, ratingCount: 4 });
      expect(scores.has('b')).toBe(false); // nobody rated it
    });

    it('asks nothing for an empty list', async () => {
      expect((await service.getAlbumScores([])).size).toBe(0);
      expect(queries).toHaveLength(0);
    });

    it('throws a readable error', async () => {
      answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
      await expect(service.getAlbumScores(['a'])).rejects.toThrow("Can't reach the server. Check your connection.");
    });
  });
});
