import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.guard';
import { Home } from './pages/home/home';
import { Album } from './pages/album/album';
import { Artist } from './pages/artist/artist';
import { User } from './pages/user/user';
import { Charts } from './pages/charts/charts';
import { NewReleases } from './pages/new-releases/new-releases';
import { ForYou } from './pages/for-you/for-you';
import { Login } from './pages/login/login';
import { Signup } from './pages/signup/signup';
import { NotFound } from './pages/not-found/not-found';

export const routes: Routes = [
  { path: '', component: Home, title: 'Crate' },
  { path: 'album/:mbid', component: Album, title: 'Album · Crate' },
  { path: 'artist/:mbid', component: Artist, title: 'Artist · Crate' },
  { path: 'user/:username', component: User, title: 'User · Crate' },
  // Lazy-loaded: the list page is the only one that uses the CDK's drag and drop, so that code
  // goes into its own chunk, downloaded when a list is first opened (keeps the initial bundle
  // under its budget).
  {
    path: 'list/:id',
    loadComponent: () => import('./pages/list/list').then((m) => m.ListPage),
    title: 'List · Crate',
  },
  { path: 'charts', component: Charts, title: 'Charts · Crate' },
  { path: 'new', component: NewReleases, title: 'New releases · Crate' },
  // Logged-in users only; others are sent to /login?returnUrl=/for-you.
  { path: 'for-you', component: ForYou, canActivate: [authGuard], title: 'For you · Crate' },
  // Logged-out users only; logged-in users are sent to the home page.
  { path: 'login', component: Login, canActivate: [guestGuard], title: 'Log in · Crate' },
  { path: 'signup', component: Signup, canActivate: [guestGuard], title: 'Sign up · Crate' },
  // Must stay last: '**' matches any URL the routes above didn't.
  { path: '**', component: NotFound, title: 'Page not found · Crate' },
];
