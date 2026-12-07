import { TestBed } from '@angular/core/testing';
import { Component, computed, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { AuthService, AuthUser, Profile } from './core/auth.service';

/** Stands in for the real pages: the shell only needs somewhere to navigate to. */
@Component({ template: '' })
class Page {}

describe('App', () => {
  const user = signal<AuthUser | null>(null);
  const profile = signal<Profile | null>(null);
  const loading = signal(false);
  const signOut = vi.fn();

  beforeEach(async () => {
    user.set(null);
    profile.set(null);
    loading.set(false);
    signOut.mockReset().mockResolvedValue({ ok: true });
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([
          { path: '', component: Page },
          { path: 'search', component: Page },
          { path: 'charts', component: Page },
          { path: 'for-you', component: Page },
        ]),
        // Fake AuthService: the real one would create a Supabase client.
        {
          provide: AuthService,
          useValue: { user, profile, loading, isLoggedIn: computed(() => user() !== null), signOut },
        },
      ],
    }).compileComponents();
  });

  const render = async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };
  /** Navigates, then lets the app render. */
  const goTo = async (url: string) => {
    await TestBed.inject(Router).navigateByUrl(url);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const accountText = (el: HTMLElement) => el.querySelector('.account')!.textContent!.replace(/\s+/g, ' ').trim();

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should render the nav', async () => {
    const el = await render();
    expect(el.querySelector('nav')?.textContent).toContain('Crate');
  });

  it('shows "Log in" when logged out', async () => {
    const el = await render();
    expect(accountText(el)).toBe('Log in');
    expect(el.querySelector('.account a')!.getAttribute('href')).toBe('/login');
  });

  it('shows nothing while the saved session is being checked', async () => {
    loading.set(true);
    const el = await render();
    expect(accountText(el)).toBe('');
  });

  it('shows the username (linking to the profile) and "Log out" when logged in', async () => {
    user.set({ id: 'u1', email: 'a@b.c' });
    profile.set({ id: 'u1', username: 'andrej', created_at: '', bio: null, avatar_path: null });
    const el = await render();
    const link = el.querySelector('.account a')!;
    expect(link.querySelector('.account__name')!.textContent!.trim()).toBe('andrej');
    expect(link.getAttribute('href')).toBe('/user/andrej');
    expect(el.querySelector('.account button')!.textContent!.trim()).toBe('Log out');
    expect(accountText(el)).not.toContain('Log in');
  });

  describe('header search', () => {
    const search = async (el: HTMLElement, text: string) => {
      const input = el.querySelector<HTMLInputElement>('form[role="search"] input')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    it('is a labelled search form', async () => {
      const el = await render();
      const input = el.querySelector<HTMLInputElement>('form[role="search"] input')!;
      expect(el.querySelector(`label[for="${input.id}"]`)!.textContent).toBe('Search albums, artists or users');
    });

    it('puts the text in the URL (/search?q=...), where the search page reads it', async () => {
      const el = await render();
      await search(el, 'kid a');
      expect(TestBed.inject(Router).url).toBe('/search?q=kid%20a');
      await search(el, '');
      expect(TestBed.inject(Router).url).toBe('/search'); // empty: no ?q at all
    });

    it('from the home page it goes to /search (the home page has no search of its own)', async () => {
      const el = await render();
      await goTo('/');
      await search(el, 'kid a');
      expect(TestBed.inject(Router).url).toBe('/search?q=kid%20a');
    });


    it('from another page it navigates normally (Back returns there); on /search it replaces the URL', async () => {
      const el = await render();
      await goTo('/charts');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

      await search(el, 'd');
      expect(navigate.mock.calls[0][1]).toMatchObject({ queryParams: { q: 'd' }, replaceUrl: false });
      await search(el, 'di');
      expect(navigate.mock.calls[1][1]).toMatchObject({ queryParams: { q: 'di' }, replaceUrl: true });
    });

    it('on the search page, typing keeps the open tab (?type=users)', async () => {
      const el = await render();
      await goTo('/search?type=users');
      await search(el, 'andr');
      expect(TestBed.inject(Router).url).toBe('/search?type=users&q=andr');
    });

    it('from another page, its query params are not carried to the search page', async () => {
      const el = await render();
      await goTo('/charts?period=2010s');
      await search(el, 'andr');
      expect(TestBed.inject(Router).url).toBe('/search?q=andr');
    });

    it('shows the search from the URL (after Back or a refresh), only on the search page', async () => {
      const el = await render();
      const input = el.querySelector<HTMLInputElement>('form[role="search"] input')!;
      await goTo('/search?q=loveless');
      expect(input.value).toBe('loveless');
      await goTo('/charts');
      expect(input.value).toBe('');
    });
  });

  it('marks the current page’s link (aria-current="page")', async () => {
    const el = await render();
    await goTo('/charts');
    const charts = [...el.querySelectorAll('nav a')].find((a) => a.textContent!.trim() === 'Charts')!;
    expect(charts.getAttribute('aria-current')).toBe('page');
    expect(charts.classList.contains('is-active')).toBe(true);
  });

  it('links to the new releases page', async () => {
    const el = await render();
    const link = [...el.querySelectorAll('nav a')].find((a) => a.textContent!.trim() === 'New releases')!;
    expect(link.getAttribute('href')).toBe('/new');
  });

  it('has no taskbar or clock (removed from the design)', async () => {
    const el = await render();
    expect(el.querySelector('.taskbar, footer, time')).toBeNull();
  });

  it('has the decorative background, hidden from screen readers', async () => {
    const el = await render();
    expect(el.querySelector('app-vapor-background')!.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('.crt-scanlines')).toBeTruthy();
  });

  it('logs out and goes to the home page', async () => {
    user.set({ id: 'u1', email: 'a@b.c' });
    profile.set({ id: 'u1', username: 'andrej', created_at: '', bio: null, avatar_path: null });
    const el = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    (el.querySelector('.account button') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/'));
    expect(signOut).toHaveBeenCalled();
  });
});
