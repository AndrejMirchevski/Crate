import { Injectable, inject } from '@angular/core';
import { Profile, USERNAME_PATTERN } from './auth.service';
import { RatingsError, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** Looks up other people's profiles (AuthService only knows the logged-in user's own). */
@Injectable({ providedIn: 'root' })
export class ProfilesService {
  private readonly supabase = inject(SupabaseService).client;

  /**
   * The profile with this username, or null if there is none. Usernames are stored in
   * lowercase, so the lookup is case-insensitive (/user/Andrej finds "andrej").
   * Throws a RatingsError (message for the user) if the lookup fails.
   */
  async getByUsername(username: string): Promise<Profile | null> {
    const name = username.toLowerCase();
    // Can't exist (the database only allows this pattern): no need to ask.
    if (!USERNAME_PATTERN.test(name)) return null;

    const { data, error } = await this.supabase
      .from('profiles')
      .select('id, username, created_at')
      .eq('username', name)
      .maybeSingle();
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return data as Profile | null;
  }
}
