import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, from, map, of, switchMap, tap } from 'rxjs';
import { Profile } from '../../../core/auth.service';
import {
  ACCEPTED_AVATAR_TYPES,
  AVATAR_SIZE,
  AvatarError,
  AvatarImage,
  AvatarImageService,
  MAX_AVATAR_FILE_BYTES,
  formatMegabytes,
} from '../../../core/avatar-image';
import { AvatarChange, MAX_BIO_LENGTH, ProfileError, ProfilesService, normalizeBio } from '../../../core/profiles.service';
import { Avatar } from '../../../shared/avatar/avatar';

type PickResult = { ok: true; image: AvatarImage } | { ok: false; message: string };

const messageOf = (error: unknown): string =>
  error instanceof AvatarError || error instanceof ProfileError ? error.message : 'Something went wrong. Please try again.';

/**
 * "Edit profile" on my own profile: picture and bio, saved together with one Save.
 *
 * A picked file is checked, cropped and shrunk at once (AvatarImageService), and shown as a
 * preview; nothing is uploaded until Save. Cancel throws the changes away.
 */
@Component({
  imports: [Avatar],
  selector: 'app-profile-editor',
  styleUrl: './profile-editor.scss',
  templateUrl: './profile-editor.html',
})
export class ProfileEditor {
  private readonly profiles = inject(ProfilesService);
  private readonly images = inject(AvatarImageService);

  readonly profile = input.required<Profile>();
  /** The saved profile, after a successful Save. */
  readonly saved = output<Profile>();
  readonly cancelled = output<void>();

  protected readonly maxBioLength = MAX_BIO_LENGTH;
  protected readonly accept = ACCEPTED_AVATAR_TYPES.join(',');
  protected readonly maxFileSize = formatMegabytes(MAX_AVATAR_FILE_BYTES);
  protected readonly avatarSize = AVATAR_SIZE;

  /** The bio as typed. A linkedSignal: starts from the saved bio. */
  protected readonly bio = linkedSignal(() => this.profile().bio ?? '');
  /** What Save will do with the picture. */
  protected readonly avatar = signal<AvatarChange>({ kind: 'keep' });
  /** A temporary URL (blob:...) of the new picture, for the preview. */
  protected readonly previewUrl = signal<string | null>(null);

  protected readonly processing = signal(false);
  protected readonly saving = signal(false);
  protected readonly pickError = signal<string | null>(null);
  protected readonly saveError = signal<string | null>(null);

  /** Is there a picture that "Remove picture" would remove? */
  protected readonly hasPicture = computed(() => {
    const change = this.avatar();
    return change.kind === 'new' || (change.kind === 'keep' && this.profile().avatar_path !== null);
  });

  /** Anything to save? */
  protected readonly changed = computed(
    () => this.avatar().kind !== 'keep' || normalizeBio(this.bio()) !== (this.profile().bio ?? null),
  );

  /** Read out by screen readers (role="status"); also visible. */
  protected readonly pictureStatus = computed(() => {
    if (this.processing()) return 'Preparing picture…';
    switch (this.avatar().kind) {
      case 'new':
        return 'New picture ready. Save to keep it.';
      case 'remove':
        return 'Picture will be removed when you save.';
      default:
        return '';
    }
  });

  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');
  private readonly chooseButton = viewChild.required<ElementRef<HTMLButtonElement>>('chooseButton');

  /** Picked files. switchMap: if a second file is picked while the first is still being prepared, the first one's result is ignored. */
  private readonly picks = new Subject<File>();

  constructor() {
    this.picks
      .pipe(
        tap(() => {
          this.processing.set(true);
          this.pickError.set(null);
        }),
        switchMap((file) =>
          from(this.images.prepare(file)).pipe(
            map((image): PickResult => ({ ok: true, image })),
            catchError((error) => of<PickResult>({ ok: false, message: messageOf(error) })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((result) => {
        this.processing.set(false);
        if (result.ok) {
          this.setPreview(URL.createObjectURL(result.image.blob));
          this.avatar.set({ kind: 'new', image: result.image });
        } else {
          this.pickError.set(result.message);
        }
      });

    // The preview URL keeps the picture in memory until it is revoked.
    inject(DestroyRef).onDestroy(() => this.setPreview(null));

    // Focus the first control when the form opens.
    afterNextRender(() => this.chooseButton().nativeElement.focus());
  }

  protected choose(): void {
    this.fileInput().nativeElement.click();
  }

  protected onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // Cleared, so picking the same file again (e.g. after an error) still counts as a change.
    input.value = '';
    if (file) this.picks.next(file);
  }

  /** Removes the saved picture, or throws away a new one that hasn't been saved. */
  protected removePicture(): void {
    this.setPreview(null);
    this.pickError.set(null);
    this.avatar.set(this.profile().avatar_path ? { kind: 'remove' } : { kind: 'keep' });
    this.chooseButton().nativeElement.focus(); // the Remove button disappears
  }

  protected onBioInput(event: Event): void {
    this.bio.set((event.target as HTMLTextAreaElement).value);
  }

  protected async save(): Promise<void> {
    if (!this.changed() || this.saving() || this.processing()) return;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const profile = await this.profiles.updateMyProfile({ bio: this.bio(), avatar: this.avatar() });
      this.saved.emit(profile);
    } catch (error) {
      this.saveError.set(messageOf(error));
    } finally {
      this.saving.set(false);
    }
  }

  protected cancel(): void {
    this.cancelled.emit();
  }

  private setPreview(url: string | null): void {
    const old = this.previewUrl();
    if (old) URL.revokeObjectURL(old);
    this.previewUrl.set(url);
  }
}
