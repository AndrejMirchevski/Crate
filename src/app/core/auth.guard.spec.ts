import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { authGuard, guestGuard, safeReturnUrl } from './auth.guard';
import { AuthService } from './auth.service';

describe('authGuard', () => {
  const isLoggedIn = signal(false);
  let ready: Promise<void>;
  let resolveReady: () => void;

  beforeEach(() => {
    isLoggedIn.set(false);
    ready = new Promise((resolve) => (resolveReady = resolve));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: { isLoggedIn, get ready() { return ready; } } }],
    });
  });

  /** Runs the guard as the router would for a visit to `url`. */
  const runGuard = (url: string) =>
    TestBed.runInInjectionContext(() =>
      authGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
    ) as Promise<boolean | UrlTree>;

  it('lets a logged-in user through', async () => {
    isLoggedIn.set(true);
    resolveReady();
    expect(await runGuard('/for-you')).toBe(true);
  });

  it('sends a logged-out user to /login, remembering where they wanted to go', async () => {
    resolveReady();
    const result = await runGuard('/for-you');
    const router = TestBed.inject(Router);
    expect(result).toBeInstanceOf(UrlTree);
    expect(router.serializeUrl(result as UrlTree)).toBe('/login?returnUrl=%2Ffor-you');
  });

  it('waits until the saved session has been checked (page refresh)', async () => {
    let settled = false;
    const result = runGuard('/for-you').then((r) => ((settled = true), r));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false); // still waiting: doesn't decide too early

    isLoggedIn.set(true); // the saved session turned out to be a logged-in user
    resolveReady();
    expect(await result).toBe(true);
  });
});

describe('guestGuard', () => {
  const isLoggedIn = signal(false);
  let ready: Promise<void>;
  let resolveReady: () => void;

  beforeEach(() => {
    isLoggedIn.set(false);
    ready = new Promise((resolve) => (resolveReady = resolve));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: { isLoggedIn, get ready() { return ready; } } }],
    });
  });

  const runGuard = () =>
    TestBed.runInInjectionContext(() =>
      guestGuard({} as ActivatedRouteSnapshot, { url: '/login' } as RouterStateSnapshot),
    ) as Promise<boolean | UrlTree>;

  it('lets a logged-out user see /login and /signup', async () => {
    resolveReady();
    expect(await runGuard()).toBe(true);
  });

  it('sends a logged-in user to the home page', async () => {
    isLoggedIn.set(true);
    resolveReady();
    const result = await runGuard();
    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/');
  });

  it('waits until the saved session has been checked (page refresh on /login)', async () => {
    let settled = false;
    const result = runGuard().then((r) => ((settled = true), r));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);

    isLoggedIn.set(true);
    resolveReady();
    expect(TestBed.inject(Router).serializeUrl((await result) as UrlTree)).toBe('/');
  });
});

describe('safeReturnUrl', () => {
  it('keeps paths inside the app', () => {
    expect(safeReturnUrl('/for-you')).toBe('/for-you');
    expect(safeReturnUrl('/album/abc?x=1')).toBe('/album/abc?x=1');
  });

  it('replaces anything else with "/"', () => {
    expect(safeReturnUrl(undefined)).toBe('/');
    expect(safeReturnUrl('')).toBe('/');
    expect(safeReturnUrl('https://evil.example')).toBe('/');
    expect(safeReturnUrl('//evil.example')).toBe('/');
    expect(safeReturnUrl('/\\evil.example')).toBe('/');
  });
});
