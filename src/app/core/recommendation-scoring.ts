/**
 * Recommendation scoring: how well an album (a "candidate") fits someone's taste.
 * Pure functions, no services: easy to test and to explain.
 *
 * score = GENRE_WEIGHT × (sum of my taste weights for the album's genres)
 *       + LIKED_ARTIST_BONUS            (if it's by an artist I rate above my average)
 *       + CRATE_RATING_WEIGHT × (Crate average − 3)   (if ≥ CRATE_MIN_RATINGS people rated it)
 */

// ---- Weights: change these to tune the recommendations --------------------------------

/** Multiplies the genre part. Taste weights are scaled so my favourite genre counts 1.0. */
export const GENRE_WEIGHT = 1;
/** Only the album's first (most-voted) genres count, so albums with long tag lists don't win by size. */
export const GENRES_PER_CANDIDATE = 5;
/** Added when the album is by an artist I rate above my own average. */
export const LIKED_ARTIST_BONUS = 2;
/** Per star the Crate average is above (or below) NEUTRAL_CRATE_SCORE. */
export const CRATE_RATING_WEIGHT = 0.5;
/** The middle of the scale: a 3★ Crate average adds nothing. */
export const NEUTRAL_CRATE_SCORE = 3;
/** A Crate average from fewer ratings than this is ignored (one person isn't "Crate"). */
export const CRATE_MIN_RATINGS = 2;
/** Albums scoring below this are not recommended at all. */
export const MIN_RECOMMENDATION_SCORE = 0.5;
/** At most this many albums by the same artist in the ranked list, so it isn't all one band. */
export const MAX_PER_ARTIST = 2;

// ---- Types -----------------------------------------------------------------------------------

/** An artist I like: one I rated above my own average. */
export interface LikedArtist {
  /** As credited in the album snapshots, e.g. "Radiohead". */
  name: string;
  /** My average score for this artist's albums. */
  averageScore: number;
  ratingCount: number;
  /** My highest-rated album by them (newest on a tie), used in the reason text. */
  favouriteAlbum: { mbid: string; title: string; score: number };
}

/** What my ratings say about my taste (built by buildTasteProfile in taste-profile.ts). */
export interface TasteProfile {
  ratingCount: number;
  /** My average score. "Liked" and "disliked" are measured against this, not against 3. */
  averageScore: number;
  /**
   * Genre -> weight. Positive = I rate albums with this genre above my average (my favourite
   * genre is +1.0); negative = below (the most disliked is −1.0).
   */
  genreWeights: ReadonlyMap<string, number>;
  /** Best liked first. */
  likedArtists: readonly LikedArtist[];
  /** Albums I already rated: never recommended. */
  ratedMbids: ReadonlySet<string>;
}

/** Which search found a candidate. */
export type CandidateSource = 'liked-artist' | 'genre' | 'crate';

/** An album that might be recommended (built by CandidatesService). */
export interface Candidate {
  mbid: string;
  title: string;
  /** Credited artists; id is null when only the name is known (albums from Crate's own data). */
  artists: readonly { id: string | null; name: string }[];
  /** All artists as one string, e.g. "Jay-Z & Kanye West". */
  artistCredit: string;
  year: number | null;
  type: string | null;
  /** Most-voted first. */
  genres: readonly string[];
  /** Crate's average and number of ratings, if anyone on Crate rated it. */
  crate: { average: number; count: number } | null;
  sources: readonly CandidateSource[];
}

export interface ScoredCandidate extends Candidate {
  score: number;
  /** Why it's recommended, e.g. "Because you rated In Rainbows 5★". */
  reason: string;
}

// ---- Scoring ---------------------------------------------------------------------------------

/** "5" for 5, "4.5" for 4.5: for "5★" in reason texts. */
export function formatStars(score: number): string {
  return Number.isInteger(score) ? String(score) : score.toFixed(1);
}

/** The liked artist this candidate is by (the best one, if several), or null. */
function matchLikedArtist(candidate: Candidate, profile: TasteProfile): LikedArtist | null {
  const names = new Set([candidate.artistCredit, ...candidate.artists.map((a) => a.name)].map((n) => n.toLowerCase()));
  // likedArtists is sorted best first, so the first match is the best one.
  return profile.likedArtists.find((artist) => names.has(artist.name.toLowerCase())) ?? null;
}

/**
 * How well `candidate` fits `profile`, with a reason. null if it shouldn't be recommended:
 * already rated, or the score is below MIN_RECOMMENDATION_SCORE.
 */
export function scoreCandidate(candidate: Candidate, profile: TasteProfile): ScoredCandidate | null {
  if (profile.ratedMbids.has(candidate.mbid)) return null;

  // 1. Genre match: add up my weights for the album's first few genres (unknown genres count 0).
  const genres = candidate.genres.slice(0, GENRES_PER_CANDIDATE);
  const genrePoints = GENRE_WEIGHT * genres.reduce((sum, g) => sum + (profile.genreWeights.get(g) ?? 0), 0);

  // 2. Liked artist: a flat bonus.
  const likedArtist = matchLikedArtist(candidate, profile);
  const artistPoints = likedArtist ? LIKED_ARTIST_BONUS : 0;

  // 3. Crate rating: small, and only when enough people rated it.
  const crate = candidate.crate;
  const cratePoints =
    crate && crate.count >= CRATE_MIN_RATINGS ? CRATE_RATING_WEIGHT * (crate.average - NEUTRAL_CRATE_SCORE) : 0;

  const score = Math.round((genrePoints + artistPoints + cratePoints) * 100) / 100;
  if (score < MIN_RECOMMENDATION_SCORE) return null;

  return { ...candidate, score, reason: reasonFor(genres, profile, likedArtist, genrePoints, artistPoints, cratePoints, crate) };
}

/** The reason is the part that added the most points (ties: artist, then genre, then Crate). */
function reasonFor(
  genres: readonly string[],
  profile: TasteProfile,
  likedArtist: LikedArtist | null,
  genrePoints: number,
  artistPoints: number,
  cratePoints: number,
  crate: Candidate['crate'],
): string {
  if (likedArtist && artistPoints >= genrePoints && artistPoints >= cratePoints) {
    const favourite = likedArtist.favouriteAlbum;
    return `Because you rated ${favourite.title} ${formatStars(favourite.score)}★`;
  }
  if (genrePoints >= cratePoints) {
    // The (at most two) matching genres I like most.
    const liked = genres
      .filter((g) => (profile.genreWeights.get(g) ?? 0) > 0)
      .sort((a, b) => profile.genreWeights.get(b)! - profile.genreWeights.get(a)!)
      .slice(0, 2);
    return `Matches your taste for ${liked.join(' and ')}`;
  }
  return `Rated ${crate!.average.toFixed(1)}★ by ${crate!.count} people on Crate`;
}

/**
 * Best first: by score, then more Crate ratings, then title (so the order is stable).
 * At most MAX_PER_ARTIST albums per artist. Returns the whole ranked list; the page shows the top 10
 * and moves up the next one when something is dismissed.
 */
export function rankRecommendations(scored: readonly ScoredCandidate[]): ScoredCandidate[] {
  const sorted = [...scored].sort(
    (a, b) => b.score - a.score || (b.crate?.count ?? 0) - (a.crate?.count ?? 0) || a.title.localeCompare(b.title),
  );
  const perArtist = new Map<string, number>();
  return sorted.filter((candidate) => {
    const key = candidate.artistCredit.toLowerCase();
    const count = perArtist.get(key) ?? 0;
    perArtist.set(key, count + 1);
    return count < MAX_PER_ARTIST;
  });
}
