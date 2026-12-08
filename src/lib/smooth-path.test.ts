import { describe, expect, it } from 'vitest';
import { smoothPath } from './smooth-path';

// every number in the path, as [x, y] pairs after the M
const pairs = (d: string) => {
  const n = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i], n[2 * i + 1]]);
};

describe('smoothPath', () => {
  it('passes through every point', () => {
    const pts = [[0, 10], [10, 30], [20, 5], [30, 20]] as const;
    const d = smoothPath(pts);
    expect(d.startsWith('M0 10')).toBe(true);
    for (const [x, y] of pts.slice(1)) expect(d).toContain(` ${x} ${y}`);
  });

  it('never puts a control point past the data range, so no invented high or low', () => {
    const pts = [[0, 50], [10, 10], [20, 12], [30, 90], [40, 88], [50, 40]] as const;
    const ys = pairs(smoothPath(pts)).map((p) => p[1]);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...ys)).toBeLessThanOrEqual(90);
  });

  it('handles none, one and two points', () => {
    expect(smoothPath([])).toBe('');
    expect(smoothPath([[1, 2]])).toBe('M1 2');
    expect(smoothPath([[0, 0], [10, 10]])).toContain(' 10 10');
  });
});
