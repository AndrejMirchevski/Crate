import { TestBed } from '@angular/core/testing';
import { AlbumOfTheDayService } from './album-of-the-day.service';
import { RatingsError } from './ratings.service';
import { SupabaseService } from './supabase.service';

const row = {
  day: '2026-12-07',
  release_group_mbid: 'rg-1',
  album_title: 'OK Computer',
  album_artist: 'Radiohead',
  album_year: 1997,
  album_type: 'Album',
  average_score: '4.25', // numeric can arrive as a string
  rating_count: 4,
  from_new_releases: false,
  track_recording_mbid: 'rec-1',
  track_title: 'Paranoid Android',
  track_average_score: '4.50',
  track_rating_count: 2,
};

describe('AlbumOfTheDayService', () => {
  let rpc: ReturnType<typeof vi.fn>;
  let answer: { data: unknown; error: unknown };
  let service: AlbumOfTheDayService;

  beforeEach(() => {
    answer = { data: [row], error: null };
    rpc = vi.fn(async () => answer);
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: { rpc, from: vi.fn() } } }],
    });
    service = TestBed.inject(AlbumOfTheDayService);
  });

  it('makes ONE call: the album_of_the_day database function, with no arguments', async () => {
    await service.get();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('album_of_the_day');
  });

  it('maps the row, turning numeric strings into numbers', async () => {
    expect(await service.get()).toEqual({
      day: '2026-12-07',
      releaseGroupMbid: 'rg-1',
      title: 'OK Computer',
      artist: 'Radiohead',
      year: 1997,
      type: 'Album',
      averageScore: 4.25,
      ratingCount: 4,
      fromNewReleases: false,
      topSong: { recordingMbid: 'rec-1', title: 'Paranoid Android', averageScore: 4.5, ratingCount: 2 },
    });
  });

  it('topSong is null when none of the songs is rated yet', async () => {
    answer = {
      data: [{ ...row, track_recording_mbid: null, track_title: null, track_average_score: null, track_rating_count: null }],
      error: null,
    };
    expect((await service.get())!.topSong).toBeNull();
  });

  it('returns null when nothing on Crate is rated (no row)', async () => {
    answer = { data: [], error: null };
    expect(await service.get()).toBeNull();
  });

  it('throws a RatingsError with a readable message', async () => {
    answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
    await expect(service.get()).rejects.toEqual(new RatingsError("Can't reach the server. Check your connection."));
  });
});
