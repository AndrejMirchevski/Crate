import { Routes } from '@angular/router';
import { Home } from './pages/home/home';
import { Album } from './pages/album/album';
import { Artist } from './pages/artist/artist';
import { User } from './pages/user/user';
import { Charts } from './pages/charts/charts';
import { ForYou } from './pages/for-you/for-you';
import { NotFound } from './pages/not-found/not-found';

export const routes: Routes = [
  { path: '', component: Home, title: 'Crate' },
  { path: 'album/:mbid', component: Album, title: 'Album · Crate' },
  { path: 'artist/:mbid', component: Artist, title: 'Artist · Crate' },
  { path: 'user/:username', component: User, title: 'User · Crate' },
  { path: 'charts', component: Charts, title: 'Charts · Crate' },
  { path: 'for-you', component: ForYou, title: 'For you · Crate' },
  // Must stay last: '**' matches any URL the routes above didn't.
  { path: '**', component: NotFound, title: 'Page not found · Crate' },
];
