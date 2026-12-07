import { Injectable, inject } from '@angular/core';
import { Profile, USERNAME_PATTERN } from './auth.service';
import { RatingsError, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** One user in the search results. */
export interface UserSearchResult {
  username: string;
  /** When they joined (ISO timestamp). */
  createdAt: string;
  /** How many albums they have rated. */
  ratingCount: number;
}

/** The most users search_profiles returns (set in 009_username_search.sql). */
export const USER_SEARCH_LIMIT = 20;

/** Characters a username can contain (001_profiles.sql): lowercase letters, digits, underscore. */
const USERNAME_CHARACTERS = /^[a-z0-9_]+$/;

interface UserSearchRow {
  username: string;
  created_at: string;
  rating_count: number | string;
}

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

  /**
   * Usernames that start with or contain `query`, case-insensitive, prefix matches first, at most
   * USER_SEARCH_LIMIT, each with their number of album ratings. One request: the database
   * function search_profiles (009_username_search.sql) does the matching, ordering and counting,
   * and escapes % and _ so they match themselves instead of acting as wildcards.
   *
   * A leading "@" is ignored ("@andrej" finds andrej). A query with characters no username can
   * contain (space, %, "!"...) can't match anything, so it's answered without asking.
   * `signal` lets the caller cancel the request (e.g. when a newer search starts).
   * Throws a RatingsError (message for the user) if the search fails.
   */
  async searchUsers(query: string, signal?: AbortSignal): Promise<UserSearchResult[]> {
    const search = query.trim().toLowerCase().replace(/^@/, '');
    if (!USERNAME_CHARACTERS.test(search)) return [];

    const request = this.supabase.rpc('search_profiles', { search });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return ((data ?? []) as UserSearchRow[]).map((row) => ({
      username: row.username,
      createdAt: row.created_at,
      ratingCount: Number(row.rating_count), // bigint: may arrive as a string
    }));
  }
}
