import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MusicBrainzError } from './musicbrainz.errors';
import { MIN_GAP_MS, MusicBrainzService } from './musicbrainz.service';
import { ReleaseGroupSearchResponse } from './musicbrainz.models';

const emptyResult = (count: number): ReleaseGroupSearchResponse => ({
  count,
  offset: 0,
  'release-groups': [],
});

describe('MusicBrainzService queue', () => {
  let service: MusicBrainzService;
  let httpMock: HttpTestingController;

  /** Takes all requests sent since the last call (HttpTestingController collects them). */
  const takeSent = () => httpMock.match(() => true);

  beforeEach(() => {
    // Fake timers: time only moves when we call vi.advanceTimersByTime().
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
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

    it('503 then success: waits 2 s, retries, and the caller gets the result', () => {
      const received: number[] = [];
      service.searchAlbums('a').subscribe((res) => received.push(res.count));

      busy(takeSent()[0]);
      expect(received).toEqual([]); // the caller doesn't see the 503

      expectSentExactlyAfter(2000).flush(emptyResult(7));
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

    it('ignores a Retry-After it cannot read and falls back to backoff', () => {
      service.searchAlbums('a').subscribe();

      busy(takeSent()[0], { 'Retry-After': 'soon' });
      expectSentExactlyAfter(2000).flush(emptyResult(0));
    });

    it('a network error (status 0) is retried like a 503', () => {
      service.searchAlbums('a').subscribe();

      takeSent()[0].error(new ProgressEvent('error')); // what a CORS-blocked response looks like
      expectSentExactlyAfter(2000).flush(emptyResult(0));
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

    it('3 failures after the first try: backs off 2 s, 4 s, 8 s, then a clear error', () => {
      let error: unknown;
      service.searchAlbums('a').subscribe({ error: (e) => (error = e) });

      busy(takeSent()[0]); // attempt 1
      busy(expectSentExactlyAfter(2000)); // retry 1
      busy(expectSentExactlyAfter(4000)); // retry 2
      expect(error).toBeUndefined(); // still trying
      busy(expectSentExactlyAfter(8000)); // retry 3 (the last)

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
      expect(b.request.params.get('query')).toBe('B');
      b.flush(emptyResult(0));

      vi.advanceTimersByTime(MIN_GAP_MS - 1);
      expect(takeSent().length).toBe(0);
      vi.advanceTimersByTime(1); // t = 2200: A's retry
      const [a] = takeSent();
      expect(a.request.params.get('query')).toBe('A');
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
