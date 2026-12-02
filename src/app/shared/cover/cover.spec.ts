import { TestBed } from '@angular/core/testing';
import { Cover, coverCaption, coverPreset } from './cover';

const SVG_NS = 'http://www.w3.org/2000/svg';

describe('Cover', () => {
  const render = async (src: string | null, albumTitle = 'OK Computer') => {
    const fixture = TestBed.createComponent(Cover);
    fixture.componentRef.setInput('src', src);
    fixture.componentRef.setInput('albumTitle', albumTitle);
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  };

  it('shows the real cover image (decorative: alt="")', async () => {
    const { el } = await render('https://coverartarchive.org/release-group/abc/front-250');
    const img = el.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://coverartarchive.org/release-group/abc/front-250');
    expect(img.getAttribute('alt')).toBe('');
    expect(el.querySelector('svg')).toBeNull();
  });

  it('switches to a generated cover with the title when the image fails to load', async () => {
    const { fixture, el } = await render('https://example.test/missing.jpg', 'Loveless');
    el.querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();

    expect(el.querySelector('img')).toBeNull();
    const svg = el.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('text')!.textContent).toBe('LOVELESS');
  });

  it('shows the generated cover straight away when there is no URL', async () => {
    const { el } = await render(null);
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('svg text')!.textContent).toBe('OK COMPUTER');
  });

  it('creates real SVG elements (inside @switch they must still be in the SVG namespace)', async () => {
    for (const title of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const { el } = await render(null, title);
      const shapes = el.querySelectorAll('svg *');
      expect(shapes.length).toBeGreaterThan(3);
      for (const shape of shapes) expect(shape.namespaceURI).toBe(SVG_NS);
    }
  });

  it('gives every generated cover its own gradient ids', async () => {
    const one = await render(null, 'Kid A');
    const two = await render(null, 'Kid A');
    const ids = (el: HTMLElement) => [...el.querySelectorAll('[id]')].map((e) => e.id);
    const first = ids(one.el);
    const second = ids(two.el);
    expect(first.length).toBeGreaterThan(0);
    expect(first.some((id) => second.includes(id))).toBe(false);
  });

  it('tries the image again when the URL changes (e.g. going to another album)', async () => {
    const { fixture, el } = await render('https://example.test/a.jpg');
    el.querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelector('img')).toBeNull();

    fixture.componentRef.setInput('src', 'https://example.test/b.jpg');
    await fixture.whenStable();
    expect(el.querySelector('img')!.getAttribute('src')).toBe('https://example.test/b.jpg');
  });

  it('never puts a tooltip on the element (no title attribute)', async () => {
    const { el } = await render(null, 'Some Album');
    expect(el.hasAttribute('title')).toBe(false);
  });
});

describe('coverPreset / coverCaption', () => {
  it('always picks the same preset for the same title', () => {
    expect(coverPreset('OK Computer')).toBe(coverPreset('OK Computer'));
    const presets = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(coverPreset));
    expect(presets.size).toBeGreaterThan(1); // different titles get different pictures
  });

  it('writes the title in capitals, shortened to 18 characters', () => {
    expect(coverCaption('In Rainbows')).toBe('IN RAINBOWS');
    expect(coverCaption('The Rise and Fall of Ziggy Stardust')).toBe('THE RISE AND FALL…');
    expect(coverCaption('The Rise and Fall of Ziggy Stardust')).toHaveLength(18);
  });
});
