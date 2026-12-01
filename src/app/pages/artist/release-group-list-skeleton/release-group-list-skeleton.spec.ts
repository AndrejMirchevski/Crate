import { TestBed } from '@angular/core/testing';
import { ReleaseGroupListSkeleton } from './release-group-list-skeleton';

describe('ReleaseGroupListSkeleton', () => {
  const render = async (inputs: { label: string; rows?: number }) => {
    const fixture = TestBed.createComponent(ReleaseGroupListSkeleton);
    fixture.componentRef.setInput('label', inputs.label);
    if (inputs.rows !== undefined) fixture.componentRef.setInput('rows', inputs.rows);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };

  it('shows 5 rows by default, each with a cover, a title and a year placeholder', async () => {
    const el = await render({ label: 'Loading…' });
    const rows = el.querySelectorAll('li');
    expect(rows.length).toBe(5);
    expect(rows[0].querySelectorAll('.skeleton').length).toBe(3);
    expect(rows[0].querySelector('.cover')).toBeTruthy();
  });

  it('shows the requested number of rows, with varied title widths', async () => {
    const el = await render({ label: 'Loading…', rows: 3 });
    const widths = [...el.querySelectorAll<HTMLElement>('.title')].map((t) => t.style.width);
    expect(widths.length).toBe(3);
    expect(new Set(widths).size).toBe(3);
  });

  it('gives screen readers the label and hides the grey blocks from them', async () => {
    const el = await render({ label: 'Loading singles…' });
    expect(el.querySelector('[role="status"]')!.textContent!.trim()).toBe('Loading singles…');
    expect(el.querySelector('.visually-hidden')!.textContent).toBe('Loading singles…');
    expect(el.querySelector('ul')!.getAttribute('aria-hidden')).toBe('true');
  });
});
