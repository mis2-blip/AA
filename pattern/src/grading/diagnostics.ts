/**
 * Fit and quality diagnostics. Pure functions over the project: every check
 * grades each piece in each size and reports what would go wrong in cutting
 * or sewing. Nothing here changes the project.
 *
 * Geometry checks (per piece, per size)
 *   flipped-edge     an edge points the opposite way to the base size
 *   collapsed-edge   an edge has shrunk to (almost) nothing
 *   inverted-piece   the outline winding flipped (piece turned inside out)
 *   outline-crossing the outline crosses itself
 *   curve-loop       a Bezier curve crosses itself
 *   handle-overlap   Bezier handles pass each other along the chord
 *   new-inflection   a curve gained or lost an S-bend compared with base
 *   notch-off-edge   a fixed-distance notch no longer fits on its edge
 * Rule checks
 *   formula-error    a formula rule does not evaluate
 *   grade-reversal   a point's dX or dY changes direction along the size run
 * Sewing checks (project.seamMatches)
 *   seam-ease        ease between matched seams is outside its allowed range
 *   notch-mismatch   paired notches are at different distances along the seam
 */
import { flattenCubic } from '../geometry/bezier';
import type { Cubic } from '../geometry/bezier';
import { signedArea2 } from '../geometry/offset';
import { cross, dot, sub } from '../geometry/vec';
import type { NotchRef, Project, SeamMatch, SizeId, Vec2 } from '../model/types';
import { getGraded, pieceHasSize, resolvePointDelta, resolveRuleDelta } from './engine';
import type { Curve } from './engine';

export interface Issue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  pieceId?: string;
  size?: SizeId;
  segId?: string;
  pointId?: string;
  matchId?: string;
}

/** Paired notches may differ by this much (mm) before they are reported. */
export const NOTCH_TOLERANCE = 1;

// ------------------------------------------------------------ geometry tests

/** True if segments ab and cd properly cross (touching ends do not count). */
function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  const eps = 1e-9;
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

/** Whether a polyline crosses itself. `closed` also joins last to first. */
export function polylineSelfIntersects(pts: Vec2[], closed: boolean): boolean {
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (closed && i === 0 && j === n - 1) continue; // neighbours across the seam
      if (segmentsCross(pts[i], pts[(i + 1) % pts.length], pts[j], pts[(j + 1) % pts.length])) return true;
    }
  }
  return false;
}

/** Number of inflections (curvature sign changes) along a cubic. */
export function inflectionCount(c: Cubic): number {
  const scale = Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y) ** 2 || 1;
  let last = 0;
  let count = 0;
  for (let i = 1; i < 48; i++) {
    const t = i / 48;
    const u = 1 - t;
    // First and second derivatives of the cubic.
    const d1 = {
      x: 3 * u * u * (c.c1.x - c.p0.x) + 6 * u * t * (c.c2.x - c.c1.x) + 3 * t * t * (c.p3.x - c.c2.x),
      y: 3 * u * u * (c.c1.y - c.p0.y) + 6 * u * t * (c.c2.y - c.c1.y) + 3 * t * t * (c.p3.y - c.c2.y),
    };
    const d2 = {
      x: 6 * u * (c.c2.x - 2 * c.c1.x + c.p0.x) + 6 * t * (c.p3.x - 2 * c.c2.x + c.c1.x),
      y: 6 * u * (c.c2.y - 2 * c.c1.y + c.p0.y) + 6 * t * (c.p3.y - 2 * c.c2.y + c.c1.y),
    };
    const k = cross(d1, d2) / scale;
    const sign = Math.abs(k) < 1e-4 ? 0 : Math.sign(k);
    if (sign !== 0) {
      if (last !== 0 && sign !== last) count++;
      last = sign;
    }
  }
  return count;
}

/** Handles overlap when c1 projects further along the chord than c2. */
function handlesOverlap(c: Cubic): boolean {
  const chord = sub(c.p3, c.p0);
  const l2 = dot(chord, chord);
  if (l2 < 1e-9) return false;
  return dot(sub(c.c1, c.p0), chord) / l2 > dot(sub(c.c2, c.p0), chord) / l2 + 1e-6;
}

// --------------------------------------------------------------- seam matching

