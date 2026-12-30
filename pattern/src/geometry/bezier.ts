/**
 * Cubic Bezier kernel. Lines and quadratics are converted to exact cubics so
 * that length, notch placement, hit-testing and drawing share one code path.
 */
import type { Vec2 } from '../model/types';
import { add, dist, distToSegment, lerp, normalize, scale, sub } from './vec';

export interface Cubic {
  p0: Vec2;
  c1: Vec2;
  c2: Vec2;
  p3: Vec2;
}

export function lineToCubic(p0: Vec2, p3: Vec2): Cubic {
  return { p0, c1: lerp(p0, p3, 1 / 3), c2: lerp(p0, p3, 2 / 3), p3 };
}

/** Degree elevation: the returned cubic traces exactly the same curve. */
export function quadToCubic(p0: Vec2, c: Vec2, p3: Vec2): Cubic {
  return {
    p0,
    c1: add(p0, scale(sub(c, p0), 2 / 3)),
    c2: add(p3, scale(sub(c, p3), 2 / 3)),
    p3,
  };
}

export function cubicPoint(c: Cubic, t: number): Vec2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return {
    x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p3.x,
    y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p3.y,
  };
}

/** Unit tangent at t. Falls back to the chord where the derivative vanishes. */
export function cubicTangent(c: Cubic, t: number): Vec2 {
  const u = 1 - t;
  const d = {
    x:
      3 * u * u * (c.c1.x - c.p0.x) +
      6 * u * t * (c.c2.x - c.c1.x) +
      3 * t * t * (c.p3.x - c.c2.x),
    y:
      3 * u * u * (c.c1.y - c.p0.y) +
      6 * u * t * (c.c2.y - c.c1.y) +
      3 * t * t * (c.p3.y - c.c2.y),
  };
  if (Math.hypot(d.x, d.y) < 1e-9) return normalize(sub(c.p3, c.p0));
  return normalize(d);
}

/** De Casteljau split into two cubics at t. */
export function splitCubic(c: Cubic, t: number): [Cubic, Cubic] {
  const a = lerp(c.p0, c.c1, t);
  const b = lerp(c.c1, c.c2, t);
  const d = lerp(c.c2, c.p3, t);
  const e = lerp(a, b, t);
  const f = lerp(b, d, t);
  const m = lerp(e, f, t);
  return [
    { p0: c.p0, c1: a, c2: e, p3: m },
    { p0: m, c1: f, c2: d, p3: c.p3 },
  ];
}

/**
 * Arc length by adaptive subdivision (Gravesen's estimate). The chord is a
 * lower bound and the control polygon an upper bound, so subdivision stops
 * once they agree to within `tol` mm.
 */
export function cubicLength(c: Cubic, tol = 1e-3, depth = 0): number {
  const chord = dist(c.p0, c.p3);
  const poly = dist(c.p0, c.c1) + dist(c.c1, c.c2) + dist(c.c2, c.p3);
  if (poly - chord < tol || depth >= 18) return (2 * chord + poly) / 3;
  const [l, r] = splitCubic(c, 0.5);
  return cubicLength(l, tol / 2, depth + 1) + cubicLength(r, tol / 2, depth + 1);
}

export function flattenCubic(c: Cubic, steps = 24): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i <= steps; i++) out.push(cubicPoint(c, i / steps));
  return out;
}

/**
 * Parameter t at which the curve has travelled `s` mm from its start.
 * Uses a 256-step length table, normalised so s = full length maps to t = 1.
 */
export function paramAtLength(c: Cubic, s: number): number {
  const N = 256;
  const cum: number[] = [0];
  let prev = c.p0;
  for (let i = 1; i <= N; i++) {
    const p = cubicPoint(c, i / N);
    cum.push(cum[i - 1] + dist(prev, p));
    prev = p;
  }
  const total = cum[N];
  if (total < 1e-9) return 0;
  const target = Math.max(0, Math.min(1, s / cubicLength(c))) * total;
  let lo = 0;
  let hi = N;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < target) lo = mid;
    else hi = mid;
  }
  const span = cum[hi] - cum[lo];
  const f = span < 1e-12 ? 0 : (target - cum[lo]) / span;
  return (lo + f) / N;
}

/** Shortest distance from p to the curve (polyline approximation). */
export function distToCubic(p: Vec2, c: Cubic, steps = 24): number {
  const pts = flattenCubic(c, steps);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) best = Math.min(best, distToSegment(p, pts[i - 1], pts[i]));
  return best;
}
