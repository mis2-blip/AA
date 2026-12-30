/**
 * Seam allowance generator: offsets a closed outline outward, with a separate
 * distance per edge, and returns the cut line as a closed polygon.
 *
 * Method
 *  1. Each edge is sampled and every sample pushed along the curve's true
 *     normal by that edge's allowance (straight edges need only their ends).
 *  2. Adjacent edges are joined at the intersection of their end tangents:
 *     a mitre on convex corners, a trim on concave ones. This also handles
 *     edges with different allowances (e.g. a 0 mm fold edge meeting a hem).
 *  3. A mitre longer than MITER_LIMIT x the allowance is bevelled instead.
 *
 * Known limit: a concave curve tighter than its allowance makes the offset
 * loop back on itself; that is not cleaned up here.
 */
import type { Vec2 } from '../model/types';
import { cubicPoint, cubicTangent, flattenCubic } from './bezier';
import type { Cubic } from './bezier';
import { add, cross, dist, dot, scale, sub } from './vec';

export interface OffsetEdge {
  curve: Cubic;
  /** Allowance in mm; 0 keeps the edge on the stitch line. */
  distance: number;
  /** Straight edges are offset from their two end points only. */
  straight?: boolean;
}

const MITER_LIMIT = 4;

/** Twice the signed area: positive for counter-clockwise (Y up). */
export function signedArea2(points: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) a += cross(points[i], points[(i + 1) % points.length]);
  return a;
}

export function offsetOutline(edges: OffsetEdge[], steps = 24): Vec2[] {
  if (edges.length < 2) return [];
  const ccw = signedArea2(edges.flatMap((e) => flattenCubic(e.curve, 8).slice(0, -1))) > 0;
  // Outward is to the right of travel on a CCW outline, to the left on a CW one.
  const outward = (t: Vec2): Vec2 => (ccw ? { x: t.y, y: -t.x } : { x: -t.y, y: t.x });

  const polys = edges.map((e) => {
    const n = e.straight ? 1 : steps;
    const pts: Vec2[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push(add(cubicPoint(e.curve, t), scale(outward(cubicTangent(e.curve, t)), e.distance)));
    }
    return pts;
  });

  for (let i = 0; i < edges.length; i++) {
    const j = (i + 1) % edges.length;
    const A = polys[i];
    const B = polys[j];
    const P = A[A.length - 1];
    const Q = B[0];
    const t1 = cubicTangent(edges[i].curve, 1);
    const t2 = cubicTangent(edges[j].curve, 0);
    const cr = cross(t1, t2);
    if (Math.abs(cr) < 1e-6) continue; // smooth join: the offsets already meet (or step)

    const s = cross(sub(Q, P), t2) / cr;
    const I = add(P, scale(t1, s));
    const limit = MITER_LIMIT * Math.max(edges[i].distance, edges[j].distance) + 1e-6;
    if (dist(I, edges[i].curve.p3) > limit) continue; // too spiky: leave a bevel

    // Remove whatever overshoots the intersection, then meet at it.
    while (A.length > 0 && dot(sub(A[A.length - 1], I), t1) > 1e-9) A.pop();
    A.push(I);
    while (B.length > 0 && dot(sub(B[0], I), t2) < -1e-9) B.shift();
    if (B.length === 0) B.push(I);
  }

  // Concatenate, dropping consecutive duplicates.
  const out: Vec2[] = [];
  for (const p of polys.flat()) {
    const last = out[out.length - 1];
    if (!last || dist(last, p) > 1e-7) out.push(p);
  }
  if (out.length > 1 && dist(out[0], out[out.length - 1]) <= 1e-7) out.pop();
  return out;
}
