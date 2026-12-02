import { Component, inject, input, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Win95Window } from '../../shared/window/window';
import { safeReturnUrl } from '../../core/auth.guard';
import { AuthService } from '../../core/auth.service';

@Component({
  imports: [ReactiveFormsModule, RouterLink, Win95Window],
  selector: 'app-login',
  styleUrl: './login.scss',
  templateUrl: './login.html',
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** ?returnUrl=... set by the route guard (query params are bound to inputs too). */
  readonly returnUrl = input<string>();

  protected readonly form = new FormGroup({
    email: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email] }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  /** Set after the first submit, so field errors show even for fields the user never touched. */
  protected readonly submitted = signal(false);
  protected readonly submitting = signal(false);
  /** Error from Supabase (wrong password etc.), shown above the button. */
  protected readonly error = signal<string | null>(null);

  protected showError(field: keyof typeof this.form.controls): boolean {
    const control = this.form.controls[field];
    return control.invalid && (control.touched || this.submitted());
  }

  protected async onSubmit(): Promise<void> {
    this.submitted.set(true);
    this.error.set(null);
    if (this.form.invalid || this.submitting()) {
      return;
    }
    this.submitting.set(true);
    const { email, password } = this.form.getRawValue();
    const result = await this.auth.signIn(email, password);
    this.submitting.set(false);

    if (result.ok) {
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()));
    } else {
      this.error.set(result.error);
    }
  }
}
