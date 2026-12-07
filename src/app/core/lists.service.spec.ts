import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService, AuthUser } from './auth.service';
import { ListAlbum, ListsError, ListsService, MAX_NOTE_LENGTH, listsErrorMessage } from './lists.service';
import { SupabaseService } from './supabase.service';

type Step = [method: string, args: unknown[]];
type Result = { data: unknown; error: unknown };

/**
 * A fake Supabase client (as in track-ratings.service.spec.ts, plus `rpc`). Every `from(...)`
 * and `rpc(...)` records its calls, and awaiting it returns the next queued result.
 */
function createFakeSupabase() {
  const queries: { table: string; steps: Step[] }[] = [];
  const results: Result[] = [];
  const next = () => Promise.resolve(results.shift() ?? { data: null, error: null });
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
        next().then(resolve, reject);
      return builder;
    }),
    rpc: vi.fn((name: string, params: unknown) => {
      queries.push({ table: `rpc:${name}`, steps: [['rpc', [params]]] });
      return next();
    }),
  };
  return {
    client,
    queries,
    answer: (...more: Result[]) => results.push(...more),
    methods: (n: number) => queries[n].steps.map(([method]) => method),
    args: (n: number, method: string) => queries[n].steps.find(([m]) => m === method)?.[1],
    allArgs: (n: number, method: string) => queries[n].steps.filter(([m]) => m === method).map(([, a]) => a),
  };
}

const LIST_ID = '0f8e7b4c-1d2a-4e5f-9a6b-7c8d9e0f1a2b';

const OK_COMPUTER: ListAlbum = {
  releaseGroupMbid: 'rg-ok-computer',
  title: 'OK Computer',
  artist: 'Radiohead',
  year: 1997,
};

const itemRow = (mbid: string, position: number, extra: object = {}) => ({
  release_group_mbid: mbid,
  position,
  note: null,
  album_title: `Album ${mbid}`,
  album_artist: 'Radiohead',
  album_year: 1997,
  ...extra,
});

