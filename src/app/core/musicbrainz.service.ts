import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import {
  EMPTY,
  Observable,
  Subject,
  Subscriber,
  catchError,
  concatMap,
  ignoreElements,
  merge,
  retry,
  tap,
  throwError,
  timer,
} from 'rxjs';
import { isBusyError, toMusicBrainzError } from './musicbrainz.errors';
import { ReleaseGroupSearchResponse } from './musicbrainz.models';

const BASE_URL = 'https://musicbrainz.org/ws/2';

/** MusicBrainz allows 1 request/second; 1100 ms leaves a safety margin. */
export const MIN_GAP_MS = 1100;

/** How many times a "busy" request is retried (so up to 4 attempts in total). */
export const MAX_RETRIES = 3;
/** Wait before retry 1; it doubles each time (2 s, 4 s, 8 s) when there is no Retry-After header. */
export const BASE_BACKOFF_MS = 2000;
/** A server asking for a longer wait than this is capped, so the UI never hangs for minutes. */
export const MAX_RETRY_AFTER_MS = 30_000;

/** Reads the Retry-After header: either seconds ("5") or a date. Returns ms, or null if unusable. */
function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  if (Number.isNaN(ms)) return null;
  return Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
}

/** How long to wait before retry number `retryNumber` (1, 2, 3). */
function retryDelayMs(error: HttpErrorResponse, retryNumber: number): number {
  return parseRetryAfter(error.headers.get('Retry-After')) ?? BASE_BACKOFF_MS * 2 ** (retryNumber - 1);
}

/** A request waiting in the queue: how to send it, and who wants the answer. */
interface QueuedRequest {
  send: () => Observable<unknown>;
  subscriber: Subscriber<unknown>;
}

/**
 * The only place in the app that talks to MusicBrainz.
 * Every request goes through one queue, so the whole app together
 * never sends more than one request per MIN_GAP_MS.
 */
@Injectable({ providedIn: 'root' })
export class MusicBrainzService {
  private readonly http = inject(HttpClient);
  private readonly queue = new Subject<QueuedRequest>();

  constructor() {
    this.queue
      .pipe(
        // Handle one queued request at a time; the next waits until this inner observable completes.
        concatMap((job) => {
          // The caller unsubscribed while waiting, so skip it and don't use up a slot.
          if (job.subscriber.closed) {
            return EMPTY;
          }
          // Completes only when BOTH the response has arrived AND MIN_GAP_MS has passed.
          return merge(
            job.send().pipe(
              // Pass the response (or error) to the caller.
              tap(job.subscriber),
              // A failed request must not kill the queue; the caller already got the error above.
              catchError(() => EMPTY),
            ),
            timer(MIN_GAP_MS).pipe(ignoreElements()),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();
  }

  /** Search albums (release groups) by text, e.g. "discovery daft punk". */
  searchAlbums(query: string): Observable<ReleaseGroupSearchResponse> {
    return this.get<ReleaseGroupSearchResponse>('/release-group', { query });
  }

  /** Builds a GET request to MusicBrainz and puts it in the queue. */
  private get<T>(path: string, params: Record<string, string>): Observable<T> {
    const httpParams = new HttpParams({ fromObject: { ...params, fmt: 'json' } });
    return this.enqueue(() => this.http.get<T>(BASE_URL + path, { params: httpParams })).pipe(
      // Retry sits OUTSIDE the queue: resubscribing to enqueue() creates a brand new job
      // that joins the back of the queue, so a retry obeys the same 1 request/second rule.
      retry({
        count: MAX_RETRIES,
        delay: (error, retryNumber) =>
          isBusyError(error)
            ? timer(retryDelayMs(error, retryNumber)) // wait (outside the queue), then retry
            : throwError(() => error), // 404, 400, etc.: give up straight away
      }),
      // After the last retry (or for errors we never retry) the caller gets one clear error type.
      catchError((error) => throwError(() => toMusicBrainzError(error))),
    );
  }

  /**
   * Returns a lazy Observable: nothing is queued until someone subscribes,
   * just like a normal HttpClient call.
   */
  private enqueue<T>(send: () => Observable<T>): Observable<T> {
    return new Observable<T>((subscriber) => {
      this.queue.next({ send, subscriber: subscriber as Subscriber<unknown> });
    });
  }
}
