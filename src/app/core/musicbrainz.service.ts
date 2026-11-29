import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient, HttpParams } from '@angular/common/http';
import {
  EMPTY,
  Observable,
  Subject,
  Subscriber,
  catchError,
  concatMap,
  ignoreElements,
  merge,
  tap,
  timer,
} from 'rxjs';
import { ReleaseGroupSearchResponse } from './musicbrainz.models';

const BASE_URL = 'https://musicbrainz.org/ws/2';

/** MusicBrainz allows 1 request/second; 1100 ms leaves a safety margin. */
export const MIN_GAP_MS = 1100;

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
    return this.enqueue(() => this.http.get<T>(BASE_URL + path, { params: httpParams }));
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