export interface SeamMatchCell {
  a: number;
  b: number;
  /** Ease: length(b) - length(a). */
  ease: number;
  ok: boolean;
}

export interface SeamMatchRow {
  match: SeamMatch;
  /** Edges that no longer exist; the row cannot be evaluated while this is non-empty. */
  missing: string[];
  sizes: Record<SizeId, SeamMatchCell>;
}

/** Lengths and ease of every seam match in every size. */
export function seamMatchReport(project: Project): SeamMatchRow[] {
  return (project.seamMatches ?? []).map((match) => {
    const missing: string[] = [];
    const total = (refs: SeamMatch['a'], size: SizeId) =>
      refs.reduce((sum, ref) => {
        const piece = project.pieces.find((p) => p.id === ref.pieceId);
        const len = piece && getGraded(project, piece, size).segLengths[ref.segId];
        if (len === undefined) {
          const key = `${ref.pieceId}/${ref.segId}`;
          if (!missing.includes(key)) missing.push(key);
          return sum;
        }
        return sum + len;
      }, 0);
    const sizes: Record<SizeId, SeamMatchCell> = {};
    for (const s of project.sizeChart.sizes) {
      const a = total(match.a, s.id);
      const b = total(match.b, s.id);
      const ease = b - a;
      sizes[s.id] = { a, b, ease, ok: ease >= match.easeMin - 0.005 && ease <= match.easeMax + 0.005 };
    }
    return { match, missing, sizes };
  });
}

/** Distance of a notch from the chosen end of its edge, in one size. */
function notchDistance(project: Project, ref: NotchRef, size: SizeId): number | null {
  const piece = project.pieces.find((p) => p.id === ref.pieceId);
  if (!piece) return null;
  const g = getGraded(project, piece, size);
  const n = g.notches.find((x) => x.id === ref.notchId);
  if (!n) return null;
  return ref.from === 'start' ? n.s : g.segLengths[n.segId] - n.s;
}

// ------------------------------------------------------------------ the checks

const cache = new WeakMap<Project, Issue[]>();

