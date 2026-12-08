import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AlbumRatings, albumSnapshot } from './album-ratings';
import { AuthService, AuthUser } from '../../../core/auth.service';
import { ReleaseGroupDetails } from '../../../core/musicbrainz.models';
import { Rating, RatingsError, RatingsService } from '../../../core/ratings.service';
import { ReviewLikesService } from '../../../core/review-likes.service';
import { LIKE_SAVE_DELAY_MS } from '../../../shared/like-button/like-button';

const MBID = 'b1392450-e666-3926-a536-22c65f834433';
const OTHER_MBID = 'b8048f24-c026-3398-b23a-b5e30716a5d5';

const ALBUM: ReleaseGroupDetails = {
  id: MBID,
  title: 'OK Computer',
  'first-release-date': '1997-05-21',
  'primary-type': 'Album',
  'artist-credit': [{ name: 'Radiohead', joinphrase: '', artist: { id: 'a1', name: 'Radiohead' } }],
  genres: [
    { name: 'art rock', count: 15 },
    { name: 'alternative rock', count: 28 },
  ],
  releases: [],
};

const ME: AuthUser = { id: 'me', email: 'me@example.com' };

const rating = (extra: Partial<Rating>): Rating => ({
  id: 'r-' + (extra.userId ?? 'x'),
  userId: 'someone',
  username: 'someone',
  avatarPath: null,
  releaseGroupMbid: MBID,
  score: 4,
  review: null,
  createdAt: '2026-11-30T12:00:00Z',
  updatedAt: '2026-11-30T12:00:00Z',
  likeCount: 0,
  likedByMe: false,
  ...extra,
});

