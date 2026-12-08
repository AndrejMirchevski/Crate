import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { LIKE_SAVE_DELAY_MS, LikeButton, likeCountText } from './like-button';
import { AuthService, AuthUser } from '../../core/auth.service';
import { ReviewLikesError, ReviewLikesService } from '../../core/review-likes.service';

const ME: AuthUser = { id: 'me', email: 'me@example.com' };

/** A promise the test resolves or rejects when it wants. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

describe('LikeButton', () => {
  let like: ReturnType<typeof vi.fn>;
  let unlike: ReturnType<typeof vi.fn>;
  const user = signal<AuthUser | null>(ME);
  const loading = signal(false);

  const setup = (delay = 0) => {
    user.set(ME);
    loading.set(false);
    like = vi.fn(async () => undefined);
    unlike = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ReviewLikesService, useValue: { like, unlike } },
        { provide: AuthService, useValue: { user, loading, isLoggedIn: computed(() => user() !== null) } },
        { provide: LIKE_SAVE_DELAY_MS, useValue: delay },
      ],
    });
  };

  const open = async (inputs: { count?: number; liked?: boolean; authorId?: string } = {}) => {
    const fixture = TestBed.createComponent(LikeButton);
    fixture.componentRef.setInput('ratingId', 'rating-1');
    fixture.componentRef.setInput('authorId', inputs.authorId ?? 'maria');
    fixture.componentRef.setInput('count', inputs.count ?? 2);
    fixture.componentRef.setInput('liked', inputs.liked ?? false);
    fixture.componentRef.setInput('label', "Like maria's review");
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    /** Lets the debounce timer and pending saves finish, then waits for Angular to render. */
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
    };
    const button = () => el.querySelector<HTMLButtonElement>('button.like-button');
    const pressed = () => button()?.getAttribute('aria-pressed');
    const count = () => el.querySelector('.like-count')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const click = async () => {
      button()!.click();
      await fixture.whenStable();
    };
    return { fixture, el, settle, button, pressed, count, click };
  };

  describe("someone else's review, logged in", () => {
    beforeEach(() => setup());

    it('is a toggle button named after the review, with the count next to it', async () => {
      const { button, pressed, count } = await open({ count: 2 });
      expect(button()!.type).toBe('button'); // a real button: Enter and Space work, it's in the Tab order
      expect(button()!.getAttribute('aria-label')).toBe("Like maria's review");
      expect(button()!.textContent!.trim()).toBe('♥ Like');
      expect(pressed()).toBe('false');
      expect(count()).toBe('2 likes');
    });

    it('a click likes at once (pressed, count + 1), then saves', async () => {
      const { pressed, count, click, settle } = await open({ count: 2 });
      await click();
      expect(pressed()).toBe('true');
      expect(count()).toBe('3 likes');

      await settle();
      expect(like).toHaveBeenCalledOnce();
      expect(like).toHaveBeenCalledWith('rating-1');
      expect(unlike).not.toHaveBeenCalled();
    });

    it('clicking a liked review unlikes it (count - 1)', async () => {
      const { pressed, count, click, settle } = await open({ count: 1, liked: true });
      expect(pressed()).toBe('true');
      await click();
      expect(pressed()).toBe('false');
      expect(count()).toBe('0 likes');
      await settle();
      expect(unlike).toHaveBeenCalledWith('rating-1');
    });

    it('says "1 like" in the singular', async () => {
      const { count } = await open({ count: 1 });
      expect(count()).toBe('1 like');
    });

    it('a failed save puts the button and count back and shows why', async () => {
      like.mockRejectedValue(new ReviewLikesError("Can't reach the server. Check your connection."));
      const { el, pressed, count, click, settle } = await open({ count: 2 });
      await click();
      expect(pressed()).toBe('true');

      await settle();
      expect(pressed()).toBe('false');
      expect(count()).toBe('2 likes');
      expect(el.querySelector('[role="alert"]')!.textContent!.trim()).toBe("Can't reach the server. Check your connection.");
    });

    it('the next click clears the error', async () => {
      like.mockRejectedValueOnce(new ReviewLikesError('Something went wrong. Please try again.'));
      const { el, click, settle } = await open();
      await click();
      await settle();
      expect(el.querySelector('[role="alert"]')).not.toBeNull();
      await click();
      expect(el.querySelector('[role="alert"]')).toBeNull();
    });

    it('saves run one after another: an unlike waits for the like before it', async () => {
      const first = deferred<void>();
      like.mockReturnValueOnce(first.promise);
      const { click, settle } = await open();
      await click(); // like
      await settle();
      expect(like).toHaveBeenCalledOnce();

      await click(); // unlike, while the like is still being saved
      await settle();
      expect(unlike).not.toHaveBeenCalled();

      first.resolve();
      await settle();
      expect(unlike).toHaveBeenCalledOnce();
    });

    it('a failed older save does not undo a newer click', async () => {
      const first = deferred<void>();
      like.mockReturnValueOnce(first.promise);
      const { pressed, click, settle } = await open();
      await click(); // like (will fail)
      await settle();
      await click(); // unlike
      await click(); // like again: the newest wish
      first.reject(new ReviewLikesError('Something went wrong. Please try again.'));
      await settle();
      expect(pressed()).toBe('true');
    });
  });

  describe('bursts of clicks', () => {
    beforeEach(() => setup(50));

    it('like, unlike, like in quick succession is one save', async () => {
      const { click, settle } = await open();
      await click();
      await click();
      await click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      await settle();
      expect(like).toHaveBeenCalledOnce();
      expect(unlike).not.toHaveBeenCalled();
    });

    it('like then unlike ends where it started: nothing is saved', async () => {
      const { click, settle } = await open();
      await click();
      await click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      await settle();
      expect(like).not.toHaveBeenCalled();
      expect(unlike).not.toHaveBeenCalled();
    });
  });

  it('leaving the page right after a click still saves it', async () => {
    setup(10_000);
    const { fixture, click } = await open();
    await click();
    expect(like).not.toHaveBeenCalled(); // still waiting out the delay
    fixture.destroy();
    expect(like).toHaveBeenCalledOnce();
  });

  describe('my own review', () => {
    beforeEach(() => setup());

    it('has no button, only the count', async () => {
      const { el, button, count } = await open({ authorId: 'me', count: 4 });
      expect(button()).toBeNull();
      expect(el.querySelector('a')).toBeNull();
      expect(count()).toBe('♥ 4 likes');
    });

    it('shows nothing until someone liked it', async () => {
      const { el } = await open({ authorId: 'me', count: 0 });
      expect(el.textContent!.trim()).toBe('');
    });
  });

  describe('logged out', () => {
    beforeEach(() => {
      setup();
      user.set(null);
    });

    it('shows the count and "Log in to like", which comes back to this page', async () => {
      const { el, button, count } = await open({ count: 3 });
      expect(button()).toBeNull();
      expect(count()).toBe('♥ 3 likes');
      const link = el.querySelector('a')!;
      expect(link.textContent!.trim()).toBe('Log in to like');
      expect(link.getAttribute('href')).toBe('/login?returnUrl=%2F');
    });

    it('hides "Log in to like" while the saved session is being checked', async () => {
      loading.set(true);
      const { el, count } = await open({ count: 3 });
      expect(count()).toBe('♥ 3 likes');
      expect(el.querySelector('a')).toBeNull();
    });
  });
});

describe('likeCountText', () => {
  it('is singular only for 1', () => {
    expect(likeCountText(0)).toBe('0 likes');
    expect(likeCountText(1)).toBe('1 like');
    expect(likeCountText(12)).toBe('12 likes');
  });
});
