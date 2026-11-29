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
  defer,
  finalize,
  ignoreElements,
  merge,
  of,
  retry,
  share,
  tap,
  throwError,
  timer,
} from 'rxjs';
import { isBusyError, toMusicBrainzError } from './musicbrainz.errors';
import {
  ArtistDetails,
  Release,
  ReleaseGroupBrowseResponse,
  ReleaseGroupDetails,
  ReleaseGroupSearchResponse,
  ReleaseGroupType,
} from './musicbrainz.models';

const BASE_URL = 'https://musicbrainz.org/ws/2';

/** MusicBrainz allows 1 request/second; 1100 ms leaves a safety margin. */
export const MIN_GAP_MS = 1100;

/** How long a cached search result stays valid. Search results change often. */
export const SEARCH_TTL_MS = 10 * 60 * 1000;
/** How long cached album/artist details stay valid. Details rarely change. (No details methods yet.) */
export const DETAILS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** How many release groups getArtistReleaseGroups asks for (100 is MusicBrainz's maximum per page). */
export const ARTIST_RELEASE_GROUPS_LIMIT = 100;

/** A successful response kept in memory until `expiresAt` (ms since epoch). */
interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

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

  /** Successful responses, by full URL. In memory only: gone when the page is reloaded. */
  private readonly cache = new Map<string, CacheEntry>();
  /** Requests currently on their way, by full URL, so identical ones can share a single call. */
  private readonly inFlight = new Map<string, Observable<unknown>>();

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
    // Search is case-insensitive, so lowercase: "Discovery" and "discovery" share one cache entry.
    return this.get<ReleaseGroupSearchResponse>('/release-group', { query: query.toLowerCase() }, SEARCH_TTL_MS);
  }

  /** One album (release group) with its artists, genres and list of releases (editions). */
  getAlbum(mbid: string): Observable<ReleaseGroupDetails> {
    // `inc` values are space-separated (MusicBrainz's docs write them with "+", which is a URL-encoded space).
    return this.get<ReleaseGroupDetails>(
      `/release-group/${encodeURIComponent(mbid)}`,
      { inc: 'artist-credits genres releases' },
      DETAILS_TTL_MS,
    );
  }

  /** One release (edition) with its tracklist. */
  getRelease(id: string): Observable<Release> {
    return this.get<Release>(`/release/${encodeURIComponent(id)}`, { inc: 'recordings' }, DETAILS_TTL_MS);
  }

  /** One artist with genres. */
  getArtist(mbid: string): Observable<ArtistDetails> {
    return this.get<ArtistDetails>(`/artist/${encodeURIComponent(mbid)}`, { inc: 'genres' }, DETAILS_TTL_MS);
  }

  /**
   * The artist's release groups of the given primary types (the browse endpoint),
   * e.g. ['album', 'ep'] -> type=album|ep. Max 100: no paging yet.
   * Each combination of types is its own request and its own cache entry.
   */
  getArtistReleaseGroups(
    mbid: string,
    types: readonly ReleaseGroupType[],
  ): Observable<ReleaseGroupBrowseResponse> {
    return this.get<ReleaseGroupBrowseResponse>(
      '/release-group',
      { artist: mbid, type: types.join('|'), limit: String(ARTIST_RELEASE_GROUPS_LIMIT) },
      DETAILS_TTL_MS,
    );
  }

  /**
   * GET from MusicBrainz, with caching. Order of the layers, from the caller inwards:
   *   cache -> in-flight sharing -> retry -> queue -> HttpClient
   * `ttlMs` is how long a successful response may be reused.
   */
  private get<T>(path: string, params: Record<string, string>, ttlMs: number): Observable<T> {
    const httpParams = new HttpParams({ fromObject: { ...params, fmt: 'json' } });
    const url = `${BASE_URL}${path}?${httpParams.toString()}`; // the cache key

    // defer: look at the cache when someone SUBSCRIBES, not when get() is called,
    // so a stored observable never serves an outdated answer.
    return defer((): Observable<T> => {
      const hit = this.cache.get(url);
      if (hit) {
        if (hit.expiresAt > Date.now()) return of(hit.value as T); // never touches the queue
        this.cache.delete(url); // expired
      }

      const pending = this.inFlight.get(url);
      if (pending) return pending as Observable<T>; // same request already running: share it

      const request$ = this.requestWithRetry<T>(path, httpParams).pipe(
        // tap only sees successful values, so errors are never cached.
        tap((value) => this.cache.set(url, { value, expiresAt: Date.now() + ttlMs })),
        // Runs when the request completes, fails, or everyone stops listening.
        finalize(() => this.inFlight.delete(url)),
        // One real request, any number of subscribers. It is cancelled only when ALL of them leave.
        share(),
      );
      this.inFlight.set(url, request$);
      return request$;
    });
  }

  /** The queue + retry part: what happens on a cache miss. */
  private requestWithRetry<T>(path: string, httpParams: HttpParams): Observable<T> {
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
