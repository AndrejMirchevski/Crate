import { Injectable, inject } from '@angular/core';
import { ChartFilters, newReleasesChartWindow } from './chart-filters';
import { RatingsError, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** How many albums a chart shows. */
export const CHART_LIMIT = 100;

/** One album in a chart: its statistics and the snapshot most of its ratings agree on. */
export interface ChartAlbum {
  releaseGroupMbid: string;
  averageScore: number;
  ratingCount: number;
  title: string;
  artist: string;
  year: number | null;
  type: string | null;
  genres: string[];
}

const COLUMNS =
  'release_group_mbid, average_score, rating_count, album_title, album_artist, album_year, album_type, album_genres';

interface AlbumStatsRow {
  release_group_mbid: string;
  average_score: number | string;
  rating_count: number;
  album_title: string;
  album_artist: string;
  album_year: number | null;
  album_type: string | null;
  album_genres: string[] | null;
}

/** An album's Crate average and number of ratings. */
export interface AlbumScore {
  averageScore: number;
  ratingCount: number;
}

/** The `type` filter as it is stored in the snapshot (MusicBrainz's primary type). */
const TYPE_IN_DATABASE = { album: 'Album', ep: 'EP' } as const;

/**
 * Charts from the album_stats view (003_album_stats.sql): only our own database,
 * never MusicBrainz. Methods throw a RatingsError with a message for the user.
 */
@Injectable({ providedIn: 'root' })
export class ChartsService {
  private readonly supabase = inject(SupabaseService).client;

  /**
   * Top albums for the filters: highest average first; on a tie, more ratings first.
   * `today` is only for "Best new releases" (the last 90 days end today); tests pass a fixed date.
   */
  async getTopAlbums(filters: ChartFilters, today: Date = new Date()): Promise<ChartAlbum[]> {
    let query = this.supabase.from('album_stats').select(COLUMNS).gte('rating_count', filters.minRatings);

    const period = filters.period;
    if (period.kind === 'new') {
      // Albums without a full release date (album_release_date is null) never match: unknown isn't new.
      const window = newReleasesChartWindow(today);
      query = query.gte('album_release_date', window.from).lte('album_release_date', window.to);
    } else if (period.kind === 'year') {
      query = query.eq('album_year', period.year);
    } else if (period.kind === 'decade') {
      query = query.gte('album_year', period.start).lte('album_year', period.start + 9);
    }
    if (filters.type !== 'all') {
      query = query.eq('album_type', TYPE_IN_DATABASE[filters.type]);
    }
    if (filters.genre) {
      // album_genres @> '{genre}': the album's genre list contains this genre.
      query = query.contains('album_genres', [filters.genre]);
    }

    const { data, error } = await query
      .order('average_score', { ascending: false })
      .order('rating_count', { ascending: false })
      .order('album_title', { ascending: true }) // stable order for full ties
      .limit(CHART_LIMIT);
    if (error) throw new RatingsError(ratingsErrorMessage(error));

    return (data as unknown as AlbumStatsRow[]).map((row) => ({
      releaseGroupMbid: row.release_group_mbid,
      averageScore: Number(row.average_score), // Postgres numeric may arrive as a string
      ratingCount: row.rating_count,
      title: row.album_title,
      artist: row.album_artist,
      year: row.album_year,
      type: row.album_type,
      genres: row.album_genres ?? [],
    }));
  }

  /**
   * The artists with the most ratings on Crate (crate_artists view, 005_crate_artists.sql):
   * most ratings first, then most albums, then by name. Names as credited, e.g. "Simon & Garfunkel".
   */
  async getTopArtists(limit: number): Promise<string[]> {
    const { data, error } = await this.supabase
      .from('crate_artists')
      .select('artist')
      .order('rating_count', { ascending: false })
      .order('album_count', { ascending: false })
      .order('artist', { ascending: true })
      .limit(limit);
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return (data as { artist: string }[]).map((row) => row.artist);
  }

  /**
   * Crate average and rating count for these albums, by MBID. Albums nobody rated are simply
   * missing from the map. One query for all of them (`release_group_mbid in (...)`).
   */
  async getAlbumScores(mbids: readonly string[]): Promise<Map<string, AlbumScore>> {
    if (mbids.length === 0) return new Map(); // nothing to ask
    const { data, error } = await this.supabase
      .from('album_stats')
      .select('release_group_mbid, average_score, rating_count')
      .in('release_group_mbid', [...mbids]);
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    const rows = data as Pick<AlbumStatsRow, 'release_group_mbid' | 'average_score' | 'rating_count'>[];
    return new Map(
      rows.map((row) => [
        row.release_group_mbid,
        { averageScore: Number(row.average_score), ratingCount: row.rating_count },
      ]),
    );
  }

  /** Genres present in the rated albums, most common first, for the genre filter. */
  async getGenres(): Promise<string[]> {
    const { data, error } = await this.supabase
      .from('chart_genres')
      .select('genre, album_count')
      .order('album_count', { ascending: false })
      .order('genre', { ascending: true });
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return (data as { genre: string }[]).map((row) => row.genre);
  }
}
