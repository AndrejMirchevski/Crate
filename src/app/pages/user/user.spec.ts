import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { LONG_REVIEW_LENGTH, User, sortRatings, tabFromParam } from './user';
import { AuthService, AuthUser, Profile } from '../../core/auth.service';
import { ProfilesService } from '../../core/profiles.service';
import { RatingsError, RatingsService, UserRating } from '../../core/ratings.service';
import { TrackRatingsService, UserTrackRating } from '../../core/track-ratings.service';
import { ListSummary, ListsError, ListsService } from '../../core/lists.service';
import { ReviewLikesService } from '../../core/review-likes.service';
import { LIKE_SAVE_DELAY_MS } from '../../shared/like-button/like-button';

const ANDREJ: Profile = { id: 'u-andrej', username: 'andrej', created_at: '2026-03-15T10:00:00Z', bio: null, avatar_path: null };
const MARIA: Profile = { id: 'u-maria', username: 'maria', created_at: '2026-06-01T10:00:00Z', bio: null, avatar_path: null };

const rating = (id: string, extra: Partial<UserRating> = {}): UserRating => ({
  id,
  releaseGroupMbid: `mbid-${id}`,
  score: 4,
  review: null,
  createdAt: '2026-11-01T10:00:00Z',
  album: { title: `Album ${id}`, artist: 'Radiohead', year: 1997, type: 'Album', genres: [] },
  likeCount: 0,
  likedByMe: false,
  ...extra,
});

const trackRating = (id: string, extra: Partial<UserTrackRating> = {}): UserTrackRating => ({
  id,
  recordingMbid: `rec-${id}`,
  releaseGroupMbid: `mbid-${id}`,
  score: 4,
  createdAt: '2026-11-01T10:00:00Z',
  trackTitle: `Song ${id}`,
  albumTitle: `Album ${id}`,
  albumArtist: 'Radiohead',
  ...extra,
});

