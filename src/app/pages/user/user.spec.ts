import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { LONG_REVIEW_LENGTH, User, sortRatings } from './user';
import { AuthService, AuthUser, Profile } from '../../core/auth.service';
import { ProfilesService } from '../../core/profiles.service';
import { RatingsError, RatingsService, UserRating } from '../../core/ratings.service';

const ANDREJ: Profile = { id: 'u-andrej', username: 'andrej', created_at: '2026-03-15T10:00:00Z' };
const MARIA: Profile = { id: 'u-maria', username: 'maria', created_at: '2026-06-01T10:00:00Z' };

const rating = (id: string, extra: Partial<UserRating> = {}): UserRating => ({
  id,
  releaseGroupMbid: `mbid-${id}`,
  score: 4,
  review: null,
  createdAt: '2026-11-01T10:00:00Z',
  album: { title: `Album ${id}`, artist: 'Radiohead', year: 1997, type: 'Album', genres: [] },
  ...extra,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

describe('User page', () => {
  let getByUsername: ReturnType<typeof vi.fn>;
  let getUserRatings: ReturnType<typeof vi.fn>;
  const me = signal<AuthUser | null>(null);

  beforeEach(() => {
    me.set(null);
    getByUsername = vi.fn(async (name: string) => ({ andrej: ANDREJ, maria: MARIA })[name.toLowerCase()] ?? null);
    getUserRatings = vi.fn(async () => [] as UserRating[]);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ProfilesService, useValue: { getByUsername } },
        { provide: RatingsService, useValue: { getUserRatings } },
        { provide: AuthService, useValue: { user: me, isLoggedIn: computed(() => me() !== null) } },
      ],
    });
  });

  const open = async (username: string) => {
    const fixture = TestBed.createComponent(User);
    fixture.componentRef.setInput('username', username);
    // Pending promises first (the lookups are async), then Angular's rendering.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const text = (selector: string) => el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const titles = () => [...el.querySelectorAll('.album-title')].map((a) => a.textContent!.trim());
    const goTo = async (next: string) => {
      fixture.componentRef.setInput('username', next);
      await settle();
    };
    const sortBy = async (value: string) => {
      const select = el.querySelector('select')!;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await settle();
    };
    return { fixture, el, settle, text, titles, goTo, sortBy };
  };

  describe('profile', () => {
    it('shows username, member since, number of ratings and average score given', async () => {
      getUserRatings.mockResolvedValue([rating('a', { score: 5 }), rating('b', { score: 4 }), rating('c', { score: 4.5 })]);
      const { text } = await open('andrej');

      expect(getByUsername).toHaveBeenCalledWith('andrej');
      expect(getUserRatings).toHaveBeenCalledWith('u-andrej');
      expect(text('h1')).toBe('andrej');
      expect(text('.profile .meta')).toBe('Member since March 2026 · 3 ratings · average 4.5');
    });

    it('says "1 rating" in the singular', async () => {
      getUserRatings.mockResolvedValue([rating('a')]);
      const { text } = await open('andrej');
      expect(text('.profile .meta')).toContain('· 1 rating ·');
    });

    it('says "Your ratings" on my own profile and "Ratings" on others', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      const mine = await open('andrej');
      expect(mine.text('.ratings h2')).toBe('Your ratings');

      const theirs = await open('maria');
      expect(theirs.text('.ratings h2')).toBe('Ratings');
    });

    it('sets the tab title to "<username> · Crate", and updates it on another profile', async () => {
      const title = TestBed.inject(Title);
      const { goTo } = await open('andrej');
      expect(title.getTitle()).toBe('andrej · Crate');
      await goTo('maria');
      expect(title.getTitle()).toBe('maria · Crate');
    });
  });

  describe('states', () => {
    it('shows a skeleton with a status for screen readers while loading, then the ratings', async () => {
      const pending = deferred<UserRating[]>();
      getUserRatings.mockReturnValue(pending.promise);
      const { el, text, settle } = await open('andrej');

      // The profile is there; its ratings are still loading.
      expect(text('h1')).toBe('andrej');
      expect(text('.ratings [role="status"]')).toBe('Loading ratings…');
      expect(el.querySelectorAll('.ratings app-release-group-list-skeleton li').length).toBe(5);
      expect(text('.profile .meta')).toBe('Member since March 2026'); // no count until loaded

      pending.resolve([rating('a')]);
      await settle();
      expect(el.querySelector('.skeleton')).toBeNull();
      expect(el.querySelectorAll('.rating-list li').length).toBe(1);
    });

    it('shows a skeleton for the whole page while the profile is loading', async () => {
      const pending = deferred<Profile | null>();
      getByUsername.mockReturnValue(pending.promise);
      const { el, text } = await open('andrej');
      expect(text('[role="status"]')).toBe('Loading profile…');
      expect(el.querySelector('h1')).toBeNull();
      expect(getUserRatings).not.toHaveBeenCalled();
    });

    it('shows "not found" for an unknown username, without loading ratings', async () => {
      const { text } = await open('nobody');
      expect(text('h1')).toBe('User not found');
      expect(getUserRatings).not.toHaveBeenCalled();
    });

    it('shows "No ratings yet." for a user without ratings', async () => {
      const { el, text } = await open('andrej');
      expect(text('.ratings')).toContain('No ratings yet.');
      expect(el.querySelector('select')).toBeNull(); // nothing to sort
      expect(text('.profile .meta')).toBe('Member since March 2026 · 0 ratings');
    });

    it('shows a profile error with "Try again", which loads again', async () => {
      getByUsername
        .mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."))
        .mockResolvedValueOnce(ANDREJ);
      getUserRatings.mockResolvedValue([rating('a')]);
      const { el, text, settle } = await open('andrej');
      expect(text('[role="alert"]')).toBe("Can't reach the server. Check your connection.");

      el.querySelector('button')!.click();
      await settle();
      expect(text('h1')).toBe('andrej');
      expect(el.querySelectorAll('.rating-list li').length).toBe(1);
    });

    it('a ratings error only affects the ratings, with "Try again"', async () => {
      getUserRatings
        .mockRejectedValueOnce(new RatingsError('Something went wrong. Please try again.'))
        .mockResolvedValueOnce([rating('a')]);
      const { el, text, settle } = await open('andrej');
      expect(text('h1')).toBe('andrej');
      expect(text('.ratings [role="alert"]')).toBe('Something went wrong. Please try again.');

      el.querySelector<HTMLButtonElement>('.ratings button')!.click();
      await settle();
      expect(el.querySelectorAll('.rating-list li').length).toBe(1);
    });

    it('switching to another user loads that user, without showing the first one’s ratings', async () => {
      getUserRatings.mockImplementation(async (id: string) => [rating(id === 'u-maria' ? 'maria-album' : 'andrej-album')]);
      const { titles, goTo, text } = await open('andrej');
      expect(titles()).toEqual(['Album andrej-album']);

      await goTo('maria');
      expect(text('h1')).toBe('maria');
      expect(titles()).toEqual(['Album maria-album']);
    });
  });

  describe('rating list', () => {
    it('shows cover (Cover Art Archive), title linking to the album, artist, year, stars and date', async () => {
      getUserRatings.mockResolvedValue([rating('a', { score: 3.5, createdAt: '2026-11-20T10:00:00Z' })]);
      const { el, text } = await open('andrej');
      const item = el.querySelector('.rating-list li')!;

      expect(item.querySelector('img')!.getAttribute('src')).toBe(
        'https://coverartarchive.org/release-group/mbid-a/front-250',
      );
      expect(item.querySelector('.album-title')!.getAttribute('href')).toBe('/album/mbid-a');
      expect(text('.details .meta')).toBe('Radiohead · 1997');
      expect(item.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('3.5 out of 5 stars');
      expect(item.querySelector('time')!.textContent).toBe('Nov 20, 2026');
    });

    it('leaves out the year when the snapshot has none, and shows a placeholder for a missing cover', async () => {
      getUserRatings.mockResolvedValue([
        rating('a', { album: { title: 'No Year', artist: 'Someone', year: null, type: null, genres: [] } }),
      ]);
      const { el, text, settle } = await open('andrej');
      expect(text('.details .meta')).toBe('Someone');

      el.querySelector('.rating-list img')!.dispatchEvent(new Event('error'));
      await settle();
      expect(el.querySelector('.rating-list img')).toBeNull();
      // The shared <app-cover> now shows a generated vaporwave cover instead of a grey box.
      expect(el.querySelector('.rating-list app-cover svg')).toBeTruthy();
    });

    it('never asks MusicBrainz: the page only uses the ratings and profile services', async () => {
      getUserRatings.mockResolvedValue([rating('a'), rating('b')]);
      await open('andrej');
      // MusicBrainzService isn't provided at all; if the page used it, creating it would
      // need HttpClient and fail. Everything shown comes from the album snapshot.
      expect(getUserRatings).toHaveBeenCalledTimes(1);
    });
  });

  describe('sorting', () => {
    const ratings = [
      rating('old-5', { score: 5, createdAt: '2026-01-01T10:00:00Z' }),
      rating('new-3', { score: 3, createdAt: '2026-11-01T10:00:00Z' }),
      rating('mid-5', { score: 5, createdAt: '2026-06-01T10:00:00Z' }),
      rating('mid-1', { score: 1, createdAt: '2026-05-01T10:00:00Z' }),
    ];

    it('defaults to newest first', async () => {
      getUserRatings.mockResolvedValue(ratings);
      const { titles } = await open('andrej');
      expect(titles()).toEqual(['Album new-3', 'Album mid-5', 'Album mid-1', 'Album old-5']);
    });

    it('sorts by score high to low, newest first among equal scores', async () => {
      getUserRatings.mockResolvedValue(ratings);
      const { titles, sortBy } = await open('andrej');
      await sortBy('high');
      expect(titles()).toEqual(['Album mid-5', 'Album old-5', 'Album new-3', 'Album mid-1']);
    });

    it('sorts by score low to high, and back to newest', async () => {
      getUserRatings.mockResolvedValue(ratings);
      const { titles, sortBy } = await open('andrej');
      await sortBy('low');
      expect(titles()).toEqual(['Album mid-1', 'Album new-3', 'Album mid-5', 'Album old-5']);
      await sortBy('newest');
      expect(titles()[0]).toBe('Album new-3');
    });

    it('sortRatings returns a copy and leaves the input order alone', () => {
      const input = [...ratings];
      sortRatings(input, 'high');
      expect(input.map((r) => r.id)).toEqual(ratings.map((r) => r.id));
    });
  });

  describe('reviews', () => {
    const longReview = 'x'.repeat(LONG_REVIEW_LENGTH + 1);

    it('shows a short review in full, with no "Show more"', async () => {
      getUserRatings.mockResolvedValue([rating('a', { review: 'Great.\nReally.' })]);
      const { el, text } = await open('andrej');
      expect(el.querySelector('.review-text')!.textContent).toBe('Great.\nReally.');
      expect(el.querySelector('.review-text')!.classList.contains('collapsed')).toBe(false);
      expect(text('.rating-list')).not.toContain('Show more');
    });

    it('shows nothing for a rating without a review', async () => {
      getUserRatings.mockResolvedValue([rating('a')]);
      const { el } = await open('andrej');
      expect(el.querySelector('.review-text')).toBeNull();
    });

    it('collapses a long review, and "Show more" / "Show less" toggles it with aria-expanded', async () => {
      getUserRatings.mockResolvedValue([rating('a', { review: longReview })]);
      const { el, settle } = await open('andrej');
      const review = () => el.querySelector('.review-text')!;
      const button = () => el.querySelector<HTMLButtonElement>('.link-button')!;

      expect(review().classList.contains('collapsed')).toBe(true);
      expect(button().textContent!.trim()).toBe('Show more');
      expect(button().getAttribute('aria-expanded')).toBe('false');
      expect(button().getAttribute('aria-controls')).toBe(review().id);

      button().click();
      await settle();
      expect(review().classList.contains('collapsed')).toBe(false);
      expect(button().textContent!.trim()).toBe('Show less');
      expect(button().getAttribute('aria-expanded')).toBe('true');

      button().click();
      await settle();
      expect(review().classList.contains('collapsed')).toBe(true);
    });

    it('shows review text as text, never as HTML', async () => {
      getUserRatings.mockResolvedValue([rating('a', { review: '<img src=x onerror=alert(1)><b>hi</b>' })]);
      const { el } = await open('andrej');
      expect(el.querySelector('.review-text img')).toBeNull();
      expect(el.querySelector('.review-text b')).toBeNull();
      expect(el.querySelector('.review-text')!.textContent).toBe('<img src=x onerror=alert(1)><b>hi</b>');
    });
  });
});
