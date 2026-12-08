import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

/** An error with a message that can be shown to the user as it is. */
export class ReviewLikesError extends Error {
  override readonly name = 'ReviewLikesError';
}

/** The fields of a Supabase (PostgREST) error that we look at. */
interface PostgrestErrorLike {
  code?: string;
  message?: string;
}

/** Turns a Supabase error from liking or unliking into a message for the user. */
export function reviewLikesErrorMessage(error: PostgrestErrorLike | null | undefined): string {
  const message = error?.message ?? '';
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return "Can't reach the server. Check your connection.";
  }
  switch (error?.code) {
    // Our own codes, raised by the check_review_like trigger (013_review_likes.sql).
    case 'CR403':
      return "You can't like your own review.";
    case 'CR422':
      return 'Only reviews with text can be liked.';
    case 'CR404':
    case '23503': // foreign key: the rating was deleted meanwhile
      return 'That review no longer exists.';
    case 'PGRST301': // JWT expired
    case 'PGRST303':
      return 'Your session has expired. Log in again.';
    case '42501': // RLS or grants said no
      return 'Log in again to like reviews.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

/**
 * Likes on reviews in Supabase: the only place that writes the review_likes table. Reading the
 * counts is not here: they come with the reviews themselves (RatingsService), in the same request.
 * Methods throw a ReviewLikesError whose message can be shown to the user.
 */
@Injectable({ providedIn: 'root' })
export class ReviewLikesService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  /** Likes a review as the logged-in user. Liking twice is not an error: it is liked either way. */
  async like(ratingId: string): Promise<void> {
    const userId = this.requireUser();
    const { error } = await this.supabase.from('review_likes').insert({ user_id: userId, rating_id: ratingId });
    // 23505 = the primary key: already liked (e.g. in another tab). That is what we wanted.
    if (error && error.code !== '23505') throw new ReviewLikesError(reviewLikesErrorMessage(error));
  }

  /** Removes the logged-in user's like. Nothing happens if there is none. */
  async unlike(ratingId: string): Promise<void> {
    const userId = this.requireUser();
    const { error } = await this.supabase
      .from('review_likes')
      .delete()
      .eq('user_id', userId)
      .eq('rating_id', ratingId);
    if (error) throw new ReviewLikesError(reviewLikesErrorMessage(error));
  }

  private requireUser(): string {
    const userId = this.auth.user()?.id;
    if (!userId) throw new ReviewLikesError('Log in to like reviews.');
    return userId;
  }
}