const listSummary = (id: string, extra: Partial<ListSummary> = {}): ListSummary => ({
  id,
  title: `List ${id}`,
  description: null,
  createdAt: '2026-11-01T10:00:00Z',
  itemCount: 2,
  firstAlbum: { releaseGroupMbid: `mbid-${id}`, title: `Album ${id}` },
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
  let getUserTrackRatings: ReturnType<typeof vi.fn>;
  let getUserLists: ReturnType<typeof vi.fn>;
  let createList: ReturnType<typeof vi.fn>;
  let updateMyProfile: ReturnType<typeof vi.fn>;
  const me = signal<AuthUser | null>(null);
  const loading = signal(false);
  let like: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    me.set(null);
    loading.set(false);
    like = vi.fn(async () => undefined);
    getByUsername = vi.fn(async (name: string) => ({ andrej: ANDREJ, maria: MARIA })[name.toLowerCase()] ?? null);
    getUserRatings = vi.fn(async () => [] as UserRating[]);
    getUserTrackRatings = vi.fn(async () => [] as UserTrackRating[]);
    getUserLists = vi.fn(async () => [] as ListSummary[]);
    createList = vi.fn(async (input: { title: string }) => listSummary('new', { title: input.title.trim(), itemCount: 0 }));
    updateMyProfile = vi.fn(async (changes: { bio: string }) => ({ ...ANDREJ, bio: changes.bio, avatar_path: 'u-andrej/2.webp' }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ProfilesService, useValue: { getByUsername, updateMyProfile } },
        { provide: RatingsService, useValue: { getUserRatings } },
        { provide: TrackRatingsService, useValue: { getUserTrackRatings } },
        { provide: ListsService, useValue: { getUserLists, createList } },
        { provide: AuthService, useValue: { user: me, loading, isLoggedIn: computed(() => me() !== null) } },
        { provide: ReviewLikesService, useValue: { like, unlike: vi.fn(async () => undefined) } },
        { provide: LIKE_SAVE_DELAY_MS, useValue: 0 },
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
    const songTitles = () => [...el.querySelectorAll('.track-title')].map((s) => s.textContent!.trim());
    const tab = (name: string) => el.querySelector<HTMLButtonElement>(`#tab-${name}`)!;
    const openTab = async (name: string) => {
      tab(name).click();
      await settle();
    };
    return { fixture, el, settle, text, titles, goTo, sortBy, songTitles, tab, openTab };
  };

  describe('likes on reviews', () => {
    const withReviews = () => [
      rating('a', { review: 'Loved it.', likeCount: 3, likedByMe: true }),
      rating('b', { review: null }),
    ];

    it("on someone else's profile: a Like toggle under each review (not under a bare score), named after the album", async () => {
      me.set({ id: 'u-maria', email: 'm@b.c' });
      getUserRatings.mockResolvedValue(withReviews());
      const { el, settle } = await open('andrej');
      const bars = el.querySelectorAll('.rating-list app-like-button');
      expect(bars.length).toBe(1);

      const button = bars[0].querySelector('button')!;
      expect(button.getAttribute('aria-label')).toBe('Like review of Album a');
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(bars[0].querySelector('.like-count')!.textContent!.trim()).toBe('3 likes');

      button.click(); // unlike
      await settle();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(bars[0].querySelector('.like-count')!.textContent!.trim()).toBe('2 likes');
    });

    it('on my own profile: only the count, no button', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      getUserRatings.mockResolvedValue(withReviews());
      const { el } = await open('andrej');
      const bar = el.querySelector('.rating-list app-like-button')!;
      expect(bar.querySelector('button')).toBeNull();
      expect(bar.textContent!.replace(/\s+/g, ' ').trim()).toBe('♥ 3 likes');
    });

    it('logged out: the count and "Log in to like"', async () => {
      getUserRatings.mockResolvedValue(withReviews());
      const { el } = await open('andrej');
      const bar = el.querySelector('.rating-list app-like-button')!;
      expect(bar.querySelector('button')).toBeNull();
      expect(bar.querySelector('a')!.textContent!.trim()).toBe('Log in to like');
    });

    it('waits for the saved session before loading the ratings, and loads them again on log in', async () => {
      loading.set(true);
      const { settle } = await open('andrej');
      expect(getUserRatings).not.toHaveBeenCalled();

      loading.set(false); // no saved session: logged out
      await settle();
      expect(getUserRatings).toHaveBeenCalledTimes(1);

      me.set({ id: 'u-maria', email: 'm@b.c' });
      await settle();
      expect(getUserRatings).toHaveBeenCalledTimes(2);
    });
  });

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

    it('says "Your profile" on my own profile and "<username>\'s profile" on others', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      const mine = await open('andrej');
      expect(mine.text('.ratings h2')).toBe('Your profile');

      const theirs = await open('maria');
      expect(theirs.text('.ratings h2')).toBe("maria's profile");
    });

    it('sets the tab title to "<username> · Crate", and updates it on another profile', async () => {
      const title = TestBed.inject(Title);
      const { goTo } = await open('andrej');
      expect(title.getTitle()).toBe('andrej · Crate');
      await goTo('maria');
      expect(title.getTitle()).toBe('maria · Crate');
    });
  });

  describe('picture and bio', () => {
    const attached: HTMLElement[] = [];
    afterEach(() => attached.splice(0).forEach((el) => el.remove()));
    /** Attached to the document, so focus can be checked. */
    const openAttached = async (username: string) => {
      const page = await open(username);
      document.body.appendChild(page.el);
      attached.push(page.el);
      return page;
    };
    const button = (el: HTMLElement, text: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === text) ?? null;

    it('shows a large picture in the header: the uploaded one, or a generated one', async () => {
      getByUsername.mockResolvedValueOnce({ ...ANDREJ, avatar_path: 'u-andrej/1.webp' });
      const withPicture = await open('andrej');
      const avatar = withPicture.el.querySelector('.profile app-avatar')!;
      expect(avatar.getAttribute('data-size')).toBe('large');
      expect(avatar.querySelector('img')!.getAttribute('src')).toMatch(/\/storage\/v1\/object\/public\/avatars\/u-andrej\/1\.webp$/);

      const without = await open('maria');
      expect(without.el.querySelector('.profile app-avatar svg text')!.textContent).toBe('M');
    });

    it('shows the bio as text, with its line breaks', async () => {
      getByUsername.mockResolvedValueOnce({ ...ANDREJ, bio: 'Line one\nLine two <b>not bold</b>' });
      const { el } = await open('andrej');
      const bio = el.querySelector('.profile .bio')!;
      expect(bio.textContent).toBe('Line one\nLine two <b>not bold</b>'); // the \n is kept (CSS: pre-line)
      expect(bio.querySelector('b')).toBeNull(); // escaped, not HTML
    });

    it('shows no bio paragraph when there is none', async () => {
      const { el } = await open('andrej');
      expect(el.querySelector('.profile .bio')).toBeNull();
    });

    it('shows a picture in the skeleton too', async () => {
      getByUsername.mockReturnValue(new Promise(() => undefined));
      const { el } = await open('andrej');
      expect(el.querySelector('.avatar-skeleton')).not.toBeNull();
    });

    it('shows "Edit profile" only on my own profile', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      expect(button((await open('andrej')).el, 'Edit profile')).not.toBeNull();
      expect(button((await open('maria')).el, 'Edit profile')).toBeNull();
      me.set(null);
      expect(button((await open('andrej')).el, 'Edit profile')).toBeNull();
    });

    it('opens the form, and Cancel closes it with focus back on "Edit profile"', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      const { el, settle } = await openAttached('andrej');
      button(el, 'Edit profile')!.click();
      await settle();
      expect(el.querySelector('app-profile-editor')).not.toBeNull();
      expect(button(el, 'Edit profile')).toBeNull();

      button(el, 'Cancel')!.click();
      await settle();
      expect(el.querySelector('app-profile-editor')).toBeNull();
      expect(document.activeElement).toBe(button(el, 'Edit profile'));
      expect(updateMyProfile).not.toHaveBeenCalled();
    });

    it('after saving, the header shows the new bio and picture at once, without loading the page again', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      const { el, settle } = await openAttached('andrej');
      button(el, 'Edit profile')!.click();
      await settle();
      const textarea = el.querySelector<HTMLTextAreaElement>('app-profile-editor textarea')!;
      textarea.value = 'Dream pop & shoegaze';
      textarea.dispatchEvent(new Event('input'));
      await settle();
      el.querySelector('app-profile-editor form')!.dispatchEvent(new Event('submit'));
      await settle();
      await settle();

      expect(el.querySelector('app-profile-editor')).toBeNull();
      expect(el.querySelector('.profile .bio')!.textContent).toBe('Dream pop & shoegaze');
      expect(el.querySelector('.profile app-avatar img')!.getAttribute('src')).toMatch(/u-andrej\/2\.webp$/);
      expect(el.querySelector('.window-stack > app-window [role="status"]')!.textContent!.trim()).toBe('Profile saved.');
      expect(document.activeElement).toBe(button(el, 'Edit profile'));
      // No reload: the profile, ratings and lists were each loaded once.
      expect(getByUsername).toHaveBeenCalledTimes(1);
      expect(getUserRatings).toHaveBeenCalledTimes(1);
      expect(getUserLists).toHaveBeenCalledTimes(1);
    });

    it('closes the form when moving to another profile', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      const { el, settle, goTo } = await open('andrej');
      button(el, 'Edit profile')!.click();
      await settle();
      await goTo('maria');
      await goTo('andrej');
      expect(el.querySelector('app-profile-editor')).toBeNull();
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

      // The "Try again" inside the panel (the first buttons in .ratings are now the tabs).
      el.querySelector<HTMLButtonElement>('.ratings [role="tabpanel"] button')!.click();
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

  describe('tracks tab', () => {
    it('loads the user’s song ratings with their album ratings, and shows albums first', async () => {
      getUserRatings.mockResolvedValue([rating('a')]);
      getUserTrackRatings.mockResolvedValue([trackRating('s')]);
      const { el, tab, titles, songTitles } = await open('andrej');

      expect(getUserTrackRatings).toHaveBeenCalledWith('u-andrej');
      expect(tab('albums').getAttribute('aria-selected')).toBe('true');
      expect(tab('tracks').getAttribute('aria-selected')).toBe('false');
      expect(titles()).toEqual(['Album a']);
      expect(songTitles()).toEqual([]); // not rendered until the tab is opened
      expect(el.querySelector<HTMLElement>('#panel-tracks')!.hidden).toBe(true);
    });

    it('shows each song with stars, artist, a link to its album, cover and date', async () => {
      getUserTrackRatings.mockResolvedValue([
        trackRating('s', { trackTitle: 'Airbag', albumTitle: 'OK Computer', score: 4.5, createdAt: '2026-11-20T10:00:00Z' }),
      ]);
      const { el, openTab, tab } = await open('andrej');
      await openTab('tracks');

      expect(tab('tracks').getAttribute('aria-selected')).toBe('true');
      expect(el.querySelector<HTMLElement>('#panel-albums')!.hidden).toBe(true);
      const item = el.querySelector('.track-list li')!;
      expect(item.querySelector('.track-title')!.textContent!.trim()).toBe('Airbag');
      expect(item.querySelector('.track-title')!.tagName).toBe('SPAN'); // no song page to link to
      expect(item.querySelector('.meta')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Radiohead · OK Computer');
      expect(item.querySelector('.meta a')!.getAttribute('href')).toBe('/album/mbid-s');
      expect(item.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('4.5 out of 5 stars');
      expect(item.querySelector('time')!.textContent).toBe('Nov 20, 2026');
      expect(item.querySelector('img')!.getAttribute('src')).toBe(
        'https://coverartarchive.org/release-group/mbid-s/front-250',
      );
    });

    it('sorts songs with the same dropdown and rules as albums', async () => {
      getUserTrackRatings.mockResolvedValue([
        trackRating('old-5', { score: 5, createdAt: '2026-01-01T10:00:00Z' }),
        trackRating('new-3', { score: 3, createdAt: '2026-11-01T10:00:00Z' }),
        trackRating('mid-5', { score: 5, createdAt: '2026-06-01T10:00:00Z' }),
      ]);
      const { openTab, sortBy, songTitles } = await open('andrej');
      await openTab('tracks');
      expect(songTitles()).toEqual(['Song new-3', 'Song mid-5', 'Song old-5']);

      await sortBy('high');
      expect(songTitles()).toEqual(['Song mid-5', 'Song old-5', 'Song new-3']);
      await sortBy('low');
      expect(songTitles()).toEqual(['Song new-3', 'Song mid-5', 'Song old-5']);
    });

    it('shows the sort dropdown only when the open tab has something to sort', async () => {
      getUserRatings.mockResolvedValue([rating('a')]);
      const { el, openTab } = await open('andrej');
      expect(el.querySelector('select')).toBeTruthy();
      await openTab('tracks'); // no song ratings
      expect(el.querySelector('select')).toBeNull();
    });

    it('says "No song ratings yet." when there are none', async () => {
      const { text, openTab } = await open('andrej');
      await openTab('tracks');
      expect(text('#panel-tracks')).toBe('No song ratings yet.');
    });

    it('a song ratings error stays in its tab, with "Try again"', async () => {
      getUserRatings.mockResolvedValue([rating('a')]);
      getUserTrackRatings
        .mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."))
        .mockResolvedValue([trackRating('s')]);
      const { el, text, openTab, settle, titles, songTitles } = await open('andrej');
      expect(titles()).toEqual(['Album a']); // the albums tab is fine

      await openTab('tracks');
      expect(text('#panel-tracks [role="alert"]')).toBe("Can't reach the server. Check your connection.");
      el.querySelector<HTMLButtonElement>('#panel-tracks button')!.click();
      await settle();
      expect(songTitles()).toEqual(['Song s']);
    });

    it('works with the keyboard: one Tab stop, arrows (wrapping), Home and End', async () => {
      const { el, tab, settle } = await open('andrej');
      const press = async (key: string) => {
        (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        await settle();
      };
      document.body.appendChild(el); // focus only works on elements in the document
      // Only the selected tab is in the Tab order.
      expect(tab('albums').tabIndex).toBe(0);
      expect(tab('tracks').tabIndex).toBe(-1);

      tab('albums').focus();
      await press('ArrowRight');
      expect(document.activeElement).toBe(tab('tracks'));
      expect(tab('tracks').getAttribute('aria-selected')).toBe('true');
      expect(tab('tracks').tabIndex).toBe(0);
      expect(tab('albums').tabIndex).toBe(-1);

      await press('ArrowRight');
      expect(document.activeElement).toBe(tab('lists'));
      await press('ArrowRight'); // wraps around
      expect(document.activeElement).toBe(tab('albums'));
      await press('End');
      expect(document.activeElement).toBe(tab('lists'));
      await press('Home');
      expect(document.activeElement).toBe(tab('albums'));
      await press('ArrowLeft'); // wraps the other way
      expect(document.activeElement).toBe(tab('lists'));
      el.remove();
    });

    it('the tabs and panels are linked for screen readers', async () => {
      const { el, tab } = await open('andrej');
      expect(el.querySelector('[role="tablist"]')!.getAttribute('aria-labelledby')).toBe('profile-heading');
      expect(tab('albums').getAttribute('aria-controls')).toBe('panel-albums');
      expect(tab('tracks').getAttribute('aria-controls')).toBe('panel-tracks');
      expect(el.querySelector('#panel-tracks')!.getAttribute('aria-labelledby')).toBe('tab-tracks');
      expect(el.querySelector('#panel-tracks')!.getAttribute('role')).toBe('tabpanel');
      expect(tab('lists').getAttribute('aria-controls')).toBe('panel-lists');
      expect(el.querySelector('#panel-lists')!.getAttribute('aria-labelledby')).toBe('tab-lists');
    });
  });

  describe('lists tab', () => {
    it('loads the user’s lists with the profile and shows them when the tab is opened', async () => {
      getUserLists.mockResolvedValue([
        listSummary('l1', { title: 'Best of 1997', itemCount: 3, description: 'My favourites' }),
        listSummary('l2', { title: 'Empty one', itemCount: 1, firstAlbum: null }),
      ]);
      const { el, openTab, text } = await open('andrej');
      expect(getUserLists).toHaveBeenCalledWith('u-andrej');
      expect(el.querySelector('.list-title')).toBeNull(); // not rendered until the tab is opened

      await openTab('lists');
      const links = [...el.querySelectorAll<HTMLAnchorElement>('.list-title')];
      expect(links.map((a) => a.textContent!.trim())).toEqual(['Best of 1997', 'Empty one']);
      expect(links[0].getAttribute('href')).toBe('/list/l1');
      expect(text('.list-list li .meta')).toBe('3 albums · created Nov 1, 2026');
      expect(text('.list-list li:nth-child(2) .meta')).toContain('1 album ·');
      expect(text('.list-description')).toBe('My favourites');
    });

    it('has no sort dropdown (lists are newest first)', async () => {
      getUserRatings.mockResolvedValue([rating('a')]);
      getUserLists.mockResolvedValue([listSummary('l1')]);
      const { el, openTab } = await open('andrej');
      expect(el.querySelector('select')).not.toBeNull();
      await openTab('lists');
      expect(el.querySelector('select')).toBeNull();
    });

    it('says "No lists yet." and shows an error with "Try again" in its own tab', async () => {
      getUserLists.mockRejectedValueOnce(new ListsError("Can't reach the server. Check your connection."));
      const { el, openTab, text, settle } = await open('andrej');
      await openTab('lists');
      expect(text('#panel-lists [role="alert"]')).toBe("Can't reach the server. Check your connection.");
      el.querySelector<HTMLButtonElement>('#panel-lists button')!.click();
      await settle();
      expect(text('#panel-lists .muted')).toBe('No lists yet.');
    });

    it('opens on the tab named in ?tab= (e.g. after deleting a list), and Albums otherwise', async () => {
      getUserLists.mockResolvedValue([listSummary('l1')]);
      const fixture = TestBed.createComponent(User);
      fixture.componentRef.setInput('username', 'andrej');
      fixture.componentRef.setInput('tab', 'lists');
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('#tab-lists')!.getAttribute('aria-selected')).toBe('true');
      expect(el.querySelector('.list-title')!.textContent!.trim()).toBe('List l1');

      // Clicking another tab still works (the URL only chooses the first tab).
      el.querySelector<HTMLButtonElement>('#tab-albums')!.click();
      await fixture.whenStable();
      expect(el.querySelector('#tab-albums')!.getAttribute('aria-selected')).toBe('true');
    });

    it('tabFromParam falls back to Albums for a missing or unknown tab', () => {
      expect(tabFromParam('lists')).toBe('lists');
      expect(tabFromParam('tracks')).toBe('tracks');
      expect(tabFromParam(undefined)).toBe('albums');
      expect(tabFromParam('nope')).toBe('albums');
    });

    it('shows "New list" only on my own profile', async () => {
      const theirs = await open('andrej');
      await theirs.openTab('lists');
      expect(theirs.el.querySelector('.new-list-button')).toBeNull();

      me.set({ id: 'u-andrej', email: 'a@b.c' });
      const mine = await open('andrej');
      await mine.openTab('lists');
      expect(mine.el.querySelector('.new-list-button')).not.toBeNull();
    });

    it('creates a list from the form and opens its page', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const { el, openTab, settle } = await open('andrej');
      await openTab('lists');
      el.querySelector<HTMLButtonElement>('.new-list-button')!.click();
      await settle();

      const submit = el.querySelector<HTMLButtonElement>('.new-list button[type="submit"]')!;
      expect(submit.disabled).toBe(true); // no title yet
      const title = el.querySelector<HTMLInputElement>('#new-list-title')!;
      title.value = 'Rainy days';
      title.dispatchEvent(new Event('input'));
      await settle();
      el.querySelector('.new-list')!.dispatchEvent(new Event('submit'));
      await settle();

      expect(createList).toHaveBeenCalledWith({ title: 'Rainy days', description: '' });
      expect(navigate).toHaveBeenCalledWith(['/list', 'new']);
    });

    it('shows the error in the form when creating fails', async () => {
      me.set({ id: 'u-andrej', email: 'a@b.c' });
      createList.mockRejectedValue(new ListsError('Titles can be at most 100 characters.'));
      const { el, openTab, settle, text } = await open('andrej');
      await openTab('lists');
      el.querySelector<HTMLButtonElement>('.new-list-button')!.click();
      await settle();
      el.querySelector('.new-list')!.dispatchEvent(new Event('submit'));
      await settle();
      expect(text('.new-list [role="alert"]')).toBe('Titles can be at most 100 characters.');
    });
  });
});
