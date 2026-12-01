import { Component, computed, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import {
  ChartFilters,
  ChartType,
  MIN_RATINGS_OPTIONS,
  MinRatings,
  filtersToParams,
  parseFilters,
  parsePeriod,
  periodOptions,
  periodToParam,
} from '../../core/chart-filters';
import { ChartAlbum, ChartsService } from '../../core/charts.service';
import { CoverArtService } from '../../core/cover-art.service';
import { RatingsError } from '../../core/ratings.service';
import { StarRating } from '../../shared/star-rating/star-rating';
import { ReleaseGroupListSkeleton } from '../artist/release-group-list-skeleton/release-group-list-skeleton';

type ChartState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; albums: ChartAlbum[] };

const messageOf = (error: unknown): string =>
  error instanceof RatingsError ? error.message : 'Something went wrong. Please try again.';

/**
 * Top-rated albums on Crate, from our own database only (no MusicBrainz calls).
 * The filters live in the URL (?period=2010s&genre=...&type=album&min=2): the page reads
 * them from there, and changing a filter changes the URL. So a filtered chart can be
 * shared, survives a refresh, and works with the back button.
 */
@Component({
  imports: [RouterLink, StarRating, ReleaseGroupListSkeleton],
  selector: 'app-charts',
  styleUrl: './charts.scss',
  templateUrl: './charts.html',
})
export class Charts {
  private readonly charts = inject(ChartsService);
  private readonly coverArt = inject(CoverArtService);
  private readonly router = inject(Router);

  // Query params, bound by the router (withComponentInputBinding). Missing ones are undefined.
  readonly period = input<string>();
  readonly genre = input<string>();
  readonly type = input<string>();
  readonly min = input<string>();

  protected readonly currentYear = new Date().getFullYear();
  protected readonly periods = periodOptions(this.currentYear);
  protected readonly minRatingsOptions = MIN_RATINGS_OPTIONS;

  /** The filters, always valid: whatever is in the URL, cleaned up by parseFilters. */
  protected readonly filters = computed(() =>
    parseFilters(
      { period: this.period(), genre: this.genre(), type: this.type(), min: this.min() },
      this.currentYear,
    ),
  );
  /** The period as the dropdown's value: 'all', '2026' or '2010s'. */
  protected readonly periodValue = computed(() => periodToParam(this.filters().period) ?? 'all');

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  /** The chart for the current filters. switchMap drops an older request when filters change quickly. */
  protected readonly state = toSignal(
    toObservable(computed(() => ({ filters: this.filters(), reload: this.reloads() }))).pipe(
      switchMap(({ filters }) =>
        defer(() => this.charts.getTopAlbums(filters)).pipe(
          map((albums): ChartState => ({ status: 'done', albums })),
          catchError((error) => of<ChartState>({ status: 'error', message: messageOf(error) })),
          startWith<ChartState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as ChartState },
  );

  /** Genres for the dropdown (loaded once). If loading fails, the dropdown just has fewer options. */
  private readonly loadedGenres = toSignal(
    defer(() => this.charts.getGenres()).pipe(catchError(() => of<string[]>([]))),
    { initialValue: [] as string[] },
  );
  /** Also includes the genre from the URL, so a shared link shows its genre even before (or without) the list. */
  protected readonly genreOptions = computed(() => {
    const selected = this.filters().genre;
    const genres = this.loadedGenres();
    return selected && !genres.includes(selected) ? [selected, ...genres] : genres;
  });

  protected readonly failedCovers = signal<ReadonlySet<string>>(new Set());

  protected setPeriod(value: string): void {
    this.update({ period: parsePeriod(value, this.currentYear) });
  }

  protected setGenre(value: string): void {
    this.update({ genre: value === '' ? null : value });
  }

  protected setType(value: string): void {
    this.update({ type: value as ChartType });
  }

  protected setMinRatings(value: string): void {
    this.update({ minRatings: Number(value) as MinRatings });
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected coverUrl(mbid: string): string {
    return this.coverArt.releaseGroupFront(mbid, 250);
  }

  protected onCoverError(mbid: string): void {
    this.failedCovers.update((ids) => new Set(ids).add(mbid));
  }

  /** Stars can only show halves: 4.33 is shown as 4.5 stars (the exact number is next to them). */
  protected toHalfStars(average: number): number {
    return Math.round(average * 2) / 2;
  }

  protected valueOf(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  /**
   * Changes the URL; the new query params flow back in through the inputs above and the
   * chart reloads. Defaults are left out of the URL (filtersToParams makes them null).
   */
  private update(change: Partial<ChartFilters>): void {
    void this.router.navigate(['/charts'], { queryParams: filtersToParams({ ...this.filters(), ...change }) });
  }
}
