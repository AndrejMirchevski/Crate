import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { Observable, catchError, map, of, startWith, switchMap } from 'rxjs';
import { CoverArtService } from '../../core/cover-art.service';
import { MusicBrainzError } from '../../core/musicbrainz.errors';
import { Release, ReleaseGroupDetails, ReleaseSummary } from '../../core/musicbrainz.models';
import { MusicBrainzService } from '../../core/musicbrainz.service';
import { isMbid, pickRelease } from '../../core/musicbrainz.utils';
import { AddToList } from './add-to-list/add-to-list';
import { AlbumRatings } from './album-ratings/album-ratings';
import { Tracklist } from './tracklist/tracklist';
import { Cover } from '../../shared/cover/cover';
import { Win95Window } from '../../shared/window/window';

type AlbumState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'done'; album: ReleaseGroupDetails };

type TracklistState =
  | { status: 'idle' } // the album itself isn't loaded yet
  | { status: 'loading' }
  | { status: 'none' } // the album has no releases to take a tracklist from
  | { status: 'error'; message: string }
  | { status: 'done'; release: Release; edition: ReleaseSummary };

const errorMessage = (error: unknown): string =>
  error instanceof MusicBrainzError ? error.message : 'Something went wrong. Please try again.';

@Component({
  imports: [RouterLink, NgTemplateOutlet, AddToList, AlbumRatings, Tracklist, Cover, Win95Window],
  selector: 'app-album',
  styleUrl: './album.scss',
  templateUrl: './album.html',
})
export class Album {
  private readonly musicBrainz = inject(MusicBrainzService);
  private readonly coverArt = inject(CoverArtService);

  /**
   * The release-group id from the URL /album/:mbid. Filled in by the router
   * (withComponentInputBinding in app.config.ts). When you go from one album to another,
   * Angular reuses this component and only this input changes, so everything below
   * is derived from it rather than read once.
   */
  readonly mbid = input.required<string>();

  /** Step 1: the album. switchMap drops the previous album's request when the mbid changes. */
  protected readonly albumState = toSignal(
    toObservable(this.mbid).pipe(switchMap((mbid) => this.loadAlbum(mbid))),
    { initialValue: { status: 'loading' } as AlbumState },
  );

  protected readonly album = computed(() => {
    const s = this.albumState();
    return s.status === 'done' ? s.album : null;
  });

  /** Step 2: the tracklist, which needs the album first (to know which release to load). */
  protected readonly tracklistState = toSignal(
    toObservable(this.album).pipe(switchMap((album) => this.loadTracklist(album))),
    { initialValue: { status: 'idle' } as TracklistState },
  );

  /** Genre names, most-voted first. */
  protected readonly genres = computed(() =>
    [...(this.album()?.genres ?? [])].sort((a, b) => b.count - a.count).map((g) => g.name),
  );

  protected readonly year = computed(() => this.album()?.['first-release-date']?.slice(0, 4) ?? '');

  /** Decorative "file name" for the album window's title bar, e.g. ALBUM_1997.DAT. */
  protected readonly fileName = computed(() => {
    const album = this.album();
    return `${(album?.['primary-type'] ?? 'Release').toUpperCase()}_${this.year() || 'XXXX'}.DAT`;
  });

  /** Cover Art Archive image. Loaded by the browser as a normal <img>, not through our queue. */
  protected readonly coverUrl = computed(() => this.coverArt.releaseGroupFront(this.mbid(), 500));

  /** Title widths of the placeholder track rows while loading (10 rows, a typical album). */
  protected readonly skeletonTitleWidths = ['45%', '60%', '35%', '55%', '40%', '65%', '30%', '50%', '45%', '38%'];

  private readonly title = inject(Title);

  constructor() {
    // The route sets "Album · Crate" when you navigate here. Once the album is loaded,
    // replace it with the real name. effect() re-runs whenever album() changes,
    // so this also works when going from one album to another.
    effect(() => {
      const album = this.album();
      if (album) {
        this.title.setTitle(`${album.title} · Crate`);
      }
    });
  }

  private loadAlbum(mbid: string): Observable<AlbumState> {
    // Not a valid id: don't bother MusicBrainz (it would answer 400).
    if (!isMbid(mbid)) {
      return of({ status: 'not-found' });
    }
    return this.musicBrainz.getAlbum(mbid).pipe(
      map((album): AlbumState => ({ status: 'done', album })),
      catchError((error) =>
        of<AlbumState>(
          error instanceof MusicBrainzError && error.kind === 'not-found'
            ? { status: 'not-found' }
            : { status: 'error', message: errorMessage(error) },
        ),
      ),
      startWith<AlbumState>({ status: 'loading' }),
    );
  }

  private loadTracklist(album: ReleaseGroupDetails | null): Observable<TracklistState> {
    if (!album) {
      return of({ status: 'idle' });
    }
    const edition = pickRelease(album.releases ?? []);
    if (!edition) {
      return of({ status: 'none' });
    }
    return this.musicBrainz.getRelease(edition.id).pipe(
      map((release): TracklistState => ({ status: 'done', release, edition })),
      // Only the tracklist shows the error; the rest of the album page stays.
      catchError((error) => of<TracklistState>({ status: 'error', message: errorMessage(error) })),
      startWith<TracklistState>({ status: 'loading' }),
    );
  }
}
