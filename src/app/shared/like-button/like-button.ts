import { Component, DestroyRef, InjectionToken, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Subject, concatMap, debounceTime } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { ReviewLikesError, ReviewLikesService } from '../../core/review-likes.service';

/**
 * How long the like button must stay unchanged before it is saved, so a quick like-unlike-like is
 * one request (or none, if it ends where it started). A token so tests can set it to 0.
 */
export const LIKE_SAVE_DELAY_MS = new InjectionToken<number>('LIKE_SAVE_DELAY_MS', { factory: () => 400 });

/** One click: the state the user wants. An object, so "is this still the newest click" is a === check. */
interface Change {
  ratingId: string;
  liked: boolean;
}

const messageOf = (error: unknown): string =>
  error instanceof ReviewLikesError ? error.message : 'Something went wrong. Please try again.';

/** "1 like", "3 likes". */
export function likeCountText(count: number): string {
  return `${count} ${count === 1 ? 'like' : 'likes'}`;
}

/**
 * "♥ Like" on a review, with its like count. Used on the album page and on profiles.
 *
 *   <app-like-button [ratingId]="r.id" [authorId]="r.userId" [count]="r.likeCount" [liked]="r.likedByMe"
 *                    label="Like andrej's review" />
 *
 * - Logged in, someone else's review: a toggle button (aria-pressed) and the count.
 * - My own review: only the count (you can't like your own; the database refuses it too).
 * - Logged out: the count and "Log in to like".
 *
 * A click shows at once (optimistic); the save follows. If it fails, the button goes back to what
 * the server has and the error is shown.
 */
@Component({
  imports: [RouterLink],
  selector: 'app-like-button',
  styleUrl: './like-button.scss',
  templateUrl: './like-button.html',
})
export class LikeButton {
  private readonly likes = inject(ReviewLikesService);
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly saveDelay = inject(LIKE_SAVE_DELAY_MS);

  /** The rating whose review this is. */
  readonly ratingId = input.required<string>();
  /** Who wrote the review: no button on your own. */
  readonly authorId = input.required<string>();
  /** Likes and my like, as loaded from the server. */
  readonly count = input.required<number>();
  readonly liked = input.required<boolean>();
  /**
   * The button's accessible name, e.g. "Like andrej's review". A page has a "Like" button per
   * review, so each needs to say which one. Must start with the visible text "Like" (WCAG 2.5.3).
   */
  readonly label = input.required<string>();

  /**
   * My like as shown. A linkedSignal: it follows the input (a reload), and a click changes it at
   * once, before the save has even started.
   */
  protected readonly shownLiked = linkedSignal(() => this.liked());
  /** My like as the server last confirmed it: what to go back to when a save fails. */
  private readonly confirmed = linkedSignal(() => this.liked());

  /** The loaded count already includes my like as it was then; swap that for the shown one. */
  protected readonly shownCount = computed(
    () => this.count() - (this.liked() ? 1 : 0) + (this.shownLiked() ? 1 : 0),
  );
  protected readonly countText = computed(() => likeCountText(this.shownCount()));

  protected readonly isMine = computed(() => this.auth.user()?.id === this.authorId());

  protected readonly error = signal<string | null>(null);

  /** Every click, in order. Saved by the pipeline set up in the constructor. */
  private readonly changes = new Subject<Change>();
  /** The newest click: a failed save is only undone if nothing newer was clicked since. */
  private latest: Change | null = null;

  constructor() {
    this.changes
      .pipe(
        // A burst of clicks becomes one save: the last state wins...
        debounceTime(this.saveDelay),
        // ...and saves run one after another, so an older "unlike" can't reach the database after
        // a newer "like" and leave the wrong state behind.
        concatMap((change) => this.write(change)),
      )
      .subscribe();

    // Leaving the page right after a click must not lose it: completing the Subject (instead of
    // unsubscribing) makes debounceTime send its waiting value at once, and lets a running save
    // finish. Same as the tracklist's song ratings.
    inject(DestroyRef).onDestroy(() => this.changes.complete());
  }

  protected toggle(): void {
    const change: Change = { ratingId: this.ratingId(), liked: !this.shownLiked() };
    this.latest = change;
    this.shownLiked.set(change.liked);
    this.error.set(null);
    this.changes.next(change);
  }

  /** Where "Log in to like" comes back to: this page. */
  protected returnUrl(): string {
    return this.router.url;
  }

  /** Saves one change. Never throws: a failure is shown, and the button goes back. */
  private async write(change: Change): Promise<void> {
    // E.g. like -> unlike within the delay: the server already has what we want.
    if (change.liked === this.confirmed()) return;
    try {
      if (change.liked) {
        await this.likes.like(change.ratingId);
      } else {
        await this.likes.unlike(change.ratingId);
      }
      this.confirmed.set(change.liked);
    } catch (error) {
      if (this.latest === change) {
        this.shownLiked.set(this.confirmed());
      }
      this.error.set(messageOf(error));
    }
  }
}
