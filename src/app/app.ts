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

  /** The search text from the URL (/?q=...), so the box shows the current search after back/refresh. */
  protected readonly searchText = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.router.parseUrl(this.router.url).queryParams['q'] ?? ''),
    ),
    { initialValue: '' },
  );

  /**
   * The search box in the header. Each change goes into the URL (/?q=...); the home page reads
   * it from there and searches (with its debounce, minimum length and switchMap).
   * While already on the home page the URL is replaced, so typing doesn't fill the history;
   * coming from another page it's a normal navigation, so Back returns to that page.
   * On the home page the other query params are kept ('merge'), so typing on the Users tab
   * (/?type=users) stays on that tab. From another page they aren't: its params (e.g. the
   * charts' ?period=) mean nothing on the home page, and the search starts on Albums.
   */
  protected onSearch(value: string): void {
    const onHome = this.router.parseUrl(this.router.url).root.children['primary'] === undefined;
    void this.router.navigate(['/'], {
      queryParams: { q: value || null },
      queryParamsHandling: onHome ? 'merge' : '',
      replaceUrl: onHome,
    });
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
