import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TRACK_SAVE_DELAY_MS, Tracklist, withMyScore } from './tracklist';
import { AuthService, AuthUser } from '../../../core/auth.service';
import { Release, ReleaseGroupDetails, ReleaseSummary } from '../../../core/musicbrainz.models';
import { RatingsError, RatingsService } from '../../../core/ratings.service';
import { TrackRatingsForAlbum, TrackRatingsService } from '../../../core/track-ratings.service';

const ALBUM: ReleaseGroupDetails = {
  id: 'rg-ok-computer',
  title: 'OK Computer',
  'first-release-date': '1997-05-21',
  'primary-type': 'Album',
  'artist-credit': [{ name: 'Radiohead', joinphrase: '', artist: { id: 'a1', name: 'Radiohead' } }],
  genres: [],
  releases: [],
};

const EDITION: ReleaseSummary = { id: 'rel-1', title: 'OK Computer', status: 'Official', date: '1997-05-21', country: 'GB' };

const RELEASE: Release = {
  id: 'rel-1',
  title: 'OK Computer',
  media: [
    {
      position: 1,
      format: 'CD',
      tracks: [
        { id: 'track-1', number: '1', title: 'Airbag', length: 284_000, recording: { id: 'rec-1', title: 'Airbag' } },
        { id: 'track-2', number: '2', title: 'Paranoid Android', length: 383_000, recording: { id: 'rec-2', title: 'Paranoid Android' } },
      ],
    },
  ],
};

