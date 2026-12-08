import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import { AuthService, viewerId } from '../../../core/auth.service';
import { ReleaseGroupDetails } from '../../../core/musicbrainz.models';
import {
  AlbumSnapshot,
  MAX_REVIEW_LENGTH,
  Rating,
  RatingsError,
  RatingsService,
  summarize,
} from '../../../core/ratings.service';
import { Avatar } from '../../../shared/avatar/avatar';
import { LikeButton } from '../../../shared/like-button/like-button';
import { StarRating } from '../../../shared/star-rating/star-rating';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; ratings: Rating[] };

/** Genres kept in the snapshot: the most-voted ones are enough for recommendations. */
const SNAPSHOT_GENRES = 10;

/** What we store about the album with a rating, taken from the MusicBrainz data on the page. */
export function albumSnapshot(album: ReleaseGroupDetails): AlbumSnapshot {
  const date = album['first-release-date'] ?? '';
  const year = parseInt(date.slice(0, 4), 10);
  return {
    title: album.title,
    // "Artist A & Artist B", using MusicBrainz's join phrases.
    artist: album['artist-credit'].map((c) => c.name + (c.joinphrase ?? '')).join(''),
    year: Number.isNaN(year) ? null : year,
    // Only a full date: "1997" or "1997-05" can't say whether an album is from the last 90 days.
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    type: album['primary-type'] ?? null,
    genres: [...(album.genres ?? [])]
      .sort((a, b) => b.count - a.count)
      .slice(0, SNAPSHOT_GENRES)
      .map((g) => g.name),
  };
}

const newestFirst = (a: Rating, b: Rating) => b.createdAt.localeCompare(a.createdAt);

const messageOf = (error: unknown): string =>
  error instanceof RatingsError ? error.message : 'Something went wrong. Please try again.';

/**
 * The ratings part of the album page: average, my rating (form) and reviews.
 * Data comes from Supabase through RatingsService, not from MusicBrainz, so it doesn't use the queue.
 */
@Component({
  imports: [RouterLink, DatePipe, StarRating, Avatar, LikeButton],
  selector: 'app-album-ratings',
  styleUrl: './album-ratings.scss',
  templateUrl: './album-ratings.html',
})
export class AlbumRatings {
  private readonly ratingsService = inject(RatingsService);
  protected readonly auth = inject(AuthService);

  /** The album (release group) id. */
  readonly mbid = input.required<string>();
  /** The album's MusicBrainz data, for the snapshot saved with a rating. */
  readonly album = input.required<ReleaseGroupDetails>();

  protected readonly maxReviewLength = MAX_REVIEW_LENGTH;

  /** Bumped by "Try again" to load the ratings again. */
  private readonly reloads = signal(0);

  /**
   * Who is looking (an id, null, or undefined while the session is checked). The reviews come with
   * "did I like it", so they load again when someone logs in or out. A computed of a string, so a
   * new user object for the same user doesn't reload.
   */
  private readonly viewer = computed(() => viewerId(this.auth));

  /** Loading the album's ratings. switchMap: going to another album drops the old load. */
  protected readonly loadState = toSignal(
    toObservable(computed(() => ({ mbid: this.mbid(), viewer: this.viewer(), reload: this.reloads() }))).pipe(
      switchMap(({ mbid, viewer }) =>
        // Not known yet who is looking: wait, rather than load once as logged out and again.
        viewer === undefined
          ? of<LoadState>({ status: 'loading' })
          : defer(() => this.ratingsService.getAlbumRatings(mbid)).pipe(
              map((ratings): LoadState => ({ status: 'done', ratings })),
              catchError((error) => of<LoadState>({ status: 'error', message: messageOf(error) })),
              startWith<LoadState>({ status: 'loading' }),
            ),
      ),
    ),
    { initialValue: { status: 'loading' } as LoadState },
  );

  /**
   * The ratings shown. A linkedSignal: it follows each new load, but can also be changed
   * here after saving or deleting, so the page updates without loading everything again.
   */
  protected readonly ratings = linkedSignal(() => {
    const state = this.loadState();
    return state.status === 'done' ? state.ratings : [];
  });

  protected readonly myRating = computed(() => {
    const userId = this.auth.user()?.id;
    return userId ? (this.ratings().find((r) => r.userId === userId) ?? null) : null;
  });

  protected readonly summary = computed(() => summarize(this.ratings()));
  /** For the average's stars: rounded to the nearest half star. */
  protected readonly averageStars = computed(() => {
    const average = this.summary().average;
    return average === null ? null : Math.round(average * 2) / 2;
  });

  /** Ratings that have a written review, newest first. */
  protected readonly reviews = computed(() => this.ratings().filter((r) => r.review).sort(newestFirst));

  // The form. linkedSignal again: starts from my saved rating (and follows it when it
  // changes, e.g. after loading or saving), but can be edited freely in between.
  protected readonly draftScore = linkedSignal<number | null>(() => this.myRating()?.score ?? null);
  protected readonly draftReview = linkedSignal(() => this.myRating()?.review ?? '');

  protected readonly saving = signal(false);
  protected readonly deleting = signal(false);
  protected readonly confirmingDelete = signal(false);
  /** Error from saving or deleting, shown next to the buttons. */
  protected readonly actionError = signal<string | null>(null);
  /** "Saved." / "Rating deleted.", announced to screen readers too. */
  protected readonly actionStatus = signal<string | null>(null);

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected onReviewInput(event: Event): void {
    this.draftReview.set((event.target as HTMLTextAreaElement).value);
    this.actionStatus.set(null);
  }

  protected onScoreChange(): void {
    this.actionStatus.set(null);
  }

  protected async save(): Promise<void> {
    const score = this.draftScore();
    if (score === null) {
      this.actionError.set('Choose a score first.');
      return;
    }
    const mbid = this.mbid();
    this.saving.set(true);
    this.actionError.set(null);
    this.actionStatus.set(null);
    try {
      const saved = await this.ratingsService.save(
        mbid,
        { score, review: this.draftReview() },
        albumSnapshot(this.album()),
        this.myRating() !== null,
      );
      // Went to another album while saving: don't put this rating into that album's list.
      if (mbid !== this.mbid()) return;
      this.ratings.update((list) =>
        [saved, ...list.filter((r) => r.userId !== saved.userId)].sort(newestFirst),
      );
      this.actionStatus.set('Saved.');
    } catch (error) {
      this.actionError.set(messageOf(error));
    } finally {
      this.saving.set(false);
    }
  }

  protected async deleteRating(): Promise<void> {
    const mbid = this.mbid();
    const userId = this.auth.user()?.id;
    this.deleting.set(true);
    this.actionError.set(null);
    try {
      await this.ratingsService.delete(mbid);
      if (mbid !== this.mbid()) return;
      this.ratings.update((list) => list.filter((r) => r.userId !== userId));
      this.confirmingDelete.set(false);
      this.actionStatus.set('Rating deleted.');
    } catch (error) {
      this.actionError.set(messageOf(error));
    } finally {
      this.deleting.set(false);
    }
  }
}
