import { TestBed } from '@angular/core/testing';
import { ProfilesService } from './profiles.service';
import { SupabaseService } from './supabase.service';

describe('ProfilesService', () => {
  let steps: [string, unknown[]][];
  let answer: { data: unknown; error: unknown };
  let from: ReturnType<typeof vi.fn>;
  let rpc: ReturnType<typeof vi.fn>;
  let service: ProfilesService;

  beforeEach(() => {
    steps = [];
    answer = { data: null, error: null };
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'maybeSingle', 'abortSignal']) {
      builder[method] = (...args: unknown[]) => (steps.push([method, args]), builder);
    }
    builder['then'] = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(answer).then(resolve, reject);
    from = vi.fn(() => builder);
    rpc = vi.fn(() => builder);
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { client: { from, rpc } } }] });
    service = TestBed.inject(ProfilesService);
  });

  it('finds a profile by username', async () => {
    const profile = { id: 'u1', username: 'andrej', created_at: '2026-12-01T10:00:00Z' };
    answer = { data: profile, error: null };

    expect(await service.getByUsername('andrej')).toEqual(profile);
    expect(from).toHaveBeenCalledWith('profiles');
    expect(steps.find(([m]) => m === 'eq')![1]).toEqual(['username', 'andrej']);
  });

  it('is case-insensitive: usernames are stored in lowercase', async () => {
    await service.getByUsername('Andrej');
    expect(steps.find(([m]) => m === 'eq')![1]).toEqual(['username', 'andrej']);
  });

  it('is null for a username that does not exist', async () => {
    expect(await service.getByUsername('nobody')).toBeNull();
  });

  it('is null without asking the database when the name can never exist', async () => {
    for (const name of ['ab', 'has space', 'x'.repeat(21), '../etc', 'a%b', '']) {
      expect(await service.getByUsername(name)).toBeNull();
    }
    expect(from).not.toHaveBeenCalled();
  });

  it('throws a readable error when the lookup fails', async () => {
    answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
    await expect(service.getByUsername('andrej')).rejects.toThrow("Can't reach the server. Check your connection.");
  });

  describe('searchUsers', () => {
    it('is one call to search_profiles, and maps the rows (rating counts as numbers)', async () => {
      answer = {
        data: [
          { username: 'andrej', created_at: '2026-12-01T10:00:00Z', rating_count: 12 },
          { username: 'sandra', created_at: '2026-12-02T10:00:00Z', rating_count: '3' }, // bigint as text
        ],
        error: null,
      };

      expect(await service.searchUsers('andr')).toEqual([
        { username: 'andrej', createdAt: '2026-12-01T10:00:00Z', ratingCount: 12 },
        { username: 'sandra', createdAt: '2026-12-02T10:00:00Z', ratingCount: 3 },
      ]);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith('search_profiles', { search: 'andr' });
      expect(from).not.toHaveBeenCalled(); // no extra query per user
    });

    it('lowercases and trims the query, and ignores a leading @', async () => {
      await service.searchUsers('  @AnDr ');
      expect(rpc).toHaveBeenCalledWith('search_profiles', { search: 'andr' });
    });

    it('sends _ as it is: the database function escapes it, so it only matches an underscore', async () => {
      await service.searchUsers('a_b');
      expect(rpc).toHaveBeenCalledWith('search_profiles', { search: 'a_b' });
    });

    it('answers [] without asking when the query has characters no username can contain', async () => {
      for (const query of ['a%', '%', 'has space', 'dj!', 'ä', '', '   ', '@']) {
        expect(await service.searchUsers(query)).toEqual([]);
      }
      expect(rpc).not.toHaveBeenCalled();
    });

    it('passes the abort signal on, so a newer search can cancel this request', async () => {
      const controller = new AbortController();
      await service.searchUsers('andr', controller.signal);
      expect(steps.find(([m]) => m === 'abortSignal')![1]).toEqual([controller.signal]);
    });

    it('is [] when nobody matches', async () => {
      answer = { data: [], error: null };
      expect(await service.searchUsers('zzz')).toEqual([]);
    });

    it('throws a readable error when the search fails', async () => {
      answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
      await expect(service.searchUsers('andr')).rejects.toThrow("Can't reach the server. Check your connection.");
    });
  });
});
