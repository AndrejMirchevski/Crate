import { ComponentFixture, TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { Home } from './home';
import { AlbumOfTheDay, AlbumOfTheDayService } from '../../core/album-of-the-day.service';
import { AuthService } from '../../core/auth.service';
import { FeaturedReviewsService } from '../../core/featured-reviews.service';
import { RatingsError } from '../../core/ratings.service';

const album: AlbumOfTheDay = {
  day: '2026-12-07',
  releaseGroupMbid: 'b1392450-e666-3926-a536-22c65f834433',
  title: 'OK Computer',
  artist: 'Radiohead',
  year: 1997,
  type: 'Album',
  averageScore: 4.25,
  ratingCount: 4,
  fromNewReleases: false,
  topSong: { recordingMbid: 'rec-1', title: 'Paranoid Android', averageScore: 4.5, ratingCount: 2 },
};

describe('Home (album of the day)', () => {
  let get: ReturnType<typeof vi.fn>;
  let featuredGet: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    get = vi.fn(async () => album);
    featuredGet = vi.fn(async () => []);
  });

  const setup = async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AlbumOfTheDayService, useValue: { get } },
        // The featured reviews window has its own tests (featured-reviews.spec.ts); here it only
        // needs to exist, with nothing to show.
        { provide: FeaturedReviewsService, useValue: { get: featuredGet } },
        { provide: AuthService, useValue: { user: signal(null), loading: signal(false), isLoggedIn: computed(() => false) } },
      ],
    });
    const fixture = TestBed.createComponent(Home);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    const text = (selector: string) => el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return { fixture, el, text };
  };

  /** Lets the service's Promise resolve, then renders. */
  const settle = async (fixture: ComponentFixture<Home>) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
  };

  it('asks for the album of the day once', async () => {
    await setup();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('shows a skeleton while loading, with a status for screen readers', async () => {
    get.mockReturnValue(new Promise(() => {})); // never answers
    const { el, text } = await setup();
    expect(text('[role="status"] .visually-hidden')).toBe('Loading the album of the day…');
    expect(el.querySelector('.aotd__sleeve.skeleton')).not.toBeNull();
    expect(el.querySelector('.aotd__info')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows the cover, the title linking to the album, the year and type', async () => {
    const { el, text } = await setup();
    expect(text('#aotd-heading')).toBe('Album of the day');
    const title = el.querySelector('.aotd__title a')!;
    expect(title.textContent).toBe('OK Computer');
    expect(title.getAttribute('href')).toBe(`/album/${album.releaseGroupMbid}`);
    expect(text('.aotd__facts')).toBe('1997 · Album');
    expect(el.querySelector('.aotd__sleeve app-cover img')!.getAttribute('src')).toBe(
      `https://coverartarchive.org/release-group/${album.releaseGroupMbid}/front-500`,
    );
  });

  it('links the artist to an artist search (the snapshot has no artist id)', async () => {
    const { el } = await setup();
    const artist = el.querySelector('.aotd__artist a')!;
    expect(artist.getAttribute('href')).toBe('/search?q=Radiohead&type=artists');
    expect(artist.textContent).toBe('Search artists for Radiohead'); // what a screen reader hears
    expect(artist.querySelector('.visually-hidden')!.textContent).toBe('Search artists for ');
  });

  it('shows the Crate average with stars rounded to a half, and the count', async () => {
    const { el, text } = await setup();
    expect(text('.score-box__value')).toBe('4.25');
    expect(el.querySelector('.score-box app-star-rating [role="img"]')!.getAttribute('aria-label')).toBe(
      '4.5 out of 5 stars',
    );
    expect(text('.score-box__count')).toBe('average from 4 ratings');
  });

  it('says where the album was picked from', async () => {
    const { text } = await setup();
    expect(text('.aotd__source')).toBe("From Crate's all-time top 20");
  });

  it('says so when it was picked from the best new releases', async () => {
    get.mockResolvedValue({ ...album, fromNewReleases: true });
    const { text } = await setup();
    expect(text('.aotd__source')).toBe('From the best new releases of the last 90 days');
  });

  it('"Rate this album" opens the album page', async () => {
    const { el } = await setup();
    const rate = el.querySelector('.aotd__rate')!;
    expect(rate.textContent!.replace('★', '').trim()).toBe('Rate this album');
    expect(rate.getAttribute('href')).toBe(`/album/${album.releaseGroupMbid}`);
  });

  it('shows the highest-rated song with its stars, average and count', async () => {
    const { el, text } = await setup();
    expect(text('.aotd__song-label')).toBe('Highest-rated song');
    expect(text('.aotd__song-title')).toBe('Paranoid Android');
    expect(el.querySelector('.aotd__song-score [role="img"]')!.getAttribute('aria-label')).toBe('4.5 out of 5 stars');
    expect(text('.aotd__song-score')).toBe('4.5 (2 ratings)');
  });

  it('with one song rating, says "1 rating"', async () => {
    get.mockResolvedValue({ ...album, topSong: { ...album.topSong!, ratingCount: 1 } });
    const { text } = await setup();
    expect(text('.aotd__song-score')).toBe('4.5 (1 rating)');
  });

  it('when no song is rated yet, invites to be the first, linking to the album', async () => {
    get.mockResolvedValue({ ...album, topSong: null });
    const { el } = await setup();
    expect(el.querySelector('.aotd__song-title')).toBeNull();
    const link = el.querySelector('.aotd__song-empty a')!;
    expect(link.textContent).toBe('No songs rated yet — be the first');
    expect(link.getAttribute('href')).toBe(`/album/${album.releaseGroupMbid}`);
  });

  it('leaves out year or type when the snapshot has none', async () => {
    get.mockResolvedValue({ ...album, year: null });
    const { text } = await setup();
    expect(text('.aotd__facts')).toBe('Album');
  });

  it('the record can be paused and spun again (WCAG 2.2.2); it is hidden from screen readers', async () => {
    const { fixture, el } = await setup();
    const button = el.querySelector<HTMLButtonElement>('.aotd__deck')!;
    const disc = el.querySelector('.aotd__disc')!;
    expect(el.querySelector('.aotd__vinyl')!.getAttribute('aria-hidden')).toBe('true');
    expect(button.textContent!.trim()).toBe('❚❚ Pause record');
    expect(disc.classList).not.toContain('is-paused');

    button.click();
    await fixture.whenStable();
    expect(button.textContent!.trim()).toBe('▶ Spin record');
    expect(disc.classList).toContain('is-paused');

    button.click();
    await fixture.whenStable();
    expect(disc.classList).not.toContain('is-paused');
  });

  it('when nothing on Crate is rated, says so and points to the search', async () => {
    get.mockResolvedValue(null);
    const { el, text } = await setup();
    expect(el.querySelector('.aotd')).toBeNull();
    expect(text('.dialog h2')).toBe('Nothing rated yet');
    expect(el.querySelector('.dialog a')!.getAttribute('href')).toBe('/search');
  });

  it('shows the error with "Try again", which loads again', async () => {
    get.mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."));
    const { fixture, el, text } = await setup();
    expect(text('.error')).toBe("Can't reach the server. Check your connection.");
    expect(el.querySelector('.error')!.getAttribute('role')).toBe('alert');

    el.querySelector<HTMLButtonElement>('.dialog__actions button')!.click();
    await settle(fixture);
    expect(get).toHaveBeenCalledTimes(2);
    expect(el.querySelector('.error')).toBeNull();
    expect(text('.aotd__title')).toBe('OK Computer');
  });

  it('an unexpected error gets a generic message', async () => {
    get.mockRejectedValue(new Error('boom'));
    const { text } = await setup();
    expect(text('.error')).toBe('Something went wrong. Please try again.');
  });

  it('always shows the "Featured reviews" window below, whatever the album of the day does', async () => {
    for (const answer of [album, null]) {
      TestBed.resetTestingModule();
      get.mockResolvedValue(answer);
      const { el, text } = await setup();
      expect(el.querySelector('app-featured-reviews')).not.toBeNull();
      expect(text('#featured-reviews-heading')).toBe('Featured reviews');
    }
    expect(featuredGet).toHaveBeenCalledTimes(2);
  });

  it('an error in the album of the day leaves the featured reviews working', async () => {
    get.mockRejectedValue(new Error('boom'));
    const { el } = await setup();
    expect(el.querySelector('.dialog .error')).not.toBeNull();
    expect(el.querySelector('app-featured-reviews .featured-empty')).not.toBeNull();
  });
});
