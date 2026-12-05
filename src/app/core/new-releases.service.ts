import { Injectable, inject } from '@angular/core';
import { Observable, catchError, defer, map, of, switchMap } from 'rxjs';
import { AlbumScore, ChartsService } from './charts.service';
import { ArtistCredit, ReleaseGroup } from './musicbrainz.models';
import { MusicBrainzService } from './musicbrainz.service';
import { DateWindow, NewReleasesFilters, isExactDateInWindow } from './new-releases';

/** "Artists on Crate" searches for this many of the most-rated artists (all in one request). */
export const CRATE_ARTISTS_LIMIT = 30;
/** How many genres are shown per album. */
export const NEW_RELEASE_GENRES = 3;

/** One album on the new releases page. */
export interface NewRelease {
  mbid: string;
  title: string;
  artists: ArtistCredit[];
  /** First release date, always a full YYYY-MM-DD inside the window. */
  date: string;
  /** "Album" or "EP". */
  type: string;
  /** "Live", "Compilation"... Empty for a studio album. */
  secondaryTypes: string[];
  /**
   * Most-voted first, only from MusicBrainz's genres field. Raw tags are not used: they include
   * junk such as "1-4 wochen". Empty when the response has no genres.
   */
  genres: string[];
  /** Crate average and rating count, or null if nobody on Crate rated it. */
  crate: AlbumScore | null;
}

export interface NewReleasesResult {
  releases: NewRelease[];
  /** How many matches MusicBrainz has in total; it returns at most NEW_RELEASES_LIMIT of them. */
  totalMatches: number;
  /** "Artists on Crate": how many artists were searched for (0 = nobody rated anything yet). null for "all". */
  artistCount: number | null;
}

function toNewRelease(rg: ReleaseGroup): NewRelease {
  return {
    mbid: rg.id,
    title: rg.title,
    artists: rg['artist-credit'] ?? [],
    date: rg['first-release-date']!, // checked by isExactDateInWindow before this is called
    type: rg['primary-type'] ?? '',
    secondaryTypes: rg['secondary-types'] ?? [],
    genres: [...(rg.genres ?? [])]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, NEW_RELEASE_GENRES)
      .map((genre) => genre.name),
    crate: null,
  };
}

/** Newest first; same day: by title. */
const newestFirst = (a: NewRelease, b: NewRelease): number =>
  b.date.localeCompare(a.date) || a.title.localeCompare(b.title);

/**
 * New albums/EPs from MusicBrainz, with their Crate averages. Steps:
 * 1. "Artists on Crate" only: the most-rated artists (Supabase, crate_artists view),
 * 2. one MusicBrainz search (through MusicBrainzService: queue, retries, 30-minute cache),
 * 3. keep only exact dates inside the window, newest first,
 * 4. Crate averages for those albums (Supabase, one query).
 */
@Injectable({ providedIn: 'root' })
export class NewReleasesService {
  private readonly musicBrainz = inject(MusicBrainzService);
  private readonly charts = inject(ChartsService);

  getNewReleases(filters: NewReleasesFilters, window: DateWindow): Observable<NewReleasesResult> {
    // `null` = don't filter by artist ("All new releases").
    const artists$: Observable<string[] | null> =
      filters.view === 'crate' ? defer(() => this.charts.getTopArtists(CRATE_ARTISTS_LIMIT)) : of(null);

    return artists$.pipe(
      switchMap((artists) => {
        if (artists !== null && artists.length === 0) {
          // Nobody has rated anything: no artists to search for, so no MusicBrainz request.
          return of<NewReleasesResult>({ releases: [], totalMatches: 0, artistCount: 0 });
        }
        return this.musicBrainz.searchNewReleases(window.from, window.to, filters.type, artists ?? []).pipe(
          switchMap((response) => {
            // The query already drops most partial dates; this also catches the rest (e.g. "2026-11"
            // when the whole of November is inside a 60-day window).
            const releases = response['release-groups']
              .filter((rg) => isExactDateInWindow(rg['first-release-date'], window))
              .map(toNewRelease)
              .sort(newestFirst);
            return this.withScores(releases).pipe(
              map((withScores): NewReleasesResult => ({
                releases: withScores,
                totalMatches: response.count,
                artistCount: artists?.length ?? null,
              })),
            );
          }),
        );
      }),
    );
  }

  /** Adds Crate averages. If they can't be loaded, the albums are shown without them. */
  private withScores(releases: NewRelease[]): Observable<NewRelease[]> {
    return defer(() => this.charts.getAlbumScores(releases.map((r) => r.mbid))).pipe(
      map((scores) => releases.map((r) => ({ ...r, crate: scores.get(r.mbid) ?? null }))),
      catchError(() => of(releases)),
    );
  }
}
