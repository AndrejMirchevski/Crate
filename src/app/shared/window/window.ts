import { Component, input } from '@angular/core';

/**
 * A Windows 95 window: title bar (pixel font, decorative _ □ × boxes) and a body for the
 * projected content.
 *
 *   <app-window caption="SEARCH_RESULTS.EXE">...content...</app-window>
 *
 * The title bar is decoration in the style of a file name; put real headings (h1, h2)
 * in the content. The control boxes are aria-hidden: they look like buttons but do nothing.
 */
@Component({
  selector: 'app-window',
  styleUrl: './window.scss',
  templateUrl: './window.html',
  host: { class: 'win95-window' },
})
export class Win95Window {
  /**
   * Shown in the title bar, e.g. "ERROR_404.SYS". Not called `title`: a static title="..."
   * would also stay on the element as an HTML attribute, i.e. a tooltip over the whole window.
   */
  readonly caption = input.required<string>();
  /** Which decorative boxes to show at the right of the title bar. */
  readonly controls = input<'all' | 'close' | 'none'>('all');
  /** Without padding, for content that fills the window (e.g. a cover). */
  readonly flush = input(false);
}
