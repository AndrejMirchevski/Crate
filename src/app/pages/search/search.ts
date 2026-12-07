import { DatePipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import {
  Observable,
  catchError,
  combineLatest,
  debounceTime,
  distinctUntilChanged,
  map,
  of,
  startWith,
  switchMap,
} from 'rxjs';
import { CoverArtService } from '../../core/cover-art.service';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { MusicBrainzService } from '../../core/musicbrainz.service';
import { ArtistSearchResult, ReleaseGroup } from '../../core/musicbrainz.models';
import { countryName, formatLifeSpan } from '../../core/musicbrainz.utils';
import { ProfilesService, UserSearchResult } from '../../core/profiles.service';
import { RatingsError } from '../../core/ratings.service';
import { Avatar } from '../../shared/avatar/avatar';
import { Cover } from '../../shared/cover/cover';
import { Win95Window } from '../../shared/window/window';

const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 400;

/** What the search looks for: the tabs above the results, and ?type= in the URL. */
export type SearchType = 'albums' | 'artists' | 'users';
export const SEARCH_TYPES: readonly SearchType[] = ['albums', 'artists', 'users'];

/** The type named in ?type=..., or albums when it's missing or not a type. */
export function searchTypeFromParam(value: string | undefined): SearchType {
  return SEARCH_TYPES.find((type) => type === value) ?? 'albums';
}

/** The results of one search, tagged with what was searched, so each list gets its own template. */
type Results =
  | { type: 'albums'; items: ReleaseGroup[] }
  | { type: 'artists'; items: ArtistSearchResult[] }
  | { type: 'users'; items: UserSearchResult[] };

/** Everything the template needs to know about the current search. */
type SearchState =
  | { status: 'idle' }
  | { status: 'loading'; type: SearchType }
  | { status: 'error'; message: string }
  | ({ status: 'done' } & Results);

/** Words for each tab: tab label, heading, count ("1 artist found"), and the empty dialog. */
const WORDING: Record<SearchType, { label: string; one: string; many: string; welcome: string; empty: string }> = {
  albums: {
    label: 'Albums',
    one: 'album',
    many: 'albums',
    welcome: 'Type an artist or album in the search box above. Results appear as you type.',
    empty: 'No matching discs in archive',
  },
  artists: {
    label: 'Artists',
    one: 'artist',
    many: 'artists',
    welcome: "Type an artist's name in the search box above. Results appear as you type.",
    empty: 'No matching artists in archive',
  },
  users: {
    label: 'Users',
    one: 'user',
    many: 'users',
    welcome: 'Type a username in the search box above. Results appear as you type.',
    empty: 'No matching users on Crate',
  },
};

const messageOf = (error: unknown): string =>
  // Both are written for users ("MusicBrainz is busy, ...", "Can't reach the server, ...").
  error instanceof MusicBrainzError || error instanceof RatingsError
    ? error.message
    : 'Something went wrong. Please try again.';

@Component({
  imports: [RouterLink, DatePipe, Cover, Win95Window, Avatar],
  selector: 'app-search',
  styleUrl: './search.scss',
  templateUrl: './search.html',
})
export class SearchPage {
  private readonly musicBrainz = inject(MusicBrainzService);
  private readonly profiles = inject(ProfilesService);
  private readonly coverArt = inject(CoverArtService);
  private readonly router = inject(Router);

  /**
   * The search text from the URL (/search?q=...), bound by the router (withComponentInputBinding).
   * The search box itself is in the app's header (app.html); typing there updates the URL.
   */
  readonly q = input<string>();
  /** ?type=artists|users from the URL; missing (or unknown) means albums. */
  readonly type = input<string>();

  protected readonly query = computed(() => this.q() ?? '');
  protected readonly searchType = computed(() => searchTypeFromParam(this.type()));

  protected readonly types = SEARCH_TYPES;
  protected readonly wording = WORDING;

  /**
   * The search state, produced by the RxJS pipeline below.
   * Only the TEXT is debounced (typing). A tab switch isn't: combineLatest emits as soon as the
   * type changes, with the latest (already debounced) text. switchMap then drops the old search,
   * so switching tabs searches only the new type.
   */
  protected readonly state = toSignal(
    combineLatest([
      toObservable(this.query).pipe(
        debounceTime(DEBOUNCE_MS),
        map((q) => q.trim()),
        distinctUntilChanged(),
      ),
      toObservable(this.searchType),
    ]).pipe(
      switchMap(([q, type]) =>
        q.length < MIN_QUERY_LENGTH ? of<SearchState>({ status: 'idle' }) : this.search(q, type),
      ),
    ),
    { initialValue: { status: 'idle' } as SearchState },
  );

  /** What the shown results are (null while there are none), for the "Directory: ..." line. */
  protected readonly resultsType = computed(() => {
    const s = this.state();
    return s.status === 'done' ? s.type : null;
  });

  /** The number of results, for the "Directory: 3 artists found" line. */
  protected readonly resultCount = computed(() => {
    const s = this.state();
    return s.status === 'done' ? s.items.length : 0;
  });

  /** Title widths of the placeholder cards/rows while searching. */
  protected readonly skeletonTitleWidths = ['80%', '60%', '90%', '70%', '75%'];

  protected readonly errorMessage = computed(() => {
    const s = this.state();
    return s.status === 'error' ? s.message : '';
  });

  /** One search: emits 'loading' straight away, then 'done' or 'error'. */
  private search(q: string, type: SearchType): Observable<SearchState> {
    return this.results(q, type).pipe(
      map((results): SearchState => ({ status: 'done', ...results })),
      // Must be caught HERE (inside switchMap). An error that reaches the outer
      // stream would end it, and typing would never search again.
      catchError((error) => of<SearchState>({ status: 'error', message: messageOf(error) })),
      startWith<SearchState>({ status: 'loading', type }),
    );
  }

  /** The request for one type. Albums and artists go through MusicBrainzService (queue + cache). */
  private results(q: string, type: SearchType): Observable<Results> {
    switch (type) {
      case 'albums':
        return this.musicBrainz.searchAlbums(q).pipe(map((res) => ({ type, items: res['release-groups'] })));
      case 'artists':
        return this.musicBrainz.searchArtists(q).pipe(map((res) => ({ type, items: res.artists })));
      case 'users':
        return this.searchUsers(q).pipe(map((items) => ({ type, items })));
    }
  }

  /**
   * Users come from Supabase, which answers with a Promise. Wrapped in an Observable whose
   * teardown aborts the request: when switchMap drops this search (newer text, other tab),
   * the HTTP request itself is cancelled, not only its answer ignored.
   */
  private searchUsers(q: string): Observable<UserSearchResult[]> {
    return new Observable<UserSearchResult[]>((subscriber) => {
      const controller = new AbortController();
      this.profiles.searchUsers(q, controller.signal).then(
        (users) => {
          subscriber.next(users);
          subscriber.complete();
        },
        (error) => subscriber.error(error),
      );
      return () => controller.abort();
    });
  }

  /**
   * A tab was clicked (or chosen with Enter/Space): put the type in the URL, keeping ?q=.
   * Albums is the default, so it's left out (?type= removed). A normal navigation, like the
   * charts' filters, so Back returns to the previous tab.
   */
  protected selectType(type: SearchType): void {
    if (type === this.searchType()) return;
    void this.router.navigate([], {
      queryParams: { type: type === 'albums' ? null : type },
      queryParamsHandling: 'merge',
    });
  }

  /**
   * Keyboard for the tabs (the ARIA "tabs" pattern with MANUAL activation): Left/Right (wrapping)
   * and Home/End only move the focus; Enter or Space (a normal button click) opens the tab.
   * Manual, unlike the profile's tabs, because opening a tab here sends a request (MusicBrainz:
   * 1 per second), and arrowing past "Artists" to get to "Users" shouldn't spend one.
   */
  protected onTabKeydown(event: KeyboardEvent): void {
    const tabs = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]'));
    const current = tabs.indexOf(event.target as HTMLElement);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = (current + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        next = (current - 1 + tabs.length) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    tabs[next].focus();
  }

  protected artistNames(rg: ReleaseGroup): string {
    return rg['artist-credit'].map((c) => c.name).join(', ');
  }

  protected year(rg: ReleaseGroup): string {
    return rg['first-release-date']?.slice(0, 4) ?? '';
  }

  protected coverUrl(rg: ReleaseGroup): string {
    return this.coverArt.releaseGroupFront(rg.id, 250);
  }

  /** Decorative "file name" for a card's title bar, e.g. ALBUM_2001.DAT. */
  protected fileName(rg: ReleaseGroup): string {
    return `${(rg['primary-type'] ?? 'Release').toUpperCase()}_${this.year(rg) || 'XXXX'}.DAT`;
  }

  /** "Group · United Kingdom · 1985 – present": only the parts MusicBrainz knows. */
  protected artistFacts(artist: ArtistSearchResult): string {
    return [artist.type, countryName(artist.country), formatLifeSpan(artist['life-span'])]
      .filter((part) => !!part)
      .join(' · ');
  }
}
