import { Injectable, inject } from '@angular/core';
import { AuthService, PROFILE_COLUMNS, Profile, USERNAME_PATTERN } from './auth.service';
import { AvatarImage } from './avatar-image';
import { AVATAR_BUCKET } from './avatar.service';
import { RatingsError, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** Longest bio allowed (same as the database check in 010_profile_personalization.sql). */
export const MAX_BIO_LENGTH = 300;

/** What happens to the picture when the profile is saved. */
export type AvatarChange = { kind: 'keep' } | { kind: 'remove' } | { kind: 'new'; image: AvatarImage };

/** An error from editing a profile, with a message that can be shown to the user as it is. */
export class ProfileError extends Error {
  override readonly name = 'ProfileError';
}

/** The fields of a Supabase Storage error that we look at. */
interface StorageErrorLike {
  message?: string;
  status?: number;
  statusCode?: string;
}

/** Turns a failed picture upload into a message for the user. */
export function uploadErrorMessage(error: StorageErrorLike | null | undefined): string {
  const message = error?.message ?? '';
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return "Couldn't upload the picture: can't reach the server. Check your connection.";
  }
  const status = Number(error?.status ?? error?.statusCode);
  if (status === 413 || /too large|maximum allowed size/i.test(message)) {
    return 'The picture is too big to upload.';
  }
  if (status === 401 || status === 403 || /row-level security|unauthorized/i.test(message)) {
    return 'You can only upload your own picture. Try logging in again.';
  }
  return "Couldn't upload the picture. Please try again.";
}

/** Turns a failed profile update into a message for the user. */
export function profileErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  switch (error?.code) {
    case '42501': // RLS or grants said no
      return 'You can only edit your own profile. Try logging in again.';
    case '23514': // a check constraint: bio length or picture path
      return `The profile wasn't saved: bios can be at most ${MAX_BIO_LENGTH} characters.`;
    default:
      return ratingsErrorMessage(error); // network, expired session, anything else
  }
}

/** The bio as stored: trimmed, Windows line breaks as \n, and empty as null. */
export function normalizeBio(bio: string): string | null {
  const text = bio.replace(/\r\n?/g, '\n').trim();
  return text === '' ? null : text;
}

/** The version (upload time) in a picture's file name: "<user id>/1733580000000.webp" -> 1733580000000. */
function versionOf(name: string): number {
  return Number(/(\d+)\.\w+$/.exec(name)?.[1] ?? NaN);
}

/** One user in the search results. */
export interface UserSearchResult {
  username: string;
  /** When they joined (ISO timestamp). */
  createdAt: string;
  /** How many albums they have rated. */
  ratingCount: number;
  /** Their picture's path in Storage, or null. */
  avatarPath: string | null;
}

/** The most users search_profiles returns (set in 009_username_search.sql). */
export const USER_SEARCH_LIMIT = 20;

/** Characters a username can contain (001_profiles.sql): lowercase letters, digits, underscore. */
const USERNAME_CHARACTERS = /^[a-z0-9_]+$/;

interface UserSearchRow {
  username: string;
  created_at: string;
  rating_count: number | string;
  avatar_path: string | null;
}

/**
 * Looks up other people's profiles (AuthService only knows the logged-in user's own), and edits
 * the logged-in user's bio and picture. The only place that knows the profiles table's columns
 * and the "avatars" Storage bucket's files (their URLs: AvatarService).
 */
@Injectable({ providedIn: 'root' })
export class ProfilesService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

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
      .select(PROFILE_COLUMNS)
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
      avatarPath: row.avatar_path,
    }));
  }

  /**
   * Saves the logged-in user's bio and picture, and returns the saved profile.
   *
   *   1. A new picture is uploaded first, under a NEW name: "<my id>/<current time>.webp".
   *      A new name means a new URL, which is the cache-busting: nobody's browser can show the
   *      old picture for it. (Overwriting one fixed name would need "?v=..." on every URL.)
   *   2. ONE update of my profile row: bio, and avatar_path when it changes. So the bio and the
   *      picture are saved together or not at all.
   *   3. If that update fails, the just-uploaded file is deleted again (nothing points to it).
   *   4. When the picture changed, the older files in my folder are deleted (tidyAvatars).
   *
   * Afterwards AuthService gets the new profile, so the nav's picture changes at once.
   * Throws a ProfileError with a message for the user.
   */
  async updateMyProfile(changes: { bio: string; avatar: AvatarChange }): Promise<Profile> {
    const userId = this.auth.user()?.id;
    if (!userId) throw new ProfileError('Log in to edit your profile.');
    const bio = normalizeBio(changes.bio);
    if (bio !== null && bio.length > MAX_BIO_LENGTH) {
      throw new ProfileError(`Bios can be at most ${MAX_BIO_LENGTH} characters.`);
    }

    const update: { bio: string | null; avatar_path?: string | null } = { bio };
    let uploaded: string | null = null;
    if (changes.avatar.kind === 'new') {
      const { image } = changes.avatar;
      uploaded = `${userId}/${Date.now()}.${image.extension}`;
      const { error } = await this.avatars().upload(uploaded, image.blob, {
        contentType: image.contentType,
        // The file at this name never changes (a new picture gets a new name), so browsers may
        // keep it for a year.
        cacheControl: '31536000',
        upsert: false,
      });
      if (error) throw new ProfileError(uploadErrorMessage(error));
      update.avatar_path = uploaded;
    } else if (changes.avatar.kind === 'remove') {
      update.avatar_path = null;
    }

    const { data, error } = await this.supabase
      .from('profiles')
      .update(update)
      .eq('id', userId)
      .select(PROFILE_COLUMNS)
      .maybeSingle();
    if (error || !data) {
      // Nothing points to the new file: delete it again (if that fails too, tidyAvatars removes
      // it after the next successful change).
      if (uploaded) await this.avatars().remove([uploaded]).catch(() => undefined);
      // No error but no row: RLS hid it (not logged in as this user any more).
      throw new ProfileError(error ? profileErrorMessage(error) : 'You can only edit your own profile. Try logging in again.');
    }

    const profile = data as Profile;
    if (changes.avatar.kind !== 'keep') {
      await this.tidyAvatars(userId, profile.avatar_path);
    }
    this.auth.profileChanged(profile);
    return profile;
  }

  /**
   * Deletes the pictures in my folder that are OLDER than the one I now have (all of them when I
   * have none). Older, not "all but this one": if another tab is uploading at the same moment,
   * its newer file is left alone, so the tab that saves last wins and its picture still exists.
   * This also cleans up files left over from failed attempts. Best effort: if it fails, the
   * profile is still saved correctly; the files only take up space until the next change.
   */
  private async tidyAvatars(userId: string, currentPath: string | null): Promise<void> {
    try {
      const { data, error } = await this.avatars().list(userId);
      if (error || !data) return;
      const keepFrom = currentPath ? versionOf(currentPath) : Infinity;
      const old = data
        .map((file) => `${userId}/${file.name}`)
        .filter((path) => path !== currentPath && versionOf(path) < keepFrom);
      if (old.length > 0) await this.avatars().remove(old);
    } catch (error) {
      console.error('Could not delete old profile pictures', error);
    }
  }

  private avatars() {
    return this.supabase.storage.from(AVATAR_BUCKET);
  }
}
