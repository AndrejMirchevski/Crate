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
  switchMap,
  tap,
  throwError,
  timer,
} from 'rxjs';
import { MUSICBRAINZ_DEBUG, RequestTrace, logWithoutNetwork } from './musicbrainz.debug';
import { MusicBrainzError, isBusyError, toMusicBrainzError } from './musicbrainz.errors';
import { CachedResponse, PersistentCache } from './persistent-cache';
import { addDays } from './new-releases';
import {
  ArtistDetails,
  ArtistSearchResponse,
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

/** searchAlbumsByTags only returns albums with at least this many editions (see there). */
export const TAG_SEARCH_MIN_EDITIONS = 5;

/** How long a cached new-releases search stays valid. New albums are added to MusicBrainz all the time. */
export const NEW_RELEASES_TTL_MS = 30 * 60 * 1000;
/** How many results searchNewReleases asks for (100 is MusicBrainz's maximum per page). */
export const NEW_RELEASES_LIMIT = 100;

/** A value as a quoted Lucene phrase: "dream pop". Backslashes and quotes inside are escaped. */
export function luceneQuote(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

/**
 * The Lucene query for official albums/EPs first released between `from` and `to` (YYYY-MM-DD,
 * both included), optionally only by these artists.
 *
 * MusicBrainz treats a partial date as the whole period: an album dated just "2026" matches any
 * range inside 2026 (measured: 97 of 100 results for the last 14 days had a year-only date).
 * So the query also excludes everything that overlaps the rest of the year before and after
 * the window: a year-only "2026" overlaps those ranges and is dropped; an exact date inside the
 * window doesn't, and stays (measured: 100 of 100 exact dates in the window).
 *
 * Artist names are matched as phrases in the album's artist credit, so "Radiohead" also finds
 * "Thom Yorke & Radiohead" — and any other artist with that name.
 */
export function newReleasesQuery(
  from: string,
  to: string,
  type: ReleaseGroupType,
  artists: readonly string[] = [],
): string {
  const parts = [`firstreleasedate:[${from} TO ${to}]`];
  const yearStart = `${from.slice(0, 4)}-01-01`;
  const dayBefore = addDays(from, -1);
  if (dayBefore >= yearStart) parts.push(`NOT firstreleasedate:[${yearStart} TO ${dayBefore}]`);
  const yearEnd = `${to.slice(0, 4)}-12-31`;
  const dayAfter = addDays(to, 1);
  if (dayAfter <= yearEnd) parts.push(`NOT firstreleasedate:[${dayAfter} TO ${yearEnd}]`);
  parts.push(`primarytype:${type}`, 'status:official');
  if (artists.length > 0) {
    parts.push(`(${artists.map((artist) => `artist:${luceneQuote(artist)}`).join(' OR ')})`);
  }
  return parts.join(' AND ');
}

/**
 * Extra wait before each retry of a "busy" request, when there is no Retry-After header.
 * The first is 0 on purpose: the retry rejoins the queue, and the queue already keeps it at
 * least MIN_GAP_MS after the request that failed, so the 1 request/second rule still holds.
 * Measured: MusicBrainz answers 503 even when we had sent nothing for seconds (its own
 * load limiting, usually brief), so a quick first retry often succeeds. Later ones back off.
 */
export const RETRY_DELAYS_MS = [0, 2000, 4000] as const;
/** How many times a "busy" request is retried (so up to 4 attempts in total). */
export const MAX_RETRIES = RETRY_DELAYS_MS.length;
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

/** How long to wait before retry number `retryNumber` (1, 2, 3). Retry-After wins when present. */
function retryDelayMs(error: HttpErrorResponse, retryNumber: number): number {
  return parseRetryAfter(error.headers.get('Retry-After')) ?? RETRY_DELAYS_MS[retryNumber - 1];
}

/** A request waiting in the queue: how to send it, and who wants the answer. */
interface QueuedRequest {
  send: () => Observable<unknown>;
  subscriber: Subscriber<unknown>;
  /** Dev-only timing log (undefined in production). */
  trace?: RequestTrace;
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

  /** Successful responses, by full URL, for this visit. Fastest: answers synchronously. */
  private readonly cache = new Map<string, CachedResponse>();
  /** The same responses stored in IndexedDB, so they survive reloads and later visits. */
  private readonly persistent = inject(PersistentCache);
  /** Requests currently on their way, by full URL, so identical ones can share a single call. */
  private readonly inFlight = new Map<string, Observable<unknown>>();

  /** Dev-only timing logs (see musicbrainz.debug.ts). Never changes what the service does. */
  private readonly debug = inject(MUSICBRAINZ_DEBUG);
  /** For the logs: jobs waiting in the queue, and whether one is being sent / in its 1.1 s gap. */
  private waiting = 0;
  private busy = false;

  constructor() {
    this.queue
      .pipe(
        // Handle one queued request at a time; the next waits until this inner observable completes.
        concatMap((job) => {
          this.waiting--;
          // The caller unsubscribed while waiting, so skip it and don't use up a slot.
          if (job.subscriber.closed) {
            return EMPTY;
          }
          job.trace?.sent();
          this.busy = true;
          // Completes only when BOTH the response has arrived AND MIN_GAP_MS has passed.
          return merge(
            job.send().pipe(
              // Pass the response (or error) to the caller.
              tap(job.subscriber),
              // A failed request must not kill the queue; the caller already got the error above.
              catchError(() => EMPTY),
            ),
            timer(MIN_GAP_MS).pipe(ignoreElements()),
          ).pipe(finalize(() => (this.busy = false)));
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

  /**
   * Search artists by name, e.g. "radiohead". Same rules as searchAlbums: through the queue,
   * lowercased so different capitalisations share one cache entry, cached for 10 minutes.
   */
  searchArtists(query: string): Observable<ArtistSearchResponse> {
    return this.get<ArtistSearchResponse>('/artist', { query: query.toLowerCase() }, SEARCH_TTL_MS);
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
   * Includes each release group's genres (used by recommendations), so the artist page and
   * the recommendations share one cached response.
   */
  getArtistReleaseGroups(
    mbid: string,
    types: readonly ReleaseGroupType[],
  ): Observable<ReleaseGroupBrowseResponse> {
    return this.get<ReleaseGroupBrowseResponse>(
      '/release-group',
      { artist: mbid, type: types.join('|'), inc: 'genres', limit: String(ARTIST_RELEASE_GROUPS_LIMIT) },
      DETAILS_TTL_MS,
    );
  }

  /**
   * Well-known albums tagged with any of these tags (genres are tags), up to 100.
   *
   * MusicBrainz search sorts by text relevance, not popularity: on their own, tag searches
   * return obscure releases whose only tag is the one searched for (measured: the top 100
   * "shoegaze" albums all had 1–2 votes). Requiring at least TAG_SEARCH_MIN_EDITIONS
   * editions (`releases:[5 TO 9999]`) keeps albums with reissues and other countries,
   * which is a usable sign of being known.
   */
  searchAlbumsByTags(tags: readonly string[]): Observable<ReleaseGroupSearchResponse> {
    const tagQuery = tags.map((tag) => `tag:${luceneQuote(tag.toLowerCase())}`).join(' OR ');
    const query = `(${tagQuery}) AND primarytype:album AND releases:[${TAG_SEARCH_MIN_EDITIONS} TO 9999]`;
    return this.get<ReleaseGroupSearchResponse>('/release-group', { query, limit: '100' }, DETAILS_TTL_MS);
  }

  /**
   * Official albums or EPs first released in the date range (YYYY-MM-DD, both included), up to
   * NEW_RELEASES_LIMIT, optionally only by these artists. See newReleasesQuery for the query.
   * MusicBrainz returns matches in no useful order (all score 100), so with more matches than
   * the limit, which ones come back is arbitrary. Cached for 30 minutes.
   */
  searchNewReleases(
    from: string,
    to: string,
    type: ReleaseGroupType,
    artists: readonly string[] = [],
  ): Observable<ReleaseGroupSearchResponse> {
    // Lowercased, without duplicates, sorted: the same artists always give the same URL (= cache key).
    const names = [...new Set(artists.map((a) => a.trim().toLowerCase()).filter((a) => a !== ''))].sort();
    return this.get<ReleaseGroupSearchResponse>(
      '/release-group',
      { query: newReleasesQuery(from, to, type, names), limit: String(NEW_RELEASES_LIMIT) },
      NEW_RELEASES_TTL_MS,
    );
  }

  /**
   * GET from MusicBrainz, with caching. Order of the layers, from the caller inwards:
   *   memory cache -> in-flight sharing -> stored cache (IndexedDB) -> retry -> queue -> HttpClient
   * `ttlMs` is how long a successful response may be reused.
   */
  private get<T>(path: string, params: Record<string, string>, ttlMs: number): Observable<T> {
    const httpParams = new HttpParams({ fromObject: { ...params, fmt: 'json' } });
    const url = `${BASE_URL}${path}?${httpParams.toString()}`; // the cache key

    // defer: look at the cache when someone SUBSCRIBES, not when get() is called,
    // so a stored observable never serves an outdated answer.
    // Readable name for the dev logs, e.g. "/release-group query=discovery".
    const label = `${path} ${Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&')}`;

    return defer((): Observable<T> => {
      const hit = this.cache.get(url);
      if (hit) {
        if (hit.expiresAt > Date.now()) {
          if (this.debug) logWithoutNetwork('CACHE HIT', label);
          return of(hit.value as T); // never touches the queue
        }
        this.cache.delete(url); // expired
      }

      const pending = this.inFlight.get(url);
      if (pending) {
        if (this.debug) logWithoutNetwork('SHARED', label);
        return pending as Observable<T>; // same request already running: share it
      }

      // Not in memory: look in the stored cache (survives reloads), and only then ask MusicBrainz.
      // Both steps are inside the shared observable, so identical calls during the lookup share it too.
      const request$ = this.persistent.get(url).pipe(
        switchMap((stored): Observable<T> => {
          if (stored && stored.expiresAt > Date.now()) {
            if (this.debug) logWithoutNetwork('STORED HIT', label);
            this.cache.set(url, stored); // keep it in memory for the rest of this visit (same expiry)
            return of(stored.value as T); // never touches the queue
          }
          return this.fetchAndCache<T>(path, httpParams, url, ttlMs, label);
        }),
        // Runs when the request completes, fails, or everyone stops listening.
        finalize(() => this.inFlight.delete(url)),
        // One real request, any number of subscribers. It is cancelled only when ALL of them leave.
        share(),
      );
      this.inFlight.set(url, request$);
      return request$;
    });
  }

  /** A real request (queue + retry), and on success: into both caches. */
  private fetchAndCache<T>(path: string, httpParams: HttpParams, url: string, ttlMs: number, label: string): Observable<T> {
    const trace = this.debug ? new RequestTrace(label) : undefined;
    return this.requestWithRetry<T>(path, httpParams, trace).pipe(
      // Dev logs only: print the timing line when it's done, failed, or everyone left.
      tap({
        next: () => trace?.finish('ok'),
        error: (error: MusicBrainzError) => trace?.finish(`error (${error.kind})`),
      }),
      finalize(() => trace?.finish('cancelled')),
      // tap only sees successful values, so errors are never cached (in memory or stored).
      tap((value) => {
        const entry = { value, expiresAt: Date.now() + ttlMs };
        this.cache.set(url, entry);
        void this.persistent.set(url, entry); // fire and forget: the caller doesn't wait for storage
      }),
    );
  }

  /** The queue + retry part: what happens on a cache miss. */
  private requestWithRetry<T>(path: string, httpParams: HttpParams, trace?: RequestTrace): Observable<T> {
    const send = () =>
      this.http.get<T>(BASE_URL + path, { params: httpParams }).pipe(
        // Dev logs only: note the status of each attempt.
        tap({
          next: () => trace?.answered(200),
          error: (error: HttpErrorResponse) => trace?.answered(error.status ?? 0),
        }),
      );
    return this.enqueue(send, trace).pipe(
      // Retry sits OUTSIDE the queue: resubscribing to enqueue() creates a brand new job
      // that joins the back of the queue, so a retry obeys the same 1 request/second rule.
      retry({
        count: MAX_RETRIES,
        delay: (error, retryNumber) => {
          if (!isBusyError(error)) {
            return throwError(() => error); // 404, 400, etc.: give up straight away
          }
          const delayMs = retryDelayMs(error, retryNumber);
          trace?.retrying(
            error.status,
            delayMs,
            parseRetryAfter(error.headers.get('Retry-After')) === null ? 'backoff' : 'Retry-After',
          );
          return timer(delayMs); // wait (outside the queue), then retry
        },
      }),
      // After the last retry (or for errors we never retry) the caller gets one clear error type.
      catchError((error) => throwError(() => toMusicBrainzError(error))),
    );
  }

  /**
   * Returns a lazy Observable: nothing is queued until someone subscribes,
   * just like a normal HttpClient call.
   */
  private enqueue<T>(send: () => Observable<T>, trace?: RequestTrace): Observable<T> {
    return new Observable<T>((subscriber) => {
      trace?.queued(this.waiting + (this.busy ? 1 : 0));
      this.waiting++;
      this.queue.next({ send, subscriber: subscriber as Subscriber<unknown>, trace });
    });
  }
}
