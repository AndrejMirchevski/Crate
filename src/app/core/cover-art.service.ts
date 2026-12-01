import { Injectable } from '@angular/core';

const BASE_URL = 'https://coverartarchive.org';

/** Image sizes the Cover Art Archive offers as thumbnails. */
export type CoverSize = 250 | 500;

/**
 * The only place that knows Cover Art Archive URLs.
 * Images are loaded by the browser as a normal <img src>, so they don't go through the
 * MusicBrainz queue (it's a different service). A missing cover answers 404, which the
 * <img> reports as an error event; components show a placeholder then.
 */
@Injectable({ providedIn: 'root' })
export class CoverArtService {
  /** URL of the front cover of an album (release group). */
  releaseGroupFront(mbid: string, size: CoverSize): string {
    return `${BASE_URL}/release-group/${encodeURIComponent(mbid)}/front-${size}`;
  }
}
