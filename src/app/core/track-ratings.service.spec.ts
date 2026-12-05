import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService, AuthUser } from './auth.service';
import { RatingsError } from './ratings.service';
import { TrackRatingsService, TrackRef } from './track-ratings.service';
import { SupabaseService } from './supabase.service';

type Step = [method: string, args: unknown[]];
type Result = { data: unknown; error: unknown };

/**
 * A fake Supabase client (as in ratings.service.spec.ts, plus `in`). Every `from(...)` records
 * its chain of calls, and awaiting it returns the next queued result.
 */
function createFakeSupabase() {
  const queries: { table: string; steps: Step[] }[] = [];
  const results: Result[] = [];
  const client = {
    from: vi.fn((table: string) => {
      const query = { table, steps: [] as Step[] };
      queries.push(query);
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'order', 'insert', 'update', 'delete', 'maybeSingle', 'single']) {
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

const AIRBAG: TrackRef = {
  recordingMbid: 'rec-airbag',
  releaseGroupMbid: 'rg-ok-computer',
  trackTitle: 'Airbag',
  albumTitle: 'OK Computer',
  albumArtist: 'Radiohead',
};

describe('TrackRatingsService', () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let user: ReturnType<typeof signal<AuthUser | null>>;
  let service: TrackRatingsService;

  beforeEach(() => {
    fake = createFakeSupabase();
    user = signal<AuthUser | null>({ id: 'user-1', email: 'andrej@example.com' });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: fake.client } },
        { provide: AuthService, useValue: { user } },
      ],
    });
    service = TestBed.inject(TrackRatingsService);
  });

  describe('getForRecordings', () => {
    it('asks for the whole tracklist at once: averages from track_stats and my scores', async () => {
      fake.answer(
        { data: [{ recording_mbid: 'rec-1', average_score: '3.75', rating_count: 4 }], error: null },
        { data: [{ recording_mbid: 'rec-1', score: '4.5' }], error: null },
      );
      const result = await service.getForRecordings(['rec-1', 'rec-2', 'rec-3']);

      // Two queries for three songs (and for thirty): never one per song.
      expect(fake.queries.length).toBe(2);
      expect(fake.queries[0].table).toBe('track_stats');
      expect(fake.args(0, 'in')).toEqual(['recording_mbid', ['rec-1', 'rec-2', 'rec-3']]);
      expect(fake.queries[1].table).toBe('track_ratings');
      expect(fake.args(1, 'eq')).toEqual(['user_id', 'user-1']);
      expect(fake.args(1, 'in')).toEqual(['recording_mbid', ['rec-1', 'rec-2', 'rec-3']]);

      // Numbers, not the strings Postgres numeric can arrive as.
      expect(result.stats).toEqual(new Map([['rec-1', { average: 3.75, count: 4 }]]));
      expect(result.mine).toEqual(new Map([['rec-1', 4.5]]));
    });

    it('asks for a recording that is on the release twice only once', async () => {
      await service.getForRecordings(['rec-1', 'rec-2', 'rec-1']);
      expect(fake.args(0, 'in')).toEqual(['recording_mbid', ['rec-1', 'rec-2']]);
    });

    it('when logged out, only loads the averages', async () => {
      user.set(null);
      fake.answer({ data: [], error: null });
      const result = await service.getForRecordings(['rec-1']);
      expect(fake.queries.map((q) => q.table)).toEqual(['track_stats']);
      expect(result.mine.size).toBe(0);
    });

    it('sends nothing for an empty tracklist', async () => {
      const result = await service.getForRecordings([]);
      expect(fake.queries.length).toBe(0);
      expect(result.stats.size).toBe(0);
    });

    it('throws a readable RatingsError when either query fails', async () => {
      fake.answer({ data: [], error: null }, { data: null, error: { message: 'TypeError: Failed to fetch' } });
      await expect(service.getForRecordings(['rec-1'])).rejects.toThrow(
        new RatingsError("Can't reach the server. Check your connection."),
      );
    });
  });

  describe('getUserTrackRatings', () => {
    it('asks for the user’s song ratings, newest first, and maps them', async () => {
      fake.answer({
        data: [
          {
            id: 't1',
            recording_mbid: 'rec-airbag',
            release_group_mbid: 'rg-ok-computer',
            score: '4.5',
            created_at: '2026-12-05T10:00:00Z',
            track_title: 'Airbag',
            album_title: 'OK Computer',
            album_artist: 'Radiohead',
          },
        ],
        error: null,
      });
      const ratings = await service.getUserTrackRatings('user-9');

      expect(fake.queries[0].table).toBe('track_ratings');
      expect(fake.args(0, 'eq')).toEqual(['user_id', 'user-9']);
      expect(fake.args(0, 'order')).toEqual(['created_at', { ascending: false }]);
      expect(ratings).toEqual([
        {
          id: 't1',
          recordingMbid: 'rec-airbag',
          releaseGroupMbid: 'rg-ok-computer',
          score: 4.5,
          createdAt: '2026-12-05T10:00:00Z',
          trackTitle: 'Airbag',
          albumTitle: 'OK Computer',
          albumArtist: 'Radiohead',
        },
      ]);
    });
  });

  describe('save', () => {
    it('changes an existing rating: only the score, found by user and recording', async () => {
      fake.answer({ data: { id: 't1' }, error: null });
      await service.save(AIRBAG, 4);

      expect(fake.queries.length).toBe(1);
      expect(fake.queries[0].table).toBe('track_ratings');
      expect(fake.methods(0)).toEqual(['update', 'eq', 'eq', 'select', 'maybeSingle']);
      // Only `score`: the update grant in 007 allows nothing else.
      expect(fake.args(0, 'update')).toEqual([{ score: 4 }]);
      expect(fake.queries[0].steps.filter(([m]) => m === 'eq').map(([, a]) => a)).toEqual([
        ['user_id', 'user-1'],
        ['recording_mbid', 'rec-airbag'],
      ]);
    });

    it('creates the rating with its snapshot when there is none yet', async () => {
      fake.answer({ data: null, error: null }, { data: null, error: null });
      await service.save(AIRBAG, 4.5);

      expect(fake.methods(1)).toEqual(['insert']);
      expect(fake.args(1, 'insert')).toEqual([
        {
          user_id: 'user-1',
          recording_mbid: 'rec-airbag',
          release_group_mbid: 'rg-ok-computer',
          score: 4.5,
          track_title: 'Airbag',
          album_title: 'OK Computer',
          album_artist: 'Radiohead',
        },
      ]);
    });

    it('when another tab created it meanwhile (23505), updates that one instead', async () => {
      fake.answer(
        { data: null, error: null }, // update: nothing there yet
        { data: null, error: { code: '23505', message: 'duplicate key' } }, // insert: now there is
        { data: { id: 't1' }, error: null }, // update again
      );
      await service.save(AIRBAG, 3);
      expect(fake.queries.map((_, n) => fake.methods(n)[0])).toEqual(['update', 'insert', 'update']);
    });

    it('never touches the album ratings table', async () => {
      fake.answer({ data: null, error: null }, { data: null, error: null });
      await service.save(AIRBAG, 4);
      await service.delete(AIRBAG.recordingMbid);
      expect(fake.queries.every((q) => q.table === 'track_ratings')).toBe(true);
    });

    it('refuses invalid scores and logged-out users without asking the server', async () => {
      await expect(service.save(AIRBAG, 0)).rejects.toThrow('Choose a score from 0.5 to 5 stars.');
      await expect(service.save(AIRBAG, 3.3)).rejects.toThrow('Choose a score from 0.5 to 5 stars.');
      user.set(null);
      await expect(service.save(AIRBAG, 4)).rejects.toThrow('Log in to rate songs.');
      expect(fake.queries.length).toBe(0);
    });

    it('turns an RLS refusal into a readable message', async () => {
      fake.answer({ data: null, error: { code: '42501', message: 'permission denied' } });
      await expect(service.save(AIRBAG, 4)).rejects.toThrow(
        new RatingsError('You can only change your own ratings. Try logging in again.'),
      );
    });
  });

  describe('delete', () => {
    it('deletes my rating of the song', async () => {
      await service.delete('rec-airbag');
      expect(fake.methods(0)).toEqual(['delete', 'eq', 'eq']);
      expect(fake.queries[0].steps.filter(([m]) => m === 'eq').map(([, a]) => a)).toEqual([
        ['user_id', 'user-1'],
        ['recording_mbid', 'rec-airbag'],
      ]);
    });

    it('needs a logged-in user', async () => {
      user.set(null);
      await expect(service.delete('rec-airbag')).rejects.toThrow('Log in to rate songs.');
    });
  });
});
