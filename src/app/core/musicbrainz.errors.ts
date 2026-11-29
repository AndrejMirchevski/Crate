import { HttpErrorResponse } from '@angular/common/http';

export type MusicBrainzErrorKind = 'busy' | 'offline' | 'not-found' | 'bad-request' | 'unknown';

const MESSAGES: Record<MusicBrainzErrorKind, string> = {
  busy: 'MusicBrainz is busy, try again in a moment.',
  offline: "You're offline. Check your connection.",
  'not-found': 'Not found on MusicBrainz.',
  'bad-request': 'MusicBrainz could not understand that request.',
  unknown: 'Something went wrong talking to MusicBrainz.',
};

/**
 * The only error type callers of MusicBrainzService ever see.
 * `message` is written for the user, so the UI can show it as is;
 * `kind` lets code react to the type; `cause` keeps the original error for debugging.
 */
export class MusicBrainzError extends Error {
  constructor(
    readonly kind: MusicBrainzErrorKind,
    cause?: unknown,
  ) {
    super(MESSAGES[kind], { cause });
    this.name = 'MusicBrainzError';
  }
}

/**
 * Status 0 means the browser got no usable response, and the browser is offline.
 * Retrying is pointless, so this is NOT a busy error.
 */
export function isOfflineError(error: unknown): error is HttpErrorResponse {
  return error instanceof HttpErrorResponse && error.status === 0 && !navigator.onLine;
}

/**
 * "MusicBrainz is overloaded or unreachable": worth trying again later.
 * - 503 is how MusicBrainz says "too many requests".
 * - Status 0 while the browser is online: no usable response. This also happens for a 503
 *   that lacks CORS headers (the browser hides it and reports a CORS error), so it is
 *   treated like a 503.
 */
export function isBusyError(error: unknown): error is HttpErrorResponse {
  return (
    error instanceof HttpErrorResponse &&
    (error.status === 503 || (error.status === 0 && navigator.onLine))
  );
}

/** Turns anything that can go wrong into a MusicBrainzError. */
export function toMusicBrainzError(error: unknown): MusicBrainzError {
  if (error instanceof MusicBrainzError) return error;
  if (isOfflineError(error)) return new MusicBrainzError('offline', error);
  if (isBusyError(error)) return new MusicBrainzError('busy', error);
  if (error instanceof HttpErrorResponse) {
    if (error.status === 404) return new MusicBrainzError('not-found', error);
    if (error.status === 400) return new MusicBrainzError('bad-request', error);
  }
  return new MusicBrainzError('unknown', error);
}
