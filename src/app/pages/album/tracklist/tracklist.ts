import { Component, DestroyRef, InjectionToken, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subject, catchError, concatMap, debounceTime, defer, groupBy, map, mergeMap, of, startWith, switchMap } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { Release, ReleaseGroupDetails, ReleaseSummary, Track } from '../../../core/musicbrainz.models';
import { formatDuration } from '../../../core/musicbrainz.utils';
import { RatingsError } from '../../../core/ratings.service';
import {
  TrackRatingsForAlbum,
  TrackRatingsService,
  TrackRef,
  TrackStats,
} from '../../../core/track-ratings.service';
import { StarRating } from '../../../shared/star-rating/star-rating';
import { albumSnapshot } from '../album-ratings/album-ratings';

/**
 * How long a song's score must stay unchanged before it is saved. Arrow keys change the score
 * 0.5 per press, so without this, going from 1 to 4.5 stars would send 7 saves. A token so tests
 * can set it to 0.
 */
export const TRACK_SAVE_DELAY_MS = new InjectionToken<number>('TRACK_SAVE_DELAY_MS', { factory: () => 500 });

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; ratings: TrackRatingsForAlbum };

/** One change by the user: a new score, or null for "clear my rating". */
interface Edit {
  track: TrackRef;
  score: number | null;
}

const messageOf = (error: unknown): string =>
  error instanceof RatingsError ? error.message : 'Something went wrong. Please try again.';

/** A copy of the map with `key` set to `value`, or removed when `value` is null. */
function withScore(scores: ReadonlyMap<string, number>, key: string, value: number | null): ReadonlyMap<string, number> {
  const next = new Map(scores);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
}

/**
 * The average to show for a song, after I changed my own score on this page.
 * `stats` came from the server and already contains my score as it was then (`loaded`);
 * take that out and put `current` in. Returns null when nobody's rating is left.
 */
export function withMyScore(
  stats: TrackStats | undefined,
  loaded: number | null,
  current: number | null,
): TrackStats | null {
  let count = stats?.count ?? 0;
  let sum = (stats?.average ?? 0) * count;
  if (loaded !== null && count > 0) {
    sum -= loaded;
    count -= 1;
  }
  if (current !== null) {
    sum += current;
    count += 1;
  }
  return count > 0 ? { average: Math.round((sum / count) * 100) / 100, count } : null;
}

/**
 * The album page's tracklist, with each song's Crate average and (logged in) my own rating.
 * Song ratings are saved on their own, right away, and never touch the album rating.
 */
@Component({
  imports: [RouterLink, StarRating],
  selector: 'app-tracklist',
  styleUrl: './tracklist.scss',
  templateUrl: './tracklist.html',
})
export class Tracklist {
  private readonly trackRatings = inject(TrackRatingsService);
  protected readonly auth = inject(AuthService);
  private readonly saveDelay = inject(TRACK_SAVE_DELAY_MS);

  /** The edition whose tracklist is shown (chosen by the album page). */
  readonly release = input.required<Release>();
  readonly edition = input.required<ReleaseSummary>();
  /** The album, for the snapshot saved with a song rating. */
  readonly album = input.required<ReleaseGroupDetails>();

  protected readonly formatDuration = formatDuration;

  /** Every song on this edition: the ids the ratings are stored under. */
  private readonly recordingIds = computed(() =>
    this.release().media.flatMap((medium) => medium.tracks.map((track) => track.recording.id)),
  );