/** A promise the test resolves or rejects when it wants. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

describe('AlbumRatings', () => {
  let getAlbumRatings: ReturnType<typeof vi.fn>;
  let save: ReturnType<typeof vi.fn>;
  let deleteRating: ReturnType<typeof vi.fn>;
  let like: ReturnType<typeof vi.fn>;
  const user = signal<AuthUser | null>(null);
  const loading = signal(false);

  beforeEach(() => {
    user.set(null);
    loading.set(false);
    getAlbumRatings = vi.fn(async () => [] as Rating[]);
    save = vi.fn();
    deleteRating = vi.fn(async () => undefined);
    like = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: RatingsService, useValue: { getAlbumRatings, save, delete: deleteRating } },
        { provide: AuthService, useValue: { user, loading, isLoggedIn: computed(() => user() !== null) } },
        { provide: ReviewLikesService, useValue: { like, unlike: vi.fn(async () => undefined) } },
        { provide: LIKE_SAVE_DELAY_MS, useValue: 0 },
      ],
    });
  });

  const open = async (mbid = MBID) => {
    const fixture = TestBed.createComponent(AlbumRatings);
    fixture.componentRef.setInput('mbid', mbid);
    fixture.componentRef.setInput('album', { ...ALBUM, id: mbid });
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    /**
     * Lets pending promises finish (e.g. the code after `await save(...)` in the component),
     * then waits for Angular to render. whenStable() alone doesn't know about those promises.
     */
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
    };
    const text = (selector: string) => el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const button = (label: string) =>
      [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === label) as HTMLButtonElement | undefined;
    const typeReview = async (value: string) => {
      const textarea = el.querySelector('textarea')!;
      textarea.value = value;
      textarea.dispatchEvent(new Event('input'));
      await settle();
    };
    /** Clicks a star half: 1..10 = 0.5..5. */
    const pickScore = async (score: number) => {
      (el.querySelectorAll<HTMLElement>('.my-rating .half')[score * 2 - 1]).click();
      await settle();
    };
    return { fixture, el, settle, text, button, typeReview, pickScore };
  };

  describe('loading and errors', () => {
    it('shows a skeleton with a status for screen readers while loading', async () => {
      getAlbumRatings.mockReturnValue(deferred<Rating[]>().promise);
      const { el, text } = await open();
      expect(text('[role="status"]')).toBe('Loading ratings…');
      expect(el.querySelectorAll('.review-skeleton').length).toBe(3);
    });

    it('shows a load error with "Try again", which loads again', async () => {
      getAlbumRatings
        .mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."))
        .mockResolvedValueOnce([rating({ score: 5 })]);
      const { text, button, settle } = await open();
      expect(text('[role="alert"]')).toBe("Can't reach the server. Check your connection.");

      button('Try again')!.click();
      await settle();
      expect(getAlbumRatings).toHaveBeenCalledTimes(2);
      expect(text('.summary')).toContain('5.0 average from 1 rating');
    });
  });

  describe('summary and reviews', () => {
    it('shows the average (one decimal, stars to the nearest half) and the count', async () => {
      getAlbumRatings.mockResolvedValue([
        rating({ userId: 'a', score: 5 }),
        rating({ userId: 'b', score: 4.5 }),
        rating({ userId: 'c', score: 4.5 }),
      ]);
      const { el, text } = await open();
      expect(text('.summary')).toContain('4.7 average from 3 ratings');
      expect(el.querySelector('.summary [role="img"]')!.getAttribute('aria-label')).toBe('4.5 out of 5 stars');
    });

    it('says so when there are no ratings or reviews', async () => {
      const { el, text } = await open();
      expect(text('.summary')).toBe('No ratings yet.');
      expect(el.textContent).toContain('No reviews yet.');
    });

    it('lists only ratings with a review, newest first, with profile link, stars, date and text', async () => {
      getAlbumRatings.mockResolvedValue([
        rating({ userId: 'old', username: 'old_fan', review: 'Classic.', createdAt: '2026-01-05T10:00:00Z' }),
        rating({ userId: 'quiet', username: 'quiet', review: null, createdAt: '2026-12-01T10:00:00Z' }),
        rating({ userId: 'new', username: 'new_fan', score: 3.5, review: 'Line one\nline two', createdAt: '2026-11-20T10:00:00Z' }),
      ]);
      const { el } = await open();
      const reviews = [...el.querySelectorAll('.review')];
      expect(reviews.map((r) => r.querySelector('a')!.textContent)).toEqual(['new_fan', 'old_fan']);
      expect(reviews[0].querySelector('a')!.getAttribute('href')).toBe('/user/new_fan');
      expect(reviews[0].querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('3.5 out of 5 stars');
      expect(reviews[0].querySelector('time')!.getAttribute('datetime')).toBe('2026-11-20T10:00:00Z');
      expect(reviews[0].querySelector('time')!.textContent).toBe('Nov 20, 2026');
      expect(reviews[0].querySelector('.review-text')!.textContent).toBe('Line one\nline two');
    });
  });

  describe('logged out', () => {
    it('offers "Log in to rate", coming back to this album afterwards', async () => {
      const { el } = await open();
      const link = el.querySelector('.login-to-rate a')!;
      expect(link.getAttribute('href')).toBe(`/login?returnUrl=%2Falbum%2F${MBID}`);
      expect(el.querySelector('form')).toBeNull();
    });

    it('shows neither the form nor the link while the session is being checked', async () => {
      loading.set(true);
      const { el } = await open();
      expect(el.querySelector('form')).toBeNull();
      expect(el.querySelector('.login-to-rate')).toBeNull();
    });
  });

  describe('likes on reviews', () => {
    const reviewsWithLikes = () => [
      rating({ userId: 'maria', username: 'maria', review: 'Great.', likeCount: 2, likedByMe: true, createdAt: '2026-11-20T10:00:00Z' }),
      rating({ userId: 'me', username: 'me', review: 'Mine.', likeCount: 1, createdAt: '2026-11-10T10:00:00Z' }),
      rating({ userId: 'quiet', username: 'quiet', review: null, likeCount: 0 }),
    ];
    const likeBars = (el: HTMLElement) => [...el.querySelectorAll('.review app-like-button')];

    it('logged in: a "Like" toggle on other people’s reviews, only the count on mine, nothing without a review', async () => {
      user.set(ME);
      getAlbumRatings.mockResolvedValue(reviewsWithLikes());
      const { el } = await open();
      const [marias, mine] = likeBars(el);
      expect(likeBars(el).length).toBe(2); // the rating without a review has none

      const button = marias.querySelector('button')!;
      expect(button.getAttribute('aria-label')).toBe('Like maria’s review');
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(marias.querySelector('.like-count')!.textContent!.trim()).toBe('2 likes');

      expect(mine.querySelector('button')).toBeNull();
      expect(mine.textContent!.replace(/\s+/g, ' ').trim()).toBe('♥ 1 like');
    });

    it('a click saves the like for that review', async () => {
      user.set(ME);
      getAlbumRatings.mockResolvedValue([rating({ id: 'r-maria', userId: 'maria', username: 'maria', review: 'Great.' })]);
      const { el, settle } = await open();
      el.querySelector<HTMLButtonElement>('.review app-like-button button')!.click();
      await settle();
      await settle();
      expect(like).toHaveBeenCalledWith('r-maria');
      expect(el.querySelector('.review .like-count')!.textContent!.trim()).toBe('1 like');
    });

    it('logged out: the count and "Log in to like"', async () => {
      getAlbumRatings.mockResolvedValue(reviewsWithLikes());
      const { el } = await open();
      const [marias] = likeBars(el);
      expect(marias.querySelector('button')).toBeNull();
      expect(marias.textContent).toContain('2 likes');
      expect(marias.querySelector('a')!.textContent!.trim()).toBe('Log in to like');
    });

    it('waits for the saved session before loading, so "did I like it" is right the first time', async () => {
      loading.set(true);
      const { settle } = await open();
      expect(getAlbumRatings).not.toHaveBeenCalled();

      user.set(ME); // the session was restored
      await settle();
      expect(getAlbumRatings).toHaveBeenCalledOnce();
      loading.set(false); // the profile finished loading: same user, no second load
      await settle();
      expect(getAlbumRatings).toHaveBeenCalledOnce();
    });

    it('loads again on log in and log out, since "did I like it" depends on who is looking', async () => {
      const { settle } = await open();
      expect(getAlbumRatings).toHaveBeenCalledTimes(1);
      user.set(ME);
      await settle();
      expect(getAlbumRatings).toHaveBeenCalledTimes(2);
      user.set(null);
      await settle();
      expect(getAlbumRatings).toHaveBeenCalledTimes(3);
    });
  });

  describe('logged in', () => {
    beforeEach(() => user.set(ME));

    it('rating for the first time: Save is disabled until a score is chosen, then saves with the snapshot', async () => {
      const saving = deferred<Rating>();
      save.mockReturnValue(saving.promise);
      const { el, text, button, typeReview, pickScore, settle } = await open();

      expect(text('.my-rating h3')).toBe('Rate this album');
      expect(button('Save')!.disabled).toBe(true);

      await pickScore(4.5);
      await typeReview('Brilliant.');
      button('Save')!.click();
      await settle();

      expect(save).toHaveBeenCalledWith(MBID, { score: 4.5, review: 'Brilliant.' }, albumSnapshot(ALBUM), false);
      expect(button('Saving…')!.disabled).toBe(true); // progress while saving

      saving.resolve(rating({ id: 'mine', userId: 'me', username: 'me', score: 4.5, review: 'Brilliant.', createdAt: '2026-12-01T20:00:00Z' }));
      await settle();
      expect(text('.my-rating [role="status"]')).toBe('Saved.');
      expect(text('.my-rating h3')).toBe('Your rating');
      expect(text('.summary')).toContain('4.5 average from 1 rating');
      expect(el.querySelector('.review a')!.textContent).toBe('me'); // my review is in the list now
    });

    it('editing: the form starts with my saved rating, and saving updates it', async () => {
      getAlbumRatings.mockResolvedValue([rating({ id: 'mine', userId: 'me', username: 'me', score: 3, review: 'Okay.' })]);
      save.mockResolvedValue(rating({ id: 'mine', userId: 'me', username: 'me', score: 4, review: 'Grew on me.' }));
      const { el, text, button, typeReview, pickScore, settle } = await open();

      expect(text('.my-rating h3')).toBe('Your rating');
      expect(el.querySelector('.my-rating [role="slider"]')!.getAttribute('aria-valuenow')).toBe('3');
      expect(el.querySelector('textarea')!.value).toBe('Okay.');

      await pickScore(4);
      await typeReview('Grew on me.');
      button('Save')!.click();
      await settle();
      expect(save).toHaveBeenCalledWith(MBID, { score: 4, review: 'Grew on me.' }, expect.anything(), true);
      expect(text('.summary')).toContain('4.0 average from 1 rating'); // still one rating, not two
      expect(text('.review-text')).toBe('Grew on me.');
    });

    it('a save error is shown clearly and the form stays usable', async () => {
      save.mockRejectedValue(new RatingsError('Your session has expired. Log in again.'));
      const { text, button, pickScore, settle } = await open();
      await pickScore(2);
      button('Save')!.click();
      await settle();

      expect(text('.my-rating [role="alert"]')).toBe('Your session has expired. Log in again.');
      expect(button('Save')!.disabled).toBe(false);
    });

    it('deleting asks first, then removes my rating and empties the form', async () => {
      getAlbumRatings.mockResolvedValue([rating({ id: 'mine', userId: 'me', username: 'me', score: 3, review: 'Okay.' })]);
      const { el, text, button, settle } = await open();

      button('Delete')!.click();
      await settle();
      expect(el.textContent).toContain('Delete your rating and review?');
      button('Cancel')!.click();
      await settle();
      expect(deleteRating).not.toHaveBeenCalled();

      button('Delete')!.click();
      await settle();
      button('Yes, delete')!.click();
      await settle();

      expect(deleteRating).toHaveBeenCalledWith(MBID);
      expect(text('.summary')).toBe('No ratings yet.');
      expect(text('.my-rating h3')).toBe('Rate this album');
      expect(el.querySelector('textarea')!.value).toBe('');
      expect(text('.my-rating [role="status"]')).toBe('Rating deleted.');
    });

    it('a rating that finishes saving after going to another album is not added to that album', async () => {
      const saving = deferred<Rating>();
      save.mockReturnValue(saving.promise);
      const { fixture, text, button, pickScore, settle } = await open();
      await pickScore(5);
      button('Save')!.click();
      await settle();

      fixture.componentRef.setInput('mbid', OTHER_MBID);
      await settle();
      saving.resolve(rating({ userId: 'me', username: 'me', score: 5 }));
      await settle();
      expect(text('.summary')).toBe('No ratings yet.');
    });
  });
});

