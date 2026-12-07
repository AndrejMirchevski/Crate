import { Injectable, inject } from '@angular/core';
import { RatingsError, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** The highest-rated song of the album of the day (among the songs rated on that album). */
export interface TopSong {
  recordingMbid: string;
  title: string;
  averageScore: number;
  ratingCount: number;
}

/** Today's album, with its Crate statistics and the snapshot most of its ratings agree on. */
export interface AlbumOfTheDay {
  /** The day it was picked for, "YYYY-MM-DD", by the database's clock in UTC. */
  day: string;
  releaseGroupMbid: string;
  title: string;
  artist: string;
  year: number | null;
  type: string | null;
  averageScore: number;
  ratingCount: number;
  /** true: picked from the best new releases (90 days); false: from the all-time top 20. */
  fromNewReleases: boolean;
  /** null when none of its songs is rated yet. */
  topSong: TopSong | null;
}

/** One row of album_of_the_day() (the columns are from 011_album_of_the_day.sql). */
interface AlbumOfTheDayRow {
  day: string;
  release_group_mbid: string;
  album_title: string;
  album_artist: string;
  album_year: number | null;
  album_type: string | null;
  average_score: number | string;
  rating_count: number;
  from_new_releases: boolean;
  track_recording_mbid: string | null;
  track_title: string | null;
  track_average_score: number | string | null;
  track_rating_count: number | null;
}

/**
 * "Album of the day" for the home page. The picking happens in the database, in ONE function
 * (album_of_the_day, migrations 011 and 012): this service only calls it. No MusicBrainz calls.
 */
@Injectable({ providedIn: 'root' })
export class AlbumOfTheDayService {
  private readonly supabase = inject(SupabaseService).client;

  /**
   * Today's album, or null when nothing on Crate is rated yet (the function returns no row).
   * Throws a RatingsError with a message for the user.
   */
  async get(): Promise<AlbumOfTheDay | null> {
    const { data, error } = await this.supabase.rpc('album_of_the_day');
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    const row = ((data ?? []) as AlbumOfTheDayRow[])[0];
    return row ? toAlbumOfTheDay(row) : null;
  }
}

function toAlbumOfTheDay(row: AlbumOfTheDayRow): AlbumOfTheDay {
  return {
    day: row.day,
    releaseGroupMbid: row.release_group_mbid,
    title: row.album_title,
    artist: row.album_artist,
    year: row.album_year,
    type: row.album_type,
    averageScore: Number(row.average_score), // Postgres numeric may arrive as a string
    ratingCount: row.rating_count,
    fromNewReleases: row.from_new_releases,
    // The song columns are all null together (left join in the function), so one check is enough.
    topSong:
      row.track_recording_mbid === null
        ? null
        : {
            recordingMbid: row.track_recording_mbid,
            title: row.track_title ?? '',
            averageScore: Number(row.track_average_score),
            ratingCount: row.track_rating_count ?? 0,
          },
  };
}
