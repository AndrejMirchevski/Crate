import { DatePipe } from '@angular/common';
import { Component, Injector, afterNextRender, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import { AuthService, Profile, viewerId } from '../../core/auth.service';
import { CoverArtService } from '../../core/cover-art.service';
import {
  ListSummary,
  ListsError,
  ListsService,
  MAX_LIST_DESCRIPTION_LENGTH,
  MAX_LIST_TITLE_LENGTH,
} from '../../core/lists.service';
import { ProfilesService } from '../../core/profiles.service';
import { RatingsError, RatingsService, UserRating, summarize } from '../../core/ratings.service';
import { TrackRatingsService, UserTrackRating } from '../../core/track-ratings.service';
import { Avatar } from '../../shared/avatar/avatar';
import { LikeButton } from '../../shared/like-button/like-button';
import { Cover } from '../../shared/cover/cover';
import { StarRating } from '../../shared/star-rating/star-rating';
import { Win95Window } from '../../shared/window/window';
import { ReleaseGroupListSkeleton } from '../artist/release-group-list-skeleton/release-group-list-skeleton';
import { ProfileEditor } from './profile-editor/profile-editor';

type ProfileState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'done'; profile: Profile };

type RatingsState =
  | { status: 'idle' } // the profile isn't loaded yet
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; ratings: UserRating[] };

type TracksState =
  | { status: 'idle' } // the profile isn't loaded yet
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; ratings: UserTrackRating[] };

type ListsState =
  | { status: 'idle' } // the profile isn't loaded yet
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; lists: ListSummary[] };

export type SortOrder = 'newest' | 'high' | 'low';

/** The tabs on the profile: album ratings, song ratings and the user's lists. */
export type RatingsTab = 'albums' | 'tracks' | 'lists';
const TABS: readonly RatingsTab[] = ['albums', 'tracks', 'lists'];

/** The tab named in ?tab=..., or Albums when it's missing or not a tab. */
export function tabFromParam(value: string | undefined): RatingsTab {
  return TABS.find((tab) => tab === value) ?? 'albums';
}

/** Reviews longer than this are collapsed until "Show more" is clicked. */
export const LONG_REVIEW_LENGTH = 240;

const messageOf = (error: unknown): string =>
  error instanceof RatingsError || error instanceof ListsError ? error.message : 'Something went wrong. Please try again.';

/**
 * Sorted copy (the list may be shared state): by date, or by score with the newest first among equals.
 * Generic, so album ratings and song ratings are sorted by the same rules.
 */
export function sortRatings<T extends { score: number; createdAt: string }>(ratings: readonly T[], order: SortOrder): T[] {
  const newest = (a: T, b: T) => b.createdAt.localeCompare(a.createdAt);
  const byScore = (direction: 1 | -1) => (a: T, b: T) => (b.score - a.score) * direction || newest(a, b);
  return [...ratings].sort(order === 'newest' ? newest : byScore(order === 'high' ? 1 : -1));
}

