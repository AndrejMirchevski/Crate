import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, defer, map, of, startWith, switchMap } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { ListAlbum, ListsError, ListsService, MAX_LIST_TITLE_LENGTH, MyList } from '../../../core/lists.service';
import { ReleaseGroupDetails } from '../../../core/musicbrainz.models';
import { albumSnapshot } from '../album-ratings/album-ratings';

type LoadState =
  | { status: 'closed' } // not opened yet (or logged out): nothing is loaded
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; lists: MyList[] };

const messageOf = (error: unknown): string =>
  error instanceof ListsError ? error.message : 'Something went wrong. Please try again.';

/**
 * "Add to list" on the album page (logged in only): a button that opens a panel with my lists
 * (an Add button for each, or "✓ In this list") and a field to create a new list with this album
 * in it. My lists are only loaded when the panel is opened, so a normal album visit costs no
 * extra query.
 */
@Component({
  imports: [RouterLink],
  selector: 'app-add-to-list',
  styleUrl: './add-to-list.scss',
  templateUrl: './add-to-list.html',
})
export class AddToList {
  private readonly lists = inject(ListsService);
  protected readonly auth = inject(AuthService);

  /** The album (release group) id. */
  readonly mbid = input.required<string>();
  /** The album's MusicBrainz data, for the snapshot stored with the list item. */
  readonly album = input.required<ReleaseGroupDetails>();

  protected readonly maxTitleLength = MAX_LIST_TITLE_LENGTH;

  /** Whether the panel is open. Closes by itself when the page moves to another album. */
  protected readonly open = linkedSignal({ source: this.mbid, computation: () => false });

  /** Bumped by "Try again". */
  private readonly reloads = signal(0);
  private readonly userId = computed(() => this.auth.user()?.id ?? null);

  /**
   * My lists, loaded when the panel opens. switchMap: closing the panel, another album, or
   * logging out drops a load that is still running.
   */
  protected readonly loadState = toSignal(
    toObservable(
      computed(() => ({ open: this.open(), mbid: this.mbid(), userId: this.userId(), reload: this.reloads() })),
    ).pipe(
      switchMap(({ open, mbid, userId }) =>
        open && userId
          ? defer(() => this.lists.getMyListsForAlbum(mbid)).pipe(
              map((lists): LoadState => ({ status: 'done', lists })),
              catchError((error) => of<LoadState>({ status: 'error', message: messageOf(error) })),
              startWith<LoadState>({ status: 'loading' }),
            )
          : of<LoadState>({ status: 'closed' }),
      ),
    ),
    { initialValue: { status: 'closed' } as LoadState },
  );

  /** The lists shown: follow each load, and change here after adding or creating. */
  protected readonly myLists = linkedSignal<MyList[]>(() => {
    const state = this.loadState();
    return state.status === 'done' ? state.lists : [];
  });

  /** The list being added to, or 'new' while creating one. */
  protected readonly busy = signal<string | null>(null);
  protected readonly newTitle = signal('');
  protected readonly status = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  protected toggle(): void {
    this.open.update((open) => !open);
    this.status.set(null);
    this.error.set(null);
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected onTitleInput(event: Event): void {
    this.newTitle.set((event.target as HTMLInputElement).value);
  }

  /** Adds the album to one of my lists. */
  protected async add(list: MyList): Promise<void> {
    const mbid = this.mbid();
    this.busy.set(list.id);
    this.status.set(null);
    this.error.set(null);
    try {
      const result = await this.lists.addAlbum(list.id, this.listAlbum());
      if (mbid !== this.mbid()) return; // went to another album meanwhile
      this.markContains(list.id);
      this.status.set(result === 'added' ? `Added to “${list.title}”.` : `It was already in “${list.title}”.`);
    } catch (error) {
      this.error.set(messageOf(error));
    } finally {
      this.busy.set(null);
    }
  }

  /** Creates a new list and adds the album to it: two requests, one after the other. */
  protected async createAndAdd(): Promise<void> {
    const mbid = this.mbid();
    this.busy.set('new');
    this.status.set(null);
    this.error.set(null);
    let created: MyList | null = null;
    try {
      const list = await this.lists.createList({ title: this.newTitle(), description: '' });
      created = { id: list.id, title: list.title, containsAlbum: false };
      await this.lists.addAlbum(list.id, this.listAlbum());
      created = { ...created, containsAlbum: true };
      if (mbid !== this.mbid()) return;
      this.newTitle.set('');
      this.status.set(`Created “${list.title}” and added this album.`);
    } catch (error) {
      // If only the second step failed, the list exists: show it, so the user can try Add on it.
      this.error.set(created ? `Created “${created.title}”, but couldn't add the album. ${messageOf(error)}` : messageOf(error));
    } finally {
      if (created && mbid === this.mbid()) {
        const list = created;
        this.myLists.update((lists) => [list, ...lists]); // newest first, like the load
      }
      this.busy.set(null);
    }
  }

  private markContains(listId: string): void {
    this.myLists.update((lists) => lists.map((l) => (l.id === listId ? { ...l, containsAlbum: true } : l)));
  }

  /** What the list stores about this album (the same snapshot as a rating, fewer fields). */
  private listAlbum(): ListAlbum {
    const snapshot = albumSnapshot(this.album());
    return { releaseGroupMbid: this.mbid(), title: snapshot.title, artist: snapshot.artist, year: snapshot.year };
  }
}
