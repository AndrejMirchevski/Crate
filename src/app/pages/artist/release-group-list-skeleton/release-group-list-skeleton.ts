import { Component, computed, input } from '@angular/core';

/** Title widths that repeat, so the rows don't all look the same. */
const TITLE_WIDTHS = ['55%', '40%', '65%', '35%', '50%'];

/**
 * Placeholder for a ReleaseGroupList while it loads: same row height, cover size and
 * spacing, so the page doesn't jump when the real list replaces it.
 */
@Component({
  selector: 'app-release-group-list-skeleton',
  styleUrl: './release-group-list-skeleton.scss',
  templateUrl: './release-group-list-skeleton.html',
})
export class ReleaseGroupListSkeleton {
  /** How many rows to show. */
  readonly rows = input(5);
  /** Read by screen readers instead of the grey blocks, e.g. "Loading singles…". */
  readonly label = input.required<string>();

  protected readonly titleWidths = computed(() =>
    Array.from({ length: this.rows() }, (_, i) => TITLE_WIDTHS[i % TITLE_WIDTHS.length]),
  );
}
