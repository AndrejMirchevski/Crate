import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { Avatar, AvatarSize, avatarInitial, avatarPreset } from './avatar';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE = `${environment.supabaseUrl}/storage/v1/object/public/avatars`;

describe('Avatar', () => {
  const render = async (inputs: { path?: string | null; username?: string; size?: AvatarSize; src?: string | null; label?: string }) => {
    const fixture = TestBed.createComponent(Avatar);
    fixture.componentRef.setInput('username', inputs.username ?? 'andrej');
    for (const [name, value] of Object.entries(inputs)) {
      if (name !== 'username') fixture.componentRef.setInput(name, value);
    }
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  };

  it('shows the uploaded picture from Storage (decorative: alt="")', async () => {
    const { el } = await render({ path: 'u1/1733580000000.webp' });
    const img = el.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(`${STORAGE}/u1/1733580000000.webp`);
    expect(img.getAttribute('alt')).toBe('');
    expect(el.querySelector('svg')).toBeNull();
  });

  it('a new picture (new path) is a new URL: nothing cached can be shown for it', async () => {
    const { fixture, el } = await render({ path: 'u1/1.webp' });
    fixture.componentRef.setInput('path', 'u1/2.webp');
    await fixture.whenStable();
    expect(el.querySelector('img')!.getAttribute('src')).toBe(`${STORAGE}/u1/2.webp`);
  });

  it('without a picture: a generated avatar with the first letter, hidden from screen readers', async () => {
    const { el } = await render({ path: null, username: 'maria' });
    expect(el.querySelector('img')).toBeNull();
    const svg = el.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('text')!.textContent).toBe('M');
  });

  it('never a broken image: switches to the generated avatar when the picture fails to load', async () => {
    const { fixture, el } = await render({ path: 'u1/deleted.webp' });
    el.querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('svg text')!.textContent).toBe('A');
  });

  it('tries again when the path changes', async () => {
    const { fixture, el } = await render({ path: 'u1/1.webp' });
    el.querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    fixture.componentRef.setInput('path', 'u1/2.webp');
    await fixture.whenStable();
    expect(el.querySelector('img')).not.toBeNull();
  });

  it('a src (the edit form preview) wins over the path', async () => {
    const { el } = await render({ path: 'u1/1.webp', src: 'blob:http://localhost/abc' });
    expect(el.querySelector('img')!.getAttribute('src')).toBe('blob:http://localhost/abc');
  });

  it('with a label it is announced: alt text on a picture, role="img" on a generated one', async () => {
    const withPicture = await render({ path: 'u1/1.webp', label: 'Your current picture' });
    expect(withPicture.el.querySelector('img')!.getAttribute('alt')).toBe('Your current picture');

    const generated = await render({ path: null, label: 'No picture' });
    const svg = generated.el.querySelector('svg')!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('No picture');
    expect(svg.hasAttribute('aria-hidden')).toBe(false);
  });

  it('has a size (for the CSS) and is medium by default', async () => {
    expect((await render({})).el.getAttribute('data-size')).toBe('medium');
    expect((await render({ size: 'large' })).el.getAttribute('data-size')).toBe('large');
  });

  it('creates real SVG elements, with gradient ids of its own', async () => {
    const ids: string[][] = [];
    for (const username of ['ana', 'bob', 'cid', 'dee', 'eve', 'fay']) {
      const { el } = await render({ username });
      for (const shape of el.querySelectorAll('svg *')) expect(shape.namespaceURI).toBe(SVG_NS);
      ids.push([...el.querySelectorAll('[id]')].map((e) => e.id));
    }
    const all = ids.flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('avatarPreset / avatarInitial', () => {
  it('the same username always gets the same picture, different ones vary', () => {
    expect(avatarPreset('andrej')).toBe(avatarPreset('andrej'));
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(avatarPreset)).size).toBeGreaterThan(1);
  });

  it('uses the first character in capitals', () => {
    expect(avatarInitial('andrej')).toBe('A');
    expect(avatarInitial('9lives')).toBe('9');
    expect(avatarInitial('')).toBe('?');
  });
});
