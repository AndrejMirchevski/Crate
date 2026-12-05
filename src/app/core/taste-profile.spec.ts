import { buildTasteProfile, ratingsNeeded, topGenres } from './taste-profile';
import { WORKED_EXAMPLE, myRating } from './taste-profile.fixtures';

describe('buildTasteProfile', () => {
  describe('the worked example', () => {
    const profile = buildTasteProfile(WORKED_EXAMPLE);

    it('average score: 22 / 6 = 3.67', () => {
      expect(profile.ratingCount).toBe(6);
      expect(profile.averageScore).toBe(3.67);
    });

    it('genre weights: sum of (score − average) per genre, scaled so the strongest is ±1', () => {
      // Raw sums (score − 3.667 for each album with that genre):
      //   art rock          +1.333 (In Rainbows) +0.833 (OK Computer)            = +2.167
      //   nu metal          −2.167 (Hybrid Theory)                               = −2.167
      //   shoegaze          +1.333 (Loveless) +0.333 (Souvlaki)                  = +1.667
      //   noise pop         +1.333                                               = +1.333
      //   dream pop         +0.333                                               = +0.333
      //   disco, electronic −1.667 (Random Access Memories)                      = −1.667
      //   alternative rock  +1.333 +0.833 −2.167 (liked and disliked albums)     =  0
      // Liked genres are divided by the most liked (art rock, 2.167), disliked ones by the
      // most disliked (nu metal, 2.167). Here both happen to be 2.167:
      expect(Object.fromEntries(profile.genreWeights)).toEqual({
        'art rock': 1,
        'nu metal': -1,
        shoegaze: 0.769,
        'noise pop': 0.615,
        'dream pop': 0.154,
        disco: -0.769,
        electronic: -0.769,
        // alternative rock is 0, so it's left out
      });
    });

    it('liked artists: average above mine (3.67), best first, with my favourite album by them', () => {
      expect(profile.likedArtists).toEqual([
        {
          name: 'My Bloody Valentine',
          averageScore: 5,
          ratingCount: 1,
          favouriteAlbum: { mbid: 'loveless', title: 'Loveless', score: 5 },
        },
        {
          name: 'Radiohead',
          averageScore: 4.75,
          ratingCount: 2,
          favouriteAlbum: { mbid: 'in-rainbows', title: 'In Rainbows', score: 5 },
        },
        {
          name: 'Slowdive',
          averageScore: 4,
          ratingCount: 1,
          favouriteAlbum: { mbid: 'souvlaki', title: 'Souvlaki', score: 4 },
        },
        // Daft Punk (2) and Linkin Park (1.5) are below my average: not liked.
      ]);
    });

    it('rated albums: all six', () => {
      expect([...profile.ratedMbids].sort()).toEqual(
        ['hybrid-theory', 'in-rainbows', 'loveless', 'ok-computer', 'ram', 'souvlaki'],
      );
    });

    it('top genres: positive weights only, strongest first', () => {
      expect(topGenres(profile, 3)).toEqual(['art rock', 'shoegaze', 'noise pop']);
      expect(topGenres(profile, 10)).toEqual(['art rock', 'shoegaze', 'noise pop', 'dream pop']);
    });
  });

  it('measures against MY average: a harsh rater still has liked genres', () => {
    // Everything rated low, but noise rock clearly above this person's average.
    const harsh = buildTasteProfile([
      myRating('a', 'A', 'Band A', 3, ['noise rock']),
      myRating('b', 'B', 'Band B', 1, ['pop']),
      myRating('c', 'C', 'Band C', 1, ['pop']),
    ]);
    expect(harsh.averageScore).toBe(1.67);
    expect(harsh.genreWeights.get('noise rock')).toBe(1);
    expect(harsh.genreWeights.get('pop')).toBe(-1);
    expect(harsh.likedArtists.map((a) => a.name)).toEqual(['Band A']);
  });

  it('groups artists case-insensitively and picks the newest of two equal favourites', () => {
    const profile = buildTasteProfile([
      myRating('old', 'Old One', 'Radiohead', 5, [], '2026-01-01T10:00:00Z'),
      myRating('new', 'New One', 'radiohead', 5, [], '2026-11-01T10:00:00Z'),
      myRating('low', 'Low', 'Someone', 1, []),
    ]);
    expect(profile.likedArtists).toHaveLength(1);
    expect(profile.likedArtists[0].ratingCount).toBe(2);
    expect(profile.likedArtists[0].favouriteAlbum.title).toBe('New One');
  });

  it('scales liked and disliked genres separately, so a strongly disliked genre doesn’t shrink the liked ones', () => {
    // Average 3. Raw: jazz +1, pop −4 (two albums at 1). Scaled together, jazz would be only 0.25.
    const profile = buildTasteProfile([
      myRating('a', 'A', 'X', 4, ['jazz']),
      myRating('b', 'B', 'Y', 5, []),
      myRating('c', 'C', 'Z', 5, []),
      myRating('d', 'D', 'P', 1, ['pop']),
      myRating('e', 'E', 'P', 1, ['pop']),
      myRating('f', 'F', 'Q', 2, []),
    ]);
    expect(profile.averageScore).toBe(3);
    expect(profile.genreWeights.get('jazz')).toBe(1);
    expect(profile.genreWeights.get('pop')).toBe(-1);
  });

  it('counts a genre listed twice on one album only once', () => {
    const profile = buildTasteProfile([
      myRating('a', 'A', 'X', 5, ['rock', 'rock']),
      myRating('b', 'B', 'Y', 1, ['pop']),
    ]);
    expect(profile.genreWeights.get('rock')).toBe(1);
  });

  it('with every album rated the same, there are no genre weights and no liked artists', () => {
    const profile = buildTasteProfile([myRating('a', 'A', 'X', 4, ['rock']), myRating('b', 'B', 'Y', 4, ['pop'])]);
    expect(profile.genreWeights.size).toBe(0);
    expect(profile.likedArtists).toEqual([]);
  });

  it('handles no ratings at all', () => {
    const profile = buildTasteProfile([]);
    expect(profile).toMatchObject({ ratingCount: 0, averageScore: 0, likedArtists: [] });
    expect(profile.genreWeights.size).toBe(0);
  });
});

describe('ratingsNeeded', () => {
  it('unlocks at 10 ratings', () => {
    expect(ratingsNeeded(0)).toBe(10);
    expect(ratingsNeeded(8)).toBe(2);
    expect(ratingsNeeded(9)).toBe(1);
    expect(ratingsNeeded(10)).toBe(0);
    expect(ratingsNeeded(40)).toBe(0);
  });
});
