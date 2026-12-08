import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { EXCERPT_LENGTH, FeaturedReviews, reviewExcerpt } from './featured-reviews';
import { AuthService, AuthUser } from '../../../core/auth.service';
import { FeaturedReview, FeaturedReviewsService } from '../../../core/featured-reviews.service';
import { RatingsError } from '../../../core/ratings.service';
import { ReviewLikesService } from '../../../core/review-likes.service';
import { LIKE_SAVE_DELAY_MS } from '../../../shared/like-button/like-button';

const ME: AuthUser = { id: 'me', email: 'me@example.com' };
const DAY = 24 * 60 * 60 * 1000;

const SHORT_REVIEW = 'Dense, paranoid and beautiful. '.repeat(6).trim(); // ~185 characters
const LONG_REVIEW = 'Every song on this record earns its place, and the sequencing is perfect. '.repeat(8).trim(); // ~590

const review = (extra: Partial<FeaturedReview> = {}): FeaturedReview => ({
  ratingId: 'rating-1',
  userId: 'maria-id',
  username: 'maria',
  avatarPath: null,
  releaseGroupMbid: 'b1392450-e666-3926-a536-22c65f834433',
  albumTitle: 'OK Computer',
  albumArtist: 'Radiohead',
  score: 4.5,
  review: SHORT_REVIEW,
  createdAt: new Date(Date.now() - 3 * DAY).toISOString(),
  likeCount: 2,
  likedByMe: false,
  ...extra,
});

describe('reviewExcerpt', () => {
  it('is null when the review is short enough to show whole', () => {
    expect(reviewExcerpt('a'.repeat(EXCERPT_LENGTH))).toBeNull();
  });

  it('cuts a long review at a space and ends it with "…"', () => {
    const excerpt = reviewExcerpt(LONG_REVIEW)!;
    expect(excerpt.endsWith('…')).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(EXCERPT_LENGTH + 1);
    const withoutDots = excerpt.slice(0, -1);
    expect(LONG_REVIEW.startsWith(withoutDots)).toBe(true);
    expect(LONG_REVIEW[withoutDots.length]).toBe(' '); // the next character was a space: no half word
  });

  it('cuts mid-word when there is no space near the end (one very long word)', () => {
    expect(reviewExcerpt('a'.repeat(400), 10)).toBe('aaaaaaaaaa…');
  });

  it('never cuts an emoji in half (counts characters, not UTF-16 units)', () => {
    expect(reviewExcerpt('🎸'.repeat(20), 10)).toBe('🎸'.repeat(10) + '…');
  });
});

