import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { Subject, catchError, concatMap, debounce, defer, map, of, startWith, switchMap, timer } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { CoverArtService } from '../../core/cover-art.service';
import { inOrder, moveItem, sameOrder } from '../../core/list-order';
import {
  ListDetails,
  ListItem,
  ListsError,
  ListsService,
  MAX_LIST_DESCRIPTION_LENGTH,
  MAX_LIST_TITLE_LENGTH,
  MAX_NOTE_LENGTH,
} from '../../core/lists.service';
import { Avatar } from '../../shared/avatar/avatar';
import { Cover } from '../../shared/cover/cover';
import { Win95Window } from '../../shared/window/window';
import { ReleaseGroupListSkeleton } from '../artist/release-group-list-skeleton/release-group-list-skeleton';

/**
 * How long the order must stay unchanged after a "Move up"/"Move down" click before it is saved,
 * so pressing a button five times sends one save, not five. A drop is saved at once (it is
 * already one finished move). A token so tests can choose the delay.
 */
export const LIST_ORDER_SAVE_DELAY_MS = new InjectionToken<number>('LIST_ORDER_SAVE_DELAY_MS', {
  factory: () => 600,
});

type LoadState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'done'; list: ListDetails };

/** A new order of the whole list, waiting to be saved. */
interface OrderChange {
  listId: string;
  order: string[];
  /** true for a drop (save now), false for a button (wait for more clicks). */
  immediate: boolean;
}

const messageOf = (error: unknown): string =>
  error instanceof ListsError ? error.message : 'Something went wrong. Please try again.';

const idOf = (item: ListItem) => item.releaseGroupMbid;

/**
 * /list/:id: a user's list of albums. Everyone can read it; the owner can edit the title and
 * description, edit notes, remove albums and change the order (drag and drop, or buttons).
 * Everything comes from Supabase (the albums' snapshots), so no MusicBrainz requests.
 */
@Component({
  imports: [RouterLink, DatePipe, CdkDropList, CdkDrag, CdkDragHandle, Cover, Win95Window, ReleaseGroupListSkeleton, Avatar],
  selector: 'app-list',
  styleUrl: './list.scss',
  templateUrl: './list.html',
})
export class ListPage {
  private readonly lists = inject(ListsService);
  private readonly coverArt = inject(CoverArtService);
  private readonly auth = inject(AuthService);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly saveDelay = inject(LIST_ORDER_SAVE_DELAY_MS);

  /** The list id from /list/:id (route input binding). */
  readonly id = input.required<string>();

  protected readonly maxTitleLength = MAX_LIST_TITLE_LENGTH;
  protected readonly maxDescriptionLength = MAX_LIST_DESCRIPTION_LENGTH;
  protected readonly maxNoteLength = MAX_NOTE_LENGTH;

  /** Bumped by "Try again" and "Reload". */
  private readonly reloads = signal(0);

