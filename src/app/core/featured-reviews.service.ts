import { Injectable, inject } from '@angular/core';
import { RatingsError, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** One featured review on the home page: the review, who wrote it, the album, and its likes. */
export interface FeaturedReview {
  ratingId: string;
  userId: string;
  username: string;
  avatarPath: string | null;
  releaseGroupMbid: string;
  /** From the reviewer's own album snapshot (no MusicBrainz call). */
  albumTitle: string;
  albumArtist: string;
  /** 0.5 to 5 in steps of 0.5. */
  score: number;
  review: string;
  createdAt: string;
  likeCount: number;
  /** Whether the person looking liked it (false when logged out). */
  likedByMe: boolean;
}

/** One row of featured_reviews() (the columns are from 014_featured_reviews.sql). */
interface FeaturedReviewRow {
  rating_id: string;
  user_id: string;
  username: string;
  avatar_path: string | null;
  release_group_mbid: string;
  album_title: string;
  album_artist: string;
  score: number | string;
  review: string;
  created_at: string;
  like_count: number;
  liked_by_me: boolean;
  featured_score: number | string;
}

/**
 * "Featured reviews" for the home page. Choosing and ranking happen in the database, in ONE
 * function (featured_reviews, migration 014): this service only calls it. No MusicBrainz calls.
 */
@Injectable({ providedIn: 'root' })
export class FeaturedReviewsService {
  private readonly supabase = inject(SupabaseService).client;

  /**
   * Up to 5 reviews, best first; [] when none qualifies. "Liked by me" comes from the session that
   * makes the request (auth.uid() in the function), so call it again after logging in or out.
   * Throws a RatingsError with a message for the user.
   */
  async get(): Promise<FeaturedReview[]> {
    const { data, error } = await this.supabase.rpc('featured_reviews');
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return ((data ?? []) as FeaturedReviewRow[]).map(toFeaturedReview);
  }
}

function toFeaturedReview(row: FeaturedReviewRow): FeaturedReview {
  return {
    ratingId: row.rating_id,
    userId: row.user_id,
    username: row.username,
    avatarPath: row.avatar_path,
    releaseGroupMbid: row.release_group_mbid,
    albumTitle: row.album_title,
    albumArtist: row.album_artist,
    score: Number(row.score), // Postgres numeric may arrive as a string
    review: row.review,
    createdAt: row.created_at,
    likeCount: row.like_count,
    likedByMe: row.liked_by_me,
  };
}
