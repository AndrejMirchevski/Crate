import { Component } from '@angular/core';

/**
 * The vaporwave decorations behind the app: striped sun, moving grid floor, CRT scanlines.
 * Purely decorative (aria-hidden, no pointer events). To remove them, delete
 * <app-vapor-background /> from app.html. The page gradient itself is in _base.scss/_theme.scss.
 * The grid stops moving when the OS asks for reduced motion (_base.scss).
 */
@Component({
  selector: 'app-vapor-background',
  styleUrl: './vapor-background.scss',
  templateUrl: './vapor-background.html',
  host: { 'aria-hidden': 'true' },
})
export class VaporBackground {}
