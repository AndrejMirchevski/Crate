import { Injectable, inject } from '@angular/core';
import { Observable, catchError, defer, forkJoin, map, of, switchMap } from 'rxjs';
import { DEFAULT_FILTERS } from './chart-filters';
import { ChartAlbum, ChartsService } from './charts.service';
import { ArtistReleaseGroup, ReleaseGroup } from './musicbrainz.models';
import { MusicBrainzService } from './musicbrainz.service';
import { Candidate, CandidateSource, LikedArtist, TasteProfile } from './recommendation-scoring';
import { topGenres } from './taste-profile';

/** How many of my liked artists to look up (each costs MusicBrainz requests). */
export const CANDIDATE_ARTISTS = 3;
/** How many of my top genres to search for (all in one request). */
export const CANDIDATE_GENRES = 3;
/** Crate albums with at least this average are candidates. */
export const CRATE_CANDIDATE_MIN_AVERAGE = 3.5;

const yearOf = (date: string | undefined): number | null => {
  const year = parseInt(date?.slice(0, 4) ?? '', 10);
  return Number.isNaN(year) ? null : year;
};

/** Most-voted first. */
const byVotes = (list: readonly { name: string; count: number }[] | undefined): string[] =>
  [...(list ?? [])].sort((a, b) => b.count - a.count).map((g) => g.name);

/** Studio albums and plain EPs only: no live albums, compilations, remixes... */
const isStudio = (rg: { 'secondary-types'?: string[] }): boolean => (rg['secondary-types'] ?? []).length === 0;

/**
 * Finds albums that might be recommended to me, from three sources:
 * 1. other albums/EPs by my top liked artists (MusicBrainz artist browse, cached 7 days),
 * 2. well-known albums tagged with my top genres (one MusicBrainz tag search, cached 7 days),
 * 3. well-rated albums on Crate (album_stats in Supabase, no MusicBrainz).
 * Albums I rated or dismissed are left out. A source that fails is skipped, not fatal.
 * All MusicBrainz calls go through MusicBrainzService (queue, retries, caches).
 */
@Injectable({ providedIn: 'root' })
export class CandidatesService {
  private readonly musicBrainz = inject(MusicBrainzService);
  private readonly charts = inject(ChartsService);

  getCandidates(profile: TasteProfile, dismissed: ReadonlySet<string>): Observable<Candidate[]> {
    const artists = profile.likedArtists.slice(0, CANDIDATE_ARTISTS);
    return forkJoin([
      artists.length > 0 ? forkJoin(artists.map((artist) => this.byArtist(artist))) : of([]),
      this.byGenres(topGenres(profile, CANDIDATE_GENRES)),
      this.fromCrate(),
    ]).pipe(
      map(([perArtist, byGenre, fromCrate]) => {
        const merged = mergeCandidates([...perArtist.flat(), ...byGenre, ...fromCrate]);
        return merged.filter((c) => !profile.ratedMbids.has(c.mbid) && !dismissed.has(c.mbid));
      }),
    );
  }

  /**
   * The artist's other albums/EPs. Snapshots only store the artist's NAME, so first find the
   * artist's id in my favourite album by them (getAlbum: usually already cached, because I
   * rated it on that album's page), then browse their release groups.
   */
  private byArtist(liked: LikedArtist): Observable<Candidate[]> {
    return this.musicBrainz.getAlbum(liked.favouriteAlbum.mbid).pipe(
      switchMap((album) => {
        const credits = album['artist-credit'];
        const wanted = liked.name.toLowerCase();
        const credit =
          credits.find((c) => c.name.toLowerCase() === wanted || c.artist.name.toLowerCase() === wanted) ??
          credits[0];
        if (!credit) return of([]);
        return this.musicBrainz.getArtistReleaseGroups(credit.artist.id, ['album', 'ep']).pipe(
          map((res) =>
            res['release-groups'].filter(isStudio).map((rg) => fromArtistBrowse(rg, credit.artist.id, credit.name)),
          ),
        );
      }),
      catchError(() => of([])),
    );
  }

  private byGenres(genres: readonly string[]): Observable<Candidate[]> {
    if (genres.length === 0) return of([]);
    return this.musicBrainz.searchAlbumsByTags(genres).pipe(
      map((res) => res['release-groups'].filter(isStudio).map(fromTagSearch)),
      catchError(() => of([])),
    );
  }

  private fromCrate(): Observable<Candidate[]> {
    return defer(() => this.charts.getTopAlbums(DEFAULT_FILTERS)).pipe(
      map((albums) => albums.filter((a) => a.averageScore >= CRATE_CANDIDATE_MIN_AVERAGE).map(fromChartAlbum)),
      catchError(() => of([])),
    );
  }
}

function fromArtistBrowse(rg: ArtistReleaseGroup, artistId: string, artistName: string): Candidate {
  return {
    mbid: rg.id,
    title: rg.title,
    artists: [{ id: artistId, name: artistName }],
    artistCredit: artistName,
    year: yearOf(rg['first-release-date']),
    type: rg['primary-type'] ?? null,
    genres: byVotes(rg.genres),
    crate: null,
    sources: ['liked-artist'],
  };
}

function fromTagSearch(rg: ReleaseGroup): Candidate {
  const credits = rg['artist-credit'] ?? [];
  return {
    mbid: rg.id,
    title: rg.title,
    artists: credits.map((c) => ({ id: c.artist.id, name: c.name })),
    artistCredit: credits.map((c) => c.name + (c.joinphrase ?? '')).join(''),
    year: yearOf(rg['first-release-date']),
    type: rg['primary-type'] ?? null,
    genres: byVotes(rg.tags),
    crate: null,
    sources: ['genre'],
  };
}

function fromChartAlbum(album: ChartAlbum): Candidate {
  return {
    mbid: album.releaseGroupMbid,
    title: album.title,
    artists: [{ id: null, name: album.artist }],
    artistCredit: album.artist,
    year: album.year,
    type: album.type,
    genres: album.genres,
    crate: { average: album.averageScore, count: album.ratingCount },
    sources: ['crate'],
  };
}

/**
 * One candidate per album: when several sources found the same album, keep every source,
 * the Crate stats, the artist ids and the genre list (the longest one).
 */
export function mergeCandidates(candidates: readonly Candidate[]): Candidate[] {
  const byMbid = new Map<string, Candidate>();
  for (const c of candidates) {
    const seen = byMbid.get(c.mbid);
    if (!seen) {
      byMbid.set(c.mbid, c);
      continue;
    }
    byMbid.set(c.mbid, {
      ...seen,
      artists: seen.artists.some((a) => a.id) ? seen.artists : c.artists,
      genres: c.genres.length > seen.genres.length ? c.genres : seen.genres,
      year: seen.year ?? c.year,
      crate: seen.crate ?? c.crate,
      sources: [...new Set<CandidateSource>([...seen.sources, ...c.sources])],
    });
  }
  return [...byMbid.values()];
}
