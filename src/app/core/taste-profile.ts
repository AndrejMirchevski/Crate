import { LikedArtist, TasteProfile } from './recommendation-scoring';

/** Recommendations need at least this many ratings to say anything about someone's taste. */
export const MIN_RATINGS_FOR_RECOMMENDATIONS = 10;

/** What the profile needs from each of my ratings (UserRating from RatingsService fits). */
export interface ProfileRating {
  releaseGroupMbid: string;
  score: number;
  createdAt: string;
  album: { title: string; artist: string; genres: readonly string[] };
}

/** How many more ratings are needed before recommendations unlock (0 = unlocked). */
export function ratingsNeeded(ratingCount: number): number {
  return Math.max(0, MIN_RATINGS_FOR_RECOMMENDATIONS - ratingCount);
}

/** My genres with a positive weight, strongest first. */
export function topGenres(profile: TasteProfile, count: number): string[] {
  return [...profile.genreWeights]
    .filter(([, weight]) => weight > 0)
    .sort(([a, wa], [b, wb]) => wb - wa || a.localeCompare(b))
    .slice(0, count)
    .map(([genre]) => genre);
}

/**
 * Builds my taste profile from my ratings, using only the album snapshots (no MusicBrainz).
 *
 * - averageScore: my average. Everything is measured against it, so a harsh rater and a
 *   generous rater both get sensible results.
 * - genreWeights: each rating adds (score − my average) to each of its album's genres.
 *   Albums I rated above my average push their genres up, below push them down. Then the
 *   liked genres are divided by the strongest liked one (so my favourite genre is +1.0) and
 *   the disliked ones by the most disliked (−1.0). Scaled separately, so one strongly
 *   disliked genre doesn't shrink all the liked ones.
 * - likedArtists: artists whose albums I rate, on average, above my own average. Best first
 *   (average, then number of ratings, then name).
 * - ratedMbids: every album I rated, so it's never recommended.
 */
export function buildTasteProfile(ratings: readonly ProfileRating[]): TasteProfile {
  const ratingCount = ratings.length;
  const averageScore = ratingCount === 0 ? 0 : ratings.reduce((sum, r) => sum + r.score, 0) / ratingCount;

  // Genres: sum of (score − average) per genre, then scale liked and disliked separately.
  const raw = new Map<string, number>();
  for (const rating of ratings) {
    const delta = rating.score - averageScore;
    for (const genre of new Set(rating.album.genres)) {
      raw.set(genre, (raw.get(genre) ?? 0) + delta);
    }
  }
  const values = [...raw.values()];
  const mostLiked = Math.max(0, ...values);
  const mostDisliked = Math.max(0, ...values.map((v) => -v));
  const genreWeights = new Map<string, number>();
  for (const [genre, value] of raw) {
    const scaled = value > 0 ? value / mostLiked : value < 0 ? value / mostDisliked : 0;
    const weight = Math.round(scaled * 1000) / 1000;
    if (weight !== 0) genreWeights.set(genre, weight);
  }

  // Artists: group my ratings by artist credit (case-insensitive).
  const byArtist = new Map<string, ProfileRating[]>();
  for (const rating of ratings) {
    const key = rating.album.artist.trim().toLowerCase();
    byArtist.set(key, [...(byArtist.get(key) ?? []), rating]);
  }
  const likedArtists: LikedArtist[] = [];
  for (const artistRatings of byArtist.values()) {
    const artistAverage = artistRatings.reduce((sum, r) => sum + r.score, 0) / artistRatings.length;
    if (artistAverage <= averageScore) continue;
    // Highest score, newest on a tie.
    const favourite = [...artistRatings].sort(
      (a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt),
    )[0];
    likedArtists.push({
      name: artistRatings[0].album.artist.trim(),
      averageScore: Math.round(artistAverage * 100) / 100,
      ratingCount: artistRatings.length,
      favouriteAlbum: { mbid: favourite.releaseGroupMbid, title: favourite.album.title, score: favourite.score },
    });
  }
  likedArtists.sort(
    (a, b) => b.averageScore - a.averageScore || b.ratingCount - a.ratingCount || a.name.localeCompare(b.name),
  );

  return {
    ratingCount,
    averageScore: Math.round(averageScore * 100) / 100,
    genreWeights,
    likedArtists,
    ratedMbids: new Set(ratings.map((r) => r.releaseGroupMbid)),
  };
}
