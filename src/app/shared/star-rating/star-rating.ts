import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, model, signal } from '@angular/core';

export const MIN_SCORE = 0.5;
export const MAX_SCORE = 5;
const STEP = 0.5;

/** "3.5 out of 5 stars", "1 out of 5 stars" (the plural belongs to the 5). */
export function describeScore(score: number): string {
  return `${score} out of ${MAX_SCORE} stars`;
}

/**
 * Five stars, in half steps (0.5 to 5).
 *
 * Input:  <app-star-rating [(value)]="score" label="Your rating" />
 * Display only: <app-star-rating [value]="4.5" readonly />
 *
 * Mouse: each star has a left half (x.5) and a right half (whole). Hovering previews,
 * clicking sets. Keyboard: the stars are one "slider" (the ARIA pattern for picking a value
 * from a range): Tab to it, then arrow keys change it by 0.5, Home/End jump to 0.5/5.
 */
@Component({
  imports: [NgTemplateOutlet],
  selector: 'app-star-rating',
  styleUrl: './star-rating.scss',
  templateUrl: './star-rating.html',
  host: { class: 'star-rating' },
})
export class StarRating {
  /** The score, or null for "not rated yet". Two-way bindable with [(value)]. */
  readonly value = model<number | null>(null);
  /** Shows the stars without letting anyone change them. */
  readonly readonly = input(false, { transform: (v: boolean | '') => v === '' || v });
  /** Name for screen readers, e.g. "Your rating". */
  readonly label = input('Rating');

  protected readonly stars = [1, 2, 3, 4, 5];

  /** Score under the mouse, shown instead of the real value while hovering. */
  protected readonly hover = signal<number | null>(null);
  protected readonly shown = computed(() => this.hover() ?? this.value() ?? 0);

  protected readonly valueText = computed(() => {
    const value = this.value();
    return value === null ? 'Not rated' : describeScore(value);
  });

  /** How much of star `star` (1–5) is filled: '100%', '50%' or '0%'. */
  protected fill(star: number): string {
    const shown = this.shown();
    if (shown >= star) return '100%';
    if (shown >= star - STEP) return '50%';
    return '0%';
  }

  protected pick(score: number): void {
    if (!this.readonly()) this.value.set(score);
  }

  protected preview(score: number | null): void {
    if (!this.readonly()) this.hover.set(score);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (this.readonly()) return;
    const current = this.value();
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = current === null ? MIN_SCORE : Math.min(MAX_SCORE, current + STEP);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = current === null ? MIN_SCORE : Math.max(MIN_SCORE, current - STEP);
        break;
      case 'Home':
        next = MIN_SCORE;
        break;
      case 'End':
        next = MAX_SCORE;
        break;
      default:
        return; // let Tab etc. work normally
    }
    event.preventDefault(); // arrows would otherwise scroll the page
    this.value.set(next);
  }
}
