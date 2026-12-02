import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { Observable, catchError, map, of, startWith, switchMap } from 'rxjs';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { ArtistDetails, ArtistReleaseGroup } from '../../core/musicbrainz.models';
import { MusicBrainzService } from '../../core/musicbrainz.service';
import {
  DiscographySection,
  countryName,
  formatLifeSpan,
  groupDiscography,
  isMbid,
  sortNewestFirst,
} from '../../core/musicbrainz.utils';
import { ReleaseGroupListSkeleton } from './release-group-list-skeleton/release-group-list-skeleton';
import { ReleaseGroupList } from './release-group-list/release-group-list';
import { Win95Window } from '../../shared/window/window';

type ArtistState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'done'; artist: ArtistDetails };

type DiscographyState =
  | { status: 'idle' } // invalid id: nothing to load
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; sections: DiscographySection[]; shown: number; total: number };

type SinglesState =
  | { status: 'hidden' } // not asked for yet: no request made
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; singles: ArtistReleaseGroup[]; shown: number; total: number };

/** One click on "Show singles" (or "Try again") for one artist. A new object on every click. */
interface SinglesRequest {
  mbid: string;
}

const errorMessage = (error: unknown): string =>
  error instanceof MusicBrainzError ? error.message : 'Something went wrong. Please try again.';

@Component({
  imports: [RouterLink, ReleaseGroupList, ReleaseGroupListSkeleton, Win95Window],
  selector: 'app-artist',
  styleUrl: './artist.scss',
  templateUrl: './artist.html',
})
export class Artist {
  private readonly musicBrainz = inject(MusicBrainzService);
  private readonly title = inject(Title);

  /** The artist id from /artist/:mbid (route input binding, like the album page). */
  readonly mbid = input.required<string>();

  // The artist and the albums/EPs browse don't depend on each other, so both start
  // from the mbid at the same time. They queue up together (artist first, as it's
  // created first) and the queue sends them 1.1 s apart.

  protected readonly artistState = toSignal(
    toObservable(this.mbid).pipe(switchMap((mbid) => this.loadArtist(mbid))),
    { initialValue: { status: 'loading' } as ArtistState },
  );

  protected readonly discographyState = toSignal(
    toObservable(this.mbid).pipe(switchMap((mbid) => this.loadDiscography(mbid))),
    { initialValue: { status: 'loading' } as DiscographyState },
  );

  // Singles: a third request, made only when the user asks for it.
  private readonly singlesRequest = signal<SinglesRequest | null>(null);

  /**
   * The current request, but only if it is for the artist being shown. Going to another
   * artist makes this null, which hides the singles again (and cancels a request in progress).
   */
  private readonly activeSinglesRequest = computed(() => {
    const request = this.singlesRequest();
    return request?.mbid === this.mbid() ? request : null;
  });

  protected readonly singlesState = toSignal(
    toObservable(this.activeSinglesRequest).pipe(
      switchMap((request) => (request ? this.loadSingles(request.mbid) : of<SinglesState>({ status: 'hidden' }))),
    ),
    { initialValue: { status: 'hidden' } as SinglesState },
  );

  protected readonly artist = computed(() => {
    const s = this.artistState();
    return s.status === 'done' ? s.artist : null;
  });

  /** "Group · United Kingdom", or just one of them if the other is unknown. */
  protected readonly typeAndCountry = computed(() =>
    [this.artist()?.type, countryName(this.artist()?.country)].filter(Boolean).join(' · '),
  );
  protected readonly lifeSpan = computed(() => formatLifeSpan(this.artist()?.['life-span']));
  /** For a person the dates are birth and death, not years active. */
  protected readonly lifeSpanLabel = computed(() => (this.artist()?.type === 'Person' ? 'Born – died' : 'Active'));
  protected readonly genres = computed(() =>
    [...(this.artist()?.genres ?? [])].sort((a, b) => b.count - a.count).map((g) => g.name),
  );

  constructor() {
    effect(() => {
      const artist = this.artist();
      if (artist) {
        this.title.setTitle(`${artist.name} · Crate`);
      }
    });
  }

  /** "Show singles" and "Try again". A new object, so it also works for a second click. */
  protected showSingles(): void {
    this.singlesRequest.set({ mbid: this.mbid() });
  }

  private loadArtist(mbid: string): Observable<ArtistState> {
    if (!isMbid(mbid)) {
      return of({ status: 'not-found' });
    }
    return this.musicBrainz.getArtist(mbid).pipe(
      map((artist): ArtistState => ({ status: 'done', artist })),
      catchError((error) =>
        of<ArtistState>(
          error instanceof MusicBrainzError && error.kind === 'not-found'
            ? { status: 'not-found' }
            : { status: 'error', message: errorMessage(error) },
        ),
      ),
      startWith<ArtistState>({ status: 'loading' }),
    );
  }

  /** Albums and EPs only, so the main releases fit in one page (singles can be hundreds). */
  private loadDiscography(mbid: string): Observable<DiscographyState> {
    if (!isMbid(mbid)) {
      return of({ status: 'idle' });
    }
    return this.musicBrainz.getArtistReleaseGroups(mbid, ['album', 'ep']).pipe(
      map(
        (res): DiscographyState => ({
          status: 'done',
          sections: groupDiscography(res['release-groups']),
          shown: res['release-groups'].length,
          total: res['release-group-count'],
        }),
      ),
      catchError((error) => of<DiscographyState>({ status: 'error', message: errorMessage(error) })),
      startWith<DiscographyState>({ status: 'loading' }),
    );
  }

  private loadSingles(mbid: string): Observable<SinglesState> {
    return this.musicBrainz.getArtistReleaseGroups(mbid, ['single']).pipe(
      map(
        (res): SinglesState => ({
          status: 'done',
          singles: sortNewestFirst(res['release-groups']),
          shown: res['release-groups'].length,
          total: res['release-group-count'],
        }),
      ),
      catchError((error) => of<SinglesState>({ status: 'error', message: errorMessage(error) })),
      startWith<SinglesState>({ status: 'loading' }),
    );
  }
}
