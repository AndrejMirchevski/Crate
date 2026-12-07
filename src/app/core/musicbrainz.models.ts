// Shapes of MusicBrainz API responses (https://musicbrainz.org/doc/MusicBrainz_API).
// Only the fields Crate actually uses are listed; the API returns many more.
// MusicBrainz uses kebab-case keys, so those need quotes.

/** One credited artist on a release group, e.g. "Daft Punk". */
export interface ArtistCredit {
  /** The name as credited on this album (can differ from the artist's main name). */
  name: string;
  /** Text after this artist, e.g. " & " or " feat. ". Empty for the last one. */
  joinphrase?: string;
  /** The artist itself. `id` is used for /artist/:mbid links. */
  artist: { id: string; name: string };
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
  /** "Live", "Compilation"... Present only when the album has any. */
  'secondary-types'?: string[];
  /** Search results only: the user tags (genres are a subset of tags), with vote counts. */
  tags?: { name: string; count: number }[];
  /** Curated genres only (no free-form tags). Not in every response: search results usually lack it. */
  genres?: Genre[];
}

/** A genre tag; `count` = how many users voted for it. */
export interface Genre {
  name: string;
  count: number;
}

/** One release (edition) of a release group, as listed in the release-group lookup. */
export interface ReleaseSummary {
  id: string;
  title: string;
  /** "Official", "Promotion", "Bootleg", "Pseudo-Release"... null/missing when unknown. */
  status?: string | null;
  /** "YYYY", "YYYY-MM" or "YYYY-MM-DD". Missing or "" when unknown. */
  date?: string;
  country?: string | null;
}

/** Response of GET /ws/2/release-group/{mbid}?inc=artist-credits+genres+releases */
export interface ReleaseGroupDetails extends ReleaseGroup {
  genres: Genre[];
  releases: ReleaseSummary[];
}

/**
 * One track = one position on one release (edition). Every edition has its own track ids;
 * the `recording` is the song itself, shared by all editions and compilations that contain it.
 */
export interface Track {
  id: string;
  /** As printed on the release: "1", "2"... but "A1", "B2" on vinyl. */
  number: string;
  title: string;
  /** Length in milliseconds. null when unknown. */
  length: number | null;
  /** Included because the release lookup asks for inc=recordings. Track ratings use its id. */
  recording: { id: string; title: string };
}

/** One disc / side / medium of a release. */
export interface Medium {
  position: number;
  /** "CD", "12\" Vinyl", "Digital Media"... */
  format?: string | null;
  tracks: Track[];
}

/** Response of GET /ws/2/release/{id}?inc=recordings */
export interface Release {
  id: string;
  title: string;
  media: Medium[];
}

/** Begin/end dates of an artist. For a group: when it was active. For a person: birth and death. */
export interface LifeSpan {
  begin?: string | null;
  end?: string | null;
  ended?: boolean | null;
}

/** Response of GET /ws/2/artist/{mbid}?inc=genres */
export interface ArtistDetails {
  id: string;
  name: string;
  /** "Person", "Group", "Orchestra", "Choir", "Character", "Other". */
  type?: string | null;
  /** ISO country code, e.g. "GB". */
  country?: string | null;
  'life-span'?: LifeSpan;
  genres: Genre[];
}

/** One artist in the results of GET /ws/2/artist?query=... */
export interface ArtistSearchResult {
  id: string;
  name: string;
  /** "Person", "Group", "Orchestra", "Choir", "Character", "Other". Missing when unknown. */
  type?: string | null;
  /** ISO country code, e.g. "GB". */
  country?: string | null;
  /** Tells artists with the same name apart, e.g. "UK rock band". Missing when there is none. */
  disambiguation?: string;
  'life-span'?: LifeSpan;
}

/** Response of GET /ws/2/artist?query=... */
export interface ArtistSearchResponse {
  /** Total number of matches (not just the ones in this page). */
  count: number;
  offset: number;
  artists: ArtistSearchResult[];
}

/** A release group as returned by the browse endpoint (no artist credits included). */
export interface ArtistReleaseGroup {
  id: string;
  title: string;
  'first-release-date'?: string;
  'primary-type'?: string | null;
  /** "Compilation", "Live", "Soundtrack", "Remix"... */
  'secondary-types'?: string[];
  /** Included because the browse asks for inc=genres. Most-voted is not guaranteed first. */
  genres?: Genre[];
}

/** Primary types the browse endpoint can filter by (`type=album|ep`). Lowercase, unlike in responses. */
export type ReleaseGroupType = 'album' | 'ep' | 'single' | 'broadcast' | 'other';

/** Response of GET /ws/2/release-group?artist={mbid}&type=...&limit=100 */
export interface ReleaseGroupBrowseResponse {
  /** Total number the artist has (can be more than were returned). */
  'release-group-count': number;
  'release-group-offset': number;
  'release-groups': ArtistReleaseGroup[];
}

/** Response of GET /ws/2/release-group?query=... */
export interface ReleaseGroupSearchResponse {
  /** Total number of matches (not just the ones in this page). */
  count: number;
  offset: number;
  'release-groups': ReleaseGroup[];
}
