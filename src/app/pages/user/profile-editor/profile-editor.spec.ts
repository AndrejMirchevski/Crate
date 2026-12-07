import { TestBed } from '@angular/core/testing';
import { Profile } from '../../../core/auth.service';
import { AvatarError, AvatarImage, AvatarImageService } from '../../../core/avatar-image';
import { ProfileError, ProfilesService } from '../../../core/profiles.service';
import { ProfileEditor } from './profile-editor';

const PROFILE: Profile = {
  id: 'u-me',
  username: 'andrej',
  created_at: '2026-12-01T10:00:00Z',
  bio: 'Hello',
  avatar_path: null,
};

const image = (name = 'a'): AvatarImage => ({
  blob: new Blob([name], { type: 'image/webp' }),
  contentType: 'image/webp',
  extension: 'webp',
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('ProfileEditor', () => {
  let prepare: ReturnType<typeof vi.fn>;
  let updateMyProfile: ReturnType<typeof vi.fn>;
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;
  const attached: HTMLElement[] = [];

  beforeEach(() => {
    prepare = vi.fn(async () => image());
    updateMyProfile = vi.fn(async (changes: { bio: string }) => ({ ...PROFILE, bio: changes.bio.trim() || null }));
    // jsdom has no blob: URLs.
    let n = 0;
    createObjectURL = vi.fn(() => `blob:preview-${++n}`);
    revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    TestBed.configureTestingModule({
      providers: [
        { provide: AvatarImageService, useValue: { prepare } },
        { provide: ProfilesService, useValue: { updateMyProfile } },
      ],
    });
  });

  afterEach(() => {
    attached.splice(0).forEach((el) => el.remove());
    vi.unstubAllGlobals();
  });

  const open = async (profile: Profile = PROFILE) => {
    const fixture = TestBed.createComponent(ProfileEditor);
    fixture.componentRef.setInput('profile', profile);
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el); // so focus can be checked
    attached.push(el);
    const saved: Profile[] = [];
    let cancelled = 0;
    fixture.componentInstance.saved.subscribe((p) => saved.push(p));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    await fixture.whenStable();

    const button = (text: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === text) ?? null;
    const textarea = () => el.querySelector<HTMLTextAreaElement>('textarea')!;
    const pick = async (file: File) => {
      const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      await settle();
      await fixture.whenStable();
    };
    const typeBio = async (text: string) => {
      textarea().value = text;
      textarea().dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const submit = async () => {
      el.querySelector('form')!.dispatchEvent(new Event('submit'));
      await settle();
      await fixture.whenStable();
    };
    return { fixture, el, saved, cancelledCount: () => cancelled, button, textarea, pick, typeBio, submit };
  };

  const photo = () => new File(['x'], 'me.jpg', { type: 'image/jpeg' });

  describe('the form', () => {
    it('is labelled, starts with my bio, and counts characters', async () => {
      const { el, textarea, typeBio } = await open();
      expect(el.querySelector('form')!.getAttribute('aria-labelledby')).toBe('profile-editor-heading');
      expect(el.querySelector(`label[for="${textarea().id}"]`)!.textContent!.trim()).toBe('Bio (optional)');
      expect(textarea().value).toBe('Hello');
      expect(textarea().getAttribute('maxlength')).toBe('300');
      // The counter is linked to the field, so screen readers read it with the field.
      const counter = el.querySelector(`#${textarea().getAttribute('aria-describedby')}`)!;
      expect(counter.textContent!.trim()).toBe('5 / 300');

      await typeBio('Hello there');
      expect(counter.textContent!.trim()).toBe('11 / 300');
    });

    it('groups the picture controls under the legend "Picture", with a hint about formats and size', async () => {
      const { el, button } = await open();
      expect(el.querySelector('fieldset legend')!.textContent!.trim()).toBe('Picture');
      const choose = button('Choose picture…')!;
      const hint = el.querySelector(`#${choose.getAttribute('aria-describedby')}`)!;
      expect(hint.textContent).toContain('JPEG, PNG or WebP, up to 5 MB');
      expect(hint.textContent).toContain('256×256');
    });

    it('accepts only JPEG, PNG and WebP in the file picker', async () => {
      const { el } = await open();
      expect(el.querySelector('input[type="file"]')!.getAttribute('accept')).toBe('image/jpeg,image/png,image/webp');
    });

    it('focuses the first control when it opens', async () => {
      const { button } = await open();
      expect(document.activeElement).toBe(button('Choose picture…'));
    });

    it('Save is disabled until something changed', async () => {
      const { button, typeBio } = await open();
      expect(button('Save')!.disabled).toBe(true);
      await typeBio('Hello  '); // only spaces added: the saved bio would be the same
      expect(button('Save')!.disabled).toBe(true);
      await typeBio('Hi');
      expect(button('Save')!.disabled).toBe(false);
    });

    it('Cancel closes without saving', async () => {
      const { button, cancelledCount } = await open();
      button('Cancel')!.click();
      expect(cancelledCount()).toBe(1);
      expect(updateMyProfile).not.toHaveBeenCalled();
    });
  });

  describe('picking a picture', () => {
    it('prepares it and shows a labelled preview; nothing is uploaded yet', async () => {
      const { el, pick } = await open();
      await pick(photo());

      expect(prepare).toHaveBeenCalledTimes(1);
      const img = el.querySelector('app-avatar img')!;
      expect(img.getAttribute('src')).toBe('blob:preview-1');
      expect(img.getAttribute('alt')).toBe('Preview of your new picture');
      expect(el.querySelector('[role="status"]')!.textContent!.trim()).toBe('New picture ready. Save to keep it.');
      expect(updateMyProfile).not.toHaveBeenCalled();
    });

    it('says "Preparing picture…" while it works', async () => {
      const preparing = deferred<AvatarImage>();
      prepare.mockReturnValue(preparing.promise);
      const { fixture, el, pick, button } = await open();
      await pick(photo());
      expect(el.querySelector('[role="status"]')!.textContent!.trim()).toBe('Preparing picture…');
      expect(button('Save')!.disabled).toBe(true);

      preparing.resolve(image());
      await settle();
      await fixture.whenStable();
      expect(el.querySelector('[role="status"]')!.textContent!.trim()).toBe('New picture ready. Save to keep it.');
    });

    it('shows a clear error (wrong type, too big, unreadable) and keeps the old picture', async () => {
      prepare.mockRejectedValue(new AvatarError('Choose a JPEG, PNG or WebP image.'));
      const { el, pick, button } = await open();
      await pick(new File(['x'], 'anim.gif', { type: 'image/gif' }));

      expect(el.querySelector('[role="alert"]')!.textContent!.trim()).toBe('Choose a JPEG, PNG or WebP image.');
      expect(el.querySelector('app-avatar img')).toBeNull(); // still the generated one
      expect(button('Save')!.disabled).toBe(true);
    });

    it('when a second file is picked before the first is ready, only the second counts (switchMap)', async () => {
      const first = deferred<AvatarImage>();
      const second = deferred<AvatarImage>();
      prepare.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const { fixture, pick, submit, typeBio } = await open();

      await pick(photo());
      await pick(photo());
      const secondImage = image('second');
      second.resolve(secondImage);
      first.resolve(image('first')); // finishes last, but is ignored
      await settle();
      await fixture.whenStable();

      await typeBio('Hello'); // unchanged bio
      await submit();
      expect(updateMyProfile).toHaveBeenCalledWith({ bio: 'Hello', avatar: { kind: 'new', image: secondImage } });
    });

    it('clears the file input, so picking the same file again still works', async () => {
      const { el, pick } = await open();
      await pick(photo());
      expect(el.querySelector<HTMLInputElement>('input[type="file"]')!.value).toBe('');
    });

    it('"Choose picture…" opens the hidden file input', async () => {
      const { el, button } = await open();
      const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
      const click = vi.spyOn(input, 'click').mockImplementation(() => undefined);
      button('Choose picture…')!.click();
      expect(click).toHaveBeenCalled();
      expect(input.hidden).toBe(true);
    });
  });

  describe('saving', () => {
    it('saves bio and new picture together, then reports the saved profile', async () => {
      const { pick, typeBio, submit, saved } = await open();
      await pick(photo());
      await typeBio('New bio');
      await submit();

      expect(updateMyProfile).toHaveBeenCalledTimes(1);
      expect(updateMyProfile).toHaveBeenCalledWith({ bio: 'New bio', avatar: { kind: 'new', image: image() } });
      expect(saved).toHaveLength(1);
    });

    it('shows "Saving…" and disables the buttons while saving', async () => {
      const saving = deferred<Profile>();
      updateMyProfile.mockReturnValue(saving.promise);
      const { fixture, button, typeBio, submit } = await open();
      await typeBio('Hi');
      await submit();

      expect(button('Saving…')!.disabled).toBe(true);
      expect(button('Cancel')!.disabled).toBe(true);
      saving.resolve(PROFILE);
      await settle();
      await fixture.whenStable();
    });

    it('a failed save shows the message and keeps the form open with my changes', async () => {
      updateMyProfile.mockRejectedValue(new ProfileError("Couldn't upload the picture. Please try again."));
      const { el, pick, submit, saved, textarea, typeBio } = await open();
      await pick(photo());
      await typeBio('Keep me');
      await submit();

      expect(el.querySelector('[role="alert"]')!.textContent!.trim()).toBe("Couldn't upload the picture. Please try again.");
      expect(saved).toHaveLength(0);
      expect(textarea().value).toBe('Keep me');
      expect(el.querySelector('app-avatar img')!.getAttribute('src')).toBe('blob:preview-1');
    });
  });

  describe('removing the picture', () => {
    const withPicture: Profile = { ...PROFILE, avatar_path: 'u-me/1.webp' };

    it('only shows "Remove picture" when there is one', async () => {
      expect((await open()).button('Remove picture')).toBeNull();
      expect((await open(withPicture)).button('Remove picture')).not.toBeNull();
    });

    it('removes the saved picture when saving, and moves focus to "Choose picture…"', async () => {
      const { fixture, el, button, submit } = await open(withPicture);
      button('Remove picture')!.click();
      await fixture.whenStable();

      expect(button('Remove picture')).toBeNull();
      expect(document.activeElement).toBe(button('Choose picture…'));
      expect(el.querySelector('app-avatar svg')!.getAttribute('aria-label')).toBe('No picture: one is generated from your username');
      expect(el.querySelector('[role="status"]')!.textContent!.trim()).toBe('Picture will be removed when you save.');

      await submit();
      expect(updateMyProfile).toHaveBeenCalledWith({ bio: 'Hello', avatar: { kind: 'remove' } });
    });

    it('a new picture that was never saved is just thrown away (and its preview URL freed)', async () => {
      const { pick, button, fixture } = await open(); // no saved picture
      await pick(photo());
      button('Remove picture')!.click();
      await fixture.whenStable();

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
      expect(button('Save')!.disabled).toBe(true); // back to "nothing changed"
    });
  });

  it('frees the preview URL when the form closes', async () => {
    const { fixture, pick } = await open();
    await pick(photo());
    fixture.destroy();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
  });
});
