import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NotFound } from './not-found';

describe('NotFound', () => {
  it('is an error dialog window with a heading and a link home', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(NotFound);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    const dialog = el.querySelector('app-window.dialog')!;
    expect(dialog.querySelector('.win95-titlebar__title')!.textContent).toBe('ERROR_404.SYS');
    expect(dialog.querySelector('h1')!.textContent).toBe('Page not found');
    expect(dialog.querySelector('a')!.getAttribute('href')).toBe('/');
  });
});
