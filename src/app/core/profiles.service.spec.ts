import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService, AuthUser, Profile } from './auth.service';
import { AvatarImage } from './avatar-image';
import {
  MAX_BIO_LENGTH,
  ProfileError,
  ProfilesService,
  normalizeBio,
  profileErrorMessage,
  uploadErrorMessage,
} from './profiles.service';
import { SupabaseService } from './supabase.service';

const ME = 'u-me';

const savedProfile = (extra: Partial<Profile> = {}): Profile => ({
  id: ME,
  username: 'andrej',
  created_at: '2026-12-01T10:00:00Z',
  bio: null,
  avatar_path: null,
  ...extra,
});

const image = (extension: 'webp' | 'jpg' = 'webp'): AvatarImage => ({
  blob: new Blob(['picture'], { type: extension === 'webp' ? 'image/webp' : 'image/jpeg' }),
  contentType: extension === 'webp' ? 'image/webp' : 'image/jpeg',
  extension,
});

describe('ProfilesService', () => {
  let steps: [string, unknown[]][];
  let answer: { data: unknown; error: unknown };
  let builder: Record<string, unknown>;
  let from: ReturnType<typeof vi.fn>;
  let rpc: ReturnType<typeof vi.fn>;
  let storageFrom: ReturnType<typeof vi.fn>;
  let upload: ReturnType<typeof vi.fn>;
  let remove: ReturnType<typeof vi.fn>;
  let list: ReturnType<typeof vi.fn>;
  let user: ReturnType<typeof signal<AuthUser | null>>;
  let profileChanged: ReturnType<typeof vi.fn>;
  let service: ProfilesService;

  beforeEach(() => {
    steps = [];
    answer = { data: null, error: null };
    builder = {};
    for (const method of ['select', 'eq', 'maybeSingle', 'abortSignal', 'update']) {
      builder[method] = (...args: unknown[]) => (steps.push([method, args]), builder);
    }
    builder['then'] = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(answer).then(resolve, reject);
    from = vi.fn(() => builder);
    rpc = vi.fn(() => builder);

    // Storage: supabase.storage.from('avatars').upload / remove / list
    upload = vi.fn(async () => ({ data: {}, error: null }));
    remove = vi.fn(async () => ({ data: [], error: null }));
    list = vi.fn(async () => ({ data: [], error: null }));
    storageFrom = vi.fn(() => ({ upload, remove, list }));

    user = signal<AuthUser | null>({ id: ME, email: 'me@example.com' });
    profileChanged = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: { from, rpc, storage: { from: storageFrom } } } },
        { provide: AuthService, useValue: { user, profileChanged } },
      ],
    });
    service = TestBed.inject(ProfilesService);
  });

  it('finds a profile by username, with its bio and picture', async () => {
    const profile = savedProfile({ bio: 'Hi', avatar_path: `${ME}/1.webp` });
    answer = { data: profile, error: null };

    expect(await service.getByUsername('andrej')).toEqual(profile);
    expect(from).toHaveBeenCalledWith('profiles');
    expect(steps.find(([m]) => m === 'select')![1][0]).toBe('id, username, created_at, bio, avatar_path');
    expect(steps.find(([m]) => m === 'eq')![1]).toEqual(['username', 'andrej']);
  });

  it('is case-insensitive: usernames are stored in lowercase', async () => {
    await service.getByUsername('Andrej');
    expect(steps.find(([m]) => m === 'eq')![1]).toEqual(['username', 'andrej']);
  });

  it('is null for a username that does not exist', async () => {
    expect(await service.getByUsername('nobody')).toBeNull();
  });

  it('is null without asking the database when the name can never exist', async () => {
    for (const name of ['ab', 'has space', 'x'.repeat(21), '../etc', 'a%b', '']) {
      expect(await service.getByUsername(name)).toBeNull();
    }
    expect(from).not.toHaveBeenCalled();
  });

  it('throws a readable error when the lookup fails', async () => {
    answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
    await expect(service.getByUsername('andrej')).rejects.toThrow("Can't reach the server. Check your connection.");
  });

  describe('searchUsers', () => {
    it('is one call to search_profiles, and maps the rows (rating counts as numbers, pictures included)', async () => {
      answer = {
        data: [
          { username: 'andrej', created_at: '2026-12-01T10:00:00Z', rating_count: 12, avatar_path: 'u1/1.webp' },
          { username: 'sandra', created_at: '2026-12-02T10:00:00Z', rating_count: '3', avatar_path: null }, // bigint as text
        ],
        error: null,
      };

      expect(await service.searchUsers('andr')).toEqual([
        { username: 'andrej', createdAt: '2026-12-01T10:00:00Z', ratingCount: 12, avatarPath: 'u1/1.webp' },
        { username: 'sandra', createdAt: '2026-12-02T10:00:00Z', ratingCount: 3, avatarPath: null },
      ]);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith('search_profiles', { search: 'andr' });
      expect(from).not.toHaveBeenCalled(); // no extra query per user
    });

    it('lowercases and trims the query, and ignores a leading @', async () => {
      await service.searchUsers('  @AnDr ');
      expect(rpc).toHaveBeenCalledWith('search_profiles', { search: 'andr' });
    });

    it('sends _ as it is: the database function escapes it, so it only matches an underscore', async () => {
      await service.searchUsers('a_b');
      expect(rpc).toHaveBeenCalledWith('search_profiles', { search: 'a_b' });
    });

    it('answers [] without asking when the query has characters no username can contain', async () => {
      for (const query of ['a%', '%', 'has space', 'dj!', 'ä', '', '   ', '@']) {
        expect(await service.searchUsers(query)).toEqual([]);
      }
      expect(rpc).not.toHaveBeenCalled();
    });

    it('passes the abort signal on, so a newer search can cancel this request', async () => {
      const controller = new AbortController();
      await service.searchUsers('andr', controller.signal);
      expect(steps.find(([m]) => m === 'abortSignal')![1]).toEqual([controller.signal]);
    });

    it('is [] when nobody matches', async () => {
      answer = { data: [], error: null };
      expect(await service.searchUsers('zzz')).toEqual([]);
    });

    it('throws a readable error when the search fails', async () => {
      answer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
      await expect(service.searchUsers('andr')).rejects.toThrow("Can't reach the server. Check your connection.");
    });
  });

  describe('updateMyProfile', () => {
    const updateArgs = () => steps.find(([m]) => m === 'update')?.[1][0];

    beforeEach(() => {
      vi.spyOn(Date, 'now').mockReturnValue(1733580000000);
    });
    afterEach(() => vi.restoreAllMocks());

    it('saves only the bio when the picture is kept (one request, no Storage calls)', async () => {
      answer = { data: savedProfile({ bio: 'Shoegaze forever' }), error: null };

      const profile = await service.updateMyProfile({ bio: '  Shoegaze forever  ', avatar: { kind: 'keep' } });

      expect(from).toHaveBeenCalledTimes(1);
      expect(from).toHaveBeenCalledWith('profiles');
      expect(updateArgs()).toEqual({ bio: 'Shoegaze forever' }); // trimmed; avatar_path not sent
      expect(steps.find(([m]) => m === 'eq')![1]).toEqual(['id', ME]);
      expect(steps.find(([m]) => m === 'select')![1][0]).toBe('id, username, created_at, bio, avatar_path');
      expect(storageFrom).not.toHaveBeenCalled();
      expect(profile.bio).toBe('Shoegaze forever');
    });

    it('stores an empty bio as null', async () => {
      answer = { data: savedProfile(), error: null };
      await service.updateMyProfile({ bio: ' \n ', avatar: { kind: 'keep' } });
      expect(updateArgs()).toEqual({ bio: null });
    });

    it('uploads a new picture under a NEW name in my folder, then saves its path with the bio in one update', async () => {
      const path = `${ME}/1733580000000.webp`;
      answer = { data: savedProfile({ avatar_path: path }), error: null };
      const picture = image();

      await service.updateMyProfile({ bio: 'Hi', avatar: { kind: 'new', image: picture } });

      expect(storageFrom).toHaveBeenCalledWith('avatars');
      expect(upload).toHaveBeenCalledTimes(1);
      const [uploadPath, blob, options] = upload.mock.calls[0] as unknown as [string, Blob, Record<string, unknown>];
      expect(uploadPath).toBe(path); // the time is the version: a new URL for every picture
      expect(blob).toBe(picture.blob);
      expect(options).toMatchObject({ contentType: 'image/webp', upsert: false, cacheControl: '31536000' });
      expect(updateArgs()).toEqual({ bio: 'Hi', avatar_path: path });
    });

    it('uses the .jpg name for a JPEG (browsers that cannot make WebP)', async () => {
      answer = { data: savedProfile({ avatar_path: `${ME}/1733580000000.jpg` }), error: null };
      await service.updateMyProfile({ bio: '', avatar: { kind: 'new', image: image('jpg') } });
      expect(upload.mock.calls[0][0]).toBe(`${ME}/1733580000000.jpg`);
      expect(upload.mock.calls[0][2]).toMatchObject({ contentType: 'image/jpeg' });
    });

    it('uploads BEFORE updating the profile, so the profile never points to a missing file', async () => {
      const order: string[] = [];
      upload.mockImplementation(async () => (order.push('upload'), { data: {}, error: null }));
      from.mockImplementation((table: string) => (order.push(`from ${table}`), builder));
      answer = { data: savedProfile({ avatar_path: `${ME}/1733580000000.webp` }), error: null };

      await service.updateMyProfile({ bio: '', avatar: { kind: 'new', image: image() } });
      expect(order).toEqual(['upload', 'from profiles']);
    });

    it('after a new picture, deletes my OLDER pictures and keeps newer ones (another tab may be uploading)', async () => {
      answer = { data: savedProfile({ avatar_path: `${ME}/1733580000000.webp` }), error: null };
      list.mockResolvedValue({
        data: [{ name: '1700000000000.webp' }, { name: '1733580000000.webp' }, { name: '1733590000000.jpg' }, { name: '1600000000000.jpg' }],
        error: null,
      });

      await service.updateMyProfile({ bio: '', avatar: { kind: 'new', image: image() } });

      expect(list).toHaveBeenCalledWith(ME);
      expect(remove).toHaveBeenCalledWith([`${ME}/1700000000000.webp`, `${ME}/1600000000000.jpg`]);
    });

    it('"remove" sets avatar_path to null and deletes all my pictures', async () => {
      answer = { data: savedProfile({ avatar_path: null }), error: null };
      list.mockResolvedValue({ data: [{ name: '1700000000000.webp' }], error: null });

      await service.updateMyProfile({ bio: '', avatar: { kind: 'remove' } });

      expect(upload).not.toHaveBeenCalled();
      expect(updateArgs()).toEqual({ bio: null, avatar_path: null });
      expect(remove).toHaveBeenCalledWith([`${ME}/1700000000000.webp`]);
    });

    it('tells AuthService, so the nav shows the new picture at once', async () => {
      const saved = savedProfile({ avatar_path: `${ME}/1733580000000.webp` });
      answer = { data: saved, error: null };
      await service.updateMyProfile({ bio: '', avatar: { kind: 'new', image: image() } });
      expect(profileChanged).toHaveBeenCalledWith(saved);
    });

    it('a failed clean-up of old files does not fail the save', async () => {
      answer = { data: savedProfile({ avatar_path: `${ME}/1733580000000.webp` }), error: null };
      list.mockRejectedValue(new Error('network'));
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(service.updateMyProfile({ bio: '', avatar: { kind: 'new', image: image() } })).resolves.toBeTruthy();
      expect(consoleError).toHaveBeenCalled();
    });

    it('a failed upload: clear message, and the profile is not touched', async () => {
      upload.mockResolvedValue({ data: null, error: { message: 'TypeError: Failed to fetch' } });

      await expect(service.updateMyProfile({ bio: '', avatar: { kind: 'new', image: image() } })).rejects.toThrow(
        "Couldn't upload the picture: can't reach the server. Check your connection.",
      );
      expect(from).not.toHaveBeenCalled();
      expect(profileChanged).not.toHaveBeenCalled();
    });

    it('a failed profile update deletes the picture that was just uploaded (nothing points to it)', async () => {
      answer = { data: null, error: { code: '42501', message: 'permission denied' } };

      const saving = service.updateMyProfile({ bio: '', avatar: { kind: 'new', image: image() } });
      await expect(saving).rejects.toThrow('You can only edit your own profile. Try logging in again.');
      await expect(saving).rejects.toBeInstanceOf(ProfileError);
      expect(remove).toHaveBeenCalledWith([`${ME}/1733580000000.webp`]);
      expect(profileChanged).not.toHaveBeenCalled();
    });

    it('no row back (RLS hid it): an error, not a silent success', async () => {
      answer = { data: null, error: null };
      await expect(service.updateMyProfile({ bio: 'x', avatar: { kind: 'keep' } })).rejects.toThrow(
        'You can only edit your own profile. Try logging in again.',
      );
    });

    it('refuses a bio over the limit without asking the database', async () => {
      await expect(service.updateMyProfile({ bio: 'x'.repeat(MAX_BIO_LENGTH + 1), avatar: { kind: 'keep' } })).rejects.toThrow(
        `Bios can be at most ${MAX_BIO_LENGTH} characters.`,
      );
      expect(from).not.toHaveBeenCalled();
    });

    it('needs a logged-in user', async () => {
      user.set(null);
      await expect(service.updateMyProfile({ bio: '', avatar: { kind: 'keep' } })).rejects.toThrow('Log in to edit your profile.');
      expect(from).not.toHaveBeenCalled();
    });
  });
});

