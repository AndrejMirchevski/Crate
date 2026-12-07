import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './core/auth.service';
import { Avatar } from './shared/avatar/avatar';
import { VaporBackground } from './shared/vapor-background/vapor-background';

@Component({
  imports: [RouterOutlet, RouterLink, RouterLinkActive, VaporBackground, Avatar],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /**
   * The search text from the URL (/search?q=...), so the box shows the current search after
   * back/refresh. Only on the search page: elsewhere the box is empty.
   */
  protected readonly searchText = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => (this.onSearchPage() ? (this.router.parseUrl(this.router.url).queryParams['q'] ?? '') : '')),
    ),
    { initialValue: '' },
  );

  /**
   * The search box in the header. Each change goes into the URL (/search?q=...); the search page
   * reads it from there and searches (with its debounce, minimum length and switchMap).
   * While already on the search page the URL is replaced, so typing doesn't fill the history;
   * coming from another page it's a normal navigation, so Back returns to that page.
   * On the search page the other query params are kept ('merge'), so typing on the Users tab
   * (/search?type=users) stays on that tab. From another page they aren't: its params (e.g. the
   * charts' ?period=) mean nothing to the search, and it starts on Albums.
   */
  protected onSearch(value: string): void {
    const onSearch = this.onSearchPage();
    void this.router.navigate(['/search'], {
      queryParams: { q: value || null },
      queryParamsHandling: onSearch ? 'merge' : '',
      replaceUrl: onSearch,
    });
  }

  /** Whether the current URL is /search (with any query params). */
  private onSearchPage(): boolean {
    const segments = this.router.parseUrl(this.router.url).root.children['primary']?.segments ?? [];
    return segments.length === 1 && segments[0].path === 'search';
  }

  protected async logOut(): Promise<void> {
    const result = await this.auth.signOut();
    if (result.ok) {
      // Leave pages that need an account (e.g. /for-you).
      await this.router.navigateByUrl('/');
    } else {
      console.error('Log out failed:', result.error);
    }
  }
}
