/**
 * Core data schema for a grading project.
 *
 * Design rules:
 *  - Everything here is plain JSON (no classes, no functions), so a Project can
 *    be saved, loaded, diffed and snapshotted for undo without any conversion.
 *  - Only BASE-size geometry is stored. Graded sizes are never persisted; they
 *    are computed on demand by `grading/engine.ts` from base geometry + rules.
 *  - Units are millimetres. Piece coordinates are piece-local with Y pointing UP
 *    (so a positive dY grade moves a point up the body).
 */

export interface Vec2 {
  x: number;
  y: number;
}

export type SizeId = string;

/** A point's total movement for one size, measured from the base size. */
export interface GradeDelta {
  dx: number;
  dy: number;
}

// ---------------------------------------------------------------- size chart

export interface SizeDef {
  id: SizeId;
  /** Layer colour used when this size is drawn in the nest. */
  color: string;
}

/** One row of the size chart, e.g. chest girth for every size. */
export interface Measurement {
  /** Identifier used inside rule formulas (letters, digits, underscore). */
  id: string;
  name: string;
  values: Record<SizeId, number>;
}

export interface SizeChart {
  /** Ordered smallest to largest. */
  sizes: SizeDef[];
  /** The size the stored geometry is drawn in. */
  baseSize: SizeId;
  measurements: Measurement[];
}

// --------------------------------------------------------------- grade rules

interface RuleBase {
  id: string;
  name: string;
  note?: string;
}

/** Explicit dX/dY per size (cumulative from the base size). */
export interface TableRule extends RuleBase {
  kind: 'table';
  deltas: Record<SizeId, GradeDelta>;
}

/**
 * dX/dY computed from the size chart. Inside a formula a measurement id stands
 * for that measurement's INCREMENT from the base size, so `chest / 4` means
 * "a quarter of however much the chest grew for this size".
 */
export interface FormulaRule extends RuleBase {
  kind: 'formula';
  dx: string;
  dy: string;
}

export type GradeRule = TableRule | FormulaRule;

// ------------------------------------------------------------------ geometry

export interface PatternPoint {
  id: string;
  label?: string;
  /** Base-size position, piece-local mm. */
  x: number;
  y: number;
  /** Grade rule from the project library; null = point does not grade. */
  ruleId: string | null;
  /** Negate the rule's dX / dY. Lets a mirrored piece reuse the same rule. */
  flipX?: boolean;
  flipY?: boolean;
  /** Per-size deltas that take precedence over the rule (hand-tuned sizes). */
  overrides?: Record<SizeId, GradeDelta>;
}

interface SegmentBase {
  id: string;
  /** Point ids. */
  from: string;
  to: string;
  /** Per-edge seam allowance override in mm (used from Phase 2). */
  seamAllowance?: number;
}
export interface LineSegment extends SegmentBase {
  kind: 'line';
}
export interface QuadSegment extends SegmentBase {
  kind: 'quad';
  c: Vec2;
}
export interface CubicSegment extends SegmentBase {
  kind: 'cubic';
  /** Control handles in base-size piece coordinates. c1 belongs to `from`, c2 to `to`. */
  c1: Vec2;
  c2: Vec2;
}
export type Segment = LineSegment | QuadSegment | CubicSegment;

export interface Notch {
  id: string;
  /** Outline segment the notch sits on. */
  segmentId: string;
  /**
   * How the notch is positioned along the segment, and so how it grades:
   *  - ratio:     `value` is 0..1 of the segment length (scales with the seam)
   *  - fromStart: `value` is a fixed mm distance from the segment start
   *  - fromEnd:   `value` is a fixed mm distance from the segment end
   */
  anchor: 'ratio' | 'fromStart' | 'fromEnd';
  value: number;
  style: 'single' | 'double';
}

export interface InternalPath {
  id: string;
  name: string;
  kind: 'internal' | 'fold' | 'style';
  segments: Segment[];
}

export interface Dart {
  id: string;
  apex: string;
  legA: string;
  legB: string;
}

export interface DrillHole {
  id: string;
  pointId: string;
}

export interface Piece {
  id: string;
  name: string;
  quantity: number;
  fabric: string;
  /** Sizes this piece is produced in; undefined = every size in the chart. */
  activeSizes?: SizeId[];
  /** Where the piece sits on the canvas (layout only, not geometry). */
  placement: Vec2;
  /** Every point the piece references: outline, internals, grainline, drills. */
  points: Record<string, PatternPoint>;
  /** Closed contour: each segment starts where the previous one ended. */
  outline: Segment[];
  internals: InternalPath[];
  notches: Notch[];
  darts: Dart[];
  drillHoles: DrillHole[];
  grainline: { from: string; to: string } | null;
  /** Default seam allowance in mm (offset generation arrives in Phase 2). */
  seamAllowance: number;
}

/** One outline edge of one piece. */
export interface EdgeRef {
  pieceId: string;
  segId: string;
}

/** A notch, plus which end of its edge its position is measured from. */
export interface NotchRef {
  pieceId: string;
  notchId: string;
  from: 'start' | 'end';
}

/**
 * Two groups of edges that are sewn together, e.g. front + back armhole (a)
 * against the sleeve cap (b). Checked in every size: the ease, length(b) -
 * length(a), must stay within [easeMin, easeMax] mm. Notch pairs must sit at
 * the same distance from their reference ends.
 */
export interface SeamMatch {
  id: string;
  name: string;
  a: EdgeRef[];
  b: EdgeRef[];
  easeMin: number;
  easeMax: number;
  notches?: { a: NotchRef; b: NotchRef }[];
}

export interface ProjectSettings {
  /**
   * How Bezier handles follow their anchor when it grades:
   *  - proportional: keep handle direction, scale its length with the chord
   *  - rigid:        keep handle direction and length
   * Both keep tangent directions, so smooth joins and square corners survive.
   */
  handleMode: 'proportional' | 'rigid';
}

export interface Project {
  format: 'gradecad-project';
  version: 1;
  name: string;
  units: 'mm';
  sizeChart: SizeChart;
  rules: GradeRule[];
  pieces: Piece[];
  /** Sewing relationships verified by the diagnostics (optional in old files). */
  seamMatches?: SeamMatch[];
  settings: ProjectSettings;
}

// ------------------------------------------------------------------- helpers

/** Every segment of a piece: the outline plus all internal paths. */
export function allSegments(piece: Piece): Segment[] {
  return [...piece.outline, ...piece.internals.flatMap((i) => i.segments)];
}

let uidCounter = 0;
export function uid(prefix: string): string {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${uidCounter.toString(36)}`;
}
