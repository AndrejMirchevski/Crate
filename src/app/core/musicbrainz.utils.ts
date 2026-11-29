import { ReleaseSummary } from './musicbrainz.models';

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