describe('ListsService', () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let user: ReturnType<typeof signal<AuthUser | null>>;
  let service: ListsService;

  beforeEach(() => {
    fake = createFakeSupabase();
    user = signal<AuthUser | null>({ id: 'user-1', email: 'andrej@example.com' });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: fake.client } },
        { provide: AuthService, useValue: { user } },
      ],
    });
    service = TestBed.inject(ListsService);
  });

  describe('getList', () => {
    it('loads the list with its owner and items in one query, items sorted by position', async () => {
      fake.answer({
        data: {
          id: LIST_ID,
          user_id: 'user-1',
          title: 'Best of 1997',
          description: 'My favourites',
          created_at: '2026-12-01T10:00:00Z',
          updated_at: '2026-12-02T10:00:00Z',
          profiles: { username: 'andrej', avatar_path: null },
          // Positions with a gap (after a removal), and not in order.
          list_items: [itemRow('b', 5, { note: 'Great' }), itemRow('a', 1), itemRow('c', 7)],
        },
        error: null,
      });
      const list = await service.getList(LIST_ID);

      expect(fake.queries.length).toBe(1);
      expect(fake.queries[0].table).toBe('lists');
      expect(fake.args(0, 'eq')).toEqual(['id', LIST_ID]);
      const columns = fake.args(0, 'select')![0] as string;
      expect(columns).toContain('profiles(username, avatar_path)');
      expect(columns).toContain('list_items(');

      expect(list).toEqual({
        id: LIST_ID,
        userId: 'user-1',
        username: 'andrej',
        avatarPath: null,
        title: 'Best of 1997',
        description: 'My favourites',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-02T10:00:00Z',
        items: [
          { releaseGroupMbid: 'a', title: 'Album a', artist: 'Radiohead', year: 1997, position: 1, note: null },
          { releaseGroupMbid: 'b', title: 'Album b', artist: 'Radiohead', year: 1997, position: 5, note: 'Great' },
          { releaseGroupMbid: 'c', title: 'Album c', artist: 'Radiohead', year: 1997, position: 7, note: null },
        ],
      });
    });

    it('returns null when there is no such list', async () => {
      fake.answer({ data: null, error: null });
      expect(await service.getList(LIST_ID)).toBeNull();
    });

    it('returns null without asking when the id is not a UUID (it could never exist)', async () => {
      expect(await service.getList('not-a-uuid')).toBeNull();
      expect(fake.queries.length).toBe(0);
    });

    it('throws a readable ListsError when the query fails', async () => {
      fake.answer({ data: null, error: { message: 'TypeError: Failed to fetch' } });
      await expect(service.getList(LIST_ID)).rejects.toThrow(new ListsError("Can't reach the server. Check your connection."));
    });
  });

  describe('getUserLists', () => {
    it('loads the user’s lists newest first, with item count and first album', async () => {
      fake.answer({
        data: [
          {
            id: 'l1',
            title: 'Rainy days',
            description: null,
            created_at: '2026-12-05T10:00:00Z',
            list_items: [
              { release_group_mbid: 'second', album_title: 'Second', position: 2 },
              { release_group_mbid: 'first', album_title: 'First', position: 1 },
            ],
          },
          { id: 'l2', title: 'Empty', description: 'Soon', created_at: '2026-12-01T10:00:00Z', list_items: [] },
        ],
        error: null,
      });
      const lists = await service.getUserLists('user-9');

      expect(fake.queries[0].table).toBe('lists');
      expect(fake.args(0, 'eq')).toEqual(['user_id', 'user-9']);
      expect(fake.args(0, 'order')).toEqual(['created_at', { ascending: false }]);
      expect(lists).toEqual([
        {
          id: 'l1',
          title: 'Rainy days',
          description: null,
          createdAt: '2026-12-05T10:00:00Z',
          itemCount: 2,
          firstAlbum: { releaseGroupMbid: 'first', title: 'First' },
        },
        { id: 'l2', title: 'Empty', description: 'Soon', createdAt: '2026-12-01T10:00:00Z', itemCount: 0, firstAlbum: null },
      ]);
    });
  });

  describe('getMyListsForAlbum', () => {
    it('loads my lists in one query, filtering only the embedded items by the album', async () => {
      fake.answer({
        data: [
          { id: 'l1', title: 'Has it', list_items: [{ release_group_mbid: 'rg-ok-computer' }] },
          { id: 'l2', title: 'Does not', list_items: [] },
        ],
        error: null,
      });
      const lists = await service.getMyListsForAlbum('rg-ok-computer');

      expect(fake.allArgs(0, 'eq')).toEqual([
        ['user_id', 'user-1'],
        ['list_items.release_group_mbid', 'rg-ok-computer'],
      ]);
      expect(lists).toEqual([
        { id: 'l1', title: 'Has it', containsAlbum: true },
        { id: 'l2', title: 'Does not', containsAlbum: false },
      ]);
    });

    it('asks nothing when logged out', async () => {
      user.set(null);
      expect(await service.getMyListsForAlbum('rg-ok-computer')).toEqual([]);
      expect(fake.queries.length).toBe(0);
    });
  });

  describe('createList', () => {
    it('inserts a trimmed title, stores an empty description as null, and returns the new list', async () => {
      fake.answer({
        data: { id: 'new-list', title: 'Best of 1997', description: null, created_at: '2026-12-07T10:00:00Z' },
        error: null,
      });
      const list = await service.createList({ title: '  Best of 1997 ', description: '   ' });

      expect(fake.args(0, 'insert')).toEqual([{ user_id: 'user-1', title: 'Best of 1997', description: null }]);
      expect(list).toEqual({
        id: 'new-list',
        title: 'Best of 1997',
        description: null,
        createdAt: '2026-12-07T10:00:00Z',
        itemCount: 0,
        firstAlbum: null,
      });
    });

    it('refuses an empty or too long title, or a too long description, without asking', async () => {
      await expect(service.createList({ title: '   ', description: '' })).rejects.toThrow('Give the list a title.');
      await expect(service.createList({ title: 'x'.repeat(101), description: '' })).rejects.toThrow(
        'Titles can be at most 100 characters.',
      );
      await expect(service.createList({ title: 'Ok', description: 'x'.repeat(1001) })).rejects.toThrow(
        'Descriptions can be at most 1000 characters.',
      );
      expect(fake.queries.length).toBe(0);
    });

    it('needs a logged-in user', async () => {
      user.set(null);
      await expect(service.createList({ title: 'A', description: '' })).rejects.toThrow('Log in to make lists.');
      expect(fake.queries.length).toBe(0);
    });
  });

  describe('updateList', () => {
    it('updates title and description of that list and returns what was saved', async () => {
      fake.answer({ data: { title: 'New', description: 'Text', updated_at: '2026-12-07T11:00:00Z' }, error: null });
      const saved = await service.updateList(LIST_ID, { title: ' New ', description: ' Text ' });

      expect(fake.args(0, 'update')).toEqual([{ title: 'New', description: 'Text' }]);
      expect(fake.args(0, 'eq')).toEqual(['id', LIST_ID]);
      expect(saved).toEqual({ title: 'New', description: 'Text', updatedAt: '2026-12-07T11:00:00Z' });
    });

    it('says so when nothing was updated (RLS hides lists that are not mine)', async () => {
      fake.answer({ data: null, error: null });
      await expect(service.updateList(LIST_ID, { title: 'New', description: '' })).rejects.toThrow(
        "This list doesn't exist any more, or it isn't yours.",
      );
    });
  });

  describe('deleteList', () => {
    it('deletes that list in one request (its items go with it: on delete cascade)', async () => {
      fake.answer({ data: { id: LIST_ID }, error: null });
      await service.deleteList(LIST_ID);
      expect(fake.queries.length).toBe(1);
      expect(fake.queries[0].table).toBe('lists');
      expect(fake.methods(0)).toContain('delete');
      expect(fake.args(0, 'eq')).toEqual(['id', LIST_ID]);
    });

    it('says so when nothing was deleted (RLS hides lists that are not mine)', async () => {
      fake.answer({ data: null, error: null });
      await expect(service.deleteList(LIST_ID)).rejects.toThrow("This list doesn't exist any more, or it isn't yours.");
    });

    it('needs a logged-in user', async () => {
      user.set(null);
      await expect(service.deleteList(LIST_ID)).rejects.toThrow('Log in to make lists.');
      expect(fake.queries.length).toBe(0);
    });
  });

  describe('addAlbum', () => {
    it('inserts the album snapshot, without a position (the database picks it)', async () => {
      fake.answer({ data: null, error: null });
      expect(await service.addAlbum(LIST_ID, OK_COMPUTER)).toBe('added');

      expect(fake.queries[0].table).toBe('list_items');
      const row = fake.args(0, 'insert')![0] as Record<string, unknown>;
      expect(row).toEqual({
        list_id: LIST_ID,
        release_group_mbid: 'rg-ok-computer',
        album_title: 'OK Computer',
        album_artist: 'Radiohead',
        album_year: 1997,
      });
      expect('position' in row).toBe(false);
    });

    it('treats "already in the list" (23505) as done, not as an error', async () => {
      fake.answer({ data: null, error: { code: '23505', message: 'duplicate key' } });
      expect(await service.addAlbum(LIST_ID, OK_COMPUTER)).toBe('already-there');
    });

    it('turns other errors into a readable ListsError', async () => {
      fake.answer({ data: null, error: { code: '42501', message: 'row-level security' } });
      await expect(service.addAlbum(LIST_ID, OK_COMPUTER)).rejects.toThrow(
        'You can only change your own lists. Try logging in again.',
      );
    });
  });

  describe('removeAlbum', () => {
    it('deletes that album from that list', async () => {
      await service.removeAlbum(LIST_ID, 'rg-ok-computer');
      expect(fake.queries[0].table).toBe('list_items');
      expect(fake.methods(0)).toContain('delete');
      expect(fake.allArgs(0, 'eq')).toEqual([
        ['list_id', LIST_ID],
        ['release_group_mbid', 'rg-ok-computer'],
      ]);
    });
  });

  describe('updateNote', () => {
    it('saves a trimmed note and returns it', async () => {
      fake.answer({ data: { note: 'Best album ever' }, error: null });
      expect(await service.updateNote(LIST_ID, 'rg-ok-computer', '  Best album ever ')).toBe('Best album ever');
      expect(fake.args(0, 'update')).toEqual([{ note: 'Best album ever' }]);
    });

    it('stores an empty note as null', async () => {
      fake.answer({ data: { note: null }, error: null });
      expect(await service.updateNote(LIST_ID, 'rg-ok-computer', '  ')).toBeNull();
      expect(fake.args(0, 'update')).toEqual([{ note: null }]);
    });

    it('refuses a note over the limit without asking', async () => {
      await expect(service.updateNote(LIST_ID, 'rg', 'x'.repeat(MAX_NOTE_LENGTH + 1))).rejects.toThrow(
        'Notes can be at most 500 characters.',
      );
      expect(fake.queries.length).toBe(0);
    });

    it('says so when the album is no longer in the list', async () => {
      fake.answer({ data: null, error: null });
      await expect(service.updateNote(LIST_ID, 'rg', 'Hi')).rejects.toThrow('This album is no longer in the list.');
    });
  });

  describe('reorder', () => {
    it('sends the whole new order in ONE call to the database function', async () => {
      await service.reorder(LIST_ID, ['c', 'a', 'b']);
      expect(fake.queries.length).toBe(1);
      expect(fake.client.rpc).toHaveBeenCalledWith('reorder_list_items', {
        target_list: LIST_ID,
        ordered_mbids: ['c', 'a', 'b'],
      });
      expect(fake.client.from).not.toHaveBeenCalled(); // no update per item
    });

    it('reports "the list changed elsewhere" (CR409) as kind "changed"', async () => {
      fake.answer({ data: null, error: { code: 'CR409', message: 'The list has changed since it was loaded.' } });
      const error = await service.reorder(LIST_ID, ['a']).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ListsError);
      expect((error as ListsError).kind).toBe('changed');
      expect((error as ListsError).message).toContain('Reload the page');
    });

    it('reports other errors as kind "other"', async () => {
      fake.answer({ data: null, error: { code: 'P0002', message: 'List not found, or not yours.' } });
      const error = (await service.reorder(LIST_ID, ['a']).catch((e: unknown) => e)) as ListsError;
      expect(error.kind).toBe('other');
      expect(error.message).toBe("This list doesn't exist any more, or it isn't yours.");
    });

    it('needs a logged-in user', async () => {
      user.set(null);
      await expect(service.reorder(LIST_ID, ['a'])).rejects.toThrow('Log in to make lists.');
      expect(fake.client.rpc).not.toHaveBeenCalled();
    });
  });

  describe('listsErrorMessage', () => {
    it('has list-specific messages and falls back to the general ones', () => {
      expect(listsErrorMessage({ code: '23514' })).toBe("That isn't valid. Check the lengths and try again.");
      expect(listsErrorMessage({ code: 'PGRST301' })).toBe('Your session has expired. Log in again.');
      expect(listsErrorMessage(null)).toBe('Something went wrong. Please try again.');
    });
  });
});
