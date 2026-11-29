// Shapes of MusicBrainz API responses (https://musicbrainz.org/doc/MusicBrainz_API).
// Only the fields Crate actually uses are listed; the API returns many more.
// MusicBrainz uses kebab-case keys, so those need quotes.

/** One credited artist on a release group, e.g. "Daft Punk". */
export interface ArtistCredit {
  name: string;
}

/** A release group = an "album" in the everyday sense (all its editions together). */
export interface ReleaseGroup {
  /** MusicBrainz ID (MBID), a UUID. Used in our routes: /album/:mbid */
  id: string;
  title: string;
  /** "YYYY", "YYYY-MM" or "YYYY-MM-DD". Missing when unknown. */
  'first-release-date'?: string;
  /** "Album", "Single", "EP", "Broadcast" or "Other". Missing when unknown. */
  'primary-type'?: string;
  'artist-credit': ArtistCredit[];
}

/** Response of GET /ws/2/release-group?query=... */
export interface ReleaseGroupSearchResponse {
  /** Total number of matches (not just the ones in this page). */
  count: number;
  offset: number;
  'release-groups': ReleaseGroup[];
}
