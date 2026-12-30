/**
 * Grading engine: pure functions that turn (base geometry + rules + size) into
 * a graded piece. Nothing here mutates the project or touches the UI.
 *
 * Pipeline for one piece and one size:
 *   1. each point  -> delta   (override > rule (with flips) > none)
 *   2. each point  -> graded position = base + delta
 *   3. each segment-> graded curve; Bezier handles follow their own anchor
 *   4. notches     -> re-placed on the graded curve by their anchor mode
 */
import { cubicLength, cubicPoint, cubicTangent, lineToCubic, paramAtLength, quadToCubic } from '../geometry/bezier';
import type { Cubic } from '../geometry/bezier';
import { offsetOutline } from '../geometry/offset';
import { add, dist, scale, sub } from '../geometry/vec';
import type {
  GradeDelta,
  GradeRule,
  Notch,
  PatternPoint,
  Piece,
  Project,
  Segment,
  SizeChart,
  SizeId,
  Vec2,
} from '../model/types';
import { evalFormula } from './formula';

// ------------------------------------------------------------------- deltas

/** Each measurement's increment from the base size; the variables formulas see. */
export function measurementIncrements(chart: SizeChart, size: SizeId): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of chart.measurements) {
    const base = m.values[chart.baseSize] ?? 0;
    out[m.id] = (m.values[size] ?? base) - base;
  }
  return out;
}

export interface RuleDelta extends GradeDelta {
  /** Set when a formula failed to evaluate; the delta is then 0. */
  error?: string;
}

/** A rule's delta for one size. The base size is always (0, 0) by definition. */
export function resolveRuleDelta(rule: GradeRule, size: SizeId, chart: SizeChart): RuleDelta {
  if (size === chart.baseSize) return { dx: 0, dy: 0 };
  if (rule.kind === 'table') {
    const d = rule.deltas[size];
    return { dx: d?.dx ?? 0, dy: d?.dy ?? 0 };
  }
  const vars = measurementIncrements(chart, size);
  const x = evalFormula(rule.dx, vars);
  const y = evalFormula(rule.dy, vars);
  const error = x.error ?? y.error;
  return error ? { dx: x.value, dy: y.value, error } : { dx: x.value, dy: y.value };
}

export interface PointDelta extends GradeDelta {
  source: 'base' | 'none' | 'rule' | 'override';
  error?: string;
}

/** The delta actually applied to a point: override, else rule (flipped), else none. */
export function resolvePointDelta(project: Project, point: PatternPoint, size: SizeId): PointDelta {
  if (size === project.sizeChart.baseSize) return { dx: 0, dy: 0, source: 'base' };
  const override = point.overrides?.[size];
  if (override) return { dx: override.dx, dy: override.dy, source: 'override' };
  if (!point.ruleId) return { dx: 0, dy: 0, source: 'none' };
  const rule = project.rules.find((r) => r.id === point.ruleId);
  if (!rule) return { dx: 0, dy: 0, source: 'none', error: `Missing rule "${point.ruleId}"` };
  const d = resolveRuleDelta(rule, size, project.sizeChart);
  return {
    dx: point.flipX ? -d.dx : d.dx,
    dy: point.flipY ? -d.dy : d.dy,
    source: 'rule',
    error: d.error,
  };
}

// ------------------------------------------------------------ graded pieces

export interface Curve extends Cubic {
  segId: string;
  kind: Segment['kind'];
}

export interface GradedNotch {
  id: string;
  pos: Vec2;
  /** Unit tangent of the seam at the notch. */
  tangent: Vec2;
  /** Edge the notch is on, and its distance in mm from that edge's start. */
  segId: string;
  s: number;
  /** True when the requested position was beyond the edge and had to be clamped. */
  offEdge: boolean;
  style: Notch['style'];
}

export interface GradedPiece {
  pieceId: string;
  size: SizeId;
  points: Record<string, Vec2>;
  outline: Curve[];
  internals: { id: string; kind: string; curves: Curve[] }[];
  notches: GradedNotch[];
  /** Length in mm of every segment (outline and internal), by segment id. */
  segLengths: Record<string, number>;
  perimeter: number;
  /** Cut line: the outline offset outward by each edge's seam allowance. */
  cutLine: Vec2[];
}

/**
 * Grade one segment. Handles are stored in base coordinates; each is re-expressed
 * relative to the anchor it belongs to and re-attached to the graded anchor, so
 * tangent directions at both ends are preserved exactly. In 'proportional' mode
 * the handle length also scales with the chord, which keeps curve fullness in
 * proportion instead of flattening as the seam gets longer.
 */
function gradeSegment(
  seg: Segment,
  base: Record<string, PatternPoint>,
  graded: Record<string, Vec2>,
  handleMode: Project['settings']['handleMode'],
): Curve | null {
  const b0 = base[seg.from];
  const b3 = base[seg.to];
  const p0 = graded[seg.from];
  const p3 = graded[seg.to];
  if (!b0 || !b3 || !p0 || !p3) return null;

  if (seg.kind === 'line') return { ...lineToCubic(p0, p3), segId: seg.id, kind: seg.kind };

  if (seg.kind === 'quad') {
    // One control point serves both ends, so it takes the mean of their moves.
    const mean = scale(add(sub(p0, b0), sub(p3, b3)), 0.5);
    return { ...quadToCubic(p0, add(seg.c, mean), p3), segId: seg.id, kind: seg.kind };
  }

  const baseChord = dist(b0, b3);
  const k = handleMode === 'proportional' && baseChord > 1e-6 ? dist(p0, p3) / baseChord : 1;
  return {
    p0,
    c1: add(p0, scale(sub(seg.c1, b0), k)),
    c2: add(p3, scale(sub(seg.c2, b3), k)),
    p3,
    segId: seg.id,
    kind: seg.kind,
  };
}

