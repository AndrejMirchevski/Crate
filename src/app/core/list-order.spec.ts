import { inOrder, moveItem, sameOrder } from './list-order';

describe('moveItem', () => {
  const albums = ['a', 'b', 'c', 'd', 'e'];

  it('moves an album down; the ones in between move up by one', () => {
    expect(moveItem(albums, 1, 3)).toEqual(['a', 'c', 'd', 'b', 'e']);
  });

  it('moves an album up; the ones in between move down by one', () => {
    expect(moveItem(albums, 3, 0)).toEqual(['d', 'a', 'b', 'c', 'e']);
  });

  it('moves the first album to the end and the last to the start', () => {
    expect(moveItem(albums, 0, 4)).toEqual(['b', 'c', 'd', 'e', 'a']);
    expect(moveItem(albums, 4, 0)).toEqual(['e', 'a', 'b', 'c', 'd']);
  });

  it('swaps neighbours (Move up / Move down)', () => {
    expect(moveItem(albums, 2, 1)).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(moveItem(albums, 2, 3)).toEqual(['a', 'b', 'd', 'c', 'e']);
  });

  it('returns an equal copy when the album stays where it is', () => {
    const result = moveItem(albums, 2, 2);
    expect(result).toEqual(albums);
    expect(result).not.toBe(albums);
  });

  it('never changes the array it was given (it may be a signal value)', () => {
    const original = [...albums];
    moveItem(albums, 0, 4);
    expect(albums).toEqual(original);
  });

  it('clamps indexes outside the list', () => {
    expect(moveItem(albums, 4, 99)).toEqual(albums); // already last
    expect(moveItem(albums, 2, -5)).toEqual(['c', 'a', 'b', 'd', 'e']);
    expect(moveItem(albums, 99, 0)).toEqual(['e', 'a', 'b', 'c', 'd']);
  });

  it('handles empty and one-album lists', () => {
    expect(moveItem([], 0, 1)).toEqual([]);
    expect(moveItem(['a'], 0, 1)).toEqual(['a']);
  });

  it('keeps the objects themselves (only the order changes)', () => {
    const items = [{ id: 'a' }, { id: 'b' }];
    const moved = moveItem(items, 0, 1);
    expect(moved[1]).toBe(items[0]);
  });
});

describe('inOrder', () => {
  const item = (id: string) => ({ id });
  const idOf = (i: { id: string }) => i.id;

  it('puts items into the given order (e.g. the order the server confirmed)', () => {
    const shown = [item('c'), item('a'), item('b')];
    expect(inOrder(shown, ['a', 'b', 'c'], idOf).map(idOf)).toEqual(['a', 'b', 'c']);
  });

  it('puts items missing from the order at the end, in their own order', () => {
    const shown = [item('x'), item('b'), item('y'), item('a')];
    expect(inOrder(shown, ['a', 'b'], idOf).map(idOf)).toEqual(['a', 'b', 'x', 'y']);
  });

  it('ignores ids in the order that have no item', () => {
    expect(inOrder([item('b')], ['a', 'b'], idOf).map(idOf)).toEqual(['b']);
  });

  it('returns a copy', () => {
    const shown = [item('a')];
    expect(inOrder(shown, ['a'], idOf)).not.toBe(shown);
  });
});

describe('sameOrder', () => {
  it('is true only for the same ids in the same places', () => {
    expect(sameOrder(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameOrder([], [])).toBe(true);
    expect(sameOrder(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameOrder(['a', 'b'], ['a'])).toBe(false);
    expect(sameOrder(['a'], ['a', 'b'])).toBe(false);
  });
});
