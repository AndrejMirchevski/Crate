import {
  CRATE_MIN_RATINGS,
  Candidate,
  LIKED_ARTIST_BONUS,
  MAX_PER_ARTIST,
  ScoredCandidate,
  TasteProfile,
  formatStars,
  rankRecommendations,
  scoreCandidate,
} from './recommendation-scoring';
import { buildTasteProfile } from './taste-profile';
import { WORKED_EXAMPLE } from './taste-profile.fixtures';

const candidate = (extra: Partial<Candidate> & { mbid: string }): Candidate => ({
  title: extra.mbid,
  artists: [{ id: null, name: 'Someone New' }],
  artistCredit: 'Someone New',
  year: 2000,
  type: 'Album',
  genres: [],
  crate: null,
  sources: ['genre'],
  ...extra,
});

/** A profile written out by hand, for testing one part of the score at a time. */
const simpleProfile = (extra: Partial<TasteProfile> = {}): TasteProfile => ({
  ratingCount: 10,
  averageScore: 3.5,
  genreWeights: new Map([
    ['shoegaze', 1],
    ['dream pop', 0.5],
    ['nu metal', -1],
  ]),
  likedArtists: [
    {
      name: 'Radiohead',
      averageScore: 4.75,
      ratingCount: 2,
      favouriteAlbum: { mbid: 'in-rainbows', title: 'In Rainbows', score: 5 },
    },
  ],
  ratedMbids: new Set(['in-rainbows']),
  ...extra,
});