function placeNotch(notch: Notch, curve: Curve, length: number): GradedNotch {
  let s: number;
  if (notch.anchor === 'ratio') s = notch.value * length;
  else if (notch.anchor === 'fromStart') s = notch.value;
  else s = length - notch.value;
  const clamped = Math.max(0, Math.min(length, s));
  const t = paramAtLength(curve, clamped);
  return {
    id: notch.id,
    pos: cubicPoint(curve, t),
    tangent: cubicTangent(curve, t),
    style: notch.style,
    segId: curve.segId,
    s: clamped,
    offEdge: Math.abs(s - clamped) > 1e-6,
  };
}

/** Shared core: build a graded piece from any per-point delta function. */
function buildGraded(
  project: Project,
  piece: Piece,
  size: SizeId,
  deltaOf: (p: PatternPoint) => GradeDelta,
): GradedPiece {
  const points: Record<string, Vec2> = {};
  for (const p of Object.values(piece.points)) {
    const d = deltaOf(p);
    points[p.id] = { x: p.x + d.dx, y: p.y + d.dy };
  }

  const segLengths: Record<string, number> = {};
  const gradeAll = (segs: Segment[]): Curve[] => {
    const out: Curve[] = [];
    for (const s of segs) {
      const c = gradeSegment(s, piece.points, points, project.settings.handleMode);
      if (!c) continue;
      segLengths[s.id] = cubicLength(c);
      out.push(c);
    }
    return out;
  };

  const outline = gradeAll(piece.outline);
  const internals = piece.internals.map((i) => ({ id: i.id, kind: i.kind, curves: gradeAll(i.segments) }));

  const notches: GradedNotch[] = [];
  for (const n of piece.notches) {
    const curve = outline.find((c) => c.segId === n.segmentId);
    if (curve) notches.push(placeNotch(n, curve, segLengths[curve.segId]));
  }

  const perimeter = outline.reduce((sum, c) => sum + segLengths[c.segId], 0);

  // Seam allowance: offset the graded stitch line, so it is exact in every size.
  const allowance = new Map(piece.outline.map((s) => [s.id, s.seamAllowance ?? piece.seamAllowance]));
  const cutLine = offsetOutline(
    outline.map((c) => ({ curve: c, distance: allowance.get(c.segId) ?? 0, straight: c.kind === 'line' })),
  );

  return { pieceId: piece.id, size, points, outline, internals, notches, segLengths, perimeter, cutLine };
}

/** Compute one piece in one size. Pure and uncached; prefer `getGraded`. */
export function gradePiece(project: Project, piece: Piece, size: SizeId): GradedPiece {
  return buildGraded(project, piece, size, (p) => resolvePointDelta(project, p, size));
}

/**
 * Grade at a fractional position along the size run, for scrubbing.
 * `pos` is an index into the size list: 2 is the third size, 2.5 is halfway
 * to the fourth. Positions outside the run extrapolate the last grade step,
 * which is how extreme sizes are stress-tested before they exist.
 */
export function gradePieceAt(project: Project, piece: Piece, pos: number): GradedPiece {
  const sizes = project.sizeChart.sizes;
  if (sizes.length < 2) return gradePiece(project, piece, project.sizeChart.baseSize);
  const i = Math.max(0, Math.min(sizes.length - 2, Math.floor(pos)));
  const f = pos - i;
  return buildGraded(project, piece, scrubLabel(project.sizeChart, pos), (p) => {
    const a = resolvePointDelta(project, p, sizes[i].id);
    const b = resolvePointDelta(project, p, sizes[i + 1].id);
    return { dx: a.dx + (b.dx - a.dx) * f, dy: a.dy + (b.dy - a.dy) * f };
  });
}

/** Human-readable name for a scrub position, e.g. "L", "L → XL 40%", "beyond XXL +50%". */
export function scrubLabel(chart: SizeChart, pos: number): string {
  const sizes = chart.sizes;
  const last = sizes.length - 1;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  if (Math.abs(pos - Math.round(pos)) < 0.01 && pos > -0.5 && pos < last + 0.5) return sizes[Math.round(pos)].id;
  if (pos < 0) return `below ${sizes[0].id} −${pct(-pos)}`;
  if (pos > last) return `beyond ${sizes[last].id} +${pct(pos - last)}`;
  const i = Math.floor(pos);
  return `${sizes[i].id} → ${sizes[i + 1].id} ${pct(pos - i)}`;
}

/**
 * Memoised grading. The project is treated as immutable (every edit produces a
 * new object), so results are cached per project instance and discarded with it.
 */
const cache = new WeakMap<Project, Map<string, GradedPiece>>();

export function getGraded(project: Project, piece: Piece, size: SizeId): GradedPiece {
  let perProject = cache.get(project);
  if (!perProject) {
    perProject = new Map();
    cache.set(project, perProject);
  }
  const key = `${piece.id}|${size}`;
  let g = perProject.get(key);
  if (!g) {
    g = gradePiece(project, piece, size);
    perProject.set(key, g);
  }
  return g;
}

/** Whether a piece is produced in the given size. */
export function pieceHasSize(piece: Piece, size: SizeId): boolean {
  return !piece.activeSizes || piece.activeSizes.includes(size);
}
