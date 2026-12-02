import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';
import { CandidatesService, mergeCandidates } from './candidates.service';
import { ChartAlbum, ChartsService } from './charts.service';
import { MusicBrainzError } from './musicbrainz.errors';
import { ReleaseGroupDetails } from './musicbrainz.models';
import { MusicBrainzService } from './musicbrainz.service';
import { Candidate, LikedArtist, TasteProfile } from './recommendation-scoring';

const liked = (name: string, artistId: string, favouriteMbid: string): LikedArtist & { artistId: string } => ({
  name,
  artistId,
  averageScore: 5,
  ratingCount: 1,
  favouriteAlbum: { mbid: favouriteMbid, title: `${name} favourite`, score: 5 },
});

const ARTISTS = [
  liked('Radiohead', 'radiohead-id', 'in-rainbows'),
  liked('Slowdive', 'slowdive-id', 'souvlaki'),
  liked('My Bloody Valentine', 'mbv-id', 'loveless'),
  liked('Fourth Artist', 'fourth-id', 'fourth-fav'),
];

const profile = (extra: Partial<TasteProfile> = {}): TasteProfile => ({
  ratingCount: 8,
  averageScore: 3.5,
  genreWeights: new Map([
    ['shoegaze', 1],
    ['art rock', 0.8],
    ['dream pop', 0.5],
    ['noise pop', 0.2],
    ['nu metal', -1],
  ]),
  likedArtists: ARTISTS,
  ratedMbids: new Set(['in-rainbows', 'souvlaki', 'loveless', 'fourth-fav']),
  ...extra,
});

/** The album lookup for a favourite: gives the artist's id through its artist credit. */
const albumFor = (mbid: string): ReleaseGroupDetails => {
  const artist = ARTISTS.find((a) => a.favouriteAlbum.mbid === mbid)!;
  return {
    id: mbid,
    title: 'x',
    'artist-credit': [{ name: artist.name, joinphrase: '', artist: { id: artist.artistId, name: artist.name } }],
    genres: [],
    releases: [],
  };
};

