import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Win95Window } from '../../shared/window/window';

/** Shown for any URL that matches no route ('**'). */
@Component({
  imports: [RouterLink, Win95Window],
  selector: 'app-not-found',
  styleUrl: './not-found.scss',
  templateUrl: './not-found.html',
})
export class NotFound {}
