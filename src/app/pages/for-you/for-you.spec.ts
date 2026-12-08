import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';
import { ForYou } from './for-you';
import { AuthService, AuthUser } from '../../core/auth.service';
import { CandidatesService } from '../../core/candidates.service';
import { DismissalsService } from '../../core/dismissals.service';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { RatingsError, RatingsService, UserRating } from '../../core/ratings.service';
import { Candidate, TasteProfile } from '../../core/recommendation-scoring';

/** One of my ratings. */
const mine = (n: number, score: number, artist: string, genres: string[]): UserRating => ({
  id: `r${n}`,
  releaseGroupMbid: `rated-${n}`,
  score,
  review: null,
  createdAt: `2026-11-0${n}T10:00:00Z`,
  album: { title: `Rated ${n}`, artist, year: 2000, type: 'Album', genres },
  likeCount: 0,
  likedByMe: false,
});

const FIVE_RATINGS = [
  mine(1, 5, 'Radiohead', ['art rock', 'shoegaze']),
  mine(2, 4.5, 'Slowdive', ['shoegaze']),
  mine(3, 4.5, 'Radiohead', ['art rock']),
  mine(4, 3, 'Pop Act', ['pop']),
  mine(5, 2, 'Pop Act', ['pop']),
];

/**
 * Ten ratings (enough to unlock), average 3.8: Radiohead, Slowdive, art rock and shoegaze
 * above it, pop below. The second five repeat the scores on older ratings, so the favourites
 * stay the first five.
 */
const TEN_RATINGS = [
  ...FIVE_RATINGS,
  ...FIVE_RATINGS.map((r) => ({
    ...r,
    id: `${r.id}-older`,
    releaseGroupMbid: `${r.releaseGroupMbid}-older`,
    createdAt: r.createdAt.replace('2026-11', '2026-10'),
  })),
];

/** A candidate that scores well: by a liked artist, so "Because you rated Rated 1 5★". */
const byRadiohead = (n: number): Candidate => ({
  mbid: `rh-${n}`,
  title: `Radiohead Album ${n}`,
  artists: [{ id: 'rh', name: 'Radiohead' }],
  artistCredit: 'Radiohead',
  year: 1990 + n,
  type: 'Album',
  genres: [],
  crate: null,
  sources: ['liked-artist'],
});

/** Shoegaze albums by different artists, scoring by genre. */
const shoegaze = (n: number): Candidate => ({
  mbid: `sg-${n}`,
  title: `Shoegaze Album ${n}`,
  artists: [{ id: `a${n}`, name: `Band ${n}` }],
  artistCredit: `Band ${n}`,
  year: 1991,
  type: 'Album',
  genres: ['shoegaze'],
  crate: null,
  sources: ['genre'],
});

