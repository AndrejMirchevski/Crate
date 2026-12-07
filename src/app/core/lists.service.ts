import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { isMbid } from './musicbrainz.utils';
import { ratingsErrorMessage } from './ratings.service';
import { SupabaseService } from './supabase.service';

/** Limits, the same as the database checks in 008_lists.sql. */
export const MAX_LIST_TITLE_LENGTH = 100;
export const MAX_LIST_DESCRIPTION_LENGTH = 1000;
export const MAX_NOTE_LENGTH = 500;

/** An album as a list stores it: the id and a snapshot (see 008_lists.sql). */
export interface ListAlbum {
  releaseGroupMbid: string;
  title: string;
  artist: string;
  year: number | null;
}

/** One album in a list. */
export interface ListItem extends ListAlbum {
  /** Only its order matters (numbers can have gaps); the page shows 1, 2, 3... */
  position: number;
  note: string | null;
}

/** A whole list, for the list page. */
export interface ListDetails {
  id: string;
  userId: string;
  /** The owner's username. null only if the profile is missing. */
  username: string | null;
  /** The owner's picture (path in Storage), from the same profile join. */
  avatarPath: string | null;
  title: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  /** In list order. */
  items: ListItem[];
}

/** A list in an overview (the profile's Lists tab). */
export interface ListSummary {
  id: string;
  title: string;
  description: string | null;
  createdAt: string;
  itemCount: number;
  /** The first album, for the list's cover. null for an empty list. */
  firstAlbum: { releaseGroupMbid: string; title: string } | null;
}

/** One of my lists, for "Add to list" on an album page. */
export interface MyList {
  id: string;
  title: string;
  /** Whether the album on the page is already in it. */
  containsAlbum: boolean;
}

/**
 * An error with a message that can be shown to the user as it is.
 * `kind` is 'changed' when a new order was refused because the list changed elsewhere
 * (another tab), so the page can offer a reload.
 */
export class ListsError extends Error {
  override readonly name = 'ListsError';
  constructor(
    message: string,
    readonly kind: 'changed' | 'other' = 'other',
  ) {
    super(message);
  }
}

/** Turns a Supabase error into a message for the user. */
export function listsErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  switch (error?.code) {
    case '42501': // RLS or grants said no
      return 'You can only change your own lists. Try logging in again.';
    case '23514': // a check constraint (a length)
      return "That isn't valid. Check the lengths and try again.";
    case 'P0002': // reorder_list_items: no list we may change
      return "This list doesn't exist any more, or it isn't yours.";
    case 'CR409': // reorder_list_items: the albums aren't the ones the list has now
      return 'This list was changed somewhere else (another tab?). Reload the page to see the latest version.';
    default:
      // Network, expired session and "something went wrong" are the same as for ratings.
      return ratingsErrorMessage(error);
  }
}

/** Trimmed text, or null when nothing is left (the database stores "no text" as null). */
function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Throws a ListsError unless title and description fit the database's checks. */
function checkListFields(title: string, description: string | null): void {
  if (title === '') throw new ListsError('Give the list a title.');
  if (title.length > MAX_LIST_TITLE_LENGTH) {
    throw new ListsError(`Titles can be at most ${MAX_LIST_TITLE_LENGTH} characters.`);
  }
  if (description !== null && description.length > MAX_LIST_DESCRIPTION_LENGTH) {
    throw new ListsError(`Descriptions can be at most ${MAX_LIST_DESCRIPTION_LENGTH} characters.`);
  }
}

// ---- Rows as the database sends them -------------------------------------------------------------

interface ItemRow {
  release_group_mbid: string;
  position: number;
  note: string | null;
  album_title: string;
  album_artist: string;
  album_year: number | null;
}

interface ListRow {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  profiles: { username: string; avatar_path: string | null } | null;
  list_items: ItemRow[] | null;
}

interface SummaryRow {
  id: string;
  title: string;
  description: string | null;
  created_at: string;
  list_items: { release_group_mbid: string; album_title: string; position: number }[] | null;
}

