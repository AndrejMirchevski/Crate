import { TestBed } from '@angular/core/testing';
import { StarRating, describeScore } from './star-rating';

describe('StarRating', () => {
  const render = async (inputs: { value?: number | null; readonly?: boolean; label?: string } = {}) => {
    const fixture = TestBed.createComponent(StarRating);
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const slider = () => el.querySelector('[role="slider"]') as HTMLElement;
    /** Fill width of each of the 5 stars, e.g. ['100%', '50%', '0%', '0%', '0%']. */
    const fills = () => [...el.querySelectorAll<HTMLElement>('.filled')].map((f) => f.style.width);
    const halves = () => [...el.querySelectorAll<HTMLElement>('.half')]; // left1, right1, left2, ...
    const key = async (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true });
      slider().dispatchEvent(event);
      await fixture.whenStable();
      return event;
    };
    const settle = () => fixture.whenStable();
    return { fixture, el, slider, fills, halves, key, settle, value: () => fixture.componentInstance.value() };
  };

  describe('mouse', () => {
    it('clicking the left half of a star sets x.5, the right half sets the whole star', async () => {
      const stars = await render();
      stars.halves()[4].click(); // left half of star 3
      await stars.settle();
      expect(stars.value()).toBe(2.5);
      expect(stars.fills()).toEqual(['100%', '100%', '50%', '0%', '0%']);

      stars.halves()[9].click(); // right half of star 5
      await stars.settle();
      expect(stars.value()).toBe(5);
      expect(stars.fills()).toEqual(['100%', '100%', '100%', '100%', '100%']);
    });

    it('hovering previews a score without changing the value, leaving restores it', async () => {
      const stars = await render({ value: 1 });
      stars.halves()[7].dispatchEvent(new MouseEvent('mouseenter')); // right half of star 4
      await stars.settle();
      expect(stars.fills()).toEqual(['100%', '100%', '100%', '100%', '0%']);
      expect(stars.value()).toBe(1);

      stars.slider().dispatchEvent(new MouseEvent('mouseleave'));
      await stars.settle();
      expect(stars.fills()).toEqual(['100%', '0%', '0%', '0%', '0%']);
    });

    it('emits valueChange, so [(value)] two-way binding works', async () => {
      const stars = await render();
      const changes: (number | null)[] = [];
      stars.fixture.componentInstance.value.subscribe((v) => changes.push(v));
      stars.halves()[1].click();
      expect(changes).toEqual([1]);
    });
  });

  describe('keyboard', () => {
    it('is one focusable slider with an accessible name and value', async () => {
      const stars = await render({ value: 3.5, label: 'Your rating' });
      const slider = stars.slider();
      expect(slider.getAttribute('tabindex')).toBe('0');
      expect(slider.getAttribute('aria-label')).toBe('Your rating');
      expect(slider.getAttribute('aria-valuemin')).toBe('0.5');
      expect(slider.getAttribute('aria-valuemax')).toBe('5');
      expect(slider.getAttribute('aria-valuenow')).toBe('3.5');
      expect(slider.getAttribute('aria-valuetext')).toBe('3.5 out of 5 stars');
    });

    it('says "Not rated" and has no aria-valuenow before a score is chosen', async () => {
      const stars = await render();
      expect(stars.slider().getAttribute('aria-valuetext')).toBe('Not rated');
      expect(stars.slider().hasAttribute('aria-valuenow')).toBe(false);
    });

    it('right/up arrows add 0.5, left/down arrows subtract 0.5', async () => {
      const stars = await render({ value: 3 });
      await stars.key('ArrowRight');
      expect(stars.value()).toBe(3.5);
      await stars.key('ArrowUp');
      expect(stars.value()).toBe(4);
      await stars.key('ArrowLeft');
      await stars.key('ArrowDown');
      expect(stars.value()).toBe(3);
      expect(stars.slider().getAttribute('aria-valuetext')).toBe('3 out of 5 stars');
    });

    it('stops at 0.5 and 5', async () => {
      const stars = await render({ value: 5 });
      await stars.key('ArrowRight');
      expect(stars.value()).toBe(5);
      await stars.key('Home');
      await stars.key('ArrowLeft');
      expect(stars.value()).toBe(0.5);
    });

    it('Home and End jump to 0.5 and 5; an arrow from "not rated" starts at 0.5', async () => {
      const stars = await render();
      await stars.key('ArrowRight');
      expect(stars.value()).toBe(0.5);
      await stars.key('End');
      expect(stars.value()).toBe(5);
      await stars.key('Home');
      expect(stars.value()).toBe(0.5);
    });

    it('prevents the page from scrolling on arrow keys, but leaves other keys (Tab) alone', async () => {
      const stars = await render({ value: 2 });
      expect((await stars.key('ArrowDown')).defaultPrevented).toBe(true);
      expect((await stars.key('Tab')).defaultPrevented).toBe(false);
      expect(stars.value()).toBe(1.5);
    });
  });

  describe('readonly', () => {
    it('is an image with a text alternative, not a slider, and ignores clicks and keys', async () => {
      const stars = await render({ value: 4.5, readonly: true });
      const img = stars.el.querySelector('[role="img"]')!;
      expect(img.getAttribute('aria-label')).toBe('4.5 out of 5 stars');
      expect(stars.slider()).toBeNull();
      expect(stars.halves().length).toBe(0); // nothing to click
      expect(stars.fills()).toEqual(['100%', '100%', '100%', '100%', '50%']);
    });
  });

  it('draws every star as an SVG shape twice: the empty star with the filled one on top', async () => {
    for (const readonly of [false, true]) {
      const stars = await render({ value: 2.5, readonly });
      for (const star of stars.el.querySelectorAll('.star')) {
        const empty = star.querySelector('.empty svg path')!;
        const filled = star.querySelector('.filled svg path')!;
        expect(empty.namespaceURI).toBe('http://www.w3.org/2000/svg');
        expect(filled.namespaceURI).toBe('http://www.w3.org/2000/svg');
        expect(empty.getAttribute('d')).toBe(filled.getAttribute('d')); // same shape, two layers
      }
      expect(stars.el.querySelectorAll('.star').length).toBe(5);
    }
  });

  it('describeScore says "out of 5 stars" for every score', () => {
    expect(describeScore(1)).toBe('1 out of 5 stars');
    expect(describeScore(0.5)).toBe('0.5 out of 5 stars');
  });
});
