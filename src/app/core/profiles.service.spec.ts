import { TestBed } from '@angular/core/testing';
import { ProfilesService } from './profiles.service';
import { SupabaseService } from './supabase.service';

describe('ProfilesService', () => {
  let steps: [string, unknown[]][];
  let answer: { data: unknown; error: unknown };
  let from: ReturnType<typeof vi.fn>;
  let service: ProfilesService;

  beforeEach(() => {
    steps = [];
    answer = { data: null, error: null };
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'maybeSingle']) {
      builder[method] = (...args: unknown[]) => (steps.push([method, args]), builder);
    }
    builder['then'] = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(answer).then(resolve, reject);
    from = vi.fn(() => builder);
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { client: { from } } }] });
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
});
