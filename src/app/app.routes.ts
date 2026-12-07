import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.guard';
import { redirectOldSearchLinks } from './core/search-redirect.guard';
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
  // Old search links (/?q=..., /?type=...) are sent to /search before the home page is used.
  // The home page is loaded eagerly: it's where most visits start, and lazy-loading it would add a
  // request before the page appears, to save about 9 kB of the initial bundle (measured).
  { path: '', pathMatch: 'full', canMatch: [redirectOldSearchLinks], component: Home, title: 'Crate' },
  // Lazy-loaded (loadComponent), like the list page: its code is its own chunk (12 kB), downloaded
  // the first time someone searches, instead of being part of every first visit.
  {
    path: 'search',
    loadComponent: () => import('./pages/search/search').then((m) => m.SearchPage),
    title: 'Search · Crate',
  },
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