describe('scoreCandidate', () => {
  describe('the worked example (my 6 ratings from taste-profile.spec.ts)', () => {
    // Weights: art rock 1, shoegaze 0.769, noise pop 0.615, dream pop 0.154,
    //          disco −0.769, electronic −0.769, nu metal −1.
    // Liked artists: My Bloody Valentine, Radiohead, Slowdive. My average: 3.67.
    const profile = buildTasteProfile(WORKED_EXAMPLE);

    it('Kid A by Radiohead: genres 1 − 0.769 + 0 = 0.231, liked artist +2 → 2.23', () => {
      const kidA = scoreCandidate(
        candidate({
          mbid: 'kid-a',
          title: 'Kid A',
          artists: [{ id: 'radiohead-id', name: 'Radiohead' }],
          artistCredit: 'Radiohead',
          genres: ['art rock', 'electronic', 'alternative rock'],
          sources: ['liked-artist'],
        }),
        profile,
      );
      expect(kidA?.score).toBe(2.23);
      // The artist part (2) is the biggest, so that's the reason.
      expect(kidA?.reason).toBe('Because you rated In Rainbows 5★');
    });

    it('Heaven or Las Vegas: genres 0.154 + 0.769 + 0 = 0.923, Crate 0.5 × (4.5 − 3) = 0.75 → 1.67', () => {
      const heaven = scoreCandidate(
        candidate({
          mbid: 'heaven',
          title: 'Heaven or Las Vegas',
          artistCredit: 'Cocteau Twins',
          artists: [{ id: 'ct', name: 'Cocteau Twins' }],
          genres: ['dream pop', 'shoegaze', 'art pop'],
          crate: { average: 4.5, count: 3 },
        }),
        profile,
      );
      expect(heaven?.score).toBe(1.67);
      // Genres (0.923) beat Crate (0.75); the two liked genres, strongest first.
      expect(heaven?.reason).toBe('Matches your taste for shoegaze and dream pop');
    });

    it('Pet Sounds: no known genres, Crate 0.5 × (5 − 3) = 1.0 → 1.0', () => {
      const petSounds = scoreCandidate(
        candidate({ mbid: 'pet-sounds', title: 'Pet Sounds', crate: { average: 5, count: 4 }, sources: ['crate'] }),
        profile,
      );
      expect(petSounds?.score).toBe(1);
      expect(petSounds?.reason).toBe('Rated 5.0★ by 4 people on Crate');
    });

    it('Discovery by Daft Punk: genres −0.769 − 0.769 = −1.54, Crate +0.5 → −1.04: not recommended', () => {
      const discovery = scoreCandidate(
        candidate({
          mbid: 'discovery',
          title: 'Discovery',
          artistCredit: 'Daft Punk',
          genres: ['electronic', 'disco', 'house'],
          crate: { average: 4, count: 5 },
        }),
        profile,
      );
      expect(discovery).toBeNull(); // Daft Punk isn't a liked artist (I rated them 2)
    });

    it('ranks them: Kid A (2.23), Heaven or Las Vegas (1.67), Pet Sounds (1.0)', () => {
      const scored = [
        candidate({ mbid: 'pet-sounds', title: 'Pet Sounds', crate: { average: 5, count: 4 } }),
        candidate({
          mbid: 'kid-a',
          title: 'Kid A',
          artistCredit: 'Radiohead',
          artists: [{ id: 'r', name: 'Radiohead' }],
          genres: ['art rock', 'electronic', 'alternative rock'],
        }),
        candidate({
          mbid: 'heaven',
          title: 'Heaven or Las Vegas',
          artistCredit: 'Cocteau Twins',
          genres: ['dream pop', 'shoegaze', 'art pop'],
          crate: { average: 4.5, count: 3 },
        }),
      ]
        .map((c) => scoreCandidate(c, profile))
        .filter((c): c is ScoredCandidate => c !== null);
      expect(rankRecommendations(scored).map((c) => [c.title, c.score])).toEqual([
        ['Kid A', 2.23],
        ['Heaven or Las Vegas', 1.67],
        ['Pet Sounds', 1],
      ]);
    });
  });

  describe('genre match', () => {
    it('adds up my weights for the album’s genres; unknown genres count 0', () => {
      const scored = scoreCandidate(candidate({ mbid: 'x', genres: ['shoegaze', 'dream pop', 'jazz'] }), simpleProfile());
      expect(scored?.score).toBe(1.5);
    });

    it('disliked genres subtract', () => {
      const scored = scoreCandidate(candidate({ mbid: 'x', genres: ['shoegaze', 'nu metal'] }), simpleProfile());
      expect(scored).toBeNull(); // 1 − 1 = 0
    });

    it('only counts the first 5 genres (most-voted first), so long tag lists don’t win by size', () => {
      const scored = scoreCandidate(
        candidate({ mbid: 'x', genres: ['a', 'b', 'c', 'd', 'e', 'shoegaze'] }),
        simpleProfile(),
      );
      expect(scored).toBeNull(); // shoegaze is 6th: ignored
    });

    it('names at most the two strongest liked genres in the reason', () => {
      const scored = scoreCandidate(candidate({ mbid: 'x', genres: ['dream pop', 'shoegaze'] }), simpleProfile());
      expect(scored?.reason).toBe('Matches your taste for shoegaze and dream pop');
      const one = scoreCandidate(candidate({ mbid: 'y', genres: ['shoegaze'] }), simpleProfile());
      expect(one?.reason).toBe('Matches your taste for shoegaze');
    });
  });

  describe('liked artist', () => {
    it(`adds ${LIKED_ARTIST_BONUS}, matching the credit or any credited artist, ignoring case`, () => {
      const solo = scoreCandidate(
        candidate({ mbid: 'x', artistCredit: 'RADIOHEAD', artists: [{ id: null, name: 'RADIOHEAD' }] }),
        simpleProfile(),
      );
      expect(solo?.score).toBe(LIKED_ARTIST_BONUS);
      const collab = scoreCandidate(
        candidate({
          mbid: 'y',
          artistCredit: 'Radiohead & Someone',
          artists: [
            { id: 'r', name: 'Radiohead' },
            { id: 's', name: 'Someone' },
          ],
        }),
        simpleProfile(),
      );
      expect(collab?.score).toBe(LIKED_ARTIST_BONUS);
    });

    it('a half-star favourite is written as "4.5★"', () => {
      const profile = simpleProfile({
        likedArtists: [
          {
            name: 'Radiohead',
            averageScore: 4.5,
            ratingCount: 1,
            favouriteAlbum: { mbid: 'okc', title: 'OK Computer', score: 4.5 },
          },
        ],
      });
      expect(scoreCandidate(candidate({ mbid: 'x', artistCredit: 'Radiohead' }), profile)?.reason).toBe(
        'Because you rated OK Computer 4.5★',
      );
    });

    it('when the genres add more than the artist bonus, the reason is the genres', () => {
      const profile = simpleProfile({ genreWeights: new Map([['shoegaze', 1], ['dream pop', 1], ['noise pop', 1]]) });
      const scored = scoreCandidate(
        candidate({ mbid: 'x', artistCredit: 'Radiohead', genres: ['shoegaze', 'dream pop', 'noise pop'] }),
        profile,
      );
      expect(scored?.score).toBe(5);
      expect(scored?.reason).toMatch(/^Matches your taste for/);
    });
  });

  describe('Crate rating', () => {
    it('adds 0.5 per star above 3, and subtracts below', () => {
      expect(scoreCandidate(candidate({ mbid: 'x', crate: { average: 4, count: 5 } }), simpleProfile())?.score).toBe(0.5);
      const low = scoreCandidate(
        candidate({ mbid: 'y', genres: ['shoegaze'], crate: { average: 1, count: 5 } }),
        simpleProfile(),
      );
      expect(low).toBeNull(); // 1 − 1 = 0
    });

    it(`is ignored with fewer than ${CRATE_MIN_RATINGS} ratings`, () => {
      expect(scoreCandidate(candidate({ mbid: 'x', crate: { average: 5, count: 1 } }), simpleProfile())).toBeNull();
    });
  });

  describe('never recommended', () => {
    it('an album I already rated', () => {
      expect(
        scoreCandidate(candidate({ mbid: 'in-rainbows', artistCredit: 'Radiohead' }), simpleProfile()),
      ).toBeNull();
    });

    it('an album scoring below 0.5 (here 0.4)', () => {
      const profile = simpleProfile({ genreWeights: new Map([['folk', 0.4]]) });
      expect(scoreCandidate(candidate({ mbid: 'x', genres: ['folk'] }), profile)).toBeNull();
    });
  });

  it('keeps everything about the candidate and adds score and reason', () => {
    const input = candidate({ mbid: 'x', genres: ['shoegaze'], sources: ['genre', 'crate'] });
    expect(scoreCandidate(input, simpleProfile())).toEqual({
      ...input,
      score: 1,
      reason: 'Matches your taste for shoegaze',
    });
  });
});