describe('CandidatesService', () => {
  let getAlbum: ReturnType<typeof vi.fn>;
  let getArtistReleaseGroups: ReturnType<typeof vi.fn>;
  let searchAlbumsByTags: ReturnType<typeof vi.fn>;
  let getTopAlbums: ReturnType<typeof vi.fn>;
  let service: CandidatesService;

  beforeEach(() => {
    getAlbum = vi.fn((mbid: string) => of(albumFor(mbid)));
    getArtistReleaseGroups = vi.fn((artistId: string) =>
      of({
        'release-group-count': 2,
        'release-group-offset': 0,
        'release-groups': [
          {
            id: `${artistId}-album`,
            title: `Album by ${artistId}`,
            'primary-type': 'Album',
            'first-release-date': '2001-05-01',
            'secondary-types': [],
            genres: [
              { name: 'art rock', count: 2 },
              { name: 'electronic', count: 9 },
            ],
          },
          { id: `${artistId}-live`, title: 'Live!', 'primary-type': 'Album', 'secondary-types': ['Live'] },
        ],
      }),
    );
    searchAlbumsByTags = vi.fn(() =>
      of({
        count: 1,
        offset: 0,
        'release-groups': [
          {
            id: 'heaven',
            title: 'Heaven or Las Vegas',
            'primary-type': 'Album',
            'first-release-date': '1990-09-17',
            'artist-credit': [{ name: 'Cocteau Twins', joinphrase: '', artist: { id: 'ct-id', name: 'Cocteau Twins' } }],
            tags: [
              { name: 'shoegaze', count: 3 },
              { name: 'dream pop', count: 12 },
            ],
          },
        ],
      }),
    );
    getTopAlbums = vi.fn(async () => [] as ChartAlbum[]);
    TestBed.configureTestingModule({
      providers: [
        { provide: MusicBrainzService, useValue: { getAlbum, getArtistReleaseGroups, searchAlbumsByTags } },
        { provide: ChartsService, useValue: { getTopAlbums } },
      ],
    });
    service = TestBed.inject(CandidatesService);
  });

  const run = (p = profile(), dismissed: ReadonlySet<string> = new Set()) =>
    firstValueFrom(service.getCandidates(p, dismissed));

  describe('MusicBrainz requests (kept small)', () => {
    it('looks up only the top 3 liked artists: their favourite album (for the id), then their albums/EPs', async () => {
      await run();
      expect(getAlbum.mock.calls.map(([mbid]) => mbid)).toEqual(['in-rainbows', 'souvlaki', 'loveless']);
      expect(getArtistReleaseGroups.mock.calls).toEqual([
        ['radiohead-id', ['album', 'ep']],
        ['slowdive-id', ['album', 'ep']],
        ['mbv-id', ['album', 'ep']],
      ]);
    });

    it('searches the top 3 genres in ONE request', async () => {
      await run();
      expect(searchAlbumsByTags).toHaveBeenCalledTimes(1);
      expect(searchAlbumsByTags).toHaveBeenCalledWith(['shoegaze', 'art rock', 'dream pop']);
    });

    it('so at most 3 + 3 + 1 = 7 MusicBrainz calls, however many artists and genres I like', async () => {
      await run();
      const calls = getAlbum.mock.calls.length + getArtistReleaseGroups.mock.calls.length + searchAlbumsByTags.mock.calls.length;
      expect(calls).toBe(7);
    });

    it('makes no artist or genre requests when there are no liked artists or genres', async () => {
      await run(profile({ likedArtists: [], genreWeights: new Map([['pop', -1]]) }));
      expect(getAlbum).not.toHaveBeenCalled();
      expect(searchAlbumsByTags).not.toHaveBeenCalled();
      expect(getTopAlbums).toHaveBeenCalled(); // Crate is still asked
    });

    it('uses the credited artist that matches the liked name when an album has several', async () => {
      getAlbum.mockReturnValueOnce(
        of({
          ...albumFor('in-rainbows'),
          'artist-credit': [
            { name: 'Guest', joinphrase: ' & ', artist: { id: 'guest-id', name: 'Guest' } },
            { name: 'Radiohead', joinphrase: '', artist: { id: 'radiohead-id', name: 'Radiohead' } },
          ],
        }),
      );
      await run();
      expect(getArtistReleaseGroups.mock.calls[0][0]).toBe('radiohead-id');
    });
  });

  describe('candidates', () => {
    it('from a liked artist: studio albums only, genres most-voted first, source "liked-artist"', async () => {
      const found = await run();
      const album = found.find((c) => c.mbid === 'radiohead-id-album')!;
      expect(album).toEqual({
        mbid: 'radiohead-id-album',
        title: 'Album by radiohead-id',
        artists: [{ id: 'radiohead-id', name: 'Radiohead' }],
        artistCredit: 'Radiohead',
        year: 2001,
        type: 'Album',
        genres: ['electronic', 'art rock'],
        crate: null,
        sources: ['liked-artist'],
      });
      expect(found.some((c) => c.mbid === 'radiohead-id-live')).toBe(false); // live album left out
    });

    it('from the genre search: artist names and ids, tags as genres (most-voted first), source "genre"', async () => {
      const heaven = (await run()).find((c) => c.mbid === 'heaven')!;
      expect(heaven).toMatchObject({
        title: 'Heaven or Las Vegas',
        artists: [{ id: 'ct-id', name: 'Cocteau Twins' }],
        artistCredit: 'Cocteau Twins',
        year: 1990,
        genres: ['dream pop', 'shoegaze'],
        sources: ['genre'],
      });
    });

    it('from Crate: albums averaging 3.5 or more, with average and count, source "crate"', async () => {
      getTopAlbums.mockResolvedValue([
        { releaseGroupMbid: 'good', averageScore: 4.2, ratingCount: 6, title: 'Good', artist: 'A', year: 1999, type: 'Album', genres: ['rock'] },
        { releaseGroupMbid: 'meh', averageScore: 3.4, ratingCount: 9, title: 'Meh', artist: 'B', year: 1999, type: 'Album', genres: [] },
      ]);
      const found = await run();
      expect(found.find((c) => c.mbid === 'good')).toMatchObject({
        artists: [{ id: null, name: 'A' }],
        crate: { average: 4.2, count: 6 },
        sources: ['crate'],
      });
      expect(found.some((c) => c.mbid === 'meh')).toBe(false);
    });

    it('an album found by several sources appears once, with all sources and the Crate stats', async () => {
      getTopAlbums.mockResolvedValue([
        { releaseGroupMbid: 'heaven', averageScore: 4.5, ratingCount: 3, title: 'Heaven or Las Vegas', artist: 'Cocteau Twins', year: 1990, type: 'Album', genres: ['dream pop'] },
      ]);
      const heaven = (await run()).filter((c) => c.mbid === 'heaven');
      expect(heaven).toHaveLength(1);
      expect(heaven[0].sources).toEqual(['genre', 'crate']);
      expect(heaven[0].crate).toEqual({ average: 4.5, count: 3 });
      expect(heaven[0].artists[0].id).toBe('ct-id'); // keeps the version with ids
      expect(heaven[0].genres).toEqual(['dream pop', 'shoegaze']); // the longer genre list
    });

    it('leaves out albums I rated or dismissed', async () => {
      const found = await run(
        profile({ ratedMbids: new Set(['radiohead-id-album']) }),
        new Set(['heaven']),
      );
      const ids = found.map((c) => c.mbid);
      expect(ids).not.toContain('radiohead-id-album');
      expect(ids).not.toContain('heaven');
      expect(ids).toContain('slowdive-id-album');
    });
  });

  describe('when a source fails', () => {
    it('skips that artist and keeps the rest', async () => {
      getArtistReleaseGroups.mockImplementationOnce(() => throwError(() => new MusicBrainzError('busy')));
      const ids = (await run()).map((c) => c.mbid);
      expect(ids).not.toContain('radiohead-id-album');
      expect(ids).toContain('slowdive-id-album');
      expect(ids).toContain('heaven');
    });

    it('skips the genre search or Crate if they fail', async () => {
      searchAlbumsByTags.mockReturnValue(throwError(() => new MusicBrainzError('offline')));
      getTopAlbums.mockRejectedValue(new Error('down'));
      const ids = (await run()).map((c) => c.mbid);
      expect(ids).toEqual(['radiohead-id-album', 'slowdive-id-album', 'mbv-id-album']);
    });
  });
});

describe('mergeCandidates', () => {
  const c = (extra: Partial<Candidate>): Candidate => ({
    mbid: 'x',
    title: 'X',
    artists: [{ id: null, name: 'A' }],
    artistCredit: 'A',
    year: null,
    type: 'Album',
    genres: [],
    crate: null,
    sources: ['crate'],
    ...extra,
  });

  it('keeps different albums apart and merges the same album', () => {
    const merged = mergeCandidates([
      c({ mbid: 'a', sources: ['crate'], crate: { average: 4, count: 2 } }),
      c({ mbid: 'b' }),
      c({ mbid: 'a', sources: ['liked-artist'], year: 2001, artists: [{ id: 'id', name: 'A' }], genres: ['rock'] }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({
      mbid: 'a',
      sources: ['crate', 'liked-artist'],
      crate: { average: 4, count: 2 },
      year: 2001,
      artists: [{ id: 'id', name: 'A' }],
      genres: ['rock'],
    });
  });
});
