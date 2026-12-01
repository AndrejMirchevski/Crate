import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { AuthService, AuthUser, Profile } from './core/auth.service';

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
        provideRouter([]),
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
    profile.set({ id: 'u1', username: 'andrej', created_at: '' });
    const el = await render();
    const link = el.querySelector('.account a')!;
    expect(link.textContent!.trim()).toBe('andrej');
    expect(link.getAttribute('href')).toBe('/user/andrej');
    expect(el.querySelector('.account button')!.textContent!.trim()).toBe('Log out');
    expect(accountText(el)).not.toContain('Log in');
  });

  it('logs out and goes to the home page', async () => {
    user.set({ id: 'u1', email: 'a@b.c' });
    profile.set({ id: 'u1', username: 'andrej', created_at: '' });
    const el = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    (el.querySelector('.account button') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/'));
    expect(signOut).toHaveBeenCalled();
  });
});