describe('normalizeBio', () => {
  it('trims, turns Windows line breaks into \\n, and makes empty null', () => {
    expect(normalizeBio('  Hello\r\nWorld  ')).toBe('Hello\nWorld');
    expect(normalizeBio('a\rb')).toBe('a\nb');
    expect(normalizeBio('   \n  ')).toBeNull();
    expect(normalizeBio('')).toBeNull();
  });

  it('keeps line breaks and blank lines inside the text', () => {
    expect(normalizeBio('one\n\ntwo')).toBe('one\n\ntwo');
  });
});

describe('uploadErrorMessage / profileErrorMessage', () => {
  it('explains failed uploads', () => {
    expect(uploadErrorMessage({ message: 'Failed to fetch' })).toContain("can't reach the server");
    expect(uploadErrorMessage({ message: 'Payload too large', statusCode: '413' })).toBe('The picture is too big to upload.');
    expect(uploadErrorMessage({ message: 'The object exceeded the maximum allowed size' })).toBe('The picture is too big to upload.');
    expect(uploadErrorMessage({ message: 'new row violates row-level security policy', statusCode: '403' })).toBe(
      'You can only upload your own picture. Try logging in again.',
    );
    expect(uploadErrorMessage({ message: 'Bucket not found', statusCode: '404' })).toBe("Couldn't upload the picture. Please try again.");
  });

  it('explains failed profile updates', () => {
    expect(profileErrorMessage({ code: '42501' })).toBe('You can only edit your own profile. Try logging in again.');
    expect(profileErrorMessage({ code: '23514' })).toContain(`${MAX_BIO_LENGTH} characters`);
    expect(profileErrorMessage({ message: 'Failed to fetch' })).toBe("Can't reach the server. Check your connection.");
  });
});
