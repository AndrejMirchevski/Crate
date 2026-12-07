import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { AvatarService } from '../../core/avatar.service';
import { hashText } from '../cover/cover';

export type AvatarSize = 'small' | 'medium' | 'large';

export type AvatarPreset = 'sunset' | 'grid' | 'neon';
const PRESETS: readonly AvatarPreset[] = ['sunset', 'grid', 'neon'];

/** The same user always gets the same generated picture: a hash of the username picks it. */
export function avatarPreset(username: string): AvatarPreset {
  return PRESETS[hashText(username) % PRESETS.length];
}

/** The letter on a generated avatar: the username's first character, in capitals. */
export function avatarInitial(username: string): string {
  return (username.trim()[0] ?? '?').toUpperCase();
}

/** Every generated avatar needs its own gradient ids (ids are global in an HTML page). */
let nextId = 0;

/**
 * A user's profile picture: the uploaded image, or, when there is none or it fails to load, a
 * generated vaporwave square with the username's first letter (like <app-cover> for albums).
 * Never a broken image.
 *
 *   <app-avatar [path]="profile.avatar_path" [username]="profile.username" size="large" />
 *
 * `path` is the file's path in Storage (as the database stores it); AvatarService turns it into
 * a URL, so no component builds Storage URLs itself.
 *
 * Decorative by default (alt="", aria-hidden), because it always sits next to the username:
 * a screen reader would otherwise say the name twice ("andrej's picture, andrej"). Give a
 * `label` where the picture stands on its own (the edit form's preview).
 */
@Component({
  selector: 'app-avatar',
  styleUrl: './avatar.scss',
  templateUrl: './avatar.html',
  host: { class: 'avatar', '[attr.data-size]': 'size()' },
})
export class Avatar {
  private readonly avatars = inject(AvatarService);

  /** The picture's path in Storage, or null when the user has none. */
  readonly path = input<string | null | undefined>(null);
  /** For the generated picture (and nothing else: it's never shown as text). */
  readonly username = input.required<string>();
  readonly size = input<AvatarSize>('medium');
  /** A URL to show instead of `path`: the edit form's preview of a picture not yet uploaded. */
  readonly src = input<string | null>(null);
  /** Text for screen readers when the picture isn't next to the username. Empty = decorative. */
  readonly label = input('');

  protected readonly url = computed(() => this.src() ?? this.avatars.url(this.path()));
  /** The image failed to load (e.g. deleted). Starts again as false whenever the URL changes. */
  protected readonly failed = linkedSignal({ source: this.url, computation: () => false });
  protected readonly showImage = computed(() => this.url() !== null && !this.failed());

  protected readonly preset = computed(() => avatarPreset(this.username()));
  protected readonly initial = computed(() => avatarInitial(this.username()));
  protected readonly id = `avatar-${nextId++}`;
}
