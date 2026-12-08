import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService, AuthUser, Profile, viewerId } from './auth.service';
import { SupabaseService } from './supabase.service';

type Listener = (event: string, session: { user: { id: string; email?: string } } | null) => void;

/**
 * A fake Supabase client with just what AuthService uses:
 * - auth: onAuthStateChange, signUp, signInWithPassword, signOut
 * - from('profiles').select(...).eq(column, value).maybeSingle(), answered from `profiles`
 */
function createFakeSupabase() {
  let listener: Listener | null = null;
  const profiles: Profile[] = [];
  /** Lets a test hold back profile loads (to test what happens while one is in progress). */
  let profileDelay: Promise<void> = Promise.resolve();

  const client = {
    auth: {
      onAuthStateChange: vi.fn((cb: Listener) => {
        listener = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signUp: vi.fn(),
      signInWithPassword: vi.fn(),
      signOut: vi.fn(async () => ({ error: null })),
    },
    from: vi.fn((_table: string) => {
      let filter: [keyof Profile, string] | null = null;
      const query = {
        select: () => query,
        eq: (column: keyof Profile, value: string) => ((filter = [column, value]), query),
        maybeSingle: async () => {
          await profileDelay;
          const row = profiles.find((p) => filter && p[filter[0]] === filter[1]) ?? null;
          return { data: row, error: null };
        },
      };
      return query;
    }),
  };

  return {
    client,
    profiles,
    /** Simulates Supabase announcing a session change. */
    emit: (event: string, user: { id: string; email?: string } | null) => listener!(event, user ? { user } : null),
    holdProfiles: () => {
      let release!: () => void;
      profileDelay = new Promise((resolve) => (release = resolve));
      return () => release();
    },
  };
}

const ANDREJ = { id: 'user-1', email: 'andrej@example.com' };
const ANDREJ_PROFILE: Profile = { id: 'user-1', username: 'andrej', created_at: '2026-12-01', bio: null, avatar_path: null };

describe('AuthService', () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let auth: AuthService;

  beforeEach(() => {
    fake = createFakeSupabase();
    fake.profiles.push(ANDREJ_PROFILE);
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: fake.client } }],
    });
    auth = TestBed.inject(AuthService);
  });

  describe('restoring the session', () => {
    it('is loading until Supabase reports the saved session', () => {
      expect(auth.loading()).toBe(true);
      expect(auth.user()).toBeNull();
    });

    it('with no saved session: logged out, done loading, ready resolves', async () => {
      fake.emit('INITIAL_SESSION', null);
      await auth.ready;
      expect(auth.loading()).toBe(false);
      expect(auth.isLoggedIn()).toBe(false);
    });

    it('with a saved session (page refresh): logged in, with the profile loaded', async () => {
      fake.emit('INITIAL_SESSION', ANDREJ);
      await auth.ready;
      expect(auth.user()).toEqual({ id: 'user-1', email: 'andrej@example.com' });
      expect(auth.profile()).toEqual(ANDREJ_PROFILE);
      expect(auth.loading()).toBe(false);
    });

    it('a token refresh for the same user does not reload the profile', async () => {
      fake.emit('INITIAL_SESSION', ANDREJ);
      await auth.ready;
      const queriesBefore = fake.client.from.mock.calls.length;

      fake.emit('TOKEN_REFRESHED', ANDREJ);
      await vi.waitFor(() => expect(auth.loading()).toBe(false));
      expect(fake.client.from.mock.calls.length).toBe(queriesBefore);
    });
  });

  describe('log in', () => {
    beforeEach(async () => {
      fake.emit('INITIAL_SESSION', null);
      await auth.ready;
    });

    it('sets the user right away (before the auth event), then loads the profile', async () => {
      fake.client.auth.signInWithPassword.mockResolvedValue({ data: { user: ANDREJ }, error: null });

      const result = await auth.signIn(' andrej@example.com ', 'secret123');
      expect(result).toEqual({ ok: true });
      expect(fake.client.auth.signInWithPassword).toHaveBeenCalledWith({
        email: 'andrej@example.com',
        password: 'secret123',
      });
      expect(auth.isLoggedIn()).toBe(true); // already, so a redirect to /for-you passes the guard

      fake.emit('SIGNED_IN', ANDREJ);
      await vi.waitFor(() => expect(auth.profile()).toEqual(ANDREJ_PROFILE));
    });

    it('wrong password: a clear message, still logged out', async () => {
      fake.client.auth.signInWithPassword.mockResolvedValue({
        data: { user: null },
        error: { code: 'invalid_credentials', status: 400, name: 'AuthApiError' },
      });
      expect(await auth.signIn('andrej@example.com', 'wrong')).toEqual({
        ok: false,
        error: 'Wrong email or password.',
      });
      expect(auth.isLoggedIn()).toBe(false);
    });

    it('no connection: says so', async () => {
      fake.client.auth.signInWithPassword.mockResolvedValue({
        data: { user: null },
        error: { name: 'AuthRetryableFetchError', status: 0 },
      });
      expect(await auth.signIn('andrej@example.com', 'x')).toEqual({
        ok: false,
        error: "Can't reach the server. Check your connection.",
      });
    });
  });

  describe('sign up', () => {
    beforeEach(async () => {
      fake.emit('INITIAL_SESSION', null);
      await auth.ready;
    });

    it('sends the username (lowercased) as metadata for the database trigger', async () => {
      fake.client.auth.signUp.mockResolvedValue({ data: { user: { id: 'user-2' } }, error: null });

      expect(await auth.signUp('new@example.com', 'secret123', ' New_User ')).toEqual({ ok: true });
      expect(fake.client.auth.signUp).toHaveBeenCalledWith({
        email: 'new@example.com',
        password: 'secret123',
        options: { data: { username: 'new_user' } },
      });
      expect(auth.isLoggedIn()).toBe(true); // email confirmation is off: logged in straight away
    });

    it('a taken username is refused before calling Supabase sign-up', async () => {
      expect(await auth.signUp('other@example.com', 'secret123', 'Andrej')).toEqual({
        ok: false,
        error: 'That username is already taken.',
      });
      expect(fake.client.auth.signUp).not.toHaveBeenCalled();
    });

    it('an invalid username is refused without any request', async () => {
      expect(await auth.signUp('x@example.com', 'secret123', 'no spaces!')).toMatchObject({ ok: false });
      expect(fake.client.from).not.toHaveBeenCalled();
      expect(fake.client.auth.signUp).not.toHaveBeenCalled();
    });

    it('email already registered: a clear message', async () => {
      fake.client.auth.signUp.mockResolvedValue({
        data: { user: null },
        error: { code: 'user_already_exists', status: 422 },
      });
      expect(await auth.signUp('andrej@example.com', 'secret123', 'someone')).toEqual({
        ok: false,
        error: 'An account with this email already exists. Log in instead.',
      });
    });

    it('database trigger failed (username taken in the meantime): says so', async () => {
      fake.client.auth.signUp.mockResolvedValue({
        data: { user: null },
        error: { code: 'unexpected_failure', status: 500 },
      });
      const result = await auth.signUp('x@example.com', 'secret123', 'someone');
      expect(result).toMatchObject({ ok: false });
      expect((result as { error: string }).error).toContain('username may have just been taken');
    });
  });

  describe('log out', () => {
    it('clears the user and profile when Supabase reports SIGNED_OUT', async () => {
      fake.emit('INITIAL_SESSION', ANDREJ);
      await auth.ready;

      expect(await auth.signOut()).toEqual({ ok: true });
      fake.emit('SIGNED_OUT', null);
      await vi.waitFor(() => expect(auth.isLoggedIn()).toBe(false));
      expect(auth.profile()).toBeNull();
    });

    it('a slow profile load does not bring the profile back after logging out', async () => {
      const release = fake.holdProfiles();
      fake.emit('INITIAL_SESSION', ANDREJ); // profile load starts, and waits
      await vi.waitFor(() => expect(fake.client.from).toHaveBeenCalled());

      fake.emit('SIGNED_OUT', null);
      await vi.waitFor(() => expect(auth.isLoggedIn()).toBe(false));

      release(); // the old profile load finishes now
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(auth.profile()).toBeNull();
      expect(auth.isLoggedIn()).toBe(false);
    });
  });
});

describe('viewerId', () => {
  const viewer = (user: AuthUser | null, loading: boolean) => viewerId({ user: signal(user), loading: signal(loading) });

  it('is undefined while the saved session is being checked (not known yet)', () => {
    expect(viewer(null, true)).toBeUndefined();
  });

  it('is null when logged out', () => {
    expect(viewer(null, false)).toBeNull();
  });

  it("is the user's id when logged in, also while their profile loads", () => {
    const user = { id: 'u-1', email: null };
    expect(viewer(user, false)).toBe('u-1');
    expect(viewer(user, true)).toBe('u-1');
  });
});
