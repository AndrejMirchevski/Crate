import { Observable, Subject, map, of, take } from 'rxjs';
import { CachedResponse, PersistentCache } from './persistent-cache';

/**
 * For tests: a PersistentCache kept in a Map. Answers synchronously, unless `hold()` is used
 * to make lookups wait (like a slow IndexedDB read).
 */
export class FakePersistentCache extends PersistentCache {
  readonly rows = new Map<string, CachedResponse>();
  getCalls = 0;
  private gate: Subject<void> | null = null;

  get(key: string): Observable<CachedResponse | undefined> {
    this.getCalls++;
    const answer = () => this.rows.get(key);
    return this.gate ? this.gate.pipe(take(1), map(answer)) : of(answer());
  }

  async set(key: string, entry: CachedResponse): Promise<void> {
    this.rows.set(key, entry);
  }

  /** Makes lookups wait until the returned function is called. */
  hold(): () => void {
    const gate = new Subject<void>();
    this.gate = gate;
    return () => {
      this.gate = null;
      gate.next();
    };
  }
}
