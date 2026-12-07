import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MUSICBRAINZ_DEBUG } from './musicbrainz.debug';
import { MusicBrainzError } from './musicbrainz.errors';
import {
  DETAILS_TTL_MS,
  MIN_GAP_MS,
  MusicBrainzService,
  NEW_RELEASES_TTL_MS,
  SEARCH_TTL_MS,
  luceneQuote,
  newReleasesQuery,
} from './musicbrainz.service';
import { ReleaseGroupSearchResponse } from './musicbrainz.models';
import { PersistentCache } from './persistent-cache';
import { FakePersistentCache } from './persistent-cache.fake';

const emptyResult = (count: number): ReleaseGroupSearchResponse => ({
  count,
  offset: 0,
  'release-groups': [],
});

describe('MusicBrainzService queue', () => {
  let service: MusicBrainzService;
  let httpMock: HttpTestingController;
  /** Stands in for IndexedDB. Empty and synchronous unless a test fills it or holds it. */
  let stored: FakePersistentCache;

  /** Takes all requests sent since the last call (HttpTestingController collects them). */
  const takeSent = () => httpMock.match(() => true);

  beforeEach(() => {
    // Fake timers: time only moves when we call vi.advanceTimersByTime().
    vi.useFakeTimers();
    stored = new FakePersistentCache();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        // Timing logs off here (they have their own spec); behaviour is the same either way.
        { provide: MUSICBRAINZ_DEBUG, useValue: false },
        { provide: PersistentCache, useValue: stored },
      ],
    });
    service = TestBed.inject(MusicBrainzService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify(); // no unexpected requests left over
    vi.restoreAllMocks(); // undoes the navigator.onLine stub
    vi.useRealTimers();
  });

  it('sends 3 simultaneous requests one at a time, 1100 ms apart', () => {
    const received: number[] = [];
    for (const query of ['a', 'b', 'c']) {
      service.searchAlbums(query).subscribe((res) => received.push(res.count));
    }

    // t = 0: only the first request goes out.
    let sent = takeSent();
    expect(sent.length).toBe(1);
    expect(sent[0].request.url).toBe('https://musicbrainz.org/ws/2/release-group');
    expect(sent[0].request.params.get('query')).toBe('a');
    expect(sent[0].request.params.get('fmt')).toBe('json');
    sent[0].flush(emptyResult(1)); // response arrives immediately

    // t = 1099: still waiting.
    vi.advanceTimersByTime(MIN_GAP_MS - 1);
    expect(takeSent().length).toBe(0);

    // t = 1100: second request.
    vi.advanceTimersByTime(1);
    sent = takeSent();
    expect(sent.length).toBe(1);
    expect(sent[0].request.params.get('query')).toBe('b');
    sent[0].flush(emptyResult(2));

    // t = 2200: third request.
    vi.advanceTimersByTime(MIN_GAP_MS - 1);
    expect(takeSent().length).toBe(0);
    vi.advanceTimersByTime(1);
    sent = takeSent();
    expect(sent.length).toBe(1);
    expect(sent[0].request.params.get('query')).toBe('c');
    sent[0].flush(emptyResult(3));

    // Each caller got its own answer, in order.
    expect(received).toEqual([1, 2, 3]);
  });

  it('waits for a slow response before sending the next request', () => {
    service.searchAlbums('slow').subscribe();
    service.searchAlbums('next').subscribe();

    const [slow] = takeSent();
    vi.advanceTimersByTime(5000); // gap is long over, but 'slow' hasn't answered
    expect(takeSent().length).toBe(0);

    slow.flush(emptyResult(0));
    const sent = takeSent(); // goes out right away, the 1100 ms already passed
    expect(sent.length).toBe(1);
    expect(sent[0].request.params.get('query')).toBe('next');
    sent[0].flush(emptyResult(0));
  });

  it('keeps working after a request fails', () => {
    let error: unknown;
    service.searchAlbums('bad').subscribe({ error: (e) => (error = e) });
    service.searchAlbums('good').subscribe();

    // 404 is not retried, so the error reaches the caller right away.
    takeSent()[0].flush('', { status: 404, statusText: 'Not Found' });
    expect(error).toBeTruthy(); // the caller sees the error

    vi.advanceTimersByTime(MIN_GAP_MS);
    const sent = takeSent();
    expect(sent.length).toBe(1); // the queue didn't die
    expect(sent[0].request.params.get('query')).toBe('good');
    sent[0].flush(emptyResult(0));
  });

  describe('album lookups', () => {
    const MBID = 'b1392450-e666-3926-a536-22c65f834433';

    it('getAlbum asks for the release group with artist credits, genres and releases', () => {
      service.getAlbum(MBID).subscribe();
      const [req] = takeSent();
      expect(req.request.url).toBe(`https://musicbrainz.org/ws/2/release-group/${MBID}`);
      expect(req.request.params.get('inc')).toBe('artist-credits genres releases');
      expect(req.request.params.get('fmt')).toBe('json');
      req.flush({});
    });

    it('getRelease asks for the release with its recordings', () => {
      service.getRelease('rel-1').subscribe();
      const [req] = takeSent();
      expect(req.request.url).toBe('https://musicbrainz.org/ws/2/release/rel-1');
      expect(req.request.params.get('inc')).toBe('recordings');
      req.flush({});
    });

    it('getArtist asks for the artist with genres', () => {
      service.getArtist(MBID).subscribe();
      const [req] = takeSent();
      expect(req.request.url).toBe(`https://musicbrainz.org/ws/2/artist/${MBID}`);
      expect(req.request.params.get('inc')).toBe('genres');
      req.flush({});
    });

    it('searchArtists searches /artist, lowercased, through the queue, cached for 10 minutes', () => {
      service.searchAlbums('first').subscribe(); // something already in the queue
      service.searchArtists('Radiohead').subscribe();

      let sent = takeSent();
      expect(sent.length).toBe(1); // the artist search waits its turn
      sent[0].flush(emptyResult(0));
      vi.advanceTimersByTime(MIN_GAP_MS);

      sent = takeSent();
      expect(sent.length).toBe(1);
      expect(sent[0].request.url).toBe('https://musicbrainz.org/ws/2/artist');
      expect(sent[0].request.params.get('query')).toBe('radiohead');
      expect(sent[0].request.params.get('fmt')).toBe('json');
      sent[0].flush({ count: 0, offset: 0, artists: [] });

      // Same search in other capitals, just before the 10 minutes are up: from the cache.
      vi.advanceTimersByTime(SEARCH_TTL_MS - 1);
      service.searchArtists('RADIOHEAD').subscribe();
      expect(takeSent().length).toBe(0);

      vi.advanceTimersByTime(1);
      service.searchArtists('radiohead').subscribe();
      sent = takeSent();
      expect(sent.length).toBe(1); // expired
      sent[0].flush({ count: 0, offset: 0, artists: [] });
    });

    it('an artist search and an album search for the same text are different requests', () => {
      service.searchAlbums('radiohead').subscribe();
      takeSent()[0].flush(emptyResult(0));
      vi.advanceTimersByTime(MIN_GAP_MS);

      service.searchArtists('radiohead').subscribe();
      const sent = takeSent();
      expect(sent.length).toBe(1);
      expect(sent[0].request.url).toBe('https://musicbrainz.org/ws/2/artist');
      sent[0].flush({ count: 0, offset: 0, artists: [] });
    });

    it('getArtistReleaseGroups browses by artist and type, 100 at most, cached for 7 days', () => {
      service.getArtistReleaseGroups(MBID, ['album', 'ep']).subscribe();
      const [req] = takeSent();
      expect(req.request.url).toBe('https://musicbrainz.org/ws/2/release-group');
      expect(req.request.params.get('artist')).toBe(MBID);
      expect(req.request.params.get('type')).toBe('album|ep');
      expect(req.request.params.get('inc')).toBe('genres'); // for recommendations; shared with the artist page
      expect(req.request.params.get('limit')).toBe('100');
      expect(req.request.params.has('query')).toBe(false); // browse, not search
      req.flush({});

      vi.advanceTimersByTime(DETAILS_TTL_MS - 1);
      service.getArtistReleaseGroups(MBID, ['album', 'ep']).subscribe();
      expect(takeSent().length).toBe(0);
    });

    it('searchAlbumsByTags: one search for all tags, albums only, with at least 5 editions', () => {
      service.searchAlbumsByTags(['Shoegaze', 'dream pop']).subscribe();
      const [req] = takeSent();
      expect(req.request.url).toBe('https://musicbrainz.org/ws/2/release-group');
      expect(req.request.params.get('query')).toBe(
        '(tag:"shoegaze" OR tag:"dream pop") AND primarytype:album AND releases:[5 TO 9999]',
      );
      expect(req.request.params.get('limit')).toBe('100');
      req.flush({});

      vi.advanceTimersByTime(DETAILS_TTL_MS - 1);
      service.searchAlbumsByTags(['shoegaze', 'dream pop']).subscribe();
      expect(takeSent().length).toBe(0); // cached
    });

    it('luceneQuote escapes quotes and backslashes, so a tag can’t change the query', () => {
      expect(luceneQuote('dream pop')).toBe('"dream pop"');
      expect(luceneQuote('a"b')).toBe('"a\\"b"');
      expect(luceneQuote('x\\" OR tag:"y')).toBe('"x\\\\\\" OR tag:\\"y"');
    });

    describe('searchNewReleases', () => {
      it('one search: the date range, without partial dates, official, of one type, at most 100', () => {
        service.searchNewReleases('2026-11-21', '2026-12-05', 'album').subscribe();
        const [req] = takeSent();
        expect(req.request.url).toBe('https://musicbrainz.org/ws/2/release-group');
        // The query that was checked against the real API (100 of 100 exact dates in the window).
        expect(req.request.params.get('query')).toBe(
          'firstreleasedate:[2026-11-21 TO 2026-12-05]' +
            ' AND NOT firstreleasedate:[2026-01-01 TO 2026-11-20]' +
            ' AND NOT firstreleasedate:[2026-12-06 TO 2026-12-31]' +
            ' AND primarytype:album AND status:official',
        );
        expect(req.request.params.get('limit')).toBe('100');
        req.flush(emptyResult(0));
      });

      it('only by these artists: quoted, lowercased, without duplicates, sorted (same artists = same cache entry)', () => {
        service.searchNewReleases('2026-10-06', '2026-12-05', 'ep', ['Slowdive', 'radiohead', 'Radiohead ']).subscribe();
        const [req] = takeSent();
        expect(req.request.params.get('query')).toBe(
          'firstreleasedate:[2026-10-06 TO 2026-12-05]' +
            ' AND NOT firstreleasedate:[2026-01-01 TO 2026-10-05]' +
            ' AND NOT firstreleasedate:[2026-12-06 TO 2026-12-31]' +
            ' AND primarytype:ep AND status:official' +
            ' AND (artist:"radiohead" OR artist:"slowdive")',
        );
        req.flush(emptyResult(0));

        vi.advanceTimersByTime(MIN_GAP_MS);
        service.searchNewReleases('2026-10-06', '2026-12-05', 'ep', ['Slowdive', 'Radiohead']).subscribe();
        expect(takeSent().length).toBe(0); // cached: the same URL
      });

      it('is cached for 30 minutes', () => {
        service.searchNewReleases('2026-11-21', '2026-12-05', 'album').subscribe();
        takeSent()[0].flush(emptyResult(0));

        vi.advanceTimersByTime(NEW_RELEASES_TTL_MS - 1);
        service.searchNewReleases('2026-11-21', '2026-12-05', 'album').subscribe();
        expect(takeSent().length).toBe(0);

        vi.advanceTimersByTime(1);
        service.searchNewReleases('2026-11-21', '2026-12-05', 'album').subscribe();
        takeSent()[0].flush(emptyResult(0)); // expired: asked again
      });

      it('goes through the queue like every other request', () => {
        service.searchAlbums('a').subscribe();
        service.searchNewReleases('2026-11-21', '2026-12-05', 'album').subscribe();
        takeSent()[0].flush(emptyResult(0));
        expect(takeSent().length).toBe(0); // waits for the 1.1 s gap
        vi.advanceTimersByTime(MIN_GAP_MS);
        takeSent()[0].flush(emptyResult(0));
      });
    });

    describe('newReleasesQuery at the edges of a year', () => {
      it('a window across New Year excludes the rest of both years', () => {
        expect(newReleasesQuery('2026-11-11', '2027-01-10', 'album')).toBe(
          'firstreleasedate:[2026-11-11 TO 2027-01-10]' +
            ' AND NOT firstreleasedate:[2026-01-01 TO 2026-11-10]' +
            ' AND NOT firstreleasedate:[2027-01-11 TO 2027-12-31]' +
            ' AND primarytype:album AND status:official',
        );
      });

      it('leaves out an empty range when the window starts on 1 January or ends on 31 December', () => {
        expect(newReleasesQuery('2027-01-01', '2027-01-15', 'album')).toBe(
          'firstreleasedate:[2027-01-01 TO 2027-01-15]' +
            ' AND NOT firstreleasedate:[2027-01-16 TO 2027-12-31]' +
            ' AND primarytype:album AND status:official',
        );
        expect(newReleasesQuery('2026-12-17', '2026-12-31', 'album')).toBe(
          'firstreleasedate:[2026-12-17 TO 2026-12-31]' +
            ' AND NOT firstreleasedate:[2026-01-01 TO 2026-12-16]' +
            ' AND primarytype:album AND status:official',
        );
      });

      it('escapes artist names, so a name can’t change the query', () => {
        expect(newReleasesQuery('2026-11-21', '2026-12-05', 'album', ['a" OR artist:"b'])).toContain(
          'AND (artist:"a\\" OR artist:\\"b")',
        );
      });
    });

    it('different types are different requests with their own cache entries', () => {
      service.getArtistReleaseGroups(MBID, ['album', 'ep']).subscribe();
      takeSent()[0].flush({});

      vi.advanceTimersByTime(MIN_GAP_MS);
      service.getArtistReleaseGroups(MBID, ['single']).subscribe();
      const [singles] = takeSent(); // not answered from the albums/EPs cache entry
      expect(singles.request.params.get('type')).toBe('single');
      singles.flush({});
    });

    it('album details are cached for 7 days, not 10 minutes', () => {
      service.getAlbum(MBID).subscribe();
      takeSent()[0].flush({});

      vi.advanceTimersByTime(SEARCH_TTL_MS); // a search would have expired by now
      service.getAlbum(MBID).subscribe();
      expect(takeSent().length).toBe(0);

      vi.advanceTimersByTime(DETAILS_TTL_MS - SEARCH_TTL_MS);
      service.getAlbum(MBID).subscribe();
      expect(takeSent().length).toBe(1);
    });
  });

  describe('stored cache (IndexedDB)', () => {
    const SEARCH_URL = 'https://musicbrainz.org/ws/2/release-group?query=a&fmt=json';

    it('a valid stored response is used without any request (e.g. after a reload)', () => {
      stored.rows.set(SEARCH_URL, { value: emptyResult(5), expiresAt: Date.now() + 60_000 });
      let count = 0;
      service.searchAlbums('a').subscribe((res) => (count = res.count));

      expect(count).toBe(5);
      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0);
    });

    it('after a stored hit, the next call is answered from memory (no second lookup)', () => {
      stored.rows.set(SEARCH_URL, { value: emptyResult(5), expiresAt: Date.now() + 60_000 });
      service.searchAlbums('a').subscribe();
      service.searchAlbums('a').subscribe();
      expect(stored.getCalls).toBe(1);
    });

    it('an expired stored response is ignored: a new request, and the fresh answer is stored', () => {
      stored.rows.set(SEARCH_URL, { value: emptyResult(5), expiresAt: Date.now() - 1 });
      let count = 0;
      service.searchAlbums('a').subscribe((res) => (count = res.count));

      takeSent()[0].flush(emptyResult(6));
      expect(count).toBe(6);
      expect(stored.rows.get(SEARCH_URL)).toEqual({ value: emptyResult(6), expiresAt: Date.now() + SEARCH_TTL_MS });
    });

    it('stores successful responses with their TTL: searches 10 minutes, details 7 days', () => {
      service.searchAlbums('a').subscribe();
      takeSent()[0].flush(emptyResult(1));
      vi.advanceTimersByTime(MIN_GAP_MS);
      service.getAlbum('b1392450-e666-3926-a536-22c65f834433').subscribe();
      takeSent()[0].flush({});

      const [search, album] = [...stored.rows.values()];
      expect(search.expiresAt).toBe(Date.now() - MIN_GAP_MS + SEARCH_TTL_MS);
      expect(album.expiresAt).toBe(Date.now() + DETAILS_TTL_MS);
    });

    it('never stores errors', () => {
      service.searchAlbums('a').subscribe({ error: () => undefined });
      takeSent()[0].flush('', { status: 404, statusText: 'Not Found' });
      expect(stored.rows.size).toBe(0);
    });

    it('survives a "reload": a new service instance answers from storage without a request', () => {
      service.searchAlbums('a').subscribe();
      takeSent()[0].flush(emptyResult(7));

      // A fresh service = a reloaded page: empty memory cache, same storage.
      const reloaded = TestBed.runInInjectionContext(() => new MusicBrainzService());
      let count = 0;
      reloaded.searchAlbums('a').subscribe((res) => (count = res.count));
      expect(count).toBe(7);
      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0);
    });

    it('identical calls during a slow lookup share one lookup and one request', () => {
      const release = stored.hold();
      const received: number[] = [];
      service.searchAlbums('a').subscribe((res) => received.push(res.count));
      service.searchAlbums('a').subscribe((res) => received.push(res.count));
      expect(stored.getCalls).toBe(1);
      expect(takeSent().length).toBe(0); // nothing sent while the lookup runs

      release(); // not stored -> ask MusicBrainz, once
      const sent = takeSent();
      expect(sent.length).toBe(1);
      sent[0].flush(emptyResult(2));
      expect(received).toEqual([2, 2]);
    });

    it('leaving during the lookup means no request is ever sent', () => {
      const release = stored.hold();
      const sub = service.searchAlbums('a').subscribe();
      sub.unsubscribe();

      release();
      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0);
    });
  });

  describe('cache', () => {
    it('a cache hit makes no HTTP call and does not enter the queue', () => {
      const received: number[] = [];
      service.searchAlbums('a').subscribe();
      takeSent()[0].flush(emptyResult(5));

      // Right away (well inside the 1100 ms gap): answered at once, nothing sent.
      service.searchAlbums('a').subscribe((res) => received.push(res.count));
      expect(received).toEqual([5]);
      expect(takeSent().length).toBe(0);

      // The queue's gap was not used up by the hit: a different query goes out as soon as the gap ends.
      service.searchAlbums('b').subscribe();
      vi.advanceTimersByTime(MIN_GAP_MS - 1);
      expect(takeSent().length).toBe(0);
      vi.advanceTimersByTime(1);
      expect(takeSent().length).toBe(1);
    });

    it('a search expires after 10 minutes', () => {
      service.searchAlbums('a').subscribe();
      takeSent()[0].flush(emptyResult(1));

      vi.advanceTimersByTime(SEARCH_TTL_MS - 1);
      service.searchAlbums('a').subscribe();
      expect(takeSent().length).toBe(0); // 1 ms before expiry: still cached

      vi.advanceTimersByTime(1);
      service.searchAlbums('a').subscribe();
      const sent = takeSent();
      expect(sent.length).toBe(1); // expired: a new request
      sent[0].flush(emptyResult(2));

      // ...and the fresh answer is cached again.
      let count = 0;
      service.searchAlbums('a').subscribe((res) => (count = res.count));
      expect(count).toBe(2);
      expect(takeSent().length).toBe(0);
    });

    it('the TTL is a parameter of get(): details can be kept for 7 days', () => {
      const getDetails = () => service['get']<ReleaseGroupSearchResponse>('/release-group/x', {}, DETAILS_TTL_MS);

      getDetails().subscribe();
      takeSent()[0].flush(emptyResult(1));

      vi.advanceTimersByTime(DETAILS_TTL_MS - 1);
      getDetails().subscribe();
      expect(takeSent().length).toBe(0);

      vi.advanceTimersByTime(1);
      getDetails().subscribe();
      expect(takeSent().length).toBe(1);
    });

    it('two simultaneous identical requests make one HTTP call and share the result', () => {
      const received: string[] = [];
      service.searchAlbums('a').subscribe((res) => received.push(`first:${res.count}`));
      service.searchAlbums('a').subscribe((res) => received.push(`second:${res.count}`));

      const sent = takeSent();
      expect(sent.length).toBe(1);
      sent[0].flush(emptyResult(9));
      expect(received).toEqual(['first:9', 'second:9']);

      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0); // the second caller didn't queue a request either
    });

    it('callers sharing a request also share its retries', () => {
      const received: number[] = [];
      service.searchAlbums('a').subscribe((res) => received.push(res.count));
      service.searchAlbums('a').subscribe((res) => received.push(res.count));

      takeSent()[0].flush('', { status: 503, statusText: 'Service Unavailable' });
      vi.advanceTimersByTime(MIN_GAP_MS);
      const sent = takeSent();
      expect(sent.length).toBe(1); // one retry for both callers, not one each
      sent[0].flush(emptyResult(3));
      expect(received).toEqual([3, 3]);
    });

    it('a shared request keeps going while at least one caller is still listening', () => {
      const received: number[] = [];
      const first = service.searchAlbums('a').subscribe();
      service.searchAlbums('a').subscribe((res) => received.push(res.count));

      first.unsubscribe();
      takeSent()[0].flush(emptyResult(4));
      expect(received).toEqual([4]);
    });

    it('queries differing only in case share one request and one cache entry', () => {
      const received: number[] = [];
      service.searchAlbums('Discovery').subscribe((res) => received.push(res.count));
      service.searchAlbums('DISCOVERY').subscribe((res) => received.push(res.count)); // simultaneous

      const sent = takeSent();
      expect(sent.length).toBe(1);
      expect(sent[0].request.params.get('query')).toBe('discovery'); // lowercased in the request
      sent[0].flush(emptyResult(8));

      service.searchAlbums('discovery').subscribe((res) => received.push(res.count)); // later: cache hit
      expect(takeSent().length).toBe(0);
      expect(received).toEqual([8, 8, 8]);
    });

    it('different queries are not mixed up', () => {
      const received: number[] = [];
      service.searchAlbums('a').subscribe((res) => received.push(res.count));
      service.searchAlbums('b').subscribe((res) => received.push(res.count));

      takeSent()[0].flush(emptyResult(1));
      vi.advanceTimersByTime(MIN_GAP_MS);
      takeSent()[0].flush(emptyResult(2));
      expect(received).toEqual([1, 2]);
    });

    it('errors are never cached: the next call sends a new request', () => {
      let error: unknown;
      service.searchAlbums('a').subscribe({ error: (e) => (error = e) });
      takeSent()[0].flush('', { status: 404, statusText: 'Not Found' });
      expect(error).toBeInstanceOf(MusicBrainzError);

      vi.advanceTimersByTime(MIN_GAP_MS);
      let count = 0;
      service.searchAlbums('a').subscribe((res) => (count = res.count));
      const sent = takeSent();
      expect(sent.length).toBe(1); // not answered from cache, not stuck as "in flight"
      sent[0].flush(emptyResult(6));
      expect(count).toBe(6);
    });

    it('after all retries fail, nothing is cached either', () => {
      service.searchAlbums('a').subscribe({ error: () => undefined });
      takeSent()[0].flush('', { status: 503, statusText: 'Service Unavailable' });
      for (const wait of [MIN_GAP_MS, 2000, 4000]) {
        vi.advanceTimersByTime(wait);
        takeSent()[0].flush('', { status: 503, statusText: 'Service Unavailable' });
      }

      service.searchAlbums('a').subscribe({ error: () => undefined });
      vi.advanceTimersByTime(MIN_GAP_MS); // the last attempt was just sent, so wait out the gap
      expect(takeSent().length).toBe(1); // a fresh request, not a cached failure
    });
  });

  describe('retries', () => {
    const busy = (req: { flush: (b: string, o: object) => void }, headers: Record<string, string> = {}) =>
      req.flush('', { status: 503, statusText: 'Service Unavailable', headers });

    /** Moves time forward by `ms` and asserts nothing was sent before the last millisecond. */
    const expectSentExactlyAfter = (ms: number) => {
      vi.advanceTimersByTime(ms - 1);
      expect(takeSent().length).toBe(0);
      vi.advanceTimersByTime(1);
      const sent = takeSent();
      expect(sent.length).toBe(1);
      return sent[0];
    };

    it('503 then success: retries as soon as the queue allows (1.1 s), and the caller gets the result', () => {
      const received: number[] = [];
      service.searchAlbums('a').subscribe((res) => received.push(res.count));

      busy(takeSent()[0]);
      expect(received).toEqual([]); // the caller doesn't see the 503

      // No extra delay, but never sooner than the queue gap after the failed request.
      expectSentExactlyAfter(MIN_GAP_MS).flush(emptyResult(7));
      expect(received).toEqual([7]);
    });

    it('503 with Retry-After: waits as long as the header says', () => {
      service.searchAlbums('a').subscribe();

      busy(takeSent()[0], { 'Retry-After': '5' });
      expectSentExactlyAfter(5000).flush(emptyResult(0));
    });

    it('caps a huge Retry-After at 30 s', () => {
      service.searchAlbums('a').subscribe();

      busy(takeSent()[0], { 'Retry-After': '3600' });
      expectSentExactlyAfter(30_000).flush(emptyResult(0));
    });

    it('a 503 that arrives after the gap is retried at once (no extra waiting)', () => {
      service.searchAlbums('a').subscribe();

      const [first] = takeSent();
      vi.advanceTimersByTime(1500); // MusicBrainz took 1.5 s to say 503: the gap has passed
      busy(first);
      vi.advanceTimersByTime(0); // let the 0 ms retry timer fire
      const sent = takeSent();
      expect(sent.length).toBe(1);
      sent[0].flush(emptyResult(0));
    });

    it('ignores a Retry-After it cannot read and falls back to backoff', () => {
      service.searchAlbums('a').subscribe();

      busy(takeSent()[0], { 'Retry-After': 'soon' });
      expectSentExactlyAfter(MIN_GAP_MS).flush(emptyResult(0));
    });

    it('a network error (status 0) is retried like a 503', () => {
      service.searchAlbums('a').subscribe();

      takeSent()[0].error(new ProgressEvent('error')); // what a CORS-blocked response looks like
      expectSentExactlyAfter(MIN_GAP_MS).flush(emptyResult(0));
    });

    it('a status-0 error while offline is not retried and gives the "offline" error', () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      let error: unknown;
      service.searchAlbums('a').subscribe({ error: (e) => (error = e) });

      takeSent()[0].error(new ProgressEvent('error'));
      expect(error).toBeInstanceOf(MusicBrainzError);
      expect((error as MusicBrainzError).kind).toBe('offline');
      expect((error as MusicBrainzError).message).toBe("You're offline. Check your connection.");

      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0); // no retry
    });

    it('3 failures after the first try: retries after the gap, then 2 s, then 4 s, then a clear error', () => {
      let error: unknown;
      service.searchAlbums('a').subscribe({ error: (e) => (error = e) });

      busy(takeSent()[0]); // attempt 1
      busy(expectSentExactlyAfter(MIN_GAP_MS)); // retry 1: no extra delay, just the queue gap
      busy(expectSentExactlyAfter(2000)); // retry 2
      expect(error).toBeUndefined(); // still trying
      busy(expectSentExactlyAfter(4000)); // retry 3 (the last)

      expect(error).toBeInstanceOf(MusicBrainzError);
      expect((error as MusicBrainzError).kind).toBe('busy');
      expect((error as MusicBrainzError).message).toBe('MusicBrainz is busy, try again in a moment.');

      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0); // gave up for good: 4 requests in total
    });

    it('404 is not retried', () => {
      let error: unknown;
      service.searchAlbums('a').subscribe({ error: (e) => (error = e) });

      takeSent()[0].flush('', { status: 404, statusText: 'Not Found' });
      expect((error as MusicBrainzError).kind).toBe('not-found');

      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0);
    });

    it('400 is not retried', () => {
      let error: unknown;
      service.searchAlbums('a').subscribe({ error: (e) => (error = e) });

      takeSent()[0].flush('', { status: 400, statusText: 'Bad Request' });
      expect((error as MusicBrainzError).kind).toBe('bad-request');

      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0);
    });

    it('a retry goes to the back of the queue and keeps the 1.1 s gap', () => {
      const received: string[] = [];
      service.searchAlbums('A').subscribe(() => received.push('A'));
      service.searchAlbums('B').subscribe(() => received.push('B'));

      // t = 0: A goes out and fails with "retry immediately". B is already waiting in the queue.
      busy(takeSent()[0], { 'Retry-After': '0' });

      // A's retry is ready at once, but it must queue up behind B and respect the gap.
      vi.advanceTimersByTime(MIN_GAP_MS - 1);
      expect(takeSent().length).toBe(0);
      vi.advanceTimersByTime(1); // t = 1100: B goes first
      const [b] = takeSent();
      expect(b.request.params.get('query')).toBe('b'); // queries are lowercased
      b.flush(emptyResult(0));

      vi.advanceTimersByTime(MIN_GAP_MS - 1);
      expect(takeSent().length).toBe(0);
      vi.advanceTimersByTime(1); // t = 2200: A's retry
      const [a] = takeSent();
      expect(a.request.params.get('query')).toBe('a');
      a.flush(emptyResult(0));

      expect(received).toEqual(['B', 'A']);
    });

    it('leaving while waiting to retry cancels the retry', () => {
      const sub = service.searchAlbums('a').subscribe();

      busy(takeSent()[0]);
      sub.unsubscribe();

      vi.advanceTimersByTime(60_000);
      expect(takeSent().length).toBe(0);
    });
  });
});
