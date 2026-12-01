import { InjectionToken, isDevMode } from '@angular/core';

/**
 * Whether MusicBrainzService logs timings. On during development (`ng serve`), off in
 * production builds: isDevMode() is false there. A token, so tests can switch it.
 */
export const MUSICBRAINZ_DEBUG = new InjectionToken<boolean>('MUSICBRAINZ_DEBUG', {
  providedIn: 'root',
  factory: () => isDevMode(),
});

const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)}s`;
/** Time since the page was loaded, to line up requests with each other. */
const clock = (): string => `t=${seconds(performance.now())}`;

/** One log line for a request answered without the network: memory cache, stored (IndexedDB) cache, or a running request. */
export function logWithoutNetwork(kind: 'CACHE HIT' | 'STORED HIT' | 'SHARED', label: string): void {
  const note = kind === 'SHARED' ? ' (same request already running, no new one)' : '';
  console.log(`[MB] ${clock()} ${kind} ${label}${note}`);
}

/**
 * Collects timings for one cache miss: every attempt (queue wait, response time,
 * status) and every retry (why, how long). Prints ONE line when the request is done,
 * failed, or cancelled, so the console stays readable.
 */
export class RequestTrace {
  private static nextId = 1;
  readonly id = RequestTrace.nextId++;

  private readonly startedAt = performance.now();
  private readonly startClock = clock();
  private readonly parts: string[] = [];
  private attempt = 0;
  private retries = 0;
  private queuedAt = 0;
  private sentAt = 0;
  private ahead = 0;
  private attemptOpen = false;
  private finished = false;

  constructor(private readonly label: string) {}

  /** The request joined the queue, with `ahead` requests before it (waiting or being sent). */
  queued(ahead: number): void {
    this.attempt++;
    this.queuedAt = performance.now();
    this.sentAt = 0;
    this.ahead = ahead;
    this.attemptOpen = true;
  }

  /** The queue let it go: the HTTP request starts now. */
  sent(): void {
    this.sentAt = performance.now();
  }

  /** MusicBrainz answered (200, 503, 404...) or the network failed (0). */
  answered(status: number): void {
    const now = performance.now();
    this.parts.push(
      `#${this.attempt}: ${this.ahead} ahead, queue ${seconds(this.sentAt - this.queuedAt)}, ` +
        `response ${seconds(now - this.sentAt)} -> ${status}`,
    );
    this.attemptOpen = false;
  }

  /** A retry is coming after `delayMs`. */
  retrying(status: number, delayMs: number, source: 'Retry-After' | 'backoff'): void {
    this.retries++;
    this.parts.push(`retry in ${seconds(delayMs)} (${status}, ${source})`);
  }

  /** Done: prints the line. Only the first call counts (finalize also calls it after success). */
  finish(outcome: string): void {
    if (this.finished) return;
    this.finished = true;

    if (this.attemptOpen) {
      // Cancelled (or failed) before an answer: say where it was.
      const now = performance.now();
      this.parts.push(
        this.sentAt
          ? `#${this.attempt}: queue ${seconds(this.sentAt - this.queuedAt)}, in flight for ${seconds(now - this.sentAt)}`
          : `#${this.attempt}: ${this.ahead} ahead, waited ${seconds(now - this.queuedAt)} in queue, never sent`,
      );
    }
    // Counts retries that were scheduled, including one cancelled while waiting to be sent.
    const retries = this.retries;
    console.log(
      `[MB #${this.id}] ${this.startClock} MISS ${this.label} -> ${outcome} after ${seconds(performance.now() - this.startedAt)}` +
        `, ${retries} ${retries === 1 ? 'retry' : 'retries'} | ${this.parts.join(' | ')}`,
    );
  }
}
