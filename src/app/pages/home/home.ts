import { Component, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import { AlbumOfTheDay, AlbumOfTheDayService } from '../../core/album-of-the-day.service';
import { CoverArtService } from '../../core/cover-art.service';
import { RatingsError } from '../../core/ratings.service';
import { Cover } from '../../shared/cover/cover';
import { StarRating } from '../../shared/star-rating/star-rating';
import { Win95Window } from '../../shared/window/window';
import { FeaturedReviews } from './featured-reviews/featured-reviews';

/** Everything the template needs about the album of the day. 'empty': nothing on Crate is rated yet. */
type AlbumOfTheDayState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty' }
  | { status: 'done'; album: AlbumOfTheDay };

const messageOf = (error: unknown): string =>
  error instanceof RatingsError ? error.message : 'Something went wrong. Please try again.';

/**
 * The home page (/): "Album of the day", and below it "Featured reviews" (its own component).
 * Everything comes from our own database in ONE request (AlbumOfTheDayService, which calls the
 * album_of_the_day function): no MusicBrainz calls, so the page never waits in the queue.
 * Search moved to /search (old /?q= links are redirected there by redirectOldSearchLinks).
 */
@Component({
  imports: [RouterLink, Cover, FeaturedReviews, StarRating, Win95Window],
  selector: 'app-home',
  styleUrl: './home.scss',
  templateUrl: './home.html',
})
export class Home {
  private readonly albumOfTheDay = inject(AlbumOfTheDayService);
  private readonly coverArt = inject(CoverArtService);

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  /**
   * The album of the day. Each "Try again" bumps `reloads`; toObservable turns that signal into
   * a stream, and switchMap starts a new request (dropping one still running). defer() calls the
   * Promise-returning service only when subscribed, i.e. once per load.
   */
  protected readonly state = toSignal(
    toObservable(this.reloads).pipe(
      switchMap(() =>
        defer(() => this.albumOfTheDay.get()).pipe(
          map((album): AlbumOfTheDayState => (album ? { status: 'done', album } : { status: 'empty' })),
          // Caught inside switchMap, so after an error "Try again" can still start a new load.
          catchError((error) => of<AlbumOfTheDayState>({ status: 'error', message: messageOf(error) })),
          startWith<AlbumOfTheDayState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as AlbumOfTheDayState },
  );

  /** The record spins (and can be paused, see toggleSpin). */
  protected readonly spinning = signal(true);

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  /**
   * Pauses or restarts the spinning record. Anything that moves on its own for more than five
   * seconds needs a way to stop it (WCAG 2.2.2), even when the OS doesn't ask for reduced motion.
   */
  protected toggleSpin(): void {
    this.spinning.update((on) => !on);
  }

  /** The large cover (500px: the sleeve is up to 14rem wide, so this stays sharp on HiDPI screens). */
  protected coverUrl(album: AlbumOfTheDay): string {
    return this.coverArt.releaseGroupFront(album.releaseGroupMbid, 500);
  }

  /** Stars can only show halves: 4.33 is shown as 4.5 stars (the exact number is next to them). */
  protected toHalfStars(average: number): number {
    return Math.round(average * 2) / 2;
  }

  /** "1997 · Album": only the parts the snapshot has. */
  protected albumFacts(album: AlbumOfTheDay): string {
    return [album.year, album.type].filter((part) => part !== null && part !== '').join(' · ');
  }
}
