import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService, AuthUser } from './auth.service';
import {
  AlbumSnapshot,
  RatingsError,
  RatingsService,
  isValidScore,
  ratingsErrorMessage,
  summarize,
} from './ratings.service';
import { SupabaseService } from './supabase.service';

type Step = [method: string, args: unknown[]];
type Result = { data: unknown; error: unknown };

/**
 * A fake Supabase client. Every `from(...)` records its chain of calls
 * (select, eq, insert, ...), and awaiting it returns the next queued result.
 */
function createFakeSupabase() {
  const queries: { table: string; steps: Step[] }[] = [];
  const results: Result[] = [];
  const client = {
    from: vi.fn((table: string) => {
      const query = { table, steps: [] as Step[] };
      queries.push(query);
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'order', 'insert', 'update', 'delete', 'maybeSingle', 'single']) {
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
    /** The method names of query n, e.g. ['update', 'eq', 'eq', 'select', 'maybeSingle']. */
    methods: (n: number) => queries[n].steps.map(([method]) => method),
    /** The arguments of the first call to `method` in query n. */
    args: (n: number, method: string) => queries[n].steps.find(([m]) => m === method)?.[1],
  };
}

const MBID = 'b1392450-e666-3926-a536-22c65f834433';
const SNAPSHOT: AlbumSnapshot = {
  title: 'OK Computer',
  artist: 'Radiohead',
  year: 1997,
  releaseDate: '1997-05-21',
  type: 'Album',
  genres: ['alternative rock', 'art rock'],
};

const row = (extra: Record<string, unknown> = {}) => ({
  id: 'rating-1',
  user_id: 'user-1',
  release_group_mbid: MBID,
  score: '4.5', // Postgres numeric can arrive as a string
  review: 'Great album',
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  profiles: { username: 'andrej', avatar_path: 'user-1/1733580000000.webp' },
  ...extra,
});

describe('RatingsService', () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let user: ReturnType<typeof signal<AuthUser | null>>;
  let service: RatingsService;

  beforeEach(() => {
    fake = createFakeSupabase();
    user = signal<AuthUser | null>({ id: 'user-1', email: 'andrej@example.com' });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: fake.client } },
        { provide: AuthService, useValue: { user } },
      ],
    });
    service = TestBed.inject(RatingsService);
  });

  describe('getAlbumRatings', () => {
    it('asks for the album’s ratings with usernames and pictures (same join), newest first, and maps them', async () => {
      fake.answer({ data: [row({ like_count: [{ count: 3 }], my_like: [{ user_id: 'user-1' }] })], error: null });
      const ratings = await service.getAlbumRatings(MBID);

      expect(fake.queries[0].table).toBe('ratings');
      // The reviewer's foreign key is named: since 013 there is a second path to profiles (via review_likes).
      expect(String(fake.args(0, 'select')![0])).toContain('profiles!ratings_user_id_fkey(username, avatar_path)');
      expect(fake.queries.length).toBe(1); // no extra request per reviewer for the pictures
      expect(fake.args(0, 'eq')).toEqual(['release_group_mbid', MBID]);
      expect(fake.args(0, 'order')).toEqual(['created_at', { ascending: false }]);
      expect(ratings).toEqual([
        {
          id: 'rating-1',
          userId: 'user-1',
          username: 'andrej',
          avatarPath: 'user-1/1733580000000.webp',
          releaseGroupMbid: MBID,
          score: 4.5, // a number, not '4.5'
          review: 'Great album',
          createdAt: '2026-12-01T10:00:00Z',
          updatedAt: '2026-12-01T10:00:00Z',
          likeCount: 3,
          likedByMe: true,
        },
      ]);
    });

    it('counts likes in the same request, and asks only for MY like (filtered on the embedded rows)', async () => {
      fake.answer({ data: [row()], error: null });
      await service.getAlbumRatings(MBID);

      const select = String(fake.args(0, 'select')![0]);
      expect(select).toContain('like_count:review_likes(count)');
      expect(select).toContain('my_like:review_likes(user_id)');
      const eqs = fake.queries[0].steps.filter(([m]) => m === 'eq').map(([, a]) => a);
      expect(eqs).toContainEqual(['my_like.user_id', 'user-1']);
      expect(fake.queries.length).toBe(1); // not one request per review
    });

    it('logged out: the counts, but no "my like" part', async () => {
      user.set(null);
      fake.answer({ data: [row({ like_count: [{ count: 2 }] })], error: null });
      const [rating] = await service.getAlbumRatings(MBID);

      const select = String(fake.args(0, 'select')![0]);
      expect(select).toContain('like_count:review_likes(count)');
      expect(select).not.toContain('my_like');
      expect(fake.queries[0].steps.filter(([m]) => m === 'eq').length).toBe(1);
      expect(rating.likeCount).toBe(2);
      expect(rating.likedByMe).toBe(false);
    });

    it('a review nobody liked has 0 likes, not liked by me', async () => {
      fake.answer({ data: [row({ like_count: [{ count: 0 }], my_like: [] })], error: null });
      const [rating] = await service.getAlbumRatings(MBID);
      expect(rating.likeCount).toBe(0);
      expect(rating.likedByMe).toBe(false);
    });

    it('throws a RatingsError with a readable message', async () => {
      fake.answer({ data: null, error: { message: 'TypeError: Failed to fetch' } });
      await expect(service.getAlbumRatings(MBID)).rejects.toThrow(
        new RatingsError("Can't reach the server. Check your connection."),
      );
    });
  });

  describe('getUserRatings', () => {
    it('asks for the user’s ratings with the album snapshot, newest first, and maps them', async () => {
      fake.answer({
        data: [
          {
            id: 'r1',
            release_group_mbid: MBID,
            score: '4.5',
            review: null,
            created_at: '2026-12-01T10:00:00Z',
            album_title: 'OK Computer',
            album_artist: 'Radiohead',
            album_year: 1997,
            album_type: 'Album',
            album_genres: ['alternative rock', 'art rock'],
            like_count: [{ count: 4 }],
            my_like: [],
          },
        ],
        error: null,
      });
      const ratings = await service.getUserRatings('user-9');

      expect(fake.queries[0].table).toBe('ratings');
      expect(String(fake.args(0, 'select')![0])).toContain('album_title');
      expect(String(fake.args(0, 'select')![0])).toContain('album_genres'); // needed for the taste profile
      expect(String(fake.args(0, 'select')![0])).not.toContain('profiles'); // no username join needed
      expect(fake.args(0, 'eq')).toEqual(['user_id', 'user-9']);
      expect(fake.args(0, 'order')).toEqual(['created_at', { ascending: false }]);
      expect(ratings).toEqual([
        {
          id: 'r1',
          releaseGroupMbid: MBID,
          score: 4.5, // a number, not '4.5'
          review: null,
          createdAt: '2026-12-01T10:00:00Z',
          album: {
            title: 'OK Computer',
            artist: 'Radiohead',
            year: 1997,
            type: 'Album',
            genres: ['alternative rock', 'art rock'],
          },
          likeCount: 4,
          likedByMe: false,
        },
      ]);
      // The likes come in the same request; "my like" is filtered to the viewer (user-1), not the profile.
      expect(String(fake.args(0, 'select')![0])).toContain('like_count:review_likes(count)');
      expect(fake.queries[0].steps.filter(([m]) => m === 'eq').map(([, a]) => a)).toEqual([
        ['user_id', 'user-9'],
        ['my_like.user_id', 'user-1'],
      ]);
    });

    it('is an empty list for a user without ratings', async () => {
      fake.answer({ data: [], error: null });
      expect(await service.getUserRatings('user-9')).toEqual([]);
    });

    it('throws a RatingsError with a readable message', async () => {
      fake.answer({ data: null, error: { message: 'TypeError: Failed to fetch' } });
      await expect(service.getUserRatings('user-9')).rejects.toThrow("Can't reach the server. Check your connection.");
    });
  });

  describe('getMyRating', () => {
    it('is null when logged out, without asking the database', async () => {
      user.set(null);
      expect(await service.getMyRating(MBID)).toBeNull();
      expect(fake.client.from).not.toHaveBeenCalled();
    });

    it('looks up the logged-in user’s rating for the album', async () => {
      fake.answer({ data: row(), error: null });
      const rating = await service.getMyRating(MBID);
      expect(fake.methods(0)).toEqual(['select', 'eq', 'eq', 'maybeSingle']);
      expect(fake.queries[0].steps.filter(([m]) => m === 'eq').map(([, a]) => a)).toEqual([
        ['user_id', 'user-1'],
        ['release_group_mbid', MBID],
      ]);
      expect(rating?.score).toBe(4.5);
    });

    it('is null when the user hasn’t rated the album', async () => {
      fake.answer({ data: null, error: null });
      expect(await service.getMyRating(MBID)).toBeNull();
    });
  });

  describe('save', () => {
    it('a new rating is inserted, with the snapshot; an empty review is stored as null', async () => {
      fake.answer({ data: row({ review: null }), error: null });
      await service.save(MBID, { score: 4.5, review: '   ' }, SNAPSHOT, false);

      expect(fake.methods(0)).toEqual(['insert', 'select', 'single']);
      expect(fake.args(0, 'insert')).toEqual([
        {
          user_id: 'user-1',
          release_group_mbid: MBID,
          score: 4.5,
          review: null,
          album_title: 'OK Computer',
          album_artist: 'Radiohead',
          album_year: 1997,
          album_release_date: '1997-05-21',
          album_type: 'Album',
          album_genres: ['alternative rock', 'art rock'],
        },
      ]);
    });

    it('an existing rating is updated, without sending user_id or the album id (they can’t change)', async () => {
      fake.answer({ data: row({ score: 3 }), error: null });
      const saved = await service.save(MBID, { score: 3, review: ' Still good ' }, SNAPSHOT, true);

      expect(fake.methods(0)).toEqual(['update', 'eq', 'eq', 'select', 'maybeSingle']);
      const changes = fake.args(0, 'update')![0] as Record<string, unknown>;
      expect(changes).not.toHaveProperty('user_id');
      expect(changes).not.toHaveProperty('release_group_mbid');
      expect(changes['review']).toBe('Still good'); // trimmed
      // Saving again also fills in the release date of a rating made before 006.
      expect(changes['album_release_date']).toBe('1997-05-21');
      expect(saved.score).toBe(3);
    });

    it('two tabs: "existing" but deleted in another tab -> the update finds nothing, so it inserts', async () => {
      fake.answer({ data: null, error: null }, { data: row(), error: null });
      await service.save(MBID, { score: 4, review: '' }, SNAPSHOT, true);
      expect(fake.methods(0)[0]).toBe('update');
      expect(fake.methods(1)[0]).toBe('insert');
    });

    it('two tabs: "new" but created in another tab -> the insert hits the unique constraint, so it updates', async () => {
      fake.answer(
        { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } },
        { data: row({ score: 2 }), error: null },
      );
      const saved = await service.save(MBID, { score: 2, review: '' }, SNAPSHOT, false);
      expect(fake.methods(0)[0]).toBe('insert');
      expect(fake.methods(1)[0]).toBe('update');
      expect(saved.score).toBe(2);
    });

    it('refuses invalid input before asking the database', async () => {
      for (const score of [0, 4.3, 5.5]) {
        await expect(service.save(MBID, { score, review: '' }, SNAPSHOT, false)).rejects.toThrow(
          'Choose a score from 0.5 to 5 stars.',
        );
      }
      await expect(service.save(MBID, { score: 4, review: 'x'.repeat(5001) }, SNAPSHOT, false)).rejects.toThrow(
        'Reviews can be at most 5000 characters.',
      );
      expect(fake.client.from).not.toHaveBeenCalled();
    });

    it('needs a logged-in user', async () => {
      user.set(null);
      await expect(service.save(MBID, { score: 4, review: '' }, SNAPSHOT, false)).rejects.toThrow(
        'Log in to rate albums.',
      );
    });

    it('turns database errors into readable messages', async () => {
      fake.answer({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' } });
      await expect(service.save(MBID, { score: 4, review: '' }, SNAPSHOT, false)).rejects.toThrow(
        'You can only change your own ratings. Try logging in again.',
      );
    });
  });

  describe('delete', () => {
    it('deletes the logged-in user’s rating for the album', async () => {
      fake.answer({ data: null, error: null });
      await service.delete(MBID);
      expect(fake.methods(0)).toEqual(['delete', 'eq', 'eq']);
      expect(fake.queries[0].steps.filter(([m]) => m === 'eq').map(([, a]) => a)).toEqual([
        ['user_id', 'user-1'],
        ['release_group_mbid', MBID],
      ]);
    });

    it('throws a readable error when it fails', async () => {
      fake.answer({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } });
      await expect(service.delete(MBID)).rejects.toThrow('Your session has expired. Log in again.');
    });
  });
});