describe('albumSnapshot', () => {
  it('takes title, artists with join phrases, year, full release date, type and the most-voted genres', () => {
    const snapshot = albumSnapshot({
      ...ALBUM,
      'artist-credit': [
        { name: 'Jay-Z', joinphrase: ' & ', artist: { id: '1', name: 'Jay-Z' } },
        { name: 'Kanye West', joinphrase: '', artist: { id: '2', name: 'Kanye West' } },
      ],
    });
    expect(snapshot).toEqual({
      title: 'OK Computer',
      artist: 'Jay-Z & Kanye West',
      year: 1997,
      releaseDate: '1997-05-21',
      type: 'Album',
      genres: ['alternative rock', 'art rock'],
    });
  });

  it('uses null for an unknown year or type, and keeps at most 10 genres', () => {
    const snapshot = albumSnapshot({
      ...ALBUM,
      'first-release-date': undefined,
      'primary-type': undefined,
      genres: Array.from({ length: 12 }, (_, i) => ({ name: `g${i}`, count: i })),
    });
    expect(snapshot.year).toBeNull();
    expect(snapshot.releaseDate).toBeNull();
    expect(snapshot.type).toBeNull();
    expect(snapshot.genres).toHaveLength(10);
    expect(snapshot.genres[0]).toBe('g11');
  });

  it('keeps the year but no release date when MusicBrainz only has a year or a month', () => {
    expect(albumSnapshot({ ...ALBUM, 'first-release-date': '1997' })).toMatchObject({ year: 1997, releaseDate: null });
    expect(albumSnapshot({ ...ALBUM, 'first-release-date': '1997-05' })).toMatchObject({ year: 1997, releaseDate: null });
  });
});
