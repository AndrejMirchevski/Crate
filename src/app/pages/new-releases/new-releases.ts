import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, map, of, startWith, switchMap } from 'rxjs';
import { CoverArtService } from '../../core/cover-art.service';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { NEW_RELEASES_LIMIT } from '../../core/musicbrainz.service';
import {
  LOOKBACK_DAYS,
  NewReleasesFilters,
  NewReleasesType,
  NewReleasesView,
  newReleasesFiltersToParams,
  parseNewReleasesFilters,
  releaseWindow,
} from '../../core/new-releases';
import { NewRelease, NewReleasesResult, NewReleasesService } from '../../core/new-releases.service';
import { RatingsError } from '../../core/ratings.service';
import { Cover } from '../../shared/cover/cover';
import { StarRating } from '../../shared/star-rating/star-rating';
import { Win95Window } from '../../shared/window/window';

type NewReleasesState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | ({ status: 'done' } & NewReleasesResult);

/** Both error types carry a message written for the user. */
const messageOf = (error: unknown): string =>
  error instanceof RatingsError || error instanceof MusicBrainzError
    ? error.message
    : 'Something went wrong. Please try again.';

/**
 * /new: albums or EPs first released recently, live from MusicBrainz.
 * Two views: "Artists on Crate" (the default: artists rated on Crate, last 60 days) and
 * "All new releases" (last 14 days). The filters live in the URL (?view=all&type=ep), like
 * the charts: the page reads them as route inputs and changing a filter navigates.
 */
@Component({
  imports: [RouterLink, DatePipe, DecimalPipe, Cover, StarRating, Win95Window],
  selector: 'app-new-releases',
  styleUrl: './new-releases.scss',
  templateUrl: './new-releases.html',
})
export class NewReleases {
  private readonly newReleases = inject(NewReleasesService);
  private readonly coverArt = inject(CoverArtService);
  private readonly router = inject(Router);

  // Query params, bound by the router (withComponentInputBinding). Missing ones are undefined.
  readonly view = input<string>();
  readonly type = input<string>();

  /** The filters, always valid: whatever is in the URL, cleaned up by parseNewReleasesFilters. */
  protected readonly filters = computed(() => parseNewReleasesFilters({ view: this.view(), type: this.type() }));
  /** The days searched, ending today. Shown in the header and sent to MusicBrainz. */
  protected readonly window = computed(() => releaseWindow(this.filters().view, new Date()));
  protected readonly lookbackDays = LOOKBACK_DAYS;
  protected readonly limit = NEW_RELEASES_LIMIT;

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  /**
   * The releases for the current filters. switchMap drops the older work when the filters
   * change, including a MusicBrainz request still waiting in the queue.
   */
  protected readonly state = toSignal(
    toObservable(computed(() => ({ filters: this.filters(), window: this.window(), reload: this.reloads() }))).pipe(
      switchMap(({ filters, window }) =>
        this.newReleases.getNewReleases(filters, window).pipe(
          map((result): NewReleasesState => ({ status: 'done', ...result })),
          // Caught inside switchMap, so an error doesn't end the outer stream.
          catchError((error) => of<NewReleasesState>({ status: 'error', message: messageOf(error) })),
          startWith<NewReleasesState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as NewReleasesState },
  );

  /** Title widths of the placeholder cards while loading. */
  protected readonly skeletonTitleWidths = ['80%', '60%', '90%', '70%', '75%', '65%'];

  /** "albums" or "EPs", for sentences. */
  protected readonly typeWord = computed(() => (this.filters().type === 'ep' ? 'EPs' : 'albums'));

  /** The same filters with "All new releases": the link in the "Artists on Crate" empty state. */
  protected readonly allViewParams = computed(() => newReleasesFiltersToParams({ ...this.filters(), view: 'all' }));

  protected setView(value: string): void {
    this.update({ view: value as NewReleasesView });
  }

  protected setType(value: string): void {
    this.update({ type: value as NewReleasesType });
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected coverUrl(release: NewRelease): string {
    return this.coverArt.releaseGroupFront(release.mbid, 250);
  }

  /** "Album", or "Album · Live" for an album with secondary types. */
  protected typeLabel(release: NewRelease): string {
    return [release.type, ...release.secondaryTypes].filter(Boolean).join(' · ');
  }

  /** Decorative "file name" for a card's title bar, e.g. ALBUM_20261204.DAT. */
  protected fileName(release: NewRelease): string {
    return `${(release.type || 'Release').toUpperCase()}_${release.date.replaceAll('-', '')}.DAT`;
  }

  /** Stars can only show halves: 4.33 is shown as 4.5 stars (the exact number is next to them). */
  protected toHalfStars(average: number): number {
    return Math.round(average * 2) / 2;
  }

  protected valueOf(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  /** Changes the URL; the new params flow back in through the inputs and the page reloads. */
  private update(change: Partial<NewReleasesFilters>): void {
    void this.router.navigate(['/new'], { queryParams: newReleasesFiltersToParams({ ...this.filters(), ...change }) });
  }
}
