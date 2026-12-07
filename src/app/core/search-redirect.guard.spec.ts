import { Location } from '@angular/common';
import { SpyLocation, provideLocationMocks } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { redirectOldSearchLinks } from './search-redirect.guard';

@Component({ template: 'page' })
class Page {}

describe('redirectOldSearchLinks', () => {
  let router: Router;
  let location: SpyLocation;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', pathMatch: 'full', component: Page, canMatch: [redirectOldSearchLinks] },
          { path: 'search', component: Page },
          { path: 'charts', component: Page },
        ]),
        provideLocationMocks(), // a fake browser history we can inspect
      ],
    });
    router = TestBed.inject(Router);
    location = TestBed.inject(Location) as SpyLocation;
  });

  it('sends an old /?q= link to /search, keeping the query params', async () => {
    await router.navigateByUrl('/?q=kid%20a&type=artists');
    expect(router.url).toBe('/search?q=kid%20a&type=artists');
  });

  it('also redirects ?type= on its own', async () => {
    await router.navigateByUrl('/?type=users');
    expect(router.url).toBe('/search?type=users');
  });

  it('leaves the plain home page (and other query params) alone', async () => {
    await router.navigateByUrl('/');
    expect(router.url).toBe('/');
    await router.navigateByUrl('/?utm_source=x');
    expect(router.url).toBe('/?utm_source=x');
  });

  // The next tests use the fake browser history. router.initialNavigation() is what the app does
  // at start-up: the first navigation (to the address bar's URL), and listening for Back/Forward.

  it('page load of an old link: its history entry is replaced, so Back does not bounce forward', async () => {
    location.setInitialPath('/?q=radiohead'); // the address bar when the app starts
    router.initialNavigation();
    await vi.waitFor(() => expect(router.url).toBe('/search?q=radiohead'));
    expect(location.urlChanges).toEqual(['replace: /search?q=radiohead']);
  });

  it('Back/Forward to an old link: replaced as well', async () => {
    router.initialNavigation();
    await router.navigateByUrl('/charts');
    location.simulateUrlPop('/?q=radiohead'); // the browser moved to an old entry in its history
    await vi.waitFor(() => expect(router.url).toBe('/search?q=radiohead'));
    expect(location.urlChanges.at(-1)).toBe('replace: /search?q=radiohead');
  });

  it('a click inside the app: /search is added to the history, and Back returns to the page before', async () => {
    router.initialNavigation();
    await router.navigateByUrl('/charts');
    await router.navigateByUrl('/?q=radiohead');
    expect(location.urlChanges.at(-1)).toBe('/search?q=radiohead'); // pushed, not "replace: ..."
    location.back();
    await vi.waitFor(() => expect(router.url).toBe('/charts'));
  });
});
