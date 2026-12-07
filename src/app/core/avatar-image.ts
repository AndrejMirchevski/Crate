import { Injectable } from '@angular/core';

/** Width and height of every uploaded picture, in pixels. */
export const AVATAR_SIZE = 256;
/** The largest file the user may pick (before it is shrunk to AVATAR_SIZE). */
export const MAX_AVATAR_FILE_BYTES = 5 * 1024 * 1024;
/** What the file picker accepts. Other formats (GIF, HEIC, SVG...) are refused with a message. */
export const ACCEPTED_AVATAR_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

/** A picture ready to upload: always AVATAR_SIZE x AVATAR_SIZE, made by the canvas below. */
export interface AvatarImage {
  blob: Blob;
  contentType: 'image/webp' | 'image/jpeg';
  /** For the file name in Storage. */
  extension: 'webp' | 'jpg';
}

/** An error whose message can be shown to the user as it is. */
export class AvatarError extends Error {
  override readonly name = 'AvatarError';
}

/** 5242880 -> "5 MB", 7549747 -> "7.2 MB". */
export function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

/**
 * Checks the picked file BEFORE reading it: a message for the user, or null when it's fine.
 * The type comes from the browser (mostly from the file's extension), so it can be wrong; that's
 * caught later, when the image can't be decoded. Either way, what gets uploaded is never the
 * user's file itself but a new image drawn by our canvas.
 */
export function checkAvatarFile(file: { type: string; size: number }): string | null {
  if (!ACCEPTED_AVATAR_TYPES.includes(file.type)) {
    return 'Choose a JPEG, PNG or WebP image.';
  }
  if (file.size === 0) {
    return 'That file is empty.';
  }
  if (file.size > MAX_AVATAR_FILE_BYTES) {
    return `That image is ${formatMegabytes(file.size)}. The limit is ${formatMegabytes(MAX_AVATAR_FILE_BYTES)}.`;
  }
  return null;
}

/**
 * The largest centred square inside a width x height image: where it starts (x, y) and its side.
 * A 1200x800 photo -> { x: 200, y: 0, size: 800 }: 200 px cut off left and right.
 */
export function centerSquare(width: number, height: number): { x: number; y: number; size: number } {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

/** canvas.toBlob as a Promise. */
function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * The canvas as WebP, or as JPEG where the browser can't make WebP.
 * A browser that can't encode a type doesn't fail: it silently returns a PNG instead (that's what
 * the HTML spec says it must do). So the blob's type is checked, not just whether there is a blob.
 */
export async function encodeAvatar(canvas: HTMLCanvasElement): Promise<AvatarImage> {
  const webp = await toBlob(canvas, 'image/webp', 0.85);
  if (webp?.type === 'image/webp') {
    return { blob: webp, contentType: 'image/webp', extension: 'webp' };
  }
  const jpeg = await toBlob(canvas, 'image/jpeg', 0.9);
  if (jpeg?.type === 'image/jpeg') {
    return { blob: jpeg, contentType: 'image/jpeg', extension: 'jpg' };
  }
  throw new AvatarError("Your browser couldn't prepare the picture. Try another browser.");
}

/**
 * Picked file -> a 256x256 square picture to upload, all in the browser:
 *   1. check type and size (checkAvatarFile),
 *   2. decode it (createImageBitmap; 'from-image' turns phone photos the right way up using
 *      their EXIF orientation),
 *   3. draw the centred square onto a 256x256 canvas (cropping and resizing in one step),
 *   4. encode as WebP, or JPEG (encodeAvatar).
 * Drawing a NEW image also drops everything else that was in the file, such as the EXIF data
 * with the camera and GPS location of a phone photo.
 * Throws an AvatarError with a message for the user.
 */
export async function prepareAvatar(file: File): Promise<AvatarImage> {
  const problem = checkAvatarFile(file);
  if (problem) throw new AvatarError(problem);

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new AvatarError("Couldn't read that image. It may be damaged, or not really a JPEG, PNG or WebP.");
  }

  try {
    const { x, y, size } = centerSquare(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext('2d');
    if (!context) throw new AvatarError("Your browser couldn't prepare the picture. Try another browser.");

    // A transparent PNG would turn black as JPEG: give it a white background first.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    // Smoother result when shrinking a big photo to 256 px.
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    // Source square (x, y, size, size) -> the whole canvas: crop and resize in one call.
    context.drawImage(bitmap, x, y, size, size, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    return await encodeAvatar(canvas);
  } finally {
    bitmap.close(); // frees the decoded image's memory now rather than at garbage collection
  }
}

/**
 * prepareAvatar as an injectable service, so the edit form can be tested with a fake one
 * (the test environment, jsdom, has no canvas and can't decode images).
 */
@Injectable({ providedIn: 'root' })
export class AvatarImageService {
  prepare(file: File): Promise<AvatarImage> {
    return prepareAvatar(file);
  }
}
