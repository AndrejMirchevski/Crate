import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import { AuthService, Profile } from '../../core/auth.service';
import { CoverArtService } from '../../core/cover-art.service';
import { ProfilesService } from '../../core/profiles.service';
import { RatingsError, RatingsService, UserRating, summarize } from '../../core/ratings.service';
import { StarRating } from '../../shared/star-rating/star-rating';
import { ReleaseGroupListSkeleton } from '../artist/release-group-list-skeleton/release-group-list-skeleton';

type ProfileState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'done'; profile: Profile };

type RatingsState =
  | { status: 'idle' } // the profile isn't loaded yet
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; ratings: UserRating[] };

export type SortOrder = 'newest' | 'high' | 'low';

/** Reviews longer than this are collapsed until "Show more" is clicked. */
export const LONG_REVIEW_LENGTH = 240;

const messageOf = (error: unknown): string =>
  error instanceof RatingsError ? error.message : 'Something went wrong. Please try again.';

/** Sorted copy (the list may be shared state): by date, or by score with the newest first among equals. */
export function sortRatings(ratings: readonly UserRating[], order: SortOrder): UserRating[] {
  const newest = (a: UserRating, b: UserRating) => b.createdAt.localeCompare(a.createdAt);
  const byScore = (direction: 1 | -1) => (a: UserRating, b: UserRating) =>
    (b.score - a.score) * direction || newest(a, b);
  return [...ratings].sort(order === 'newest' ? newest : byScore(order === 'high' ? 1 : -1));
}

@Component({
  imports: [RouterLink, DatePipe, StarRating, ReleaseGroupListSkeleton],
  selector: 'app-user',
  styleUrl: './user.scss',
  templateUrl: './user.html',
})
export class User {
  private readonly profiles = inject(ProfilesService);
  private readonly ratingsService = inject(RatingsService);
  private readonly coverArt = inject(CoverArtService);
  private readonly title = inject(Title);
  private readonly auth = inject(AuthService);

  /** The username from /user/:username (route input binding). */
  readonly username = input.required<string>();

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  /** Step 1: the profile. switchMap drops the previous user's lookup when the URL changes. */
  protected readonly profileState = toSignal(
    toObservable(computed(() => ({ username: this.username(), reload: this.reloads() }))).pipe(
      switchMap(({ username }) =>
        defer(() => this.profiles.getByUsername(username)).pipe(
          map((profile): ProfileState => (profile ? { status: 'done', profile } : { status: 'not-found' })),
          catchError((error) => of<ProfileState>({ status: 'error', message: messageOf(error) })),
          startWith<ProfileState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as ProfileState },
  );

  protected readonly profile = computed(() => {
    const s = this.profileState();
    return s.status === 'done' ? s.profile : null;
  });

  /** Step 2: their ratings (needs the profile's id). */
  protected readonly ratingsState = toSignal(
    toObservable(computed(() => ({ profile: this.profile(), reload: this.reloads() }))).pipe(
      switchMap(({ profile }) =>
        profile
          ? defer(() => this.ratingsService.getUserRatings(profile.id)).pipe(
              map((ratings): RatingsState => ({ status: 'done', ratings })),
              catchError((error) => of<RatingsState>({ status: 'error', message: messageOf(error) })),
              startWith<RatingsState>({ status: 'loading' }),
            )
          : of<RatingsState>({ status: 'idle' }),
      ),
    ),
    { initialValue: { status: 'idle' } as RatingsState },
  );

  protected readonly isMe = computed(() => {
    const profile = this.profile();
    return profile !== null && this.auth.user()?.id === profile.id;
  });

  protected readonly sort = signal<SortOrder>('newest');
  protected readonly sortedRatings = computed(() => {
    const s = this.ratingsState();
    return s.status === 'done' ? sortRatings(s.ratings, this.sort()) : [];
  });

  /** Number of ratings and average score given. */
  protected readonly summary = computed(() => {
    const s = this.ratingsState();
    return summarize(s.status === 'done' ? s.ratings : []);
  });

  protected readonly longReviewLength = LONG_REVIEW_LENGTH;
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly failedCovers = signal<ReadonlySet<string>>(new Set());

  constructor() {
    effect(() => {
      const profile = this.profile();
      if (profile) {
        this.title.setTitle(`${profile.username} · Crate`);
      }
    });
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected onSort(event: Event): void {
    this.sort.set((event.target as HTMLSelectElement).value as SortOrder);
  }

  protected coverUrl(mbid: string): string {
    return this.coverArt.releaseGroupFront(mbid, 250);
  }

  protected onCoverError(mbid: string): void {
    this.failedCovers.update((ids) => new Set(ids).add(mbid));
  }

  protected toggle(id: string): void {
    this.expanded.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
}
