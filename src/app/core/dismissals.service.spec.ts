import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService, AuthUser } from './auth.service';
import { DismissalsService } from './dismissals.service';
import { SupabaseService } from './supabase.service';

describe('DismissalsService', () => {
  let steps: [string, unknown[]][];
  let answer: { data: unknown; error: unknown };
  let from: ReturnType<typeof vi.fn>;
  let user: ReturnType<typeof signal<AuthUser | null>>;
  let service: DismissalsService;

  beforeEach(() => {
    steps = [];
    answer = { data: null, error: null };
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'insert']) {
      builder[method] = (...args: unknown[]) => (steps.push([method, args]), builder);
    }
    builder['then'] = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(answer).then(resolve, reject);
    from = vi.fn(() => builder);
    user = signal<AuthUser | null>({ id: 'me', email: 'me@example.com' });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: { from } } },
        { provide: AuthService, useValue: { user } },
      ],
    });
    service = TestBed.inject(DismissalsService);
  });

  it('getMine: my dismissed album ids as a set', async () => {
    answer = { data: [{ release_group_mbid: 'a' }, { release_group_mbid: 'b' }], error: null };
    expect(await service.getMine()).toEqual(new Set(['a', 'b']));
    expect(from).toHaveBeenCalledWith('dismissals');
    expect(steps).toContainEqual(['eq', ['user_id', 'me']]);
  });

  it('getMine: empty when logged out, without asking', async () => {
    user.set(null);
    expect(await service.getMine()).toEqual(new Set());
    expect(from).not.toHaveBeenCalled();
  });

  it('dismiss: inserts my user id and the album', async () => {
    await service.dismiss('album-1');
    expect(steps).toEqual([['insert', [{ user_id: 'me', release_group_mbid: 'album-1' }]]]);
  });

  it('dismiss: an album already dismissed (e.g. in another tab) is not an error', async () => {
    answer = { data: null, error: { code: '23505', message: 'duplicate key' } };
    await expect(service.dismiss('album-1')).resolves.toBeUndefined();
  });

  it('dismiss: other errors become readable messages', async () => {
    answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
    await expect(service.dismiss('album-1')).rejects.toThrow("Can't reach the server. Check your connection.");
  });

  it('dismiss: needs a logged-in user', async () => {
    user.set(null);
    await expect(service.dismiss('album-1')).rejects.toThrow('Log in to hide recommendations.');
  });
});
