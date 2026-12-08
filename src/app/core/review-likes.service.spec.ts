import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService, AuthUser } from './auth.service';
import { ReviewLikesError, ReviewLikesService, reviewLikesErrorMessage } from './review-likes.service';
import { SupabaseService } from './supabase.service';

type Step = [method: string, args: unknown[]];
type Result = { data: unknown; error: unknown };

/** A fake Supabase client that records each query's chain of calls (as in ratings.service.spec.ts). */
function createFakeSupabase() {
  const queries: { table: string; steps: Step[] }[] = [];
  const results: Result[] = [];
  const client = {
    from: vi.fn((table: string) => {
      const query = { table, steps: [] as Step[] };
      queries.push(query);
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'insert', 'delete']) {
        builder[method] = (...args: unknown[]) => {
          query.steps.push([method, args]);
          return builder;
        };
      }
      builder['then'] = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(results.shift() ?? { data: null, error: null }).then(resolve, reject);
      return builder;
    }),
  };
  return {
    client,
    queries,
    answer: (...next: Result[]) => results.push(...next),
    methods: (n: number) => queries[n].steps.map(([method]) => method),
    args: (n: number, method: string) => queries[n].steps.find(([m]) => m === method)?.[1],
  };
}

describe('ReviewLikesService', () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let user: ReturnType<typeof signal<AuthUser | null>>;
  let service: ReviewLikesService;

  beforeEach(() => {
    fake = createFakeSupabase();
    user = signal<AuthUser | null>({ id: 'user-1', email: 'andrej@example.com' });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: fake.client } },
        { provide: AuthService, useValue: { user } },
      ],
    });
    service = TestBed.inject(ReviewLikesService);
  });

  describe('like', () => {
    it('inserts one row in my name, with only user and rating (created_at comes from the database)', async () => {
      await service.like('rating-7');
      expect(fake.queries[0].table).toBe('review_likes');
      expect(fake.methods(0)).toEqual(['insert']);
      expect(fake.args(0, 'insert')).toEqual([{ user_id: 'user-1', rating_id: 'rating-7' }]);
    });

    it('already liked (23505, e.g. in another tab) is not an error', async () => {
      fake.answer({ data: null, error: { code: '23505', message: 'duplicate key value' } });
      await expect(service.like('rating-7')).resolves.toBeUndefined();
    });

    it('the database refusing my own review becomes a readable error', async () => {
      fake.answer({ data: null, error: { code: 'CR403', message: "You can't like your own review." } });
      await expect(service.like('rating-7')).rejects.toThrow(new ReviewLikesError("You can't like your own review."));
    });

    it('needs a logged-in user, without asking the database', async () => {
      user.set(null);
      await expect(service.like('rating-7')).rejects.toThrow('Log in to like reviews.');
      expect(fake.client.from).not.toHaveBeenCalled();
    });
  });

  describe('unlike', () => {
    it('deletes only my like on that review', async () => {
      await service.unlike('rating-7');
      expect(fake.methods(0)).toEqual(['delete', 'eq', 'eq']);
      expect(fake.queries[0].steps.filter(([m]) => m === 'eq').map(([, a]) => a)).toEqual([
        ['user_id', 'user-1'],
        ['rating_id', 'rating-7'],
      ]);
    });

    it('throws a readable error when it fails', async () => {
      fake.answer({ data: null, error: { message: 'TypeError: Failed to fetch' } });
      await expect(service.unlike('rating-7')).rejects.toThrow("Can't reach the server. Check your connection.");
    });

    it('needs a logged-in user', async () => {
      user.set(null);
      await expect(service.unlike('rating-7')).rejects.toThrow('Log in to like reviews.');
    });
  });
});

describe('reviewLikesErrorMessage', () => {
  it('maps the trigger’s own codes, a deleted review, and falls back to a generic message', () => {
    expect(reviewLikesErrorMessage({ code: 'CR403' })).toBe("You can't like your own review.");
    expect(reviewLikesErrorMessage({ code: 'CR422' })).toBe('Only reviews with text can be liked.');
    expect(reviewLikesErrorMessage({ code: 'CR404' })).toBe('That review no longer exists.');
    expect(reviewLikesErrorMessage({ code: '23503' })).toBe('That review no longer exists.');
    expect(reviewLikesErrorMessage({ code: 'PGRST301' })).toBe('Your session has expired. Log in again.');
    expect(reviewLikesErrorMessage({ code: 'XX000' })).toBe('Something went wrong. Please try again.');
    expect(reviewLikesErrorMessage(null)).toBe('Something went wrong. Please try again.');
  });
});
