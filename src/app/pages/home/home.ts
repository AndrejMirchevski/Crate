import { Component, computed, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, map, of, startWith, switchMap } from 'rxjs';
import { CoverArtService } from '../../core/cover-art.service';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { MusicBrainzService } from '../../core/musicbrainz.service';
import { ReleaseGroup } from '../../core/musicbrainz.models';
import { Cover } from '../../shared/cover/cover';
import { Win95Window } from '../../shared/window/window';

const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 400;

/** Everything the template needs to know about the current search. */
type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; results: ReleaseGroup[] };

@Component({
  imports: [RouterLink, Cover, Win95Window],
  selector: 'app-home',
  styleUrl: './home.scss',
  templateUrl: './home.html',
})
export class Home {
  private readonly musicBrainz = inject(MusicBrainzService);
  private readonly coverArt = inject(CoverArtService);

  /**
   * The search text from the URL (/?q=...), bound by the router (withComponentInputBinding).
   * The search box itself is in the app's header (app.html); typing there updates the URL.
   */
  readonly q = input<string>();
  protected readonly query = computed(() => this.q() ?? '');

  /** The search state, produced by the RxJS pipeline below. */
  protected readonly state = toSignal(
    toObservable(this.query).pipe(
      debounceTime(DEBOUNCE_MS),
      map((q) => q.trim()),
      distinctUntilChanged(),
      switchMap((q) =>
        q.length < MIN_QUERY_LENGTH ? of<SearchState>({ status: 'idle' }) : this.search(q),
      ),
    ),
    { initialValue: { status: 'idle' } as SearchState },
  );

  protected readonly results = computed(() => {
    const s = this.state();
    return s.status === 'done' ? s.results : [];
  });

  /** Title widths of the placeholder cards while searching. */
  protected readonly skeletonTitleWidths = ['80%', '60%', '90%', '70%', '75%'];

  protected readonly errorMessage = computed(() => {
    const s = this.state();
    return s.status === 'error' ? s.message : '';
  });

  /** One search: emits 'loading' straight away, then 'done' or 'error'. */
  private search(q: string) {
    return this.musicBrainz.searchAlbums(q).pipe(
      map((res): SearchState => ({ status: 'done', results: res['release-groups'] })),
      // Must be caught HERE (inside switchMap). An error that reaches the outer
      // stream would end it, and typing would never search again.
      catchError((error) =>
        of<SearchState>({
          status: 'error',
          // MusicBrainzError messages are written for users ("MusicBrainz is busy, ...").
          message: error instanceof MusicBrainzError ? error.message : 'Something went wrong. Please try again.',
        }),
      ),
      startWith<SearchState>({ status: 'loading' }),
    );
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
}