export function runDiagnostics(project: Project): Issue[] {
  const cached = cache.get(project);
  if (cached) return cached;
  const issues: Issue[] = [];
  const chart = project.sizeChart;
  const mm = (v: number) => `${Math.round(v * 10) / 10} mm`;

  // --- rules
  for (const rule of project.rules) {
    for (const s of chart.sizes) {
      const d = resolveRuleDelta(rule, s.id, chart);
      if (d.error) {
        issues.push({ severity: 'error', code: 'formula-error', message: `Rule "${rule.name}": ${d.error}` });
        break;
      }
    }
  }

  for (const piece of project.pieces) {
    const base = getGraded(project, piece, chart.baseSize);
    const baseArea = signedArea2(base.outline.map((c) => c.p0));
    const baseCurves = new Map<string, Curve>(
      [...base.outline, ...base.internals.flatMap((i) => i.curves)].map((c) => [c.segId, c]),
    );
    const label = (pointId: string) => piece.points[pointId]?.label || pointId;

    // --- grade direction along the size run
    for (const p of Object.values(piece.points)) {
      const deltas = chart.sizes.map((s) => resolvePointDelta(project, p, s.id));
      for (const axis of ['dx', 'dy'] as const) {
        let dir = 0;
        for (let i = 1; i < deltas.length; i++) {
          const step = deltas[i][axis] - deltas[i - 1][axis];
          if (Math.abs(step) < 0.01) continue;
          if (dir !== 0 && Math.sign(step) !== dir) {
            issues.push({
              severity: 'warning',
              code: 'grade-reversal',
              pieceId: piece.id,
              pointId: p.id,
              size: chart.sizes[i].id,
              message: `${piece.name}: "${label(p.id)}" ${axis === 'dx' ? 'dX' : 'dY'} reverses direction between ${chart.sizes[i - 1].id} and ${chart.sizes[i].id}.`,
            });
            break;
          }
          dir = Math.sign(step);
        }
      }
    }

    for (const s of chart.sizes) {
      if (s.id === chart.baseSize || !pieceHasSize(piece, s.id)) continue;
      const g = getGraded(project, piece, s.id);
      const at = { pieceId: piece.id, size: s.id };
      const where = `${piece.name} ${s.id}`;

      const area = signedArea2(g.outline.map((c) => c.p0));
      if (Math.sign(area) !== Math.sign(baseArea)) {
        issues.push({ ...at, severity: 'error', code: 'inverted-piece', message: `${where}: outline is turned inside out.` });
      } else if (polylineSelfIntersects(g.outline.flatMap((c) => flattenCubic(c, c.kind === 'line' ? 1 : 10).slice(0, -1)), true)) {
        issues.push({ ...at, severity: 'error', code: 'outline-crossing', message: `${where}: outline crosses itself.` });
      }

      for (const c of [...g.outline, ...g.internals.flatMap((i) => i.curves)]) {
        const b = baseCurves.get(c.segId);
        if (!b) continue;
        const seg = { ...at, segId: c.segId };
        const baseLen = base.segLengths[c.segId] ?? 0;
        const len = g.segLengths[c.segId] ?? 0;
        if (baseLen >= 1 && len < 1) {
          issues.push({ ...seg, severity: 'error', code: 'collapsed-edge', message: `${where}: edge "${c.segId}" has collapsed to ${mm(len)}.` });
          continue;
        }
        if (dot(sub(b.p3, b.p0), sub(c.p3, c.p0)) < 0) {
          issues.push({ ...seg, severity: 'error', code: 'flipped-edge', message: `${where}: edge "${c.segId}" points the opposite way to the base size.` });
          continue;
        }
        if (c.kind === 'line') continue;
        if (polylineSelfIntersects(flattenCubic(c, 32), false)) {
          issues.push({ ...seg, severity: 'error', code: 'curve-loop', message: `${where}: curve "${c.segId}" loops over itself.` });
        } else if (handlesOverlap(c) && !handlesOverlap(b)) {
          issues.push({ ...seg, severity: 'warning', code: 'handle-overlap', message: `${where}: Bezier handles of "${c.segId}" overlap; the curve may kink.` });
        } else if (inflectionCount(c) !== inflectionCount(b)) {
          issues.push({ ...seg, severity: 'warning', code: 'new-inflection', message: `${where}: curve "${c.segId}" changed shape (different number of S-bends than base).` });
        }
      }

      for (const n of g.notches) {
        if (n.offEdge) {
          issues.push({ ...at, segId: n.segId, severity: 'error', code: 'notch-off-edge', message: `${where}: notch "${n.id}" does not fit on edge "${n.segId}" (${mm(g.segLengths[n.segId])} long).` });
        }
      }
    }
  }

  // --- sewing relationships
  for (const row of seamMatchReport(project)) {
    const m = row.match;
    if (row.missing.length > 0) {
      issues.push({ severity: 'error', code: 'seam-missing', matchId: m.id, message: `Seam match "${m.name}" refers to missing edges: ${row.missing.join(', ')}.` });
      continue;
    }
    for (const s of chart.sizes) {
      const cell = row.sizes[s.id];
      if (!cell.ok) {
        issues.push({
          severity: 'warning',
          code: 'seam-ease',
          matchId: m.id,
          size: s.id,
          pieceId: m.b[0]?.pieceId,
          segId: m.b[0]?.segId,
          message: `${m.name} ${s.id}: ease is ${mm(cell.ease)}, allowed ${m.easeMin} to ${m.easeMax} mm (${mm(cell.a)} vs ${mm(cell.b)}).`,
        });
      }
      for (const pair of m.notches ?? []) {
        const da = notchDistance(project, pair.a, s.id);
        const db = notchDistance(project, pair.b, s.id);
        if (da === null || db === null) continue;
        if (Math.abs(da - db) > NOTCH_TOLERANCE) {
          issues.push({
            severity: 'warning',
            code: 'notch-mismatch',
            matchId: m.id,
            size: s.id,
            pieceId: pair.b.pieceId,
            message: `${m.name} ${s.id}: notches "${pair.a.notchId}" and "${pair.b.notchId}" are ${mm(Math.abs(da - db))} apart (${mm(da)} vs ${mm(db)} from their ${pair.a.from}/${pair.b.from} ends).`,
          });
        }
      }
    }
  }

  cache.set(project, issues);
  return issues;
}
