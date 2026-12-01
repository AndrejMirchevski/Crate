import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';

@Component({
  imports: [RouterOutlet, RouterLink],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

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