/** The list, its owner's username and picture (user_id -> profiles) and its items (list_items -> lists). */
const LIST_COLUMNS =
  'id, user_id, title, description, created_at, updated_at, profiles(username, avatar_path), ' +
  'list_items(release_group_mbid, position, note, album_title, album_artist, album_year)';

/** Enough of each item to count them and pick the first one's cover. */
const SUMMARY_COLUMNS = 'id, title, description, created_at, list_items(release_group_mbid, album_title, position)';

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

function toItem(row: ItemRow): ListItem {
  return {
    releaseGroupMbid: row.release_group_mbid,
    title: row.album_title,
    artist: row.album_artist,
    year: row.album_year,
    position: row.position,
    note: row.note,
  };
}

function toSummary(row: SummaryRow): ListSummary {
  const items = [...(row.list_items ?? [])].sort(byPosition);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    createdAt: row.created_at,
    itemCount: items.length,
    firstAlbum: items[0] ? { releaseGroupMbid: items[0].release_group_mbid, title: items[0].album_title } : null,
  };
}

/**
 * User lists in Supabase (008_lists.sql). The only place that knows the lists and list_items
 * tables; components use these methods. Nothing here calls MusicBrainz: lists store a snapshot
 * of each album. Methods throw a ListsError whose message can be shown to the user.
 */
