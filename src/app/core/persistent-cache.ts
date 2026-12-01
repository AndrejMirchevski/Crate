import { Injectable } from '@angular/core';
import { Observable, from } from 'rxjs';

/** A cached response and when it stops being valid (ms since epoch). */
export interface CachedResponse {
  value: unknown;
  expiresAt: number;
}

/**
 * A cache that survives page reloads. MusicBrainzService uses it behind its in-memory cache.
 *
 * An abstract class is used as the injection token: the app gets the IndexedDB version,
 * tests can provide a simple in-memory fake (`{ provide: PersistentCache, useValue: fake }`).
 * Errors never reach the caller: if storage fails, it behaves like an empty cache.
 */
@Injectable({ providedIn: 'root', useFactory: () => new IndexedDbCache() })
export abstract class PersistentCache {
  /** The stored entry for `key`, or undefined. Expired entries may be returned; the caller checks. */
  abstract get(key: string): Observable<CachedResponse | undefined>;
  /** Stores an entry. Fire and forget: the returned promise is only awaited in tests. */
  abstract set(key: string, entry: CachedResponse): Promise<void>;
}

const DB_NAME = 'crate-cache';
/**
 * Bump when the STORE's structure changes: the upgrade then deletes all old data.
 * Not needed when a request changes (e.g. a new `inc`): the URL is the key, so it's a new entry
 * and the old one expires on its own.
 */
const DB_VERSION = 1;
const STORE = 'musicbrainz';

interface StoredRow extends CachedResponse {
  key: string;
}

/** Turns an IndexedDB request (callback style) into a Promise. */
function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * PersistentCache in the browser's IndexedDB.
 * Not providedIn itself: PersistentCache's factory creates it (one per app).
 */
export class IndexedDbCache extends PersistentCache {
  /** null when IndexedDB can't be used (not supported, blocked, private mode in some browsers). */
  private readonly db: Promise<IDBDatabase | null> = this.open();

  get(key: string): Observable<CachedResponse | undefined> {
    return from(
      this.db
        .then(async (db) => {
          if (!db) return undefined;
          const row = await done(db.transaction(STORE, 'readonly').objectStore(STORE).get(key));
          return row ? { value: (row as StoredRow).value, expiresAt: (row as StoredRow).expiresAt } : undefined;
        })
        .catch(() => undefined), // a broken cache must never break the app: treat as a miss
    );
  }

  async set(key: string, entry: CachedResponse): Promise<void> {
    try {
      const db = await this.db;
      if (!db) return;
      const row: StoredRow = { key, value: entry.value, expiresAt: entry.expiresAt };
      await done(db.transaction(STORE, 'readwrite').objectStore(STORE).put(row));
    } catch {
      // Storage full, database closed by another tab, ... Not worth bothering the user.
    }
  }

  private async open(): Promise<IDBDatabase | null> {
    try {
      if (typeof indexedDB === 'undefined') return null;
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        // First visit, or DB_VERSION was bumped: (re)create the store, dropping old data.
        const db = request.result;
        if (db.objectStoreNames.contains(STORE)) {
          db.deleteObjectStore(STORE);
        }
        db.createObjectStore(STORE, { keyPath: 'key' }).createIndex('expiresAt', 'expiresAt');
      };
      const db = await done(request);
      // Another tab opened a newer version: let it upgrade (we then just act as a miss).
      db.onversionchange = () => db.close();
      await this.deleteExpired(db);
      return db;
    } catch {
      return null;
    }
  }

  /** Removes everything that has expired, once per page load, so the database doesn't keep growing. */
  private deleteExpired(db: IDBDatabase): Promise<void> {
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      const cursorRequest = tx.objectStore(STORE).index('expiresAt').openCursor(IDBKeyRange.upperBound(Date.now()));
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve(); // pruning is optional
      tx.onabort = () => resolve();
    });
  }
}
