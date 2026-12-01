// fake-indexeddb: a complete IndexedDB written in JavaScript, because the test browser
// (jsdom) has none. "auto" also defines the globals IDBKeyRange etc.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { firstValueFrom } from 'rxjs';
import { IndexedDbCache } from './persistent-cache';

/** Counts the rows in the store, by opening the database directly. */
async function countRows(): Promise<number> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('crate-cache', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const count = await new Promise<number>((resolve) => {
    const request = db.transaction('musicbrainz').objectStore('musicbrainz').count();
    request.onsuccess = () => resolve(request.result);
  });
  db.close();
  return count;
}

describe('IndexedDbCache', () => {
  const originalIndexedDB = globalThis.indexedDB;

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory(); // a fresh, empty "browser" for each test
  });

  afterEach(() => {
    globalThis.indexedDB = originalIndexedDB;
    vi.restoreAllMocks();
  });

  const future = () => Date.now() + 60_000;

  it('stores an entry and reads it back', async () => {
    const cache = new IndexedDbCache();
    const entry = { value: { title: 'OK Computer', tracks: [1, 2] }, expiresAt: future() };
    await cache.set('url-1', entry);

    expect(await firstValueFrom(cache.get('url-1'))).toEqual(entry);
  });

  it('returns undefined for a key that was never stored', async () => {
    const cache = new IndexedDbCache();
    expect(await firstValueFrom(cache.get('nothing'))).toBeUndefined();
  });

  it('keeps entries across "reloads" (a new instance on the same database)', async () => {
    const entry = { value: { count: 3 }, expiresAt: future() };
    await new IndexedDbCache().set('url-1', entry);

    const afterReload = new IndexedDbCache();
    expect(await firstValueFrom(afterReload.get('url-1'))).toEqual(entry);
  });

  it('overwrites an entry with the same key', async () => {
    const cache = new IndexedDbCache();
    await cache.set('url-1', { value: 'old', expiresAt: future() });
    await cache.set('url-1', { value: 'new', expiresAt: future() });
    expect((await firstValueFrom(cache.get('url-1')))?.value).toBe('new');
  });

  it('deletes expired entries when the page loads', async () => {
    const first = new IndexedDbCache();
    await first.set('expired', { value: 1, expiresAt: Date.now() - 1000 });
    await first.set('valid', { value: 2, expiresAt: future() });
    expect(await countRows()).toBe(2);

    const afterReload = new IndexedDbCache();
    await firstValueFrom(afterReload.get('valid')); // waits until it has opened (and pruned)
    expect(await countRows()).toBe(1);
    expect(await firstValueFrom(afterReload.get('expired'))).toBeUndefined();
  });

  it('works as an empty cache when the browser has no IndexedDB', async () => {
    // @ts-expect-error simulating a browser without IndexedDB
    globalThis.indexedDB = undefined;
    const cache = new IndexedDbCache();

    await expect(cache.set('url-1', { value: 1, expiresAt: future() })).resolves.toBeUndefined();
    expect(await firstValueFrom(cache.get('url-1'))).toBeUndefined();
  });

  it('works as an empty cache when opening the database fails (e.g. blocked by privacy settings)', async () => {
    vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const cache = new IndexedDbCache();

    await expect(cache.set('url-1', { value: 1, expiresAt: future() })).resolves.toBeUndefined();
    expect(await firstValueFrom(cache.get('url-1'))).toBeUndefined();
  });
});
