import { TestBed } from '@angular/core/testing';
import { Observable, firstValueFrom, of, throwError } from 'rxjs';
import { ChartsService } from './charts.service';
import { MusicBrainzError } from './musicbrainz.errors';
import { ReleaseGroup, ReleaseGroupSearchResponse } from './musicbrainz.models';
import { MusicBrainzService } from './musicbrainz.service';
import { CRATE_ARTISTS_LIMIT, NewReleasesService } from './new-releases.service';
import { RatingsError } from './ratings.service';

const WINDOW = { from: '2026-11-21', to: '2026-12-05' };

const rg = (id: string, date: string | undefined, extra: Partial<ReleaseGroup> = {}): ReleaseGroup => ({
  id,
  title: `Title ${id}`,
  'first-release-date': date,
  'primary-type': 'Album',
  'artist-credit': [{ name: 'Band', joinphrase: '', artist: { id: 'band-id', name: 'Band' } }],
  ...extra,
});

const response = (groups: ReleaseGroup[], count = groups.length): ReleaseGroupSearchResponse => ({
  count,
  offset: 0,
  'release-groups': groups,
});

describe('NewReleasesService', () => {
  let searchNewReleases: ReturnType<typeof vi.fn>;
  let getTopArtists: ReturnType<typeof vi.fn>;
  let getAlbumScores: ReturnType<typeof vi.fn>;
  let service: NewReleasesService;

  beforeEach(() => {
    searchNewReleases = vi.fn((): Observable<ReleaseGroupSearchResponse> => of(response([rg('a', '2026-12-01')])));
    getTopArtists = vi.fn(async () => ['Radiohead', 'Slowdive']);
    getAlbumScores = vi.fn(async () => new Map());
    TestBed.configureTestingModule({
      providers: [
        { provide: MusicBrainzService, useValue: { searchNewReleases } },
        { provide: ChartsService, useValue: { getTopArtists, getAlbumScores } },
      ],
    });
    service = TestBed.inject(NewReleasesService);
  });

  const load = (view: 'crate' | 'all', type: 'album' | 'ep' = 'album') =>
    firstValueFrom(service.getNewReleases({ view, type }, WINDOW));

  describe('"Artists on Crate"', () => {
    it('searches for the most-rated artists on Crate, in the window, of the chosen type', async () => {
      const result = await load('crate', 'ep');
      expect(getTopArtists).toHaveBeenCalledWith(CRATE_ARTISTS_LIMIT);
      expect(CRATE_ARTISTS_LIMIT).toBe(30);
      expect(searchNewReleases).toHaveBeenCalledWith('2026-11-21', '2026-12-05', 'ep', ['Radiohead', 'Slowdive']);
      expect(result.artistCount).toBe(2);
    });

    it('with no rated artists at all: empty, and no MusicBrainz request', async () => {
      getTopArtists.mockResolvedValue([]);
      const result = await load('crate');
      expect(result).toEqual({ releases: [], totalMatches: 0, artistCount: 0 });
      expect(searchNewReleases).not.toHaveBeenCalled();
    });

    it('an error loading the artists is an error (there is nothing to search for)', async () => {
      getTopArtists.mockRejectedValue(new RatingsError('Something went wrong. Please try again.'));
      await expect(load('crate')).rejects.toBeInstanceOf(RatingsError);
    });
  });

  describe('"All new releases"', () => {
    it('searches without artists and doesn’t ask Supabase for any', async () => {
      const result = await load('all');
      expect(getTopArtists).not.toHaveBeenCalled();
      expect(searchNewReleases).toHaveBeenCalledWith('2026-11-21', '2026-12-05', 'album', []);
      expect(result.artistCount).toBeNull();
    });

    it('passes on MusicBrainz errors', async () => {
      searchNewReleases.mockReturnValue(throwError(() => new MusicBrainzError('busy')));
      await expect(load('all')).rejects.toBeInstanceOf(MusicBrainzError);
    });
  });

  describe('the results', () => {
    it('keeps only full dates inside the window, newest first (same day: by title)', async () => {
      searchNewReleases.mockReturnValue(
        of(
          response(
            [
              rg('old', '2026-11-20'),
              rg('b', '2026-11-25'),
              rg('year-only', '2026'),
              rg('month-only', '2026-12'),
              rg('newest', '2026-12-05'),
              rg('a', '2026-11-25'),
              rg('undated', undefined),
              rg('future', '2026-12-24'),
            ],
            1318,
          ),
        ),
      );
      const result = await load('all');
      expect(result.releases.map((r) => r.mbid)).toEqual(['newest', 'a', 'b']);
      expect(result.totalMatches).toBe(1318); // MusicBrainz's total, for the "some are missing" note
    });

    it('maps each album: artists, date, types and the 3 most-voted genres', async () => {
      searchNewReleases.mockReturnValue(
        of(
          response([
            rg('a', '2026-12-01', {
              title: 'Live Thing',
              'secondary-types': ['Live'],
              tags: [{ name: '1-4 wochen', count: 9 }],
              genres: [
                { name: 'rock', count: 1 },
                { name: 'shoegaze', count: 3 },
                { name: 'dream pop', count: 2 },
                { name: 'trip hop', count: 1 },
              ],
            }),
          ]),
        ),
      );
      const [release] = (await load('all')).releases;
      expect(release).toEqual({
        mbid: 'a',
        title: 'Live Thing',
        artists: [{ name: 'Band', joinphrase: '', artist: { id: 'band-id', name: 'Band' } }],
        date: '2026-12-01',
        type: 'Album',
        secondaryTypes: ['Live'],
        genres: ['shoegaze', 'dream pop', 'rock'],
        crate: null,
      });
    });

    it('never shows raw tags: without a genres field there are no genres', async () => {
      searchNewReleases.mockReturnValue(
        of(response([rg('a', '2026-12-01', { tags: [{ name: 'offizielle charts', count: 2 }, { name: 'rock', count: 1 }] })])),
      );
      expect((await load('all')).releases[0].genres).toEqual([]);
    });

    it('adds the Crate average to albums someone rated, in one query', async () => {
      searchNewReleases.mockReturnValue(of(response([rg('rated', '2026-12-01'), rg('unrated', '2026-12-02')])));
      getAlbumScores.mockResolvedValue(new Map([['rated', { averageScore: 4.5, ratingCount: 2 }]]));
      const result = await load('all');
      expect(getAlbumScores).toHaveBeenCalledTimes(1);
      expect(getAlbumScores).toHaveBeenCalledWith(['unrated', 'rated']);
      expect(result.releases.find((r) => r.mbid === 'rated')!.crate).toEqual({ averageScore: 4.5, ratingCount: 2 });
      expect(result.releases.find((r) => r.mbid === 'unrated')!.crate).toBeNull();
    });

    it('if the averages can’t be loaded, still shows the albums (without averages)', async () => {
      getAlbumScores.mockRejectedValue(new RatingsError('Something went wrong. Please try again.'));
      const result = await load('all');
      expect(result.releases.map((r) => r.mbid)).toEqual(['a']);
      expect(result.releases[0].crate).toBeNull();
    });
  });
});
