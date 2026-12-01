import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/**
 * Only lets logged-in users in. Others go to /login?returnUrl=<where they wanted to go>.
 * Usage in the routes: { path: 'for-you', canActivate: [authGuard], ... }
 */
export const authGuard: CanActivateFn = async (_route, state) => {
  // inject() only works before the first await.
  const auth = inject(AuthService);
  const router = inject(Router);

  // After a page refresh, the saved session is checked asynchronously. Wait for it,
  // or a logged-in user would be sent to /login for a moment.
  await auth.ready;

  return auth.isLoggedIn() ? true : router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/**
 * The opposite: only for logged-out users (/login, /signup). Logged-in users go to the home page.
 * Usage in the routes: { path: 'login', canActivate: [guestGuard], ... }
 */
export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  await auth.ready;

  return auth.isLoggedIn() ? router.createUrlTree(['/']) : true;
};

/**
 * Where to go after logging in. Only paths inside this app ("/for-you"); anything else
 * (missing, "https://evil.example", "//evil.example") becomes "/". This stops a link like
 * /login?returnUrl=https://evil.example from sending users to another site after logging in.
 */
export function safeReturnUrl(url: string | null | undefined): string {
  if (!url || !url.startsWith('/') || url.startsWith('//') || url.startsWith('/\\')) {
    return '/';
  }
  return url;
}