  /** Loading the list. switchMap: going to another list drops the old load. */
  protected readonly loadState = toSignal(
    toObservable(computed(() => ({ id: this.id(), reload: this.reloads() }))).pipe(
      switchMap(({ id }) =>
        defer(() => this.lists.getList(id)).pipe(
          map((list): LoadState => (list ? { status: 'done', list } : { status: 'not-found' })),
          catchError((error) => of<LoadState>({ status: 'error', message: messageOf(error) })),
          startWith<LoadState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as LoadState },
  );

  private readonly loaded = computed(() => {
    const s = this.loadState();
    return s.status === 'done' ? s.list : null;
  });

  // The parts the owner can change are linkedSignals: they follow each load, and are changed
  // here after an edit, so the page updates without loading the list again.

  /** Title and description as shown. */
  protected readonly info = linkedSignal(() => {
    const list = this.loaded();
    return list ? { title: list.title, description: list.description } : null;
  });

  /** The albums as shown, in the order shown (changes at once when the owner moves one). */
  protected readonly items = linkedSignal<ListItem[]>(() => this.loaded()?.items ?? []);

  /** The order the server last confirmed: what to go back to when saving a new one fails. */
  private readonly confirmedOrder = linkedSignal<string[]>(() => (this.loaded()?.items ?? []).map(idOf));

  protected readonly isOwner = computed(() => {
    const list = this.loaded();
    return list !== null && this.auth.user()?.id === list.userId;
  });

  // ---- Reordering ------------------------------------------------------------------------------

  /** Every new order, in the order the moves were made. Saved by the pipeline in the constructor. */
  private readonly orderChanges = new Subject<OrderChange>();
  /** The newest change: a failed save is only undone if nothing newer has been chosen since. */
  private latestChange: OrderChange | null = null;
  /** From the first move until its order is saved. Removing waits meanwhile (see removeDisabled). */
  protected readonly orderPending = signal(false);
  protected readonly orderError = signal<{ message: string; changed: boolean } | null>(null);

  // ---- Other edits -----------------------------------------------------------------------------

  /** The album being removed (only one at a time). */
  protected readonly removing = signal<string | null>(null);
  protected readonly itemError = signal<string | null>(null);

  /** The album whose note is open for editing, its draft, and saving it. */
  protected readonly editingNote = signal<string | null>(null);
  protected readonly noteDraft = signal('');
  protected readonly savingNote = signal(false);
  protected readonly noteError = signal<string | null>(null);

  /** Editing the title and description. */
  protected readonly editingInfo = signal(false);
  protected readonly titleDraft = signal('');
  protected readonly descriptionDraft = signal('');
  protected readonly savingInfo = signal(false);
  protected readonly infoError = signal<string | null>(null);

  /** Deleting the whole list: first a confirmation, then the request. */
  protected readonly confirmingDelete = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  /** Read out by screen readers (a visually hidden live region): "Moved …", "Removed …". */
  protected readonly announcement = signal('');

  /** Moving is paused while an album is being removed (the new order would include it). */
  protected readonly moveDisabled = computed(() => this.removing() !== null);
  /** Removing waits for a pending order (that order includes the album, and would be refused). */
  protected readonly removeDisabled = computed(() => this.removing() !== null || this.orderPending());

  constructor() {
    this.orderChanges
      .pipe(
        // Buttons: wait until the clicks stop. Drops: save now. Either way only the NEWEST order
        // is kept (debounce drops the older ones), and each order is the whole list, so nothing
        // is lost by skipping the ones in between.
        debounce((change) => timer(change.immediate ? 0 : this.saveDelay)),
        // One save at a time, in order: an older order can't arrive last and win.
        concatMap((change) => this.saveOrder(change)),
      )
      .subscribe();

    // Leaving the page right after a move must not lose it. Completing the Subject (instead of
    // unsubscribing) makes debounce send its waiting value at once, and lets the save finish.
    inject(DestroyRef).onDestroy(() => this.orderChanges.complete());

    effect(() => {
      const info = this.info();
      if (info) this.title.setTitle(`${info.title} · Crate`);
    });
  }

  protected reload(): void {
    this.orderError.set(null);
    this.reloads.update((n) => n + 1);
  }

  protected coverUrl(mbid: string): string {
    return this.coverArt.releaseGroupFront(mbid, 250);
  }

  /** The CDK calls this once, when the album is dropped (not on every step while dragging). */
  protected drop(event: CdkDragDrop<ListItem[]>): void {
    this.move(event.previousIndex, event.currentIndex, true);
  }

  /** "Move up" (-1) / "Move down" (+1). Keeps keyboard focus on the moved album's buttons. */
  protected moveBy(item: ListItem, delta: -1 | 1): void {
    const from = this.items().indexOf(item);
    if (from < 0) return;
    this.move(from, from + delta, false);
    // The row's DOM node is moved, and a moved node loses focus. Once Angular has rendered the
    // new order, focus the same button again, or the other one if this one is now disabled
    // (Move up on the first album).
    afterNextRender(
      () => {
        const row = this.row(item.releaseGroupMbid);
        const same = row?.querySelector<HTMLButtonElement>(delta < 0 ? '.move-up' : '.move-down');
        const other = row?.querySelector<HTMLButtonElement>(delta < 0 ? '.move-down' : '.move-up');
        (same && !same.disabled ? same : other)?.focus();
      },
      { injector: this.injector },
    );
  }

  private move(from: number, to: number, immediate: boolean): void {
    const list = this.loaded();
    const items = this.items();
    if (!list || from === to || to < 0 || to >= items.length) return;
    const moved = items[from];
    // Shown at once ("optimistic"); saved by the pipeline.
    this.items.set(moveItem(items, from, to));
    this.orderError.set(null);
    const change: OrderChange = { listId: list.id, order: this.items().map(idOf), immediate };
    this.latestChange = change;
    this.orderPending.set(true);
    this.orderChanges.next(change);
    this.announcement.set(`Moved "${moved.title}" to position ${to + 1} of ${items.length}.`);
  }

  /** Saves one order. Never throws: a failure is shown and the confirmed order comes back. */
  private async saveOrder(change: OrderChange): Promise<void> {
    // Still the list on the page? (The save still runs after going to another list.)
    const isCurrent = () => this.loaded()?.id === change.listId;
    try {
      // E.g. down and up again within the delay: the server already has this order.
      if (isCurrent() && sameOrder(change.order, this.confirmedOrder())) return;
      await this.lists.reorder(change.listId, change.order);
      if (isCurrent()) this.confirmedOrder.set(change.order);
    } catch (error) {
      if (!isCurrent()) return;
      if (this.latestChange === change) {
        this.items.update((items) => inOrder(items, this.confirmedOrder(), idOf));
      }
      this.orderError.set({
        message: `Couldn't save the new order. ${messageOf(error)}`,
        changed: error instanceof ListsError && error.kind === 'changed',
      });
    } finally {
      if (this.latestChange === change) this.orderPending.set(false);
    }
  }

  // ---- Removing ------------------------------------------------------------------------------------

  protected async remove(item: ListItem): Promise<void> {
    const list = this.loaded();
    if (!list) return;
    const mbid = item.releaseGroupMbid;
    const index = this.items().indexOf(item);
    this.removing.set(mbid);
    this.itemError.set(null);
    try {
      await this.lists.removeAlbum(list.id, mbid);
      if (this.loaded()?.id !== list.id) return;
      this.items.update((items) => items.filter((i) => idOf(i) !== mbid));
      this.confirmedOrder.update((order) => order.filter((id) => id !== mbid));
      if (this.editingNote() === mbid) this.editingNote.set(null);
      this.announcement.set(`Removed "${item.title}" from the list.`);
      // The button that had focus is gone: focus the next album's Remove (or the previous one's,
      // or the heading when the list is now empty), so keyboard users don't land at the top.
      afterNextRender(
        () => {
          const next = this.items()[Math.min(index, this.items().length - 1)];
          const target = next
            ? this.row(next.releaseGroupMbid)?.querySelector<HTMLElement>('.remove')
            : this.host.querySelector<HTMLElement>('#items-heading');
          target?.focus();
        },
        { injector: this.injector },
      );
    } catch (error) {
      this.itemError.set(`Couldn't remove "${item.title}". ${messageOf(error)}`);
    } finally {
      this.removing.set(null);
    }
  }

  // ---- Notes ---------------------------------------------------------------------------------------

  protected startNote(item: ListItem): void {
    this.editingNote.set(item.releaseGroupMbid);
    this.noteDraft.set(item.note ?? '');
    this.noteError.set(null);
    this.focusLater(() => this.row(item.releaseGroupMbid)?.querySelector('textarea'));
  }

  protected cancelNote(item: ListItem): void {
    this.editingNote.set(null);
    this.focusLater(() => this.row(item.releaseGroupMbid)?.querySelector('.edit-note'));
  }

  protected async saveNote(item: ListItem): Promise<void> {
    const list = this.loaded();
    if (!list) return;
    const mbid = item.releaseGroupMbid;
    this.savingNote.set(true);
    this.noteError.set(null);
    try {
      const note = await this.lists.updateNote(list.id, mbid, this.noteDraft());
      if (this.loaded()?.id !== list.id) return;
      this.items.update((items) => items.map((i) => (idOf(i) === mbid ? { ...i, note } : i)));
      this.editingNote.set(null);
      this.announcement.set(note ? 'Note saved.' : 'Note removed.');
      this.focusLater(() => this.row(mbid)?.querySelector('.edit-note'));
    } catch (error) {
      this.noteError.set(messageOf(error));
    } finally {
      this.savingNote.set(false);
    }
  }

  // ---- Title and description ---------------------------------------------------------------------

  protected startEditInfo(): void {
    const info = this.info();
    if (!info) return;
    this.titleDraft.set(info.title);
    this.descriptionDraft.set(info.description ?? '');
    this.infoError.set(null);
    this.editingInfo.set(true);
    this.focusLater(() => this.host.querySelector('#list-title-input'));
  }

  protected cancelEditInfo(): void {
    this.editingInfo.set(false);
    this.focusLater(() => this.host.querySelector('.edit-info'));
  }

  protected async saveInfo(): Promise<void> {
    const list = this.loaded();
    if (!list) return;
    this.savingInfo.set(true);
    this.infoError.set(null);
    try {
      const saved = await this.lists.updateList(list.id, {
        title: this.titleDraft(),
        description: this.descriptionDraft(),
      });
      if (this.loaded()?.id !== list.id) return;
      this.info.set({ title: saved.title, description: saved.description });
      this.editingInfo.set(false);
      this.announcement.set('List saved.');
      this.focusLater(() => this.host.querySelector('.edit-info'));
    } catch (error) {
      this.infoError.set(messageOf(error));
    } finally {
      this.savingInfo.set(false);
    }
  }

  // ---- Deleting the list ---------------------------------------------------------------------------

  /** Shows "Delete this list? This can't be undone." with focus on Cancel (the safe choice). */
  protected askDelete(): void {
    this.confirmingDelete.set(true);
    this.deleteError.set(null);
    this.focusLater(() => this.host.querySelector('.cancel-delete'));
  }

  protected cancelDelete(): void {
    this.confirmingDelete.set(false);
    this.focusLater(() => this.host.querySelector('.delete-list'));
  }

  /** Deletes the list, then opens the owner's profile on the Lists tab (?tab=lists). */
  protected async deleteList(): Promise<void> {
    const list = this.loaded();
    if (!list) return;
    this.deleting.set(true);
    this.deleteError.set(null);
    try {
      await this.lists.deleteList(list.id);
      // The owner is the logged-in user, so this is my profile. Without a username (a missing
      // profile, which shouldn't happen) the home page is the best we can do.
      await this.router.navigate(list.username ? ['/user', list.username] : ['/'], {
        queryParams: list.username ? { tab: 'lists' } : {},
      });
    } catch (error) {
      this.deleteError.set(messageOf(error));
    } finally {
      this.deleting.set(false);
    }
  }

  protected valueOf(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  private row(mbid: string): HTMLElement | null {
    return this.host.querySelector<HTMLElement>(`li[data-mbid="${mbid}"]`);
  }

  /** Focuses an element once Angular has rendered the current change (it may not exist yet). */
  private focusLater(find: () => Element | null | undefined): void {
    afterNextRender(() => (find() as HTMLElement | null | undefined)?.focus(), { injector: this.injector });
  }
}
