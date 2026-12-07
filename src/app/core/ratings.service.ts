import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

/** Longest review allowed (same as the database check in 002_ratings.sql). */
export const MAX_REVIEW_LENGTH = 5000;

/** What we store about the album with each rating (see "album snapshot" in 002_ratings.sql). */
export interface AlbumSnapshot {
  title: string;
  artist: string;
  year: number | null;
  /** First release date "YYYY-MM-DD", only when MusicBrainz has a full date (006_album_release_date.sql). */
  releaseDate: string | null;
  type: string | null;
  genres: string[];
}

/** One rating, as the app uses it (camelCase, not the database's snake_case). */
export interface Rating {
  id: string;
  userId: string;
  /** From the user's profile. null only if the profile is missing. */
  username: string | null;
  /** The user's picture (path in Storage), from the same profile join. */
  avatarPath: string | null;
  releaseGroupMbid: string;
  /** 0.5 to 5 in steps of 0.5. */
  score: number;
  review: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One of a user's ratings, with the album snapshot saved with it (so no MusicBrainz call is needed). */
export interface UserRating {
  id: string;
  releaseGroupMbid: string;
  score: number;
  review: string | null;
  createdAt: string;
  album: { title: string; artist: string; year: number | null; type: string | null; genres: string[] };
}

/** An error with a message that can be shown to the user as it is. */
export class RatingsError extends Error {
  override readonly name = 'RatingsError';
}

/**
 * The columns we read, plus the username and picture through the user_id -> profiles foreign key
 * (one request for all reviews, not one per reviewer).
 */
const COLUMNS = 'id, user_id, release_group_mbid, score, review, created_at, updated_at, profiles(username, avatar_path)';

const USER_COLUMNS =
  'id, release_group_mbid, score, review, created_at, album_title, album_artist, album_year, album_type, album_genres';

interface UserRatingRow {
  id: string;
  release_group_mbid: string;
  score: number | string;
  review: string | null;
  created_at: string;
  album_title: string;
  album_artist: string;
  album_year: number | null;
  album_type: string | null;
  album_genres: string[] | null;
}

interface RatingRow {
  id: string;
  user_id: string;
  release_group_mbid: string;
  score: number | string;
  review: string | null;
  created_at: string;
  updated_at: string;
  profiles: { username: string; avatar_path: string | null } | null;
}

/** The fields of a Supabase (PostgREST) error that we look at. */
interface PostgrestErrorLike {
  code?: string;
  message?: string;
}

function toRating(row: RatingRow): Rating {
  return {
    id: row.id,
    userId: row.user_id,
    username: row.profiles?.username ?? null,
    avatarPath: row.profiles?.avatar_path ?? null,
    releaseGroupMbid: row.release_group_mbid,
    score: Number(row.score), // Postgres numeric may arrive as a string
    review: row.review,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Turns a Supabase database error into a message for the user. */
export function ratingsErrorMessage(error: PostgrestErrorLike | null | undefined): string {
  const message = error?.message ?? '';
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return "Can't reach the server. Check your connection.";
  }
  switch (error?.code) {
    case 'PGRST301': // JWT expired
    case 'PGRST303':
      return 'Your session has expired. Log in again.';
    case '42501': // RLS or grants said no
      return 'You can only change your own ratings. Try logging in again.';
    case '23514': // a check constraint (score or review length)
      return "That rating isn't valid.";
    default:
      return 'Something went wrong. Please try again.';
  }
}

/** True for a whole or half score between 0.5 and 5. */
export function isValidScore(score: number): boolean {
  return score >= 0.5 && score <= 5 && Number.isInteger(score * 2);
}

/** Average (rounded to 2 decimals) and count. Average is null when nobody rated. */
export function summarize(ratings: readonly { score: number }[]): { average: number | null; count: number } {
  if (ratings.length === 0) return { average: null, count: 0 };
  const sum = ratings.reduce((total, r) => total + r.score, 0);
  return { average: Math.round((sum / ratings.length) * 100) / 100, count: ratings.length };
}

/**
 * Album ratings and reviews in Supabase. Like MusicBrainzService for MusicBrainz, this is the
 * only place that knows the ratings table; components use these methods.
 * Methods throw a RatingsError whose message can be shown to the user.
 */
@Injectable({ providedIn: 'root' })
export class RatingsService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  /** All ratings for an album, newest first, with usernames. */
  async getAlbumRatings(releaseGroupMbid: string): Promise<Rating[]> {
    const { data, error } = await this.supabase
      .from('ratings')
      .select(COLUMNS)
      .eq('release_group_mbid', releaseGroupMbid)
      .order('created_at', { ascending: false });
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return (data as unknown as RatingRow[]).map(toRating);
  }

  /** All ratings by one user, newest first, with the album snapshot. */
  async getUserRatings(userId: string): Promise<UserRating[]> {
    const { data, error } = await this.supabase
      .from('ratings')
      .select(USER_COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return (data as unknown as UserRatingRow[]).map((row) => ({
      id: row.id,
      releaseGroupMbid: row.release_group_mbid,
      score: Number(row.score), // Postgres numeric may arrive as a string
      review: row.review,
      createdAt: row.created_at,
      album: {
        title: row.album_title,
        artist: row.album_artist,
        year: row.album_year,
        type: row.album_type,
        genres: row.album_genres ?? [],
      },
    }));
  }

  /** The logged-in user's rating for an album, or null (also when logged out). */
  async getMyRating(releaseGroupMbid: string): Promise<Rating | null> {
    const userId = this.auth.user()?.id;
    if (!userId) return null;
    const { data, error } = await this.supabase
      .from('ratings')
      .select(COLUMNS)
      .eq('user_id', userId)
      .eq('release_group_mbid', releaseGroupMbid)
      .maybeSingle();
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return data ? toRating(data as unknown as RatingRow) : null;
  }

  /**
   * Saves the logged-in user's rating: creates it, or changes the existing one.
   * `exists` is what the page believes; if another tab changed things meanwhile, this
   * still ends with exactly one rating (see the comments below).
   */
  async save(
    releaseGroupMbid: string,
    input: { score: number; review: string },
    album: AlbumSnapshot,
    exists: boolean,
  ): Promise<Rating> {
    const userId = this.auth.user()?.id;
    if (!userId) throw new RatingsError('Log in to rate albums.');
    if (!isValidScore(input.score)) throw new RatingsError('Choose a score from 0.5 to 5 stars.');
    const review = input.review.trim();
    if (review.length > MAX_REVIEW_LENGTH) {
      throw new RatingsError(`Reviews can be at most ${MAX_REVIEW_LENGTH} characters.`);
    }

    const changes = {
      score: input.score,
      review: review === '' ? null : review,
      album_title: album.title,
      album_artist: album.artist,
      album_year: album.year,
      album_release_date: album.releaseDate,
      album_type: album.type,
      album_genres: album.genres,
    };

    if (exists) {
      const updated = await this.update(userId, releaseGroupMbid, changes);
      if (updated) return updated;
      // Nothing to update: deleted in another tab meanwhile. Create it again.
    }
    try {
      return await this.insert({ user_id: userId, release_group_mbid: releaseGroupMbid, ...changes });
    } catch (error) {
      if (error instanceof DuplicateRatingError) {
        // Already exists: created in another tab meanwhile. The unique constraint refused a
        // second one, so change that one instead.
        const updated = await this.update(userId, releaseGroupMbid, changes);
        if (updated) return updated;
      }
      throw error instanceof RatingsError ? error : new RatingsError(ratingsErrorMessage(null));
    }
  }

  /** Deletes the logged-in user's rating for an album (nothing happens if there is none). */
  async delete(releaseGroupMbid: string): Promise<void> {
    const userId = this.auth.user()?.id;
    if (!userId) throw new RatingsError('Log in to rate albums.');
    const { error } = await this.supabase
      .from('ratings')
      .delete()
      .eq('user_id', userId)
      .eq('release_group_mbid', releaseGroupMbid);
    if (error) throw new RatingsError(ratingsErrorMessage(error));
  }

  /** Updates the row; returns null if there was no row to update. */
  private async update(userId: string, releaseGroupMbid: string, changes: object): Promise<Rating | null> {
    const { data, error } = await this.supabase
      .from('ratings')
      .update(changes)
      .eq('user_id', userId)
      .eq('release_group_mbid', releaseGroupMbid)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return data ? toRating(data as unknown as RatingRow) : null;
  }

  private async insert(row: object): Promise<Rating> {
    const { data, error } = await this.supabase.from('ratings').insert(row).select(COLUMNS).single();
    if (error?.code === '23505') throw new DuplicateRatingError(); // unique constraint: already rated
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return toRating(data as unknown as RatingRow);
  }
}

/** Internal: the insert hit the one-rating-per-user-per-album constraint. */
class DuplicateRatingError extends Error {}