@Component({
  imports: [RouterLink, DatePipe, StarRating, ReleaseGroupListSkeleton, Cover, Win95Window, Avatar, ProfileEditor, LikeButton],
  selector: 'app-user',
  styleUrl: './user.scss',
  templateUrl: './user.html',
})
export class User {
  private readonly profiles = inject(ProfilesService);
  private readonly ratingsService = inject(RatingsService);
  private readonly trackRatings = inject(TrackRatingsService);
  private readonly listsService = inject(ListsService);
  private readonly router = inject(Router);
  private readonly coverArt = inject(CoverArtService);
  private readonly title = inject(Title);
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);

  /** The username from /user/:username (route input binding). */
  readonly username = input.required<string>();
  /**
   * ?tab=lists in the URL (route input binding also passes query params). Called `tabParam` here
   * with the alias `tab`, because `tab` is already the signal below. Used e.g. after deleting a list.
   */
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);

  /** Step 1: the profile. switchMap drops the previous user's lookup when the URL changes. */
  protected readonly profileState = toSignal(
    toObservable(computed(() => ({ username: this.username(), reload: this.reloads() }))).pipe(
      switchMap(({ username }) =>
        defer(() => this.profiles.getByUsername(username)).pipe(
          map((profile): ProfileState => (profile ? { status: 'done', profile } : { status: 'not-found' })),
          catchError((error) => of<ProfileState>({ status: 'error', message: messageOf(error) })),
          startWith<ProfileState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as ProfileState },
  );

  protected readonly profile = computed(() => {
    const s = this.profileState();
    return s.status === 'done' ? s.profile : null;
  });

  /**
   * Who is looking (an id, null, or undefined while the session is checked). The reviews come with
   * "did I like it", so they load again when someone logs in or out.
   */
  private readonly viewer = computed(() => viewerId(this.auth));

  /** Step 2: their ratings (needs the profile's id). */
  protected readonly ratingsState = toSignal(
    toObservable(computed(() => ({ profile: this.profile(), viewer: this.viewer(), reload: this.reloads() }))).pipe(
      switchMap(({ profile, viewer }) => {
        if (!profile) return of<RatingsState>({ status: 'idle' });
        // Not known yet who is looking: wait, rather than load once as logged out and again.
        if (viewer === undefined) return of<RatingsState>({ status: 'loading' });
        return defer(() => this.ratingsService.getUserRatings(profile.id)).pipe(
          map((ratings): RatingsState => ({ status: 'done', ratings })),
          catchError((error) => of<RatingsState>({ status: 'error', message: messageOf(error) })),
          startWith<RatingsState>({ status: 'loading' }),
        );
      }),
    ),
    { initialValue: { status: 'idle' } as RatingsState },
  );

  /** Step 2b: their song ratings, loaded at the same time, so switching tabs is instant. */
  protected readonly tracksState = toSignal(
    toObservable(computed(() => ({ profile: this.profile(), reload: this.reloads() }))).pipe(
      switchMap(({ profile }) =>
        profile
          ? defer(() => this.trackRatings.getUserTrackRatings(profile.id)).pipe(
              map((ratings): TracksState => ({ status: 'done', ratings })),
              catchError((error) => of<TracksState>({ status: 'error', message: messageOf(error) })),
              startWith<TracksState>({ status: 'loading' }),
            )
          : of<TracksState>({ status: 'idle' }),
      ),
    ),
    { initialValue: { status: 'idle' } as TracksState },
  );

  /** Step 2c: their lists, also loaded at the same time. */
  protected readonly listsState = toSignal(
    toObservable(computed(() => ({ profile: this.profile(), reload: this.reloads() }))).pipe(
      switchMap(({ profile }) =>
        profile
          ? defer(() => this.listsService.getUserLists(profile.id)).pipe(
              map((lists): ListsState => ({ status: 'done', lists })),
              catchError((error) => of<ListsState>({ status: 'error', message: messageOf(error) })),
              startWith<ListsState>({ status: 'loading' }),
            )
          : of<ListsState>({ status: 'idle' }),
      ),
    ),
    { initialValue: { status: 'idle' } as ListsState },
  );

  /**
   * The profile as shown in the header. A linkedSignal: it follows each load, and is replaced by
   * the saved profile after "Edit profile", without loading the page again. (Not `profile`
   * itself: changing that would reload the ratings and lists below, which didn't change.)
   */
  protected readonly shownProfile = linkedSignal(() => this.profile());

  /** "Edit profile" is open. Closed again when the page moves to another user. */
  protected readonly editing = linkedSignal({ source: this.username, computation: () => false });
  /** Read out after saving (role="status"). */
  protected readonly profileStatus = signal('');

  protected readonly isMe = computed(() => {
    const profile = this.profile();
    return profile !== null && this.auth.user()?.id === profile.id;
  });

  /**
   * The open tab. A linkedSignal: it starts from ?tab= (and follows it when the URL changes),
   * but clicking a tab changes it without touching the URL.
   */
  protected readonly tab = linkedSignal<RatingsTab>(() => tabFromParam(this.tabParam()));

  /** One sort order for both tabs: the dropdown sits above them. */
  protected readonly sort = signal<SortOrder>('newest');
  protected readonly sortedRatings = computed(() => {
    const s = this.ratingsState();
    return s.status === 'done' ? sortRatings(s.ratings, this.sort()) : [];
  });
  protected readonly sortedTracks = computed(() => {
    const s = this.tracksState();
    return s.status === 'done' ? sortRatings(s.ratings, this.sort()) : [];
  });

  /** The sort dropdown is only shown when the open tab has something to sort (lists: always newest first). */
  protected readonly canSort = computed(() => {
    switch (this.tab()) {
      case 'albums':
        return this.sortedRatings().length > 0;
      case 'tracks':
        return this.sortedTracks().length > 0;
      default:
        return false;
    }
  });

  /** Number of ratings and average score given. */
  protected readonly summary = computed(() => {
    const s = this.ratingsState();
    return summarize(s.status === 'done' ? s.ratings : []);
  });

  protected readonly longReviewLength = LONG_REVIEW_LENGTH;
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());

  // "New list" on my own profile: a small form; saving opens the new list.
  protected readonly maxListTitleLength = MAX_LIST_TITLE_LENGTH;
  protected readonly maxListDescriptionLength = MAX_LIST_DESCRIPTION_LENGTH;
  protected readonly newListOpen = signal(false);
  protected readonly newListTitle = signal('');
  protected readonly newListDescription = signal('');
  protected readonly creatingList = signal(false);
  protected readonly newListError = signal<string | null>(null);

  constructor() {
    effect(() => {
      const profile = this.profile();
      if (profile) {
        this.title.setTitle(`${profile.username} · Crate`);
      }
    });
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected openEditor(): void {
    this.profileStatus.set('');
    this.editing.set(true); // the form focuses its first control itself
  }

  protected closeEditor(saved: Profile | null): void {
    if (saved) {
      this.shownProfile.set(saved);
      this.profileStatus.set('Profile saved.');
    }
    this.editing.set(false);
    // The form (and its focused button) is gone: put focus back on the button that opened it.
    afterNextRender(() => document.querySelector<HTMLElement>('.edit-profile')?.focus(), { injector: this.injector });
  }

  protected selectTab(tab: RatingsTab): void {
    this.tab.set(tab);
  }

  /**
   * Keyboard for the tabs (the ARIA "tabs" pattern): only the selected tab is in the Tab order;
   * Left/Right move to the other tab (wrapping around), Home/End to the first/last. The tab gets
   * focus and its panel is shown at once.
   */
  protected onTabKeydown(event: KeyboardEvent): void {
    const current = TABS.indexOf(this.tab());
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = (current + 1) % TABS.length;
        break;
      case 'ArrowLeft':
        next = (current - 1 + TABS.length) % TABS.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.tab.set(TABS[next]);
    const tablist = event.currentTarget as HTMLElement;
    tablist.querySelector<HTMLElement>(`#tab-${TABS[next]}`)?.focus();
  }

  protected onSort(event: Event): void {
    this.sort.set((event.target as HTMLSelectElement).value as SortOrder);
  }

  protected coverUrl(mbid: string): string {
    return this.coverArt.releaseGroupFront(mbid, 250);
  }

  protected openNewList(): void {
    this.newListOpen.set(true);
    this.newListError.set(null);
    afterNextRender(() => document.getElementById('new-list-title')?.focus(), { injector: this.injector });
  }

  protected closeNewList(): void {
    this.newListOpen.set(false);
    afterNextRender(() => document.querySelector<HTMLElement>('.new-list-button')?.focus(), { injector: this.injector });
  }

  /** Creates the list, then opens its page (where albums are reordered and notes added). */
  protected async createList(): Promise<void> {
    this.creatingList.set(true);
    this.newListError.set(null);
    try {
      const list = await this.listsService.createList({
        title: this.newListTitle(),
        description: this.newListDescription(),
      });
      await this.router.navigate(['/list', list.id]);
    } catch (error) {
      this.newListError.set(messageOf(error));
    } finally {
      this.creatingList.set(false);
    }
  }

  protected valueOf(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  protected toggle(id: string): void {
    this.expanded.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
}
