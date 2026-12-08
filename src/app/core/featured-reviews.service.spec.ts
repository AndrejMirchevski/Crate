import { TestBed } from '@angular/core/testing';
import { FeaturedReviewsService } from './featured-reviews.service';
import { RatingsError } from './ratings.service';
import { SupabaseService } from './supabase.service';

const row = {
  rating_id: 'rating-1',
  user_id: 'user-1',
  username: 'maria',
  avatar_path: 'user-1/1.webp',
  release_group_mbid: 'rg-1',
  album_title: 'OK Computer',
  album_artist: 'Radiohead',
  score: '4.5', // numeric can arrive as a string
  review: 'A long review…',
  created_at: '2026-12-05T10:00:00+00:00',
  like_count: 3,
  liked_by_me: true,
  featured_score: '5.124',
};

describe('FeaturedReviewsService', () => {
  let rpc: ReturnType<typeof vi.fn>;
  let answer: { data: unknown; error: unknown };
  let service: FeaturedReviewsService;

  beforeEach(() => {
    answer = { data: [row], error: null };
    rpc = vi.fn(async () => answer);
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: { rpc, from: vi.fn() } } }],
    });
    service = TestBed.inject(FeaturedReviewsService);
  });

  it('makes ONE call: the featured_reviews database function, with no arguments', async () => {
    await service.get();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('featured_reviews');
  });

  it('maps the rows, turning numeric strings into numbers', async () => {
    expect(await service.get()).toEqual([
      {
        ratingId: 'rating-1',
        userId: 'user-1',
        username: 'maria',
        avatarPath: 'user-1/1.webp',
        releaseGroupMbid: 'rg-1',
        albumTitle: 'OK Computer',
        albumArtist: 'Radiohead',
        score: 4.5,
        review: 'A long review…',
        createdAt: '2026-12-05T10:00:00+00:00',
        likeCount: 3,
        likedByMe: true,
      },
    ]);
  });

  it('keeps the order the database ranked them in', async () => {
    answer = { data: [row, { ...row, rating_id: 'rating-2' }, { ...row, rating_id: 'rating-3' }], error: null };
    expect((await service.get()).map((r) => r.ratingId)).toEqual(['rating-1', 'rating-2', 'rating-3']);
  });

  it('returns [] when no review qualifies', async () => {
    answer = { data: [], error: null };
    expect(await service.get()).toEqual([]);
  });

  it('throws a RatingsError with a readable message', async () => {
    answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
    await expect(service.get()).rejects.toEqual(new RatingsError("Can't reach the server. Check your connection."));
  });
});
