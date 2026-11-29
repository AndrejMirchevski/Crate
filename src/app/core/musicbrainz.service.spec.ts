import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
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

    takeSent()[0].flush('', { status: 503, statusText: 'Service Unavailable' });
    expect(error).toBeTruthy(); // the caller sees the error

    vi.advanceTimersByTime(MIN_GAP_MS);
    const sent = takeSent();
    expect(sent.length).toBe(1); // the queue didn't die
    expect(sent[0].request.params.get('query')).toBe('good');
    sent[0].flush(emptyResult(0));
  });
});
