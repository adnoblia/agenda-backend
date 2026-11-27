import { containsRange, normalize, overlapsAny, subtract, union } from './intervals.js';

const span = (start: number, end: number) => ({ start, end });

describe('intervals', () => {
  it('merges overlapping and touching spans and drops empty ones', () => {
    expect(normalize([span(5, 9), span(1, 3), span(3, 4), span(7, 7), span(8, 10)])).toEqual([
      span(1, 4),
      span(5, 10),
    ]);
  });

  it('subtracts holes, including ones that span several pieces', () => {
    const base = [span(0, 10), span(20, 30)];
    expect(subtract(base, [span(3, 5), span(8, 22)])).toEqual([
      span(0, 3),
      span(5, 8),
      span(22, 30),
    ]);
  });

  it('keeps a base span untouched when a hole only touches its edge', () => {
    expect(subtract([span(0, 10)], [span(10, 20), span(-5, 0)])).toEqual([span(0, 10)]);
  });

  it('removes everything when a hole covers a base span completely', () => {
    expect(subtract([span(2, 4)], [span(0, 10)])).toEqual([]);
  });

  it('unions two lists into one normalized list', () => {
    expect(union([span(0, 4)], [span(4, 8), span(10, 12)])).toEqual([span(0, 8), span(10, 12)]);
  });

  it('treats a range that ends where a span starts as not overlapping (half-open)', () => {
    const busy = [span(10, 20)];
    expect(overlapsAny(busy, 5, 10)).toBe(false);
    expect(overlapsAny(busy, 19, 25)).toBe(true);
  });

  it('only accepts a range that sits inside one free span', () => {
    const free = [span(0, 10), span(12, 20)];
    expect(containsRange(free, 2, 8)).toBe(true);
    expect(containsRange(free, 8, 13)).toBe(false);
  });
});
