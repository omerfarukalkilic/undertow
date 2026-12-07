/*
 * A smooth SVG path through chart points that never draws a high or low the data does not have: monotone cubic
 * interpolation (Fritsch-Carlson), so between two points the curve stays between their values. Points must be in
 * increasing x. Coordinates are rounded to one decimal to keep the markup small.
 */

const r1 = (n: number) => Math.round(n * 10) / 10;

export function smoothPath(pts: ReadonlyArray<readonly [number, number]>): string {
  const n = pts.length;
  if (!n) return '';
  let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
  if (n === 1) return d;
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    m[i] = dx[i] === 0 ? 0 : (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  // tangents: zero at a local extreme, else the weighted harmonic mean of the neighbouring slopes
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) t[i] = 0;
    else {
      const w1 = 2 * dx[i] + dx[i - 1], w2 = dx[i] + 2 * dx[i - 1];
      t[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]);
    }
  }
  t[n - 1] = m[n - 2];
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${r1(pts[i][0] + h)} ${r1(pts[i][1] + t[i] * h)} ${r1(pts[i + 1][0] - h)} ${r1(pts[i + 1][1] - t[i + 1] * h)} ${r1(pts[i + 1][0])} ${r1(pts[i + 1][1])}`;
  }
  return d;
}
