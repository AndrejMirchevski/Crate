import { ArtistReleaseGroup, LifeSpan, ReleaseSummary } from './musicbrainz.models';

const MBID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True if `value` looks like a MusicBrainz ID (a UUID). */
export function isMbid(value: string): boolean {
  return MBID_PATTERN.test(value);
}

/**
 * Chooses which release (edition) of an album to show the tracklist of.
 *
 * 1. Only look at "Official" releases, if there are any. Bootlegs, promos and
 *    pseudo-releases (e.g. transliterated titles) often have odd tracklists.
 *    If none is official, fall back to all of them rather than showing nothing.
 * 2. Of those, take the one with the earliest date: the original edition, not a
 *    later remaster or deluxe version with bonus tracks.
 *    - Releases without a date go last (we can't tell how early they are).
 *    - Dates are compared as strings. "YYYY-MM-DD" sorts correctly that way, and a
 *      less precise date ("1997") counts as earlier than "1997-05-21", which it may well be.
 *    - On a tie, the first one in MusicBrainz's list wins.
 *
 * Returns undefined for an empty list.
 */
export function pickRelease(releases: readonly ReleaseSummary[]): ReleaseSummary | undefined {
  const official = releases.filter((r) => r.status === 'Official');
  const candidates = official.length > 0 ? official : releases;

  let best: ReleaseSummary | undefined;
  for (const release of candidates) {
    if (!best || isEarlier(release, best)) {
      best = release;
    }
  }
  return best;
}

function isEarlier(a: ReleaseSummary, b: ReleaseSummary): boolean {
  if (!a.date) return false; // undated never beats anything
  if (!b.date) return true; // dated beats undated
  return a.date < b.date; // strict: a tie keeps the earlier one in the list
}

/** Milliseconds to "m:ss", e.g. 225000 -> "3:45". Empty string when unknown. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || ms < 0) return '';
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Discography sections, in the order they are shown. (Singles are loaded separately.) */
const SECTION_TITLES = ['Studio albums', 'Live', 'Compilations', 'Soundtracks', 'Other', 'EPs'] as const;

export interface DiscographySection {
  title: (typeof SECTION_TITLES)[number];
  releaseGroups: ArtistReleaseGroup[];
}

/**
 * Which section a release group belongs in.
 * Albums are split by their secondary types:
 * - none              -> Studio albums
 * - includes Live     -> Live
 * - includes Compilation -> Compilations
 * - includes Soundtrack  -> Soundtracks
 * - anything else (Remix, DJ-mix, Mixtape/Street, Demo, Spokenword...) -> Other
 * When there are several (e.g. a live compilation), the first match in that order wins.
 * EPs are one section. Any other primary type (not requested, but just in case) -> Other.
 */
function sectionTitle(rg: ArtistReleaseGroup): DiscographySection['title'] {
  if (rg['primary-type'] === 'EP') return 'EPs';
  if (rg['primary-type'] !== 'Album') return 'Other';

  const secondary = rg['secondary-types'] ?? [];
  if (secondary.length === 0) return 'Studio albums';
  if (secondary.includes('Live')) return 'Live';
  if (secondary.includes('Compilation')) return 'Compilations';
  if (secondary.includes('Soundtrack')) return 'Soundtracks';
  return 'Other';
}

/**
 * Splits albums and EPs into the sections above, each sorted newest first.
 * Empty sections are left out.
 */
export function groupDiscography(releaseGroups: readonly ArtistReleaseGroup[]): DiscographySection[] {
  return SECTION_TITLES.map((title) => ({
    title,
    releaseGroups: sortNewestFirst(releaseGroups.filter((rg) => sectionTitle(rg) === title)),
  })).filter((section) => section.releaseGroups.length > 0);
}

/**
 * A sorted COPY, newest first. The input may be a cached response, and .sort()
 * changes the array it's called on, so it must never be sorted in place.
 */
export function sortNewestFirst(releaseGroups: readonly ArtistReleaseGroup[]): ArtistReleaseGroup[] {
  return [...releaseGroups].sort(newestFirst);
}

/** Newest date first; undated last; equal dates keep their order. */
function newestFirst(a: ArtistReleaseGroup, b: ArtistReleaseGroup): number {
  const dateA = a['first-release-date'] || '';
  const dateB = b['first-release-date'] || '';
  if (dateA === dateB) return 0;
  if (!dateA) return 1;
  if (!dateB) return -1;
  return dateA < dateB ? 1 : -1;
}

/** "1985 – present", "1985 – 2010", "1985 – ?" (ended, end unknown). Empty when nothing is known. */
export function formatLifeSpan(lifeSpan: LifeSpan | null | undefined): string {
  const begin = lifeSpan?.begin?.slice(0, 4);
  const end = lifeSpan?.end?.slice(0, 4);
  if (!begin && !end) return '';
  return `${begin || '?'} – ${end || (lifeSpan?.ended ? '?' : 'present')}`;
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

/** "GB" -> "United Kingdom". Falls back to the code itself (e.g. MusicBrainz's "XW" = worldwide). */
export function countryName(code: string | null | undefined): string {
  if (!code) return '';
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code; // not a valid region code
  }
}
