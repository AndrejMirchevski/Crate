import { Component, computed, input, linkedSignal } from '@angular/core';

export type CoverPreset = 'sunset' | 'grid' | 'bust';
const PRESETS: readonly CoverPreset[] = ['sunset', 'grid', 'bust'];

/** A simple, stable number for a text (the same text always gives the same number). */
export function hashText(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

/** The same album always gets the same picture: a simple hash of the title picks the preset. */
export function coverPreset(title: string): CoverPreset {
  return PRESETS[hashText(title) % PRESETS.length];
}

/** The title as printed on a generated cover: short and in capitals. */
export function coverCaption(title: string): string {
  const upper = title.trim().toUpperCase();
  return upper.length > 18 ? `${upper.slice(0, 17)}…` : upper;
}

/** Every generated cover needs its own gradient ids (ids are global in an HTML page). */
let nextId = 0;

/**
 * An album cover: the real image (Cover Art Archive URL from CoverArtService), or, when there is
 * none or it fails to load, a generated vaporwave picture with the album's title
 * (like generateCoverSVG in design-reference/crate_95.html).
 *
 *   <app-cover [src]="coverUrl" [albumTitle]="album.title" />
 *
 * Fills its parent: give the parent a size. Decorative (alt=""), because the title is always
 * written next to it.
 */
@Component({
  selector: 'app-cover',
  styleUrl: './cover.scss',
  templateUrl: './cover.html',
  host: { class: 'cover' },
})
export class Cover {
  /** The image URL, or null when there is no cover to try. */
  readonly src = input<string | null>(null);
  /** Not called `title`: a static title="..." would also become a tooltip on the element. */
  readonly albumTitle = input.required<string>();

  /** The image failed to load. Starts again as false whenever the URL changes. */
  protected readonly failed = linkedSignal({ source: this.src, computation: () => false });
  protected readonly showImage = computed(() => this.src() !== null && !this.failed());

  protected readonly preset = computed(() => coverPreset(this.albumTitle()));
  protected readonly caption = computed(() => coverCaption(this.albumTitle()));
  protected readonly id = `cover-${nextId++}`;
}
