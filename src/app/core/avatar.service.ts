import { Injectable } from '@angular/core';
import { environment } from '../../environments/environment';

/** The Storage bucket with the profile pictures (010_profile_personalization.sql). */
export const AVATAR_BUCKET = 'avatars';

/**
 * The only place that knows profile picture URLs (like CoverArtService for album covers).
 *
 * The bucket is public, so a picture is a plain URL the browser loads with <img src>: no request
 * through supabase-js, no login needed. This only builds the string (the same one supabase-js's
 * getPublicUrl builds), so it needs no Supabase client: components can show avatars without one.
 *
 * Cache-busting: every new picture gets a new path (<user id>/<time>.webp, see
 * ProfilesService.updateMyProfile), so its URL is new too. A browser or CDN that cached the old
 * picture never serves it for the new one, and each URL can be cached for as long as it likes.
 */
@Injectable({ providedIn: 'root' })
export class AvatarService {
  private readonly baseUrl = `${environment.supabaseUrl}/storage/v1/object/public/${AVATAR_BUCKET}`;

  /** The picture's URL, or null when there is no picture (the avatar is then generated). */
  url(path: string | null | undefined): string | null {
    if (!path) return null;
    // Each part encoded on its own: the "/" between folder and file must stay a "/".
    return `${this.baseUrl}/${path.split('/').map(encodeURIComponent).join('/')}`;
  }
}
