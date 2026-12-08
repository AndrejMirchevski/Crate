import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { authErrorMessage } from './auth.errors';
import { SupabaseService } from './supabase.service';

/** The logged-in user, as the app sees it (not Supabase's own User type). */
export interface AuthUser {
  id: string;
  email: string | null;
}

/** A row of the public.profiles table. */
export interface Profile {
  id: string;
  username: string;
  created_at: string;
  /** Optional text about the user, up to MAX_BIO_LENGTH (010_profile_personalization.sql). */
  bio: string | null;
  /** The picture's path in the "avatars" Storage bucket, or null (010_profile_personalization.sql). */
  avatar_path: string | null;
}

/** The columns of a Profile, for every query that loads one. */
export const PROFILE_COLUMNS = 'id, username, created_at, bio, avatar_path';

/** Result of sign up / log in / log out: ok, or a message to show the user. */
export type AuthResult = { ok: true } | { ok: false; error: string };

/** Same rule as the database check constraint in supabase/migrations/001_profiles.sql. */
export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

const OK: AuthResult = { ok: true };
const fail = (error: string): AuthResult => ({ ok: false, error });

/** What Supabase gives us about a user; we only need these two fields. */
interface SupabaseUserLike {
  id: string;
  email?: string;
}

/**
 * Who is looking at the page, for data that depends on it (e.g. "did I like this review"):
 * the user's id, null when logged out, or undefined while the saved session is still being
 * checked (on a page load), so a page doesn't load once as "logged out" and again a moment later.
 * After a log in, the user is set before `loading` turns on again, so it doesn't go back to undefined.
 */
export function viewerId(auth: Pick<AuthService, 'user' | 'loading'>): string | null | undefined {
  const user = auth.user();
  if (user) return user.id;
  return auth.loading() ? undefined : null;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SupabaseService).client;

  private readonly _user = signal<AuthUser | null>(null);
  private readonly _profile = signal<Profile | null>(null);
  private readonly _loading = signal(true);

  /** The logged-in user, or null. */
  readonly user = this._user.asReadonly();
  /** Their profile (username), or null while it loads or when logged out. */
  readonly profile = this._profile.asReadonly();
  /** True until the saved session has been checked, and while a profile is loading. */
  readonly loading = this._loading.asReadonly();
  readonly isLoggedIn = computed(() => this._user() !== null);

  /** Resolves once the session saved in the browser (if any) has been checked. Used by the route guard. */
  readonly ready: Promise<void>;
  private resolveReady!: () => void;

  /** Counts session changes, so a slow profile load can't overwrite a newer state. */
  private sessionVersion = 0;

  constructor() {
    this.ready = new Promise((resolve) => (this.resolveReady = resolve));

    // Called right away with the session saved in localStorage ("INITIAL_SESSION"), which is
    // how a page refresh keeps you logged in, and then on every log in, log out and token refresh.
    const { data } = this.supabase.auth.onAuthStateChange((_event, session) => {
      // Supabase warns not to call other Supabase methods inside this callback (it can deadlock),
      // so the work (loading the profile) is started just after it, with setTimeout.
      setTimeout(() => void this.applySession(session?.user ?? null), 0);
    });
    inject(DestroyRef).onDestroy(() => data.subscription.unsubscribe());
  }

  async signUp(email: string, password: string, username: string): Promise<AuthResult> {
    const name = username.trim().toLowerCase();
    if (!USERNAME_PATTERN.test(name)) {
      return fail('Usernames are 3–20 characters: lowercase letters, numbers and _.');
    }
    // Check first, because if the database trigger fails, Supabase only says "Database error".
    if (await this.isUsernameTaken(name)) {
      return fail('That username is already taken.');
    }
    const { data, error } = await this.supabase.auth.signUp({
      email: email.trim(),
      password,
      // Stored as the user's metadata; the database trigger copies it into profiles.username.
      options: { data: { username: name } },
    });
    if (error) {
      return fail(authErrorMessage(error, 'signup'));
    }
    // Email confirmation is off in this project, so sign-up logs the user in straight away.
    this.setUser(data.user);
    return OK;
  }

  async signIn(email: string, password: string): Promise<AuthResult> {
    const { data, error } = await this.supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      return fail(authErrorMessage(error, 'login'));
    }
    this.setUser(data.user);
    return OK;
  }

  async signOut(): Promise<AuthResult> {
    const { error } = await this.supabase.auth.signOut();
    // On success, the SIGNED_OUT event clears user and profile.
    return error ? fail(authErrorMessage(error, 'login')) : OK;
  }

  /**
   * Called after the logged-in user edits their profile (ProfilesService.updateMyProfile), so the
   * nav shows the new picture at once instead of after the next page load.
   * Ignored if it isn't the logged-in user's profile (e.g. logged out meanwhile).
   */
  profileChanged(profile: Profile): void {
    if (profile.id === this._user()?.id) {
      this._profile.set(profile);
    }
  }

  private async isUsernameTaken(username: string): Promise<boolean> {
    const { data, error } = await this.supabase.from('profiles').select('id').eq('username', username).maybeSingle();
    // If the check itself fails, let sign-up try; the database will refuse a duplicate anyway.
    return !error && data !== null;
  }

  /**
   * Sets the user right after a successful log in / sign up, without waiting for the
   * auth event. Otherwise a redirect straight after logging in (e.g. to /for-you) could
   * reach the route guard before the event has arrived, and be sent back to /login.
   * The event then loads the profile.
   */
  private setUser(user: SupabaseUserLike | null): void {
    if (user && user.id !== this._user()?.id) {
      this._user.set({ id: user.id, email: user.email ?? null });
      this._profile.set(null);
    }
  }

  private async applySession(user: SupabaseUserLike | null): Promise<void> {
    const version = ++this.sessionVersion;

    if (!user) {
      this._user.set(null);
      this._profile.set(null);
      this.finishLoading();
      return;
    }
    // Same user and profile already loaded (e.g. a token refresh): nothing to do.
    if (user.id === this._user()?.id && this._profile()?.id === user.id) {
      this.finishLoading();
      return;
    }

    this.setUser(user);
    this._loading.set(true);
    const profile = await this.fetchProfile(user.id);
    // Something newer happened while we waited (e.g. logged out): don't overwrite it.
    if (version !== this.sessionVersion) {
      return;
    }
    this._profile.set(profile);
    this.finishLoading();
  }

  private async fetchProfile(userId: string): Promise<Profile | null> {
    const { data, error } = await this.supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle();
    if (error) {
      console.error('Could not load profile', error);
      return null;
    }
    return data as Profile | null;
  }

  private finishLoading(): void {
    this._loading.set(false);
    this.resolveReady(); // only the first call matters
  }
}
