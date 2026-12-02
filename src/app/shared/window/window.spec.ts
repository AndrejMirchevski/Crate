import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Win95Window } from './window';

@Component({
  imports: [Win95Window],
  template: `
    <app-window id="a" caption="ERROR_404.SYS"><p class="content">Inside</p></app-window>
    <app-window id="b" caption="WELCOME.TXT" controls="close">x</app-window>
    <app-window id="c" caption="NONE" controls="none" [flush]="true">y</app-window>
  `,
})
class Host {}

describe('Win95Window', () => {
  const render = async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };

  it('is a window with the caption in its title bar and the content in its body', async () => {
    const el = await render();
    const win = el.querySelector('#a')!;
    expect(win.classList.contains('win95-window')).toBe(true);
    expect(win.querySelector('.win95-titlebar__title')!.textContent).toBe('ERROR_404.SYS');
    expect(win.querySelector('.win95-window__body .content')!.textContent).toBe('Inside');
  });

  it('has decorative control boxes, hidden from screen readers', async () => {
    const el = await render();
    const controls = el.querySelector('#a .win95-titlebar__controls')!;
    expect(controls.getAttribute('aria-hidden')).toBe('true');
    expect(controls.querySelectorAll('.win95-control-box').length).toBe(3);
    expect(el.querySelectorAll('#b .win95-control-box').length).toBe(1); // close only
    expect(el.querySelector('#c .win95-titlebar__controls')).toBeNull(); // none
  });

  it('can leave out the body padding', async () => {
    const el = await render();
    expect(el.querySelector('#c .win95-window__body')).toBeNull();
  });

  it('never puts a tooltip on the window (the input is "caption", not "title")', async () => {
    const el = await render();
    expect(el.querySelector('#a')!.hasAttribute('title')).toBe(false);
  });
});