  /** Only the id: a string, so a new user object for the same user doesn't reload. */
  private readonly userId = computed(() => this.auth.user()?.id ?? null);

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  /**
   * All ratings of the whole tracklist in one go (the service sends one query for the averages
   * and one for mine). Reloads when the tracklist changes or someone logs in or out; switchMap
   * drops an older load that is still running.
   */
  protected readonly loadState = toSignal(
    toObservable(computed(() => ({ ids: this.recordingIds(), userId: this.userId(), reload: this.reloads() }))).pipe(
      switchMap(({ ids }) =>
        defer(() => this.trackRatings.getForRecordings(ids)).pipe(
          map((ratings): LoadState => ({ status: 'done', ratings })),
          catchError((error) => of<LoadState>({ status: 'error', message: messageOf(error) })),
          startWith<LoadState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as LoadState },
  );

  private readonly loaded = computed(() => {
    const state = this.loadState();
    return state.status === 'done' ? state.ratings : null;
  });

  /**
   * My scores as shown. linkedSignal: it starts from each load, and a click changes it at once,
   * before the save has even started (an "optimistic" update).
   */
  protected readonly mine = linkedSignal<ReadonlyMap<string, number>>(() => this.loaded()?.mine ?? new Map());

  /** My scores as the server last confirmed them: what to go back to when a save fails. */
  private readonly confirmed = linkedSignal<ReadonlyMap<string, number>>(() => this.loaded()?.mine ?? new Map());

  /** The average shown per song, including my newest score (see withMyScore). */
  protected readonly shownStats = computed(() => {
    const loaded = this.loaded();
    const shown = new Map<string, TrackStats>();
    if (!loaded) return shown;
    for (const id of this.recordingIds()) {
      const stats = withMyScore(loaded.stats.get(id), loaded.mine.get(id) ?? null, this.mine().get(id) ?? null);
      if (stats) shown.set(id, stats);
    }
    return shown;
  });

  /** Stars are shown only when logged in and once my scores are known (else a click could be overwritten). */
  protected readonly canRate = computed(() => this.auth.isLoggedIn() && this.loadState().status === 'done');

  /** A failed save, shown under the list. */
  protected readonly saveError = signal<string | null>(null);

  /** Every change, in order. Saved by the pipeline set up in the constructor. */
  private readonly edits = new Subject<Edit>();
  /** The newest change per song: a failed save is only undone if nothing newer was chosen since. */
  private readonly latest = new Map<string, Edit>();

  constructor() {
    this.edits
      .pipe(
        // One lane per song, so songs don't wait for each other...
        groupBy((edit) => edit.track.recordingMbid),
        mergeMap((lane) =>
          lane.pipe(
            // ...a burst of clicks or arrow presses on one song becomes one save (the last value)...
            debounceTime(this.saveDelay),
            // ...and one song's saves run one after another, so an older save can't finish last
            // and overwrite a newer one in the database.
            concatMap((edit) => this.write(edit)),
          ),
        ),
      )
      .subscribe();

    // Leaving the page mid-burst must not lose the last change. Completing the Subject (instead
    // of unsubscribing) makes debounceTime send its waiting value at once, and lets running
    // saves finish.
    inject(DestroyRef).onDestroy(() => this.edits.complete());
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  /** A new score from the stars, or null from the clear button. Shown at once, saved shortly after. */
  protected rate(track: Track, score: number | null): void {
    const edit: Edit = { track: this.trackRef(track), score };
    this.latest.set(track.recording.id, edit);
    this.mine.update((scores) => withScore(scores, track.recording.id, score));
    this.saveError.set(null);
    this.edits.next(edit);
  }

  /** Clears my rating and keeps keyboard focus in the row (the clear button disappears). */
  protected clear(track: Track, row: HTMLElement): void {
    this.rate(track, null);
    row.querySelector<HTMLElement>('[role="slider"]')?.focus();
  }

  /** Saves one change. Never throws: a failure is shown, and the shown score goes back. */
  private async write(edit: Edit): Promise<void> {
    const id = edit.track.recordingMbid;
    // E.g. 3 -> 4 -> 3 within the delay: the server already has 3.
    if ((this.confirmed().get(id) ?? null) === edit.score) return;
    try {
      if (edit.score === null) {
        await this.trackRatings.delete(id);
      } else {
        await this.trackRatings.save(edit.track, edit.score);
      }
      this.confirmed.update((scores) => withScore(scores, id, edit.score));
    } catch (error) {
      if (this.latest.get(id) === edit) {
        this.mine.update((scores) => withScore(scores, id, this.confirmed().get(id) ?? null));
      }
      this.saveError.set(`Couldn't save your rating of "${edit.track.trackTitle}". ${messageOf(error)}`);
    }
  }

  private trackRef(track: Track): TrackRef {
    const album = albumSnapshot(this.album());
    return {
      recordingMbid: track.recording.id,
      releaseGroupMbid: this.album().id,
      trackTitle: track.title,
      albumTitle: album.title,
      albumArtist: album.artist,
    };
  }
}