@Injectable({ providedIn: 'root' })
export class ListsService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  /** A list with its owner and items in order, or null if there is none with this id. */
  async getList(id: string): Promise<ListDetails | null> {
    // List ids are UUIDs, like MusicBrainz ids. Anything else can't exist (and Postgres would
    // answer with an "invalid uuid" error instead of "nothing found").
    if (!isMbid(id)) return null;
    const { data, error } = await this.supabase.from('lists').select(LIST_COLUMNS).eq('id', id).maybeSingle();
    if (error) throw new ListsError(listsErrorMessage(error));
    if (!data) return null;
    const row = data as unknown as ListRow;
    return {
      id: row.id,
      userId: row.user_id,
      username: row.profiles?.username ?? null,
      avatarPath: row.profiles?.avatar_path ?? null,
      title: row.title,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      // Sorted here rather than in the query: one less thing to get wrong in the request.
      items: [...(row.list_items ?? [])].sort(byPosition).map(toItem),
    };
  }

  /** All lists by one user, newest first. */
  async getUserLists(userId: string): Promise<ListSummary[]> {
    const { data, error } = await this.supabase
      .from('lists')
      .select(SUMMARY_COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new ListsError(listsErrorMessage(error));
    return (data as unknown as SummaryRow[]).map(toSummary);
  }

  /**
   * My lists, newest first, each saying whether this album is in it (empty when logged out).
   * One query: the filter on `list_items.release_group_mbid` only filters the EMBEDDED items,
   * not the lists, so every list comes back, with this album as its only item or with none.
   */
  async getMyListsForAlbum(releaseGroupMbid: string): Promise<MyList[]> {
    const userId = this.auth.user()?.id;
    if (!userId) return [];
    const { data, error } = await this.supabase
      .from('lists')
      .select('id, title, list_items(release_group_mbid)')
      .eq('user_id', userId)
      .eq('list_items.release_group_mbid', releaseGroupMbid)
      .order('created_at', { ascending: false });
    if (error) throw new ListsError(listsErrorMessage(error));
    return (data as unknown as { id: string; title: string; list_items: unknown[] | null }[]).map((row) => ({
      id: row.id,
      title: row.title,
      containsAlbum: (row.list_items ?? []).length > 0,
    }));
  }

  /** Creates an empty list for the logged-in user. */
  async createList(input: { title: string; description: string }): Promise<ListSummary> {
    const userId = this.requireUser();
    const title = input.title.trim();
    const description = optionalText(input.description);
    checkListFields(title, description);
    const { data, error } = await this.supabase
      .from('lists')
      .insert({ user_id: userId, title, description })
      .select('id, title, description, created_at')
      .single();
    if (error) throw new ListsError(listsErrorMessage(error));
    return toSummary({ ...(data as Omit<SummaryRow, 'list_items'>), list_items: [] });
  }

  /** Changes a list's title and description. Returns what was saved. */
  async updateList(
    id: string,
    input: { title: string; description: string },
  ): Promise<{ title: string; description: string | null; updatedAt: string }> {
    this.requireUser();
    const title = input.title.trim();
    const description = optionalText(input.description);
    checkListFields(title, description);
    const { data, error } = await this.supabase
      .from('lists')
      .update({ title, description })
      .eq('id', id)
      .select('title, description, updated_at')
      .maybeSingle();
    if (error) throw new ListsError(listsErrorMessage(error));
    // RLS hides rows we may not update: no error, just nothing updated.
    if (!data) throw new ListsError("This list doesn't exist any more, or it isn't yours.");
    const row = data as { title: string; description: string | null; updated_at: string };
    return { title: row.title, description: row.description, updatedAt: row.updated_at };
  }

  /**
   * Deletes a whole list. Its items go with it (on delete cascade in 008_lists.sql), so this is
   * one request.
   */
  async deleteList(id: string): Promise<void> {
    this.requireUser();
    const { data, error } = await this.supabase.from('lists').delete().eq('id', id).select('id').maybeSingle();
    if (error) throw new ListsError(listsErrorMessage(error));
    // RLS hides lists we may not delete: no error, just nothing deleted.
    if (!data) throw new ListsError("This list doesn't exist any more, or it isn't yours.");
  }

  /**
   * Adds an album to the end of a list (the database picks the position, see the trigger in
   * 008_lists.sql). Returns 'already-there' if the list has it already: not an error, the album
   * is in the list either way.
   */
  async addAlbum(listId: string, album: ListAlbum): Promise<'added' | 'already-there'> {
    this.requireUser();
    const { error } = await this.supabase.from('list_items').insert({
      list_id: listId,
      release_group_mbid: album.releaseGroupMbid,
      album_title: album.title,
      album_artist: album.artist,
      album_year: album.year,
    });
    // 23505 = the primary key (list, album): it's in the list already (e.g. added in another tab).
    if (error?.code === '23505') return 'already-there';
    if (error) throw new ListsError(listsErrorMessage(error));
    return 'added';
  }

  /** Removes an album from a list (nothing happens if it isn't there). */
  async removeAlbum(listId: string, releaseGroupMbid: string): Promise<void> {
    this.requireUser();
    const { error } = await this.supabase
      .from('list_items')
      .delete()
      .eq('list_id', listId)
      .eq('release_group_mbid', releaseGroupMbid);
    if (error) throw new ListsError(listsErrorMessage(error));
  }

  /** Changes (or, with an empty text, removes) an album's note. Returns the saved note. */
  async updateNote(listId: string, releaseGroupMbid: string, text: string): Promise<string | null> {
    this.requireUser();
    const note = optionalText(text);
    if (note !== null && note.length > MAX_NOTE_LENGTH) {
      throw new ListsError(`Notes can be at most ${MAX_NOTE_LENGTH} characters.`);
    }
    const { data, error } = await this.supabase
      .from('list_items')
      .update({ note })
      .eq('list_id', listId)
      .eq('release_group_mbid', releaseGroupMbid)
      .select('note')
      .maybeSingle();
    if (error) throw new ListsError(listsErrorMessage(error));
    if (!data) throw new ListsError('This album is no longer in the list. Reload the page.');
    return (data as { note: string | null }).note;
  }

  /**
   * Saves the new order of ALL albums in a list, in one call to the database function
   * reorder_list_items (one transaction: all or nothing, see 008_lists.sql).
   * Throws a ListsError of kind 'changed' if the list no longer has exactly these albums.
   */
  async reorder(listId: string, orderedMbids: readonly string[]): Promise<void> {
    this.requireUser();
    const { error } = await this.supabase.rpc('reorder_list_items', {
      target_list: listId,
      ordered_mbids: orderedMbids,
    });
    if (error) throw new ListsError(listsErrorMessage(error), error.code === 'CR409' ? 'changed' : 'other');
  }

  private requireUser(): string {
    const userId = this.auth.user()?.id;
    if (!userId) throw new ListsError('Log in to make lists.');
    return userId;
  }
}
