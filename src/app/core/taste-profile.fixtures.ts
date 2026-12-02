// Test data shared by taste-profile.spec.ts and recommendation-scoring.spec.ts.
// Kept out of the spec files: importing a spec file would register its tests twice.
import { ProfileRating } from './taste-profile';

/** Shorthand for one of my ratings. */
export const myRating = (
  mbid: string,
  title: string,
  artist: string,
  score: number,
  genres: string[],
  createdAt = '2026-11-01T10:00:00Z',
): ProfileRating => ({ releaseGroupMbid: mbid, score, createdAt, album: { title, artist, genres } });

/**
 * The worked example (also used in recommendation-scoring.spec.ts).
 * Average: (5 + 4.5 + 5 + 4 + 2 + 1.5) / 6 = 22 / 6 = 3.667
 */
export const WORKED_EXAMPLE: ProfileRating[] = [
  myRating('in-rainbows', 'In Rainbows', 'Radiohead', 5, ['art rock', 'alternative rock']),
  myRating('ok-computer', 'OK Computer', 'Radiohead', 4.5, ['alternative rock', 'art rock']),
  myRating('loveless', 'Loveless', 'My Bloody Valentine', 5, ['shoegaze', 'noise pop']),
  myRating('souvlaki', 'Souvlaki', 'Slowdive', 4, ['shoegaze', 'dream pop']),
  myRating('ram', 'Random Access Memories', 'Daft Punk', 2, ['disco', 'electronic']),
  myRating('hybrid-theory', 'Hybrid Theory', 'Linkin Park', 1.5, ['nu metal', 'alternative rock']),
];