const ME: AuthUser = { id: 'me', email: 'me@example.com' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const ratings = (
  stats: [string, { average: number; count: number }][] = [],
  mine: [string, number][] = [],
): TrackRatingsForAlbum => ({ stats: new Map(stats), mine: new Map(mine) });

describe('Tracklist', () => {
  let getForRecordings: ReturnType<typeof vi.fn>;
  let save: ReturnType<typeof vi.fn>;
  let deleteRating: ReturnType<typeof vi.fn>;
  const albumRatings = { save: vi.fn(), delete: vi.fn(), getMyRating: vi.fn() };
  const user = signal<AuthUser | null>(ME);

  beforeEach(() => {
    user.set(ME);
    getForRecordings = vi.fn(async () => ratings());
    save = vi.fn(async () => undefined);
    deleteRating = vi.fn(async () => undefined);
    Object.values(albumRatings).forEach((spy) => spy.mockReset());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: TrackRatingsService, useValue: { getForRecordings, save, delete: deleteRating } },
        // Only here to prove it is never used: song ratings don't touch album ratings.
        { provide: RatingsService, useValue: albumRatings },
        { provide: AuthService, useValue: { user, loading: signal(false), isLoggedIn: computed(() => user() !== null) } },
        // Save at the next timer tick instead of after 500 ms.
        { provide: TRACK_SAVE_DELAY_MS, useValue: 0 },
      ],
    });
  });

  const open = async () => {
    const fixture = TestBed.createComponent(Tracklist);
    fixture.componentRef.setInput('release', RELEASE);
    fixture.componentRef.setInput('edition', EDITION);
    fixture.componentRef.setInput('album', ALBUM);
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el); // focus only works on elements in the document
    /** Timers (the save delay), then pending promises (the save), then rendering. */
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
    };
    await settle();
    const row = (n: number) => el.querySelectorAll<HTMLElement>('.tracks li')[n];
    const slider = (n: number) => row(n).querySelector<HTMLElement>('[role="slider"]')!;
    /** Clicks the right half of star `star` in row n, i.e. a whole score. */
    const clickStar = (n: number, star: number) => row(n).querySelectorAll<HTMLElement>('.half.right')[star - 1].click();
    const press = (n: number, key: string) => slider(n).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    const text = (selector: string) => el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return { fixture, el, settle, row, slider, clickStar, press, text };
  };

  afterEach(() => document.body.replaceChildren());

  describe('showing ratings', () => {
    it('loads the ratings of every song in one call and shows each Crate average', async () => {
      getForRecordings.mockResolvedValue(ratings([['rec-1', { average: 3.75, count: 4 }]]));
      const { row } = await open();

      expect(getForRecordings).toHaveBeenCalledExactlyOnceWith(['rec-1', 'rec-2']);
      expect(row(0).querySelector('.avg [aria-hidden="true"]')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('★ 3.8 (4)');
      expect(row(0).querySelector('.avg .visually-hidden')!.textContent!.trim()).toBe('Crate average 3.8 from 4 ratings');
      expect(row(1).querySelector('.avg')!.textContent!.trim()).toBe(''); // nobody rated it
    });

    it('shows my own scores in the stars, labelled per song', async () => {
      getForRecordings.mockResolvedValue(ratings([['rec-2', { average: 5, count: 1 }]], [['rec-2', 5]]));
      const { slider } = await open();
      expect(slider(0).getAttribute('aria-label')).toBe('Your rating of Airbag');
      expect(slider(0).getAttribute('aria-valuetext')).toBe('Not rated');
      expect(slider(1).getAttribute('aria-valuenow')).toBe('5');
    });

    it('logged out: averages, no stars, and a link to log in', async () => {
      user.set(null);
      getForRecordings.mockResolvedValue(ratings([['rec-1', { average: 4, count: 1 }]]));
      const { el, text } = await open();
      expect(el.querySelector('[role="slider"]')).toBeNull();
      expect(el.querySelector('.mine')).toBeNull();
      expect(text('.avg')).toContain('4.0');
      expect(text('.edition')).toContain('Log in to rate songs.');
      expect(el.querySelector('.edition a')!.getAttribute('href')).toBe('/login?returnUrl=%2Falbum%2Frg-ok-computer');
    });

    it('a loading error keeps the tracklist, with "Try again"', async () => {
      getForRecordings
        .mockRejectedValueOnce(new RatingsError("Can't reach the server. Check your connection."))
        .mockResolvedValueOnce(ratings([], [['rec-1', 2]]));
      const { el, text, settle, slider } = await open();
      expect(text('[role="alert"]')).toBe("Can't reach the server. Check your connection.");
      expect(el.querySelectorAll('.tracks li').length).toBe(2);
      expect(el.querySelector('[role="slider"]')).toBeNull(); // no stars until my scores are known

      el.querySelector<HTMLButtonElement>('.load-error button')!.click();
      await settle();
      expect(el.querySelector('[role="alert"]')).toBeNull();
      expect(slider(0).getAttribute('aria-valuenow')).toBe('2');
    });
  });

  describe('rating a song', () => {
    it('a click shows the score at once, before the save has finished, and saves it with the snapshot', async () => {
      const pending = deferred<void>();
      save.mockReturnValueOnce(pending.promise);
      const { clickStar, slider, settle } = await open();
      clickStar(0, 4);
      await settle();
      // The save is still running, and the stars already show 4.
      expect(slider(0).getAttribute('aria-valuenow')).toBe('4');
      pending.resolve();
      expect(save).toHaveBeenCalledExactlyOnceWith(
        {
          recordingMbid: 'rec-1',
          releaseGroupMbid: 'rg-ok-computer',
          trackTitle: 'Airbag',
          albumTitle: 'OK Computer',
          albumArtist: 'Radiohead',
        },
        4,
      );
    });

    it('the average includes my new score at once', async () => {
      getForRecordings.mockResolvedValue(ratings([['rec-1', { average: 3, count: 2 }]]));
      const { clickStar, settle, row } = await open();
      clickStar(0, 4);
      await settle();
      // (3 + 3 + 4) / 3
      expect(row(0).querySelector('.avg .visually-hidden')!.textContent!.trim()).toBe('Crate average 3.3 from 3 ratings');
    });

    it('works with the keyboard: a burst of arrow presses is saved once, with the last value', async () => {
      const { slider, press, settle } = await open();
      slider(0).focus();
      press(0, 'ArrowRight'); // 0.5
      press(0, 'ArrowRight'); // 1
      press(0, 'ArrowRight'); // 1.5
      await settle();
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0][1]).toBe(1.5);
      expect(slider(0).getAttribute('aria-valuenow')).toBe('1.5');
      expect(document.activeElement).toBe(slider(0));
    });

    it('each song is saved on its own', async () => {
      const { clickStar, settle } = await open();
      clickStar(0, 4);
      clickStar(1, 2);
      await settle();
      expect(save.mock.calls.map(([track, score]) => [track.recordingMbid, score])).toEqual([
        ['rec-1', 4],
        ['rec-2', 2],
      ]);
    });

    it('one song’s saves run in order: the next waits until the previous has finished', async () => {
      const first = deferred<void>();
      save.mockReturnValueOnce(first.promise);
      const { clickStar, settle } = await open();

      clickStar(0, 3);
      await settle();
      clickStar(0, 5);
      await settle();
      expect(save).toHaveBeenCalledOnce(); // 5 waits for 3 to finish

      first.resolve();
      await settle();
      expect(save.mock.calls.map(([, score]) => score)).toEqual([3, 5]);
    });

    it('sends nothing when a burst ends on the score that is already saved', async () => {
      getForRecordings.mockResolvedValue(ratings([['rec-1', { average: 3, count: 1 }]], [['rec-1', 3]]));
      const { clickStar, settle } = await open();
      clickStar(0, 4);
      clickStar(0, 3);
      await settle();
      expect(save).not.toHaveBeenCalled();
    });

    it('never saves or changes the album rating', async () => {
      const { clickStar, settle, el } = await open();
      clickStar(0, 4);
      await settle();
      el.querySelector<HTMLButtonElement>('.clear')!.click();
      await settle();
      expect(albumRatings.save).not.toHaveBeenCalled();
      expect(albumRatings.delete).not.toHaveBeenCalled();
    });

    it('a failed save puts the old score back and says which song failed', async () => {
      getForRecordings.mockResolvedValue(ratings([['rec-1', { average: 2, count: 1 }]], [['rec-1', 2]]));
      save.mockRejectedValueOnce(new RatingsError('Your session has expired. Log in again.'));
      const { clickStar, settle, slider, text, row } = await open();

      clickStar(0, 5);
      await settle();
      expect(slider(0).getAttribute('aria-valuenow')).toBe('2');
      expect(row(0).querySelector('.avg .visually-hidden')!.textContent).toContain('2.0 from 1 rating');
      expect(text('.save-error')).toBe(`Couldn't save your rating of "Airbag". Your session has expired. Log in again.`);
    });

    it('a pending save is still sent when leaving the page', async () => {
      TestBed.overrideProvider(TRACK_SAVE_DELAY_MS, { useValue: 60_000 });
      const { clickStar, fixture } = await open();
      clickStar(0, 4);
      expect(save).not.toHaveBeenCalled(); // waiting out the (long) delay

      fixture.destroy();
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0][1]).toBe(4);
    });
  });

  describe('clearing a rating', () => {
    it('the clear button deletes my rating, and keyboard focus stays in the row', async () => {
      getForRecordings.mockResolvedValue(ratings([['rec-1', { average: 4, count: 2 }]], [['rec-1', 4]]));
      const { row, slider, settle } = await open();
      const clear = row(0).querySelector<HTMLButtonElement>('.clear')!;
      expect(clear.getAttribute('aria-label')).toBe('Clear your rating of Airbag');
      expect(row(1).querySelector('.clear')).toBeNull(); // nothing to clear

      clear.focus();
      clear.click();
      await settle();
      expect(deleteRating).toHaveBeenCalledExactlyOnceWith('rec-1');
      expect(row(0).querySelector('.clear')).toBeNull();
      expect(slider(0).getAttribute('aria-valuetext')).toBe('Not rated');
      expect(document.activeElement).toBe(slider(0));
      // My 4 is taken out of the average: (4 + 4 - 4) / 1.
      expect(row(0).querySelector('.avg .visually-hidden')!.textContent).toContain('4.0 from 1 rating');
    });
  });

  describe('withMyScore', () => {
    it('adds a first score', () => {
      expect(withMyScore({ average: 3, count: 2 }, null, 4)).toEqual({ average: 3.33, count: 3 });
      expect(withMyScore(undefined, null, 4)).toEqual({ average: 4, count: 1 });
    });

    it('replaces my old score', () => {
      expect(withMyScore({ average: 3, count: 2 }, 2, 5)).toEqual({ average: 4.5, count: 2 });
    });

    it('removes my score, and gives null when no rating is left', () => {
      expect(withMyScore({ average: 3, count: 2 }, 2, null)).toEqual({ average: 4, count: 1 });
      expect(withMyScore({ average: 4, count: 1 }, 4, null)).toBeNull();
      expect(withMyScore(undefined, null, null)).toBeNull();
    });
  });
});