describe('FeaturedReviews', () => {
  let get: ReturnType<typeof vi.fn>;
  let like: ReturnType<typeof vi.fn>;
  const user = signal<AuthUser | null>(null);
  const loading = signal(false);

  beforeEach(() => {
    user.set(null);
    loading.set(false);
    get = vi.fn(async () => [review()]);
    like = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: FeaturedReviewsService, useValue: { get } },
        { provide: AuthService, useValue: { user, loading, isLoggedIn: computed(() => user() !== null) } },
        { provide: ReviewLikesService, useValue: { like, unlike: vi.fn(async () => undefined) } },
        { provide: LIKE_SAVE_DELAY_MS, useValue: 0 },
      ],
    });
  });

  const open = async () => {
    const fixture = TestBed.createComponent(FeaturedReviews);
    const el = fixture.nativeElement as HTMLElement;
    /** Lets the service's Promise resolve, then renders. */
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
    };
    await settle();
    const text = (selector: string, root: ParentNode = el) =>
      root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const cards = () => Array.from(el.querySelectorAll<HTMLElement>('.featured-list > li'));
    return { fixture, el, settle, text, cards };
  };

  it('is the FEATURED_REVIEWS.TXT window with its heading', async () => {
    const { text } = await open();
    expect(text('.win95-titlebar')).toContain('FEATURED_REVIEWS.TXT');
    expect(text('#featured-reviews-heading')).toBe('Featured reviews');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('shows skeleton cards while loading, with a status for screen readers', async () => {
    get.mockReturnValue(new Promise(() => {})); // never answers
    const { el, text } = await open();
    expect(text('[role="status"] .visually-hidden')).toBe('Loading featured reviews…');
    expect(el.querySelectorAll('[role="status"] .featured .skeleton').length).toBeGreaterThan(0);
    expect(el.querySelector('[role="status"] .featured-list')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('waits while the saved session is checked, then loads once', async () => {
    loading.set(true);
    const { settle } = await open();
    expect(get).not.toHaveBeenCalled();

    user.set(ME);
    loading.set(false);
    await settle();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('loads again on log in and log out, since "did I like it" depends on who is looking', async () => {
    const { settle } = await open();
    user.set(ME);
    await settle();
    user.set(null);
    await settle();
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('shows the reviewer, the time, the album and the stars', async () => {
    const shown = review(); // once: review() makes a new createdAt on every call
    get.mockResolvedValue([shown]);
    const { el, text, cards } = await open();
    const card = cards()[0];
    expect(card.querySelector('app-avatar')).not.toBeNull();
    const userLink = card.querySelector('.featured__user')!;
    expect(userLink.textContent).toBe('maria');
    expect(userLink.getAttribute('href')).toBe('/user/maria');

    const time = card.querySelector('time')!;
    expect(time.textContent).toBe('3 days ago');
    expect(time.getAttribute('datetime')).toBe(shown.createdAt);

    const album = card.querySelector('.row-title')!;
    expect(album.textContent).toBe('OK Computer');
    expect(album.getAttribute('href')).toBe('/album/b1392450-e666-3926-a536-22c65f834433');
    expect(text('.row-meta', card)).toBe('Radiohead');
    expect(card.querySelector('app-cover img')!.getAttribute('src')).toBe(
      'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front-250',
    );
    expect(card.querySelector('app-star-rating [role="img"]')!.getAttribute('aria-label')).toBe('4.5 out of 5 stars');
    expect(el.querySelector('.featured__text')!.textContent).toBe(SHORT_REVIEW);
  });

  it('shows the reviews in the order the database ranked them', async () => {
    get.mockResolvedValue([
      review({ ratingId: 'a', username: 'maria' }),
      review({ ratingId: 'b', username: 'ivan', userId: 'ivan-id' }),
      review({ ratingId: 'c', username: 'lena', userId: 'lena-id' }),
    ]);
    const { el, cards } = await open();
    expect(el.querySelector('ol.featured-list')).not.toBeNull(); // a ranking: an ordered list
    expect(cards().map((c) => c.querySelector('.featured__user')!.textContent)).toEqual(['maria', 'ivan', 'lena']);
  });

  it('a short review is shown whole, without "Read more"', async () => {
    const { el } = await open();
    expect(el.querySelector('.link-button')).toBeNull();
  });

  it('a long review shows an excerpt; "Read more" opens the whole text and "Show less" closes it', async () => {
    get.mockResolvedValue([review({ review: LONG_REVIEW })]);
    const { fixture, el } = await open();
    const paragraph = el.querySelector('.featured__text')!;
    const button = el.querySelector<HTMLButtonElement>('.link-button')!;

    expect(paragraph.textContent).toBe(reviewExcerpt(LONG_REVIEW));
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-controls')).toBe(paragraph.id);
    // Visible "Read more", and for screen readers which review it opens.
    expect(button.textContent!.replace(/\s+/g, ' ').trim()).toBe('Read more of maria’s review');

    button.click();
    await fixture.whenStable();
    expect(paragraph.textContent).toBe(LONG_REVIEW);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.textContent!.replace(/\s+/g, ' ').trim()).toBe('Show less of maria’s review');

    button.click();
    await fixture.whenStable();
    expect(paragraph.textContent).toBe(reviewExcerpt(LONG_REVIEW));
  });

  it('"Read more" opens only that review', async () => {
    get.mockResolvedValue([
      review({ ratingId: 'a', review: LONG_REVIEW }),
      review({ ratingId: 'b', review: LONG_REVIEW, username: 'ivan', userId: 'ivan-id' }),
    ]);
    const { fixture, cards } = await open();
    cards()[0].querySelector<HTMLButtonElement>('.link-button')!.click();
    await fixture.whenStable();
    expect(cards()[0].querySelector('.featured__text')!.textContent).toBe(LONG_REVIEW);
    expect(cards()[1].querySelector('.featured__text')!.textContent).toBe(reviewExcerpt(LONG_REVIEW));
  });

  it('logged in: a Like button for the review, with the count, which saves a like', async () => {
    user.set(ME);
    const { fixture, el, settle, text } = await open();
    const button = el.querySelector<HTMLButtonElement>('button.like-button')!;
    expect(button.getAttribute('aria-label')).toBe('Like maria’s review');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(text('.like-count')).toBe('2 likes');

    button.click();
    await fixture.whenStable();
    expect(text('.like-count')).toBe('3 likes');
    await settle();
    expect(like).toHaveBeenCalledWith('rating-1');
  });

  it('shows my own like as pressed', async () => {
    user.set(ME);
    get.mockResolvedValue([review({ likedByMe: true })]);
    const { el } = await open();
    expect(el.querySelector('button.like-button')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('my own review: no Like button, only the count', async () => {
    user.set(ME);
    get.mockResolvedValue([review({ userId: ME.id })]);
    const { el, text } = await open();
    expect(el.querySelector('button.like-button')).toBeNull();
    expect(text('.like-count')).toBe('♥ 2 likes');
  });

  it('logged out: the count and "Log in to like"', async () => {
    const { el, text } = await open();
    expect(el.querySelector('button.like-button')).toBeNull();
    expect(text('.like-count')).toBe('♥ 2 likes');
    expect(el.querySelector('app-like-button a')!.textContent).toBe('Log in to like');
  });

  it('when no review qualifies, invites to write one, linking to the search', async () => {
    get.mockResolvedValue([]);
    const { el, text } = await open();
    expect(el.querySelector('.featured-list')).toBeNull();
    expect(text('.featured-empty__title')).toBe('No featured reviews yet — write one!');
    expect(el.querySelector('.featured-empty__title a')!.getAttribute('href')).toBe('/search');
  });

  it('shows the error with "Try again", which loads again', async () => {
    get.mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."));
    const { el, settle, text } = await open();
    expect(text('.error')).toBe("Can't reach the server. Check your connection.");
    expect(el.querySelector('.error')!.getAttribute('role')).toBe('alert');

    el.querySelector<HTMLButtonElement>('section > button')!.click();
    await settle();
    expect(get).toHaveBeenCalledTimes(2);
    expect(el.querySelector('.error')).toBeNull();
    expect(el.querySelectorAll('.featured-list > li').length).toBe(1);
  });

  it('an unexpected error gets a generic message', async () => {
    get.mockRejectedValue(new Error('boom'));
    const { text } = await open();
    expect(text('.error')).toBe('Something went wrong. Please try again.');
  });
});
