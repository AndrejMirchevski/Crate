import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MUSICBRAINZ_DEBUG } from './musicbrainz.debug';
import { MIN_GAP_MS, MusicBrainzService } from './musicbrainz.service';
import { PersistentCache } from './persistent-cache';
import { FakePersistentCache } from './persistent-cache.fake';

const result = { count: 1, offset: 0, 'release-groups': [] };

describe('MusicBrainzService timing logs', () => {
  let service: MusicBrainzService;
  let httpMock: HttpTestingController;
  let log: ReturnType<typeof vi.spyOn>;
  let stored: FakePersistentCache;

  const setup = (debug: boolean) => {
    stored = new FakePersistentCache();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MUSICBRAINZ_DEBUG, useValue: debug },
        { provide: PersistentCache, useValue: stored },
      ],
    });
    service = TestBed.inject(MusicBrainzService);
    httpMock = TestBed.inject(HttpTestingController);
  };
  const takeSent = () => httpMock.match(() => true);
  const lines = () => log.mock.calls.map((call: unknown[]) => String(call[0]));

  beforeEach(() => {
    // Also fake performance.now(), which the logs use: time then starts at 0 and only moves when we say.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('logs nothing when switched off (production)', () => {
    setup(false);
    service.searchAlbums('a').subscribe();
    takeSent()[0].flush(result);
    service.searchAlbums('a').subscribe(); // cache hit
    expect(log).not.toHaveBeenCalled();
  });

  it('a miss: one line with queue wait, response time and status; the caller still gets the result', () => {
    setup(true);
    let received: unknown;
    service.searchAlbums('a').subscribe((r) => (received = r));

    vi.advanceTimersByTime(300); // MusicBrainz takes 0.3 s to answer
    takeSent()[0].flush(result);

    expect(received).toEqual(result); // behaviour unchanged
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatch(/^\[MB #\d+\] t=0\.00s MISS \/release-group query=a -> ok after 0\.30s, 0 retries/);
    expect(lines()[0]).toContain('| #1: 0 ahead, queue 0.00s, response 0.30s -> 200');
  });

  it('shows the time spent waiting behind another request', () => {
    setup(true);
    service.searchAlbums('a').subscribe();
    service.searchAlbums('b').subscribe();
    takeSent()[0].flush(result);

    vi.advanceTimersByTime(MIN_GAP_MS); // b goes out at 1.1 s
    vi.advanceTimersByTime(200);
    takeSent()[0].flush(result);

    expect(lines()[1]).toContain('MISS /release-group query=b -> ok after 1.30s');
    expect(lines()[1]).toContain('#1: 1 ahead, queue 1.10s, response 0.20s -> 200');
  });

  it('shows each retry: status, how long it waited and why', () => {
    setup(true);
    service.searchAlbums('a').subscribe();
    takeSent()[0].flush('', { status: 503, statusText: 'Service Unavailable' });
    vi.advanceTimersByTime(MIN_GAP_MS); // first retry: no extra delay, waits only for the queue gap
    takeSent()[0].flush('', { status: 503, statusText: 'Service Unavailable', headers: { 'Retry-After': '3' } });
    vi.advanceTimersByTime(3000);
    takeSent()[0].flush(result);

    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('-> ok after 4.10s, 2 retries');
    expect(lines()[0]).toContain(
      '#1: 0 ahead, queue 0.00s, response 0.00s -> 503 | retry in 0.00s (503, backoff)' +
        // "1 ahead": the retry waits behind its own failed attempt, which is still in its 1.1 s gap.
        ' | #2: 1 ahead, queue 1.10s, response 0.00s -> 503 | retry in 3.00s (503, Retry-After)' +
        ' | #3: 0 ahead, queue 0.00s, response 0.00s -> 200',
    );
  });

  it('shows errors with their kind', () => {
    setup(true);
    service.searchAlbums('a').subscribe({ error: () => undefined });
    takeSent()[0].flush('', { status: 404, statusText: 'Not Found' });
    expect(lines()[0]).toContain('-> error (not-found)');
    expect(lines()[0]).toContain('-> 404');
  });

  it('logs cache hits and shared requests (no network)', () => {
    setup(true);
    service.searchAlbums('a').subscribe();
    service.searchAlbums('a').subscribe(); // same URL at the same time
    takeSent()[0].flush(result);
    service.searchAlbums('a').subscribe(); // later: from the cache

    expect(lines()[0]).toContain('SHARED /release-group query=a');
    expect(lines()[1]).toContain('MISS /release-group query=a -> ok');
    expect(lines()[2]).toContain('CACHE HIT /release-group query=a');
  });

  it('counts a retry that was cancelled while waiting', () => {
    setup(true);
    const sub = service.searchAlbums('a').subscribe();
    takeSent()[0].flush('', { status: 503, statusText: 'Service Unavailable', headers: { 'Retry-After': '2' } });
    vi.advanceTimersByTime(500);
    sub.unsubscribe(); // e.g. the user typed on before the retry

    expect(lines()[0]).toContain('-> cancelled after 0.50s, 1 retry');
    expect(lines()[0]).toContain('retry in 2.00s (503, Retry-After)');
  });

  it('logs a hit in the stored (IndexedDB) cache', () => {
    setup(true);
    stored.rows.set('https://musicbrainz.org/ws/2/release-group?query=a&fmt=json', {
      value: result,
      expiresAt: Date.now() + 60_000,
    });
    service.searchAlbums('a').subscribe();
    expect(lines()).toEqual([expect.stringContaining('STORED HIT /release-group query=a')]);
  });

  it('shows where a cancelled request was: still waiting in the queue', () => {
    setup(true);
    service.searchAlbums('a').subscribe();
    const b = service.searchAlbums('b').subscribe();
    vi.advanceTimersByTime(500);
    b.unsubscribe(); // e.g. the user typed something else

    expect(lines()[0]).toContain('MISS /release-group query=b -> cancelled after 0.50s');
    expect(lines()[0]).toContain('1 ahead, waited 0.50s in queue, never sent');
    takeSent()[0].flush(result);
  });
});
