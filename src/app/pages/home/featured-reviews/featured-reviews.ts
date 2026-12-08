import { Component, computed, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import { AuthService, viewerId } from '../../../core/auth.service';
import { CoverArtService } from '../../../core/cover-art.service';
import { FeaturedReview, FeaturedReviewsService } from '../../../core/featured-reviews.service';
import { RatingsError } from '../../../core/ratings.service';
import { timeAgo } from '../../../core/time-ago';
import { Avatar } from '../../../shared/avatar/avatar';
import { Cover } from '../../../shared/cover/cover';
import { LikeButton } from '../../../shared/like-button/like-button';
import { StarRating } from '../../../shared/star-rating/star-rating';
import { Win95Window } from '../../../shared/window/window';

/** Reviews longer than this (in characters) are cut to an excerpt until "Read more" is clicked. */
export const EXCERPT_LENGTH = 280;

/**
 * The first part of a long review, cut at a space and ending in "…", or null when the review is
 * short enough to show whole. Counts characters, not UTF-16 units (Array.from), so an emoji is
 * never cut in half. If there is no space in the last 40% (one very long word), it cuts mid-word.
 */
export function reviewExcerpt(review: string, max = EXCERPT_LENGTH): string | null {
  const chars = Array.from(review);
  if (chars.length <= max) return null;
  const start = chars.slice(0, max).join('');
  const lastSpace = start.search(/\s\S*$/);
  const cut = lastSpace > max * 0.6 ? start.slice(0, lastSpace) : start;
  return cut.trimEnd() + '…';
}

/** A featured review with what the template shows, worked out once per load. */
interface ShownReview extends FeaturedReview {
  /** "3 days ago", at the moment it was loaded. */
  ago: string;
  /** null: short enough, no "Read more". */
  excerpt: string | null;
}

type FeaturedState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; reviews: ShownReview[] };

const messageOf = (error: unknown): string =>
  error instanceof RatingsError ? error.message : 'Something went wrong. Please try again.';

/**
 * The home page's FEATURED_REVIEWS.TXT window: the 5 best reviews of the last 14 days, as picked by
 * the featured_reviews database function (014). One request, no MusicBrainz calls.
 */
@Component({
  imports: [DatePipe, RouterLink, Avatar, Cover, LikeButton, StarRating, Win95Window],
  selector: 'app-featured-reviews',
  styleUrl: './featured-reviews.scss',
  templateUrl: './featured-reviews.html',
})
export class FeaturedReviews {
  private readonly featured = inject(FeaturedReviewsService);
  private readonly coverArt = inject(CoverArtService);
  private readonly auth = inject(AuthService);

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  /**
   * Who is looking (an id, null, or undefined while the saved session is checked). The reviews come
   * with "did I like it", so they load again on log in and log out, like the album page's reviews.
   */
  private readonly viewer = computed(() => viewerId(this.auth));

  /**
   * The reviews. A new viewer or "Try again" -> switchMap starts a new load and drops one still
   * running. While the session is unknown it waits, instead of loading once as "logged out" and
   * then again as the user.
   */
  protected readonly state = toSignal(
    toObservable(computed(() => ({ viewer: this.viewer(), reload: this.reloads() }))).pipe(
      switchMap(({ viewer }) =>
        viewer === undefined
          ? of<FeaturedState>({ status: 'loading' })
          : defer(() => this.featured.get()).pipe(
              map((reviews): FeaturedState => {
                const now = new Date();
                return {
                  status: 'done',
                  reviews: reviews.map((r) => ({ ...r, ago: timeAgo(r.createdAt, now), excerpt: reviewExcerpt(r.review) })),
                };
              }),
              // Caught inside switchMap, so after an error "Try again" can still start a new load.
              catchError((error) => of<FeaturedState>({ status: 'error', message: messageOf(error) })),
              startWith<FeaturedState>({ status: 'loading' }),
            ),
      ),
    ),
    { initialValue: { status: 'loading' } as FeaturedState },
  );

  /** Rating ids of the reviews opened with "Read more". */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());

  /** Three skeleton cards. */
  protected readonly skeletons = [1, 2, 3];

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected toggle(ratingId: string): void {
    this.expanded.update((ids) => {
      const next = new Set(ids);
      if (next.has(ratingId)) next.delete(ratingId);
      else next.add(ratingId);
      return next;
    });
  }

  protected coverUrl(review: FeaturedReview): string {
    return this.coverArt.releaseGroupFront(review.releaseGroupMbid, 250);
  }
}