describe('summarize', () => {
  const rating = (score: number) => ({ score }) as Parameters<typeof summarize>[0][number];

  it('is null with no ratings', () => {
    expect(summarize([])).toEqual({ average: null, count: 0 });
  });

  it('averages the scores, rounded to 2 decimals', () => {
    expect(summarize([rating(4.5), rating(4), rating(3.5)])).toEqual({ average: 4, count: 3 });
    expect(summarize([rating(5), rating(4.5), rating(4.5)])).toEqual({ average: 4.67, count: 3 });
  });
});

describe('isValidScore', () => {
  it('accepts 0.5 to 5 in half steps only', () => {
    expect([0.5, 1, 2.5, 5].every(isValidScore)).toBe(true);
    expect([0, 0.25, 4.3, 5.5, -1].some(isValidScore)).toBe(false);
  });
});

describe('ratingsErrorMessage', () => {
  it('maps known errors and falls back to a generic message', () => {
    expect(ratingsErrorMessage({ code: '23514' })).toBe("That rating isn't valid.");
    expect(ratingsErrorMessage({ message: 'NetworkError when attempting to fetch resource.' })).toContain(
      "Can't reach the server",
    );
    expect(ratingsErrorMessage({ code: 'XX000' })).toBe('Something went wrong. Please try again.');
    expect(ratingsErrorMessage(null)).toBe('Something went wrong. Please try again.');
  });
});
