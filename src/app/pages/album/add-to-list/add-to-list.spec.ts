import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AddToList } from './add-to-list';
import { AuthService, AuthUser } from '../../../core/auth.service';
import { ListsError, ListsService, MyList } from '../../../core/lists.service';
import { ReleaseGroupDetails } from '../../../core/musicbrainz.models';

const OK_COMPUTER: ReleaseGroupDetails = {
  id: 'rg-ok-computer',
  title: 'OK Computer',
  'first-release-date': '1997-05-21',
  'primary-type': 'Album',
  'artist-credit': [{ name: 'Radiohead', joinphrase: '', artist: { id: 'artist-1', name: 'Radiohead' } }],
  genres: [],
  releases: [],
};

describe('AddToList', () => {
  let getMyListsForAlbum: ReturnType<typeof vi.fn>;
  let addAlbum: ReturnType<typeof vi.fn>;
  let createList: ReturnType<typeof vi.fn>;
  const me = signal<AuthUser | null>(null);

  beforeEach(() => {
    me.set({ id: 'u-andrej', email: 'a@b.c' });
    getMyListsForAlbum = vi.fn(async (): Promise<MyList[]> => [
      { id: 'l1', title: 'Best of 1997', containsAlbum: false },
      { id: 'l2', title: 'Already has it', containsAlbum: true },
    ]);
    addAlbum = vi.fn(async () => 'added');
    createList = vi.fn(async (input: { title: string }) => ({
      id: 'l-new',
      title: input.title.trim(),
      description: null,
      createdAt: '2026-12-07T10:00:00Z',
      itemCount: 0,
      firstAlbum: null,
    }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ListsService, useValue: { getMyListsForAlbum, addAlbum, createList } },
        { provide: AuthService, useValue: { user: me, isLoggedIn: computed(() => me() !== null) } },
      ],
    });
  });

  const open = async () => {
    const fixture = TestBed.createComponent(AddToList);
    fixture.componentRef.setInput('mbid', 'rg-ok-computer');
    fixture.componentRef.setInput('album', OK_COMPUTER);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
    };
    await settle();
    const text = (selector: string) => el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const toggle = async () => {
      el.querySelector<HTMLButtonElement>('.toggle')!.click();
      await settle();
    };
    return { fixture, el, settle, text, toggle };
  };

  it('shows nothing when logged out', async () => {
    me.set(null);
    const { el } = await open();
    expect(el.querySelector('button')).toBeNull();
  });

  it('loads my lists only when the panel is opened (aria-expanded follows)', async () => {
    const { el, toggle } = await open();
    const button = el.querySelector<HTMLButtonElement>('.toggle')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(getMyListsForAlbum).not.toHaveBeenCalled();

    await toggle();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(getMyListsForAlbum).toHaveBeenCalledWith('rg-ok-computer');
    // Angular drops the whitespace between the link and what follows (the gap is CSS), so read each part.
    const rows = [...el.querySelectorAll('.my-lists li')];
    expect(rows.map((li) => li.querySelector('a')!.textContent!.trim())).toEqual(['Best of 1997', 'Already has it']);
    expect(rows[0].querySelector('button')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Add to Best of 1997');
    expect(rows[1].querySelector('button')).toBeNull();
    expect(rows[1].querySelector('.in-list')!.textContent!.trim()).toBe('✓ In this list');
  });

  it('adds the album with its snapshot and marks the list', async () => {
    const { el, toggle, settle, text } = await open();
    await toggle();
    el.querySelector<HTMLButtonElement>('.my-lists button')!.click();
    await settle();

    expect(addAlbum).toHaveBeenCalledWith('l1', {
      releaseGroupMbid: 'rg-ok-computer',
      title: 'OK Computer',
      artist: 'Radiohead',
      year: 1997,
    });
    expect(text('.status')).toBe('Added to “Best of 1997”.');
    expect(el.querySelectorAll('.in-list').length).toBe(2);
  });

  it('creates a new list and adds the album to it', async () => {
    const { el, toggle, settle, text } = await open();
    await toggle();
    const input = el.querySelector<HTMLInputElement>('#add-to-new-list')!;
    input.value = 'Rainy days';
    input.dispatchEvent(new Event('input'));
    await settle();
    el.querySelector('.new-list')!.dispatchEvent(new Event('submit'));
    await settle();

    expect(createList).toHaveBeenCalledWith({ title: 'Rainy days', description: '' });
    expect(addAlbum).toHaveBeenCalledWith('l-new', expect.objectContaining({ releaseGroupMbid: 'rg-ok-computer' }));
    expect(text('.status')).toBe('Created “Rainy days” and added this album.');
    expect(text('.my-lists li a')).toBe('Rainy days'); // first: newest first
    expect(text('.my-lists li .in-list')).toBe('✓ In this list');
    expect(input.value).toBe('');
  });

  it('when only adding fails, the new list is still shown, with an error', async () => {
    addAlbum.mockRejectedValue(new ListsError("Can't reach the server. Check your connection."));
    const { el, toggle, settle, text } = await open();
    await toggle();
    const input = el.querySelector<HTMLInputElement>('#add-to-new-list')!;
    input.value = 'Rainy days';
    input.dispatchEvent(new Event('input'));
    await settle();
    el.querySelector('.new-list')!.dispatchEvent(new Event('submit'));
    await settle();

    expect(text('.panel [role="alert"]')).toBe(
      "Created “Rainy days”, but couldn't add the album. Can't reach the server. Check your connection.",
    );
    expect(text('.my-lists li a')).toBe('Rainy days');
    expect(text('.my-lists li button')).toBe('Add to Rainy days');
  });
});
