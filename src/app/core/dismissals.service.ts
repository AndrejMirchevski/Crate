import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { RatingsError, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/**
 * "Not interested" on the recommendations page (004_dismissals.sql).
 * Dismissals are private: RLS only ever shows a user their own.
 * Methods throw a RatingsError with a message for the user.
 */
@Injectable({ providedIn: 'root' })
export class DismissalsService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  /** The albums I dismissed (empty when logged out). */
  async getMine(): Promise<Set<string>> {
    const userId = this.auth.user()?.id;
    if (!userId) return new Set();
    const { data, error } = await this.supabase
      .from('dismissals')
      .select('release_group_mbid')
      .eq('user_id', userId); // RLS would limit it anyway; this keeps the query honest
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return new Set((data as { release_group_mbid: string }[]).map((row) => row.release_group_mbid));
  }

  /** Hides an album from my recommendations for good. Dismissing it twice is fine. */
  async dismiss(releaseGroupMbid: string): Promise<void> {
    const userId = this.auth.user()?.id;
    if (!userId) throw new RatingsError('Log in to hide recommendations.');
    const { error } = await this.supabase
      .from('dismissals')
      .insert({ user_id: userId, release_group_mbid: releaseGroupMbid });
    // 23505 = already dismissed (e.g. in another tab): the result is what we wanted.
    if (error && error.code !== '23505') throw new RatingsError(ratingsErrorMessage(error));
  }
}
