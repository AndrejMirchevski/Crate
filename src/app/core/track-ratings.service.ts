import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { RatingsError, isValidScore, ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** The song being rated, and what we store about it (the snapshot in 007_track_ratings.sql). */
export interface TrackRef {
  /** The MusicBrainz recording: the song itself, the same on every edition. */
  recordingMbid: string;
  /** The album (release group) it is rated on. */
  releaseGroupMbid: string;
  trackTitle: string;
  albumTitle: string;
  albumArtist: string;
}

/** Crate average (2 decimals) and number of ratings for one song. */
export interface TrackStats {
  average: number;
  count: number;
}

/** The track ratings the album page needs, by recording id. */
export interface TrackRatingsForAlbum {
  /** Only songs that have at least one rating. */
  stats: ReadonlyMap<string, TrackStats>;
  /** The logged-in user's scores (empty when logged out). */
  mine: ReadonlyMap<string, number>;
}

/** One of a user's track ratings, with its snapshot (for the profile page). */
export interface UserTrackRating {
  id: string;
  recordingMbid: string;
  releaseGroupMbid: string;
  score: number;
  createdAt: string;
  trackTitle: string;
  albumTitle: string;
  albumArtist: string;
}

interface StatsRow {
  recording_mbid: string;
  average_score: number | string;
  rating_count: number;
}

interface UserTrackRatingRow {
  id: string;
  recording_mbid: string;
  release_group_mbid: string;
  score: number | string;
  created_at: string;
  track_title: string;
  album_title: string;
  album_artist: string;
}

const USER_COLUMNS =
  'id, recording_mbid, release_group_mbid, score, created_at, track_title, album_title, album_artist';

/**
 * Song ratings in Supabase. Kept apart from RatingsService (album ratings): different table,
 * and nothing here ever reads or writes an album rating.
 * Methods throw a RatingsError whose message can be shown to the user.
 */
@Injectable({ providedIn: 'root' })
export class TrackRatingsService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  /**
   * Averages and my scores for a whole tracklist: one query for the averages (track_stats) and,
   * when logged in, one for my ratings, sent at the same time. Two queries however many tracks
   * there are, never one per track.
   */
  async getForRecordings(recordingMbids: readonly string[]): Promise<TrackRatingsForAlbum> {
    // A recording can appear twice on one release; ask for each once.
    const ids = [...new Set(recordingMbids)];
    if (ids.length === 0) return { stats: new Map(), mine: new Map() };
    const userId = this.auth.user()?.id;

    const statsQuery = this.supabase
      .from('track_stats')
      .select('recording_mbid, average_score, rating_count')
      .in('recording_mbid', ids);
    const mineQuery = userId
      ? this.supabase.from('track_ratings').select('recording_mbid, score').eq('user_id', userId).in('recording_mbid', ids)
      : null;

    const [statsResult, mineResult] = await Promise.all([statsQuery, mineQuery]);
    const error = statsResult.error ?? mineResult?.error;
    if (error) throw new RatingsError(ratingsErrorMessage(error));

    const stats = new Map<string, TrackStats>();
    for (const row of (statsResult.data ?? []) as StatsRow[]) {
      // Postgres numeric may arrive as a string.
      stats.set(row.recording_mbid, { average: Number(row.average_score), count: row.rating_count });
    }
    const mine = new Map<string, number>();
    for (const row of (mineResult?.data ?? []) as { recording_mbid: string; score: number | string }[]) {
      mine.set(row.recording_mbid, Number(row.score));
    }
    return { stats, mine };
  }

  /** All track ratings by one user, newest first, with the snapshot. */
  async getUserTrackRatings(userId: string): Promise<UserTrackRating[]> {
    const { data, error } = await this.supabase
      .from('track_ratings')
      .select(USER_COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return (data as unknown as UserTrackRatingRow[]).map((row) => ({
      id: row.id,
      recordingMbid: row.recording_mbid,
      releaseGroupMbid: row.release_group_mbid,
      score: Number(row.score),
      createdAt: row.created_at,
      trackTitle: row.track_title,
      albumTitle: row.album_title,
      albumArtist: row.album_artist,
    }));
  }

  /**
   * Saves the logged-in user's score for a song: changes the existing rating, or creates it.
   * Update first: the update grant only allows `score`, so an existing rating keeps the album
   * and snapshot it was first saved with. (Supabase's upsert would rewrite every column, which
   * the grant refuses, same as for album ratings.)
   */
  async save(track: TrackRef, score: number): Promise<void> {
    const userId = this.auth.user()?.id;
    if (!userId) throw new RatingsError('Log in to rate songs.');
    if (!isValidScore(score)) throw new RatingsError('Choose a score from 0.5 to 5 stars.');

    if (await this.updateScore(userId, track.recordingMbid, score)) return;

    const { error } = await this.supabase.from('track_ratings').insert({
      user_id: userId,
      recording_mbid: track.recordingMbid,
      release_group_mbid: track.releaseGroupMbid,
      score,
      track_title: track.trackTitle,
      album_title: track.albumTitle,
      album_artist: track.albumArtist,
    });
    if (!error) return;
    // 23505 = the unique constraint: another tab created it between our update and insert.
    // There is a row now, so the update will find it.
    if (error.code === '23505' && (await this.updateScore(userId, track.recordingMbid, score))) return;
    throw new RatingsError(ratingsErrorMessage(error.code === '23505' ? null : error));
  }

  /** Deletes the logged-in user's rating of a song (nothing happens if there is none). */
  async delete(recordingMbid: string): Promise<void> {
    const userId = this.auth.user()?.id;
    if (!userId) throw new RatingsError('Log in to rate songs.');
    const { error } = await this.supabase
      .from('track_ratings')
      .delete()
      .eq('user_id', userId)
      .eq('recording_mbid', recordingMbid);
    if (error) throw new RatingsError(ratingsErrorMessage(error));
  }

  /** Changes the score of an existing rating. Returns false when there was none. */
  private async updateScore(userId: string, recordingMbid: string, score: number): Promise<boolean> {
    const { data, error } = await this.supabase
      .from('track_ratings')
      .update({ score })
      .eq('user_id', userId)
      .eq('recording_mbid', recordingMbid)
      .select('id')
      .maybeSingle();
    if (error) throw new RatingsError(ratingsErrorMessage(error));
    return data !== null;
  }
}