describe('For you page', () => {
  const user = signal<AuthUser | null>({ id: 'me', email: 'me@example.com' });
  let getUserRatings: ReturnType<typeof vi.fn>;
  let getMine: ReturnType<typeof vi.fn>;
  let dismiss: ReturnType<typeof vi.fn>;
  let getCandidates: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    user.set({ id: 'me', email: 'me@example.com' });
    getUserRatings = vi.fn(async () => TEN_RATINGS);
    getMine = vi.fn(async () => new Set<string>());
    dismiss = vi.fn(async () => undefined);
    getCandidates = vi.fn((): Observable<Candidate[]> => of([shoegaze(1), byRadiohead(1)]));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { user, isLoggedIn: computed(() => user() !== null) } },
        { provide: RatingsService, useValue: { getUserRatings } },
        { provide: DismissalsService, useValue: { getMine, dismiss } },
        { provide: CandidatesService, useValue: { getCandidates } },
      ],
    });
  });

  const open = async () => {
    const fixture = TestBed.createComponent(ForYou);
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const text = (selector: string) => el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const titles = () => [...el.querySelectorAll('.album-title')].map((a) => a.textContent!.trim());
    const dismissButton = (title: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="Not interested in ${title}"]`)!;
    return { fixture, el, settle, text, titles, dismissButton };
  };

  describe('the steps', () => {
    it('loads my ratings and dismissals, builds my profile and asks for candidates with it', async () => {
      getMine.mockResolvedValue(new Set(['old-dismissal']));
      await open();
      expect(getUserRatings).toHaveBeenCalledWith('me');
      const [profile, dismissed] = getCandidates.mock.calls[0] as [TasteProfile, Set<string>];
      expect(profile.ratingCount).toBe(10);
      expect(profile.likedArtists.map((a) => a.name)).toEqual(['Radiohead', 'Slowdive']);
      expect(profile.ratedMbids.has('rated-1')).toBe(true);
      expect(dismissed).toEqual(new Set(['old-dismissal']));
    });

    it('shows the scored candidates best first, with cover, title link, artist, year and reason', async () => {
      const { el, titles } = await open();
      // Radiohead album: liked-artist bonus 2 → first. Shoegaze album: genre match 1 → second.
      expect(titles()).toEqual(['Radiohead Album 1', 'Shoegaze Album 1']);

      const first = el.querySelector('.recommendations li')!;
      expect(first.querySelector('img')!.getAttribute('src')).toBe('https://coverartarchive.org/release-group/rh-1/front-250');
      expect(first.querySelector('.album-title')!.getAttribute('href')).toBe('/album/rh-1');
      expect(first.querySelector('.meta')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Radiohead · 1991');
      expect(first.querySelector('.reason')!.textContent).toBe('Because you rated Rated 1 5★');
      expect(el.querySelectorAll('.reason')[1].textContent).toBe('Matches your taste for shoegaze');
    });

    it('shows at most 10', async () => {
      getCandidates.mockReturnValue(of(Array.from({ length: 14 }, (_, i) => shoegaze(i + 1))));
      const { titles } = await open();
      expect(titles()).toHaveLength(10);
    });

    it('leaves out candidates that score too low (e.g. only disliked genres)', async () => {
      getCandidates.mockReturnValue(of([{ ...shoegaze(1), genres: ['pop'] }, byRadiohead(1)]));
      const { titles } = await open();
      expect(titles()).toEqual(['Radiohead Album 1']);
    });
  });

  describe('locked below 10 ratings', () => {
    it('says how many more ratings are needed, links to search, and makes no MusicBrainz calls', async () => {
      getUserRatings.mockResolvedValue(TEN_RATINGS.slice(0, 8));
      const { el, text } = await open();
      expect(text('.locked')).toBe('Rate 2 more albums to get recommendations. Search for albums to rate');
      expect(el.querySelector('.locked a')!.getAttribute('href')).toBe('/search');
      expect(getCandidates).not.toHaveBeenCalled();
    });

    it('says "1 more album" in the singular', async () => {
      getUserRatings.mockResolvedValue(TEN_RATINGS.slice(0, 9));
      const { text } = await open();
      expect(text('.locked')).toContain('Rate 1 more album to get');
    });
  });

  describe('states', () => {
    it('shows a skeleton with "Finding albums for you…" while candidates are being found', async () => {
      getCandidates.mockReturnValue(new Subject<Candidate[]>());
      const { el, text } = await open();
      expect(text('.intro')).toBe('Finding albums for you…');
      expect(text('[role="status"]')).toBe('Finding albums for you…');
      expect(el.querySelectorAll('app-release-group-list-skeleton li').length).toBe(10);
    });

    it('shows an empty state when nothing is good enough', async () => {
      getCandidates.mockReturnValue(of([]));
      const { text } = await open();
      expect(text('.empty')).toBe('No recommendations right now. Rate a few more albums, or check back later.');
    });

    it('shows an error with "Try again", which starts over', async () => {
      getUserRatings
        .mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."))
        .mockResolvedValue(TEN_RATINGS);
      const { el, text, settle, titles } = await open();
      expect(text('[role="alert"]')).toBe("Can't reach the server. Check your connection.");

      el.querySelector('button')!.click();
      await settle();
      expect(titles()).toHaveLength(2);
    });

    it('a candidates error is shown too', async () => {
      getCandidates.mockReturnValue(throwError(() => new MusicBrainzError('busy')));
      const { text } = await open();
      expect(text('[role="alert"]')).toBe('MusicBrainz is busy, try again in a moment.');
    });
  });

  describe('Not interested', () => {
    it('hides it at once, saves the dismissal, and the 11th moves up', async () => {
      // Ten shoegaze albums (score 1.0 each) and an 11th that scores lower: only Crate, 0.5.
      const eleventh: Candidate = { ...shoegaze(11), mbid: 'crate-pick', title: 'Crate Pick', genres: [], crate: { average: 4, count: 5 } };
      getCandidates.mockReturnValue(of([...Array.from({ length: 10 }, (_, i) => shoegaze(i + 1)), eleventh]));
      const { titles, dismissButton, settle } = await open();
      expect(titles()).toHaveLength(10);
      expect(titles()).not.toContain('Crate Pick');

      dismissButton('Shoegaze Album 1').click();
      await settle();
      expect(dismiss).toHaveBeenCalledWith('sg-1');
      expect(titles()).not.toContain('Shoegaze Album 1');
      expect(titles().at(-1)).toBe('Crate Pick');
      expect(titles()).toHaveLength(10);
    });

    it('has an accessible label naming the album', async () => {
      const { dismissButton } = await open();
      expect(dismissButton('Radiohead Album 1').textContent!.trim()).toBe('Not interested');
    });

    it('if saving fails, the album comes back with an error message', async () => {
      dismiss.mockRejectedValue(new RatingsError('Your session has expired. Log in again.'));
      const { titles, dismissButton, settle, text } = await open();
      dismissButton('Shoegaze Album 1').click();
      await settle();
      expect(titles()).toContain('Shoegaze Album 1');
      expect(text('[role="alert"]')).toBe(
        'Couldn\'t hide "Shoegaze Album 1": Your session has expired. Log in again.',
      );
    });
  });
});
