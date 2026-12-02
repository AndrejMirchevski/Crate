import { Component, computed, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Observable, catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { CandidatesService } from '../../core/candidates.service';
import { CoverArtService } from '../../core/cover-art.service';
import { DismissalsService } from '../../core/dismissals.service';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { RatingsError, RatingsService } from '../../core/ratings.service';
import { ScoredCandidate, rankRecommendations, scoreCandidate } from '../../core/recommendation-scoring';
import { buildTasteProfile, ratingsNeeded } from '../../core/taste-profile';
import { ReleaseGroupListSkeleton } from '../artist/release-group-list-skeleton/release-group-list-skeleton';

/** How many recommendations are shown at a time. */
export const RECOMMENDATIONS_SHOWN = 10;

type ForYouState =
  | { status: 'loading' }
  | { status: 'locked'; needed: number } // fewer than 5 ratings
  | { status: 'error'; message: string }
  | { status: 'done'; ranked: ScoredCandidate[] };

/** Both error types carry a message written for the user. */
const messageOf = (error: unknown): string =>
  error instanceof RatingsError || error instanceof MusicBrainzError
    ? error.message
    : 'Something went wrong. Please try again.';

/**
 * /for-you (logged-in users only, see authGuard). Steps:
 * 1. my ratings + my dismissals (Supabase),
 * 2. my taste profile (pure function),
 * 3. candidates (MusicBrainz through the queue, and Crate's own stats),
 * 4. score each one and rank them; show the top 10.
 */
@Component({
  imports: [RouterLink, ReleaseGroupListSkeleton],
  selector: 'app-for-you',
  styleUrl: './for-you.scss',
  templateUrl: './for-you.html',
})
export class ForYou {
  private readonly auth = inject(AuthService);
  private readonly ratings = inject(RatingsService);
  private readonly dismissals = inject(DismissalsService);
  private readonly candidates = inject(CandidatesService);
  private readonly coverArt = inject(CoverArtService);

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  protected readonly state = toSignal(
    toObservable(computed(() => ({ userId: this.auth.user()?.id ?? null, reload: this.reloads() }))).pipe(
      // switchMap: logging in as someone else (or "Try again") drops the old work, including
      // MusicBrainz requests still waiting in the queue.
      switchMap(({ userId }) => (userId ? this.load(userId) : of<ForYouState>({ status: 'loading' }))),
    ),
    { initialValue: { status: 'loading' } as ForYouState },
  );

  /** Dismissed during this visit: hidden straight away, while the database is updated. */
  private readonly dismissedHere = signal<ReadonlySet<string>>(new Set());

  /** The top 10, skipping what I just dismissed (the 11th moves up). */
  protected readonly shown = computed(() => {
    const s = this.state();
    if (s.status !== 'done') return [];
    const hidden = this.dismissedHere();
    return s.ranked.filter((r) => !hidden.has(r.mbid)).slice(0, RECOMMENDATIONS_SHOWN);
  });

  protected readonly dismissError = signal<string | null>(null);

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected coverUrl(mbid: string): string {
    return this.coverArt.releaseGroupFront(mbid, 250);
  }

  protected readonly failedCovers = signal<ReadonlySet<string>>(new Set());
  protected onCoverError(mbid: string): void {
    this.failedCovers.update((ids) => new Set(ids).add(mbid));
  }

  /** "Not interested": hide it now, save it, and bring it back if saving fails. */
  protected async notInterested(recommendation: ScoredCandidate): Promise<void> {
    this.dismissError.set(null);
    this.dismissedHere.update((ids) => new Set(ids).add(recommendation.mbid));
    try {
      await this.dismissals.dismiss(recommendation.mbid);
    } catch (error) {
      this.dismissedHere.update((ids) => {
        const next = new Set(ids);
        next.delete(recommendation.mbid);
        return next;
      });
      this.dismissError.set(`Couldn't hide "${recommendation.title}": ${messageOf(error)}`);
    }
  }

  private load(userId: string): Observable<ForYouState> {
    return defer(() => Promise.all([this.ratings.getUserRatings(userId), this.dismissals.getMine()])).pipe(
      switchMap(([myRatings, dismissed]) => {
        const profile = buildTasteProfile(myRatings);
        const needed = ratingsNeeded(profile.ratingCount);
        if (needed > 0) {
          return of<ForYouState>({ status: 'locked', needed });
        }
        return this.candidates.getCandidates(profile, dismissed).pipe(
          map((found): ForYouState => {
            const scored = found
              .map((candidate) => scoreCandidate(candidate, profile))
              .filter((c): c is ScoredCandidate => c !== null);
            return { status: 'done', ranked: rankRecommendations(scored) };
          }),
        );
      }),
      catchError((error) => of<ForYouState>({ status: 'error', message: messageOf(error) })),
      startWith<ForYouState>({ status: 'loading' }),
    );
  }
}
