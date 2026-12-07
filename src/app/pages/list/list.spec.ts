import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { Title } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { LIST_ORDER_SAVE_DELAY_MS, ListPage } from './list';
import { AuthService, AuthUser } from '../../core/auth.service';
import { ListDetails, ListItem, ListsError, ListsService } from '../../core/lists.service';

const LIST_ID = '0f8e7b4c-1d2a-4e5f-9a6b-7c8d9e0f1a2b';
const OWNER: AuthUser = { id: 'u-andrej', email: 'andrej@example.com' };
const SOMEONE_ELSE: AuthUser = { id: 'u-maria', email: 'maria@example.com' };

/** Short, so tests are quick, but long enough that a burst of clicks falls inside it. */
const SAVE_DELAY = 30;

const item = (id: string, extra: Partial<ListItem> = {}): ListItem => ({
  releaseGroupMbid: id,
  title: `Album ${id}`,
  artist: 'Radiohead',
  year: 1997,
  position: 1,
  note: null,
  ...extra,
});

const list = (extra: Partial<ListDetails> = {}): ListDetails => ({
  id: LIST_ID,
  userId: OWNER.id,
  username: 'andrej',
  avatarPath: null,
  title: 'Best of 1997',
  description: 'Line one\nLine two',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  items: [item('a', { position: 1 }), item('b', { position: 2, note: 'The best one' }), item('c', { position: 3, year: null })],
  ...extra,
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('List page', () => {
  let getList: ReturnType<typeof vi.fn>;
  let reorder: ReturnType<typeof vi.fn>;
  let removeAlbum: ReturnType<typeof vi.fn>;
  let updateNote: ReturnType<typeof vi.fn>;
  let updateList: ReturnType<typeof vi.fn>;
  let deleteList: ReturnType<typeof vi.fn>;
  const me = signal<AuthUser | null>(null);

  beforeEach(() => {
    me.set(OWNER);
    getList = vi.fn(async () => list());
    reorder = vi.fn(async () => undefined);
    removeAlbum = vi.fn(async () => undefined);
    updateNote = vi.fn(async (_list: string, _mbid: string, text: string) => text.trim() || null);
    updateList = vi.fn(async (_id: string, input: { title: string; description: string }) => ({
      title: input.title.trim(),
      description: input.description.trim() || null,
      updatedAt: '2026-12-07T10:00:00Z',
    }));
    deleteList = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ListsService, useValue: { getList, reorder, removeAlbum, updateNote, updateList, deleteList } },
        { provide: AuthService, useValue: { user: me } },
        { provide: LIST_ORDER_SAVE_DELAY_MS, useValue: SAVE_DELAY },
      ],
    });
  });

  const open = async (id = LIST_ID) => {
    const fixture = TestBed.createComponent(ListPage);
    fixture.componentRef.setInput('id', id);
    const el = fixture.nativeElement as HTMLElement;
    // Focus only works on elements that are in the document.
    document.body.appendChild(el);
    attached.push(el);
    const settle = async () => {
      await wait(0);
      await fixture.whenStable();
    };
    await settle();
    /** The text a screen reader reads: without aria-hidden parts (e.g. the letter on a generated avatar). */
    const text = (selector: string) => {
      const found = el.querySelector(selector);
      if (!found) return '';
      const copy = found.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
      return copy.textContent!.replace(/\s+/g, ' ').trim();
    };
    const titles = () => [...el.querySelectorAll('.album-title')].map((a) => a.textContent!.trim());
    const numbers = () => [...el.querySelectorAll('.number')].map((n) => n.textContent!.trim());
    const row = (id: string) => el.querySelector<HTMLElement>(`li[data-mbid="${id}"]`)!;
    const button = (id: string, cls: string) => row(id).querySelector<HTMLButtonElement>(`.${cls}`)!;
    const click = async (id: string, cls: string) => {
      button(id, cls).click();
      await settle();
    };
    const drop = async (previousIndex: number, currentIndex: number) => {
      const dropList = fixture.debugElement.query(By.directive(CdkDropList)).injector.get(CdkDropList);
      dropList.dropped.emit({ previousIndex, currentIndex } as CdkDragDrop<ListItem[]>);
      await settle();
    };
    const type = async (selector: string, value: string) => {
      const field = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await settle();
    };
    const submit = async (selector: string) => {
      el.querySelector<HTMLFormElement>(selector)!.dispatchEvent(new Event('submit'));
      await settle();
    };
    return { fixture, el, settle, text, titles, numbers, row, button, click, drop, type, submit };
  };

  const attached: HTMLElement[] = [];
  afterEach(() => attached.splice(0).forEach((el) => el.remove()));

  describe('showing a list', () => {
    it('shows the title, owner, count, date, description and the numbered albums', async () => {
      const { el, text, titles, numbers } = await open();

      expect(getList).toHaveBeenCalledWith(LIST_ID);
      expect(text('h1')).toBe('Best of 1997');
      expect(text('.list-header .meta')).toBe('by andrej · 3 albums · created Dec 1, 2026');
      expect(el.querySelector('.list-header .meta app-avatar')).not.toBeNull(); // the owner's picture
      expect(el.querySelector('.list-header .meta a')!.getAttribute('href')).toBe('/user/andrej');
      // Line breaks are kept by CSS (pre-line); the text is shown as text, never as HTML.
      expect(el.querySelector('.description')!.textContent).toBe('Line one\nLine two');

      expect(titles()).toEqual(['Album a', 'Album b', 'Album c']);
      expect(numbers()).toEqual(['1.', '2.', '3.']);
      expect(el.querySelector('.album-title')!.getAttribute('href')).toBe('/album/a');
      expect(text('li[data-mbid="a"] .row-meta')).toBe('Radiohead · 1997');
      expect(text('li[data-mbid="c"] .row-meta')).toBe('Radiohead'); // no year
      expect(text('li[data-mbid="b"] .note')).toBe('The best one');
    });

    it('says "1 album" in the singular', async () => {
      getList.mockResolvedValue(list({ items: [item('a')] }));
      const { text } = await open();
      expect(text('.list-header .meta')).toContain('· 1 album ·');
    });

    it('sets the tab title to "<list title> · Crate"', async () => {
      await open();
      expect(TestBed.inject(Title).getTitle()).toBe('Best of 1997 · Crate');
    });

    it('shows a visitor no edit controls and no drag handles, and drag and drop is off', async () => {
      me.set(SOMEONE_ELSE);
      const { el, fixture } = await open();
      expect(el.querySelector('.edit-info')).toBeNull();
      expect(el.querySelector('.delete-list')).toBeNull();
      expect(el.querySelector('.drag-handle')).toBeNull();
      expect(el.querySelector('.item-actions')).toBeNull();
      expect(fixture.debugElement.query(By.directive(CdkDropList)).injector.get(CdkDropList).disabled).toBe(true);
    });

    it('logged out is the same as a visitor', async () => {
      me.set(null);
      const { el } = await open();
      expect(el.querySelector('.item-actions')).toBeNull();
    });

    it('shows the owner the controls, with the album in each button’s accessible name', async () => {
      const { el, button, fixture } = await open();
      expect(el.querySelector('.edit-info')).not.toBeNull();
      expect(el.querySelectorAll('.drag-handle').length).toBe(3);
      expect(button('b', 'move-up').textContent!.replace(/\s+/g, ' ').trim()).toBe('▲Move up: Album b');
      expect(button('b', 'remove').textContent!.replace(/\s+/g, ' ').trim()).toBe('Remove: Album b');
      expect(button('a', 'edit-note').textContent!.replace(/\s+/g, ' ').trim()).toBe('Add note: Album a');
      expect(button('b', 'edit-note').textContent!.replace(/\s+/g, ' ').trim()).toBe('Edit note: Album b');
      expect(fixture.debugElement.query(By.directive(CdkDropList)).injector.get(CdkDropList).disabled).toBe(false);
    });

    it('disables Move up on the first album and Move down on the last', async () => {
      const { button } = await open();
      expect(button('a', 'move-up').disabled).toBe(true);
      expect(button('a', 'move-down').disabled).toBe(false);
      expect(button('c', 'move-down').disabled).toBe(true);
    });

    it('an empty list says so (with a hint for the owner)', async () => {
      getList.mockResolvedValue(list({ items: [] }));
      const owner = await open();
      expect(owner.text('.empty')).toContain('This list is empty.');
      expect(owner.text('.empty')).toContain('Add to list');

      me.set(SOMEONE_ELSE);
      const visitor = await open();
      expect(visitor.text('.empty p:not(.dialog__icon)')).toBe('This list is empty.');
      expect(visitor.text('.empty')).not.toContain('Add to list');
    });
  });

  describe('states', () => {
    it('shows a skeleton with a status for screen readers while loading', async () => {
      const pending = deferred<ListDetails>();
      getList.mockReturnValue(pending.promise);
      const { el, text, settle, titles } = await open();
      expect(text('[role="status"] .visually-hidden')).toBe('Loading list…');
      expect(el.querySelectorAll('app-release-group-list-skeleton li').length).toBe(5);

      pending.resolve(list());
      await settle();
      expect(titles()).toEqual(['Album a', 'Album b', 'Album c']);
    });

    it('shows "List not found" when there is no such list', async () => {
      getList.mockResolvedValue(null);
      const { text } = await open();
      expect(text('h1')).toBe('List not found');
    });

    it('shows an error with "Try again", which loads the list again', async () => {
      getList.mockRejectedValueOnce(new ListsError("Can't reach the server. Check your connection."));
      const { el, text, settle, titles } = await open();
      expect(text('[role="alert"]')).toBe("Can't reach the server. Check your connection.");

      el.querySelector<HTMLButtonElement>('.dialog button')!.click();
      await settle();
      expect(getList).toHaveBeenCalledTimes(2);
      expect(titles()).toEqual(['Album a', 'Album b', 'Album c']);
    });

    it('loads the new list when the id changes', async () => {
      const other = '1a2b3c4d-1d2a-4e5f-9a6b-7c8d9e0f1a2b';
      getList.mockImplementation(async (id: string) =>
        id === other ? list({ id: other, title: 'Other', items: [item('z')] }) : list(),
      );
      const { fixture, settle, text, titles } = await open();
      fixture.componentRef.setInput('id', other);
      await settle();
      expect(text('h1')).toBe('Other');
      expect(titles()).toEqual(['Album z']);
    });
  });

  describe('reordering', () => {
    it('Move down shows the new order at once, announces it, and saves it once after the delay', async () => {
      const { titles, numbers, click, text } = await open();
      await click('a', 'move-down');

      expect(titles()).toEqual(['Album b', 'Album a', 'Album c']);
      expect(numbers()).toEqual(['1.', '2.', '3.']);
      expect(text('p[role="status"]')).toBe('Moved "Album a" to position 2 of 3.');
      expect(text('.saving')).toBe('Saving order…');
      expect(reorder).not.toHaveBeenCalled(); // still waiting for more clicks

      await wait(SAVE_DELAY + 10);
      expect(reorder).toHaveBeenCalledTimes(1);
      expect(reorder).toHaveBeenCalledWith(LIST_ID, ['b', 'a', 'c']);
    });

    it('a burst of clicks is saved once, with the final order', async () => {
      getList.mockResolvedValue(list({ items: [item('a'), item('b'), item('c'), item('d')] }));
      const { titles, button, settle } = await open();
      // Three clicks in a row, before the delay is over.
      button('a', 'move-down').click();
      button('a', 'move-down').click();
      button('a', 'move-down').click();
      await settle();
      expect(titles()).toEqual(['Album b', 'Album c', 'Album d', 'Album a']);

      await wait(SAVE_DELAY + 10);
      expect(reorder).toHaveBeenCalledTimes(1);
      expect(reorder).toHaveBeenCalledWith(LIST_ID, ['b', 'c', 'd', 'a']);
    });

    it('moving down and back up within the delay saves nothing (the server has that order)', async () => {
      const { click } = await open();
      // Rendered in between: before that, Move up on album a is still disabled (it was first).
      await click('a', 'move-down');
      await click('a', 'move-up');
      await wait(SAVE_DELAY + 10);
      expect(reorder).not.toHaveBeenCalled();
    });

    it('Move up works too', async () => {
      const { titles, click } = await open();
      await click('c', 'move-up');
      expect(titles()).toEqual(['Album a', 'Album c', 'Album b']);
      await wait(SAVE_DELAY + 10);
      expect(reorder).toHaveBeenCalledWith(LIST_ID, ['a', 'c', 'b']);
    });

    it('keeps keyboard focus on the moved album’s button (or the other one at the end)', async () => {
      const { click, button } = await open();
      await click('b', 'move-up');
      expect(document.activeElement).toBe(button('b', 'move-down')); // Move up is now disabled: first
      await click('b', 'move-down');
      expect(document.activeElement).toBe(button('b', 'move-down'));
    });

    it('a drop is saved at once, without waiting for the delay', async () => {
      TestBed.overrideProvider(LIST_ORDER_SAVE_DELAY_MS, { useValue: 60_000 });
      const { titles, drop } = await open();
      await drop(0, 2);
      expect(titles()).toEqual(['Album b', 'Album c', 'Album a']);
      expect(reorder).toHaveBeenCalledTimes(1);
      expect(reorder).toHaveBeenCalledWith(LIST_ID, ['b', 'c', 'a']);
    });

    it('a drop in the same place saves nothing', async () => {
      const { drop } = await open();
      await drop(1, 1);
      expect(reorder).not.toHaveBeenCalled();
    });

    it('saves one order at a time, in order', async () => {
      const first = deferred<void>();
      reorder.mockReturnValueOnce(first.promise);
      const { drop, settle } = await open();
      await drop(0, 1); // b a c: sent, waiting for the server
      await drop(0, 2); // a c b: waits for the first to finish
      expect(reorder).toHaveBeenCalledTimes(1);

      first.resolve();
      await settle();
      expect(reorder).toHaveBeenCalledTimes(2);
      expect(reorder.mock.calls.map(([, order]) => order)).toEqual([
        ['b', 'a', 'c'],
        ['a', 'c', 'b'],
      ]);
    });

    it('when saving fails, the confirmed order comes back with an error', async () => {
      reorder.mockRejectedValue(new ListsError("Can't reach the server. Check your connection."));
      const { titles, drop, text, el } = await open();
      await drop(0, 2);

      expect(titles()).toEqual(['Album a', 'Album b', 'Album c']);
      expect(text('.error-box .error')).toBe("Couldn't save the new order. Can't reach the server. Check your connection.");
      expect(el.querySelector('.error-box button')).toBeNull(); // no Reload for a network error
      expect(text('.saving')).toBe('');
    });

    it('when the list changed in another tab, offers "Reload", which loads it again', async () => {
      reorder.mockRejectedValue(new ListsError('This list was changed somewhere else.', 'changed'));
      const { drop, el, settle } = await open();
      await drop(0, 2);

      const reload = el.querySelector<HTMLButtonElement>('.error-box button')!;
      expect(reload.textContent!.trim()).toBe('Reload');
      reload.click();
      await settle();
      expect(getList).toHaveBeenCalledTimes(2);
      expect(el.querySelector('.error-box')).toBeNull();
    });

    it('a move made just before leaving the page is still saved', async () => {
      TestBed.overrideProvider(LIST_ORDER_SAVE_DELAY_MS, { useValue: 60_000 });
      const { click, fixture } = await open();
      await click('a', 'move-down');
      expect(reorder).not.toHaveBeenCalled();

      fixture.destroy();
      await wait(0);
      expect(reorder).toHaveBeenCalledWith(LIST_ID, ['b', 'a', 'c']);
    });
  });

  describe('removing', () => {
    it('removes the album, renumbers the rest and moves focus to the next Remove button', async () => {
      const { titles, numbers, click, button, text } = await open();
      await click('a', 'remove');

      expect(removeAlbum).toHaveBeenCalledWith(LIST_ID, 'a');
      expect(titles()).toEqual(['Album b', 'Album c']);
      expect(numbers()).toEqual(['1.', '2.']);
      expect(text('.list-header .meta')).toContain('2 albums');
      expect(text('p[role="status"]')).toBe('Removed "Album a" from the list.');
      expect(document.activeElement).toBe(button('b', 'remove'));
    });

    it('focuses the heading when the last album is removed', async () => {
      getList.mockResolvedValue(list({ items: [item('a')] }));
      const { click, el } = await open();
      await click('a', 'remove');
      expect(document.activeElement).toBe(el.querySelector('#items-heading'));
    });

    it('shows an error and keeps the album when removing fails', async () => {
      removeAlbum.mockRejectedValue(new ListsError('You can only change your own lists. Try logging in again.'));
      const { titles, click, el } = await open();
      await click('b', 'remove');
      expect(titles()).toEqual(['Album a', 'Album b', 'Album c']);
      expect(el.querySelector('.items-window p.error')!.textContent).toBe(
        `Couldn't remove "Album b". You can only change your own lists. Try logging in again.`,
      );
    });

    it('waits while a new order is not saved yet (that order still contains the album)', async () => {
      const { click, button, settle } = await open();
      await click('a', 'move-down');
      expect(button('c', 'remove').disabled).toBe(true);

      await wait(SAVE_DELAY + 10);
      await settle();
      expect(button('c', 'remove').disabled).toBe(false);
    });

    it('a later reorder no longer contains the removed album', async () => {
      const { click, drop } = await open();
      await click('a', 'remove');
      await drop(1, 0);
      expect(reorder).toHaveBeenCalledWith(LIST_ID, ['c', 'b']);
    });
  });

  describe('notes', () => {
    it('adds a note: the form opens with focus, saving shows the note', async () => {
      const { click, el, type, submit, text, row } = await open();
      await click('a', 'edit-note');
      const textarea = row('a').querySelector('textarea')!;
      expect(document.activeElement).toBe(textarea);
      expect(text('li[data-mbid="a"] .note-form label')).toBe('Note on Album a');

      await type('li[data-mbid="a"] textarea', '  Start here  ');
      expect(text('li[data-mbid="a"] .note-form .hint')).toBe('14 / 500');
      await submit('li[data-mbid="a"] .note-form');

      expect(updateNote).toHaveBeenCalledWith(LIST_ID, 'a', '  Start here  ');
      expect(text('li[data-mbid="a"] .note')).toBe('Start here');
      expect(el.querySelector('.note-form')).toBeNull();
      expect(document.activeElement).toBe(row('a').querySelector('.edit-note'));
    });

    it('editing starts from the saved note; Cancel keeps it', async () => {
      const { click, el, type, text } = await open();
      await click('b', 'edit-note');
      expect(el.querySelector<HTMLTextAreaElement>('li[data-mbid="b"] textarea')!.value).toBe('The best one');
      await type('li[data-mbid="b"] textarea', 'Changed my mind');
      el.querySelector<HTMLButtonElement>('li[data-mbid="b"] .note-form button[type="button"]')!.click();
      await new Promise((r) => setTimeout(r, 0));
      expect(updateNote).not.toHaveBeenCalled();
      expect(text('li[data-mbid="b"] .note')).toBe('The best one');
    });

    it('shows the error in the form when saving fails', async () => {
      updateNote.mockRejectedValue(new ListsError('Notes can be at most 500 characters.'));
      const { click, submit, text } = await open();
      await click('a', 'edit-note');
      await submit('li[data-mbid="a"] .note-form');
      expect(text('li[data-mbid="a"] .note-form [role="alert"]')).toBe('Notes can be at most 500 characters.');
    });
  });

  describe('deleting the list', () => {
    it('asks first, with focus on Cancel; Cancel deletes nothing and returns focus', async () => {
      const { el, text, settle } = await open();
      el.querySelector<HTMLButtonElement>('.delete-list')!.click();
      await settle();
      expect(text('.confirm-text')).toBe("Delete this list? This can't be undone.");
      expect(document.activeElement).toBe(el.querySelector('.cancel-delete'));

      el.querySelector<HTMLButtonElement>('.cancel-delete')!.click();
      await settle();
      expect(deleteList).not.toHaveBeenCalled();
      expect(el.querySelector('.confirm-text')).toBeNull();
      expect(document.activeElement).toBe(el.querySelector('.delete-list'));
    });

    it('"Yes, delete" deletes the list and opens my profile on the Lists tab', async () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const { el, settle } = await open();
      el.querySelector<HTMLButtonElement>('.delete-list')!.click();
      await settle();
      el.querySelector<HTMLButtonElement>('.confirm-delete')!.click();
      await settle();

      expect(deleteList).toHaveBeenCalledWith(LIST_ID);
      expect(navigate).toHaveBeenCalledWith(['/user', 'andrej'], { queryParams: { tab: 'lists' } });
    });

    it('shows the error and stays on the page when deleting fails', async () => {
      deleteList.mockRejectedValue(new ListsError("Can't reach the server. Check your connection."));
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
      const { el, settle, text } = await open();
      el.querySelector<HTMLButtonElement>('.delete-list')!.click();
      await settle();
      el.querySelector<HTMLButtonElement>('.confirm-delete')!.click();
      await settle();

      expect(text('.list-header [role="alert"]')).toBe("Can't reach the server. Check your connection.");
      expect(navigate).not.toHaveBeenCalled();
    });

    it('can’t be started while a new order is still being saved', async () => {
      const { el, click } = await open();
      await click('a', 'move-down');
      expect(el.querySelector<HTMLButtonElement>('.delete-list')!.disabled).toBe(true);
    });
  });

  describe('title and description', () => {
    it('the owner edits them; the page and the tab title update', async () => {
      const { el, type, submit, text, settle } = await open();
      el.querySelector<HTMLButtonElement>('.edit-info')!.click();
      await settle();
      expect(document.activeElement).toBe(el.querySelector('#list-title-input'));
      expect(el.querySelector<HTMLInputElement>('#list-title-input')!.value).toBe('Best of 1997');

      await type('#list-title-input', 'Best of the 90s');
      await type('.info-form textarea', '');
      await submit('.info-form');

      expect(updateList).toHaveBeenCalledWith(LIST_ID, { title: 'Best of the 90s', description: '' });
      expect(text('h1')).toBe('Best of the 90s');
      expect(el.querySelector('.description')).toBeNull();
      expect(TestBed.inject(Title).getTitle()).toBe('Best of the 90s · Crate');
      expect(document.activeElement).toBe(el.querySelector('.edit-info'));
    });

    it('Save is disabled without a title', async () => {
      const { el, type, settle } = await open();
      el.querySelector<HTMLButtonElement>('.edit-info')!.click();
      await settle();
      await type('#list-title-input', '   ');
      expect(el.querySelector<HTMLButtonElement>('.info-form button[type="submit"]')!.disabled).toBe(true);
    });

    it('shows the error and stays in the form when saving fails', async () => {
      updateList.mockRejectedValue(new ListsError("This list doesn't exist any more, or it isn't yours."));
      const { el, submit, text, settle } = await open();
      el.querySelector<HTMLButtonElement>('.edit-info')!.click();
      await settle();
      await submit('.info-form');
      expect(text('.info-form [role="alert"]')).toBe("This list doesn't exist any more, or it isn't yours.");
      expect(el.querySelector('.info-form')).not.toBeNull();
    });
  });
});