describe('rankRecommendations', () => {
  const scored = (mbid: string, score: number, extra: Partial<ScoredCandidate> = {}): ScoredCandidate => ({
    ...candidate({ mbid }),
    title: mbid,
    score,
    reason: '',
    ...extra,
  });

  it('sorts by score, then more Crate ratings, then title', () => {
    const ranked = rankRecommendations([
      scored('c', 1, { artistCredit: 'C' }),
      scored('b', 2, { artistCredit: 'B' }),
      scored('a2', 1, { artistCredit: 'A2', crate: { average: 4, count: 9 } }),
      scored('a1', 1, { artistCredit: 'A1' }),
    ]);
    expect(ranked.map((r) => r.mbid)).toEqual(['b', 'a2', 'a1', 'c']);
  });

  it(`keeps at most ${MAX_PER_ARTIST} albums per artist (the best ones)`, () => {
    const ranked = rankRecommendations([
      scored('r1', 3, { artistCredit: 'Radiohead' }),
      scored('r2', 2.9, { artistCredit: 'radiohead' }),
      scored('r3', 2.8, { artistCredit: 'Radiohead' }),
      scored('other', 1, { artistCredit: 'Slowdive' }),
    ]);
    expect(ranked.map((r) => r.mbid)).toEqual(['r1', 'r2', 'other']);
  });

  it('does not change the input array', () => {
    const input = [scored('a', 1), scored('b', 2, { artistCredit: 'B' })];
    rankRecommendations(input);
    expect(input.map((r) => r.mbid)).toEqual(['a', 'b']);
  });
});

it('formatStars writes whole stars without a decimal', () => {
  expect(formatStars(5)).toBe('5');
  expect(formatStars(4.5)).toBe('4.5');
});
