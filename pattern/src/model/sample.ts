/**
 * Sample project: a fitted bodice front, bodice back and one-piece sleeve in
 * size M, graded XS-XXL. The numbers are plausible dummy data for testing the
 * engine, not a production block.
 *
 * Conventions used by the sample:
 *  - Front: centre front on x = 0, piece extends to +x. Origin at CF waist.
 *  - Back:  centre back on x = 0, piece extends to -x, and reuses the front's
 *           rules with flipX. This is how mirrored pieces share one rule.
 *  - Sleeve: origin at the centre of the bicep line.
 */
import type { GradeRule, Notch, PatternPoint, Piece, Project, SeamMatch, Segment, SizeChart } from './types';

export const SIZE_COLORS = ['#4cc9f0', '#4ade80', '#f8fafc', '#facc15', '#fb923c', '#f87171', '#c084fc', '#f472b6'];

const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

function measurement(id: string, name: string, values: number[]) {
  return { id, name, values: Object.fromEntries(SIZES.map((s, i) => [s, values[i]])) };
}

const sizeChart: SizeChart = {
  sizes: SIZES.map((id, i) => ({ id, color: SIZE_COLORS[i] })),
  baseSize: 'M',
  measurements: [
    measurement('chest', 'Chest girth', [840, 880, 920, 980, 1040, 1100]),
    measurement('waist', 'Waist girth', [660, 700, 740, 800, 860, 920]),
    measurement('shoulder', 'Across shoulder', [376, 388, 400, 412, 424, 436]),
    measurement('neck', 'Neck girth', [350, 360, 370, 385, 400, 415]),
    measurement('armhole_depth', 'Armhole depth', [200, 205, 210, 217, 224, 231]),
    measurement('back_length', 'Back length', [400, 405, 410, 415, 420, 425]),
    measurement('bicep', 'Bicep girth', [260, 280, 300, 325, 350, 375]),
    measurement('sleeve_length', 'Sleeve length', [590, 595, 600, 605, 610, 615]),
  ],
};

const formula = (id: string, name: string, dx: string, dy: string): GradeRule => ({ id, name, kind: 'formula', dx, dy });

/** Reusable rule library. Waist level is the zero line, so lengths grade upward. */
const rules: GradeRule[] = [
  formula('zero', 'Zero point (CF/CB waist)', '0', '0'),
  formula('cf_neck', 'Centre front neck', '0', 'back_length - neck / 6'),
  formula('cb_neck', 'Centre back neck', '0', 'back_length'),
  formula('hps', 'Neck / shoulder point', 'neck / 6', 'back_length'),
  formula('shoulder_tip', 'Shoulder tip', 'shoulder / 2', 'back_length'),
  formula('underarm', 'Armhole / side seam', 'chest / 4', 'back_length - armhole_depth'),
  formula('side_waist', 'Side seam at waist', 'waist / 4', '0'),
  formula('dart_leg', 'Waist dart leg', 'waist / 8', '0'),
  formula('dart_apex', 'Waist dart apex', 'waist / 8', '(back_length - armhole_depth) / 2'),
  formula('sleeve_cap', 'Sleeve cap top', '0', 'armhole_depth * 0.6'),
  formula('sleeve_underarm', 'Sleeve underarm', 'bicep / 2', '0'),
  {
    id: 'sleeve_wrist',
    name: 'Sleeve wrist (table rule)',
    kind: 'table',
    deltas: {
      XS: { dx: -8, dy: 4 },
      S: { dx: -4, dy: 2 },
      L: { dx: 4, dy: -2 },
      XL: { dx: 8, dy: -4 },
      XXL: { dx: 12, dy: -6 },
    },
  },
];

// ------------------------------------------------------------ small builders

function pt(id: string, label: string, x: number, y: number, ruleId: string | null, flipX = false): PatternPoint {
  return flipX ? { id, label, x, y, ruleId, flipX: true } : { id, label, x, y, ruleId };
}
const line = (id: string, from: string, to: string): Segment => ({ id, kind: 'line', from, to });
const cubic = (id: string, from: string, to: string, c1: [number, number], c2: [number, number]): Segment => ({
  id,
  kind: 'cubic',
  from,
  to,
  c1: { x: c1[0], y: c1[1] },
  c2: { x: c2[0], y: c2[1] },
});
const notch = (id: string, segmentId: string, anchor: Notch['anchor'], value: number, style: Notch['style'] = 'single'): Notch => ({
  id,
  segmentId,
  anchor,
  value,
  style,
});
const pointMap = (pts: PatternPoint[]) => Object.fromEntries(pts.map((p) => [p.id, p]));

// -------------------------------------------------------------------- pieces

const front: Piece = {
  id: 'front',
  name: 'Bodice Front',
  quantity: 1,
  fabric: 'Self',
  placement: { x: 0, y: 0 },
  seamAllowance: 10,
  points: pointMap([
    pt('cfNeck', 'CF neck', 0, 370, 'cf_neck'),
    pt('hps', 'HPS', 75, 440, 'hps'),
    pt('shTip', 'Shoulder tip', 195, 400, 'shoulder_tip'),
    pt('underarm', 'Underarm', 250, 230, 'underarm'),
    pt('sideWaist', 'Side waist', 220, 0, 'side_waist'),
    pt('dartOut', 'Dart leg (side)', 120, 0, 'dart_leg'),
    pt('dartApex', 'Dart apex', 100, 160, 'dart_apex'),
    pt('dartIn', 'Dart leg (CF)', 80, 0, 'dart_leg'),
    pt('cfWaist', 'CF waist', 0, 0, 'zero'),
    pt('drill', 'Dart drill', 100, 145, 'dart_apex'),
    pt('grainA', 'Grain', 40, 60, null),
    pt('grainB', 'Grain', 40, 330, null),
  ]),
  outline: [
    cubic('neck', 'cfNeck', 'hps', [45, 370], [75, 400]),
    line('shoulder', 'hps', 'shTip'),
    cubic('armhole', 'shTip', 'underarm', [178, 335], [190, 232]),
    line('side', 'underarm', 'sideWaist'),
    line('waistSide', 'sideWaist', 'dartOut'),
    { ...line('dartLegOut', 'dartOut', 'dartApex'), seamAllowance: 0 },
    { ...line('dartLegIn', 'dartApex', 'dartIn'), seamAllowance: 0 },
    line('waistCf', 'dartIn', 'cfWaist'),
    { ...line('cf', 'cfWaist', 'cfNeck'), seamAllowance: 0 },
  ],
  internals: [],
  notches: [
    notch('nArm', 'armhole', 'fromEnd', 80),
    notch('nShoulder', 'shoulder', 'ratio', 0.5),
    notch('nSide', 'side', 'ratio', 0.5),
  ],
  darts: [{ id: 'waistDart', apex: 'dartApex', legA: 'dartOut', legB: 'dartIn' }],
  drillHoles: [{ id: 'dartDrill', pointId: 'drill' }],
  grainline: { from: 'grainA', to: 'grainB' },
};

const back: Piece = {
  id: 'back',
  name: 'Bodice Back',
  quantity: 1,
  fabric: 'Self',
  placement: { x: -70, y: 0 },
  seamAllowance: 10,
  points: pointMap([
    pt('cbWaist', 'CB waist', 0, 0, 'zero'),
    pt('cbNeck', 'CB neck', 0, 425, 'cb_neck'),
    pt('hps', 'HPS', -75, 440, 'hps', true),
    pt('shTip', 'Shoulder tip', -200, 405, 'shoulder_tip', true),
    pt('underarm', 'Underarm', -250, 230, 'underarm', true),
    pt('sideWaist', 'Side waist', -220, 0, 'side_waist', true),
    pt('dartOut', 'Dart leg (side)', -120, 0, 'dart_leg', true),
    pt('dartApex', 'Dart apex', -100, 175, 'dart_apex', true),
    pt('dartIn', 'Dart leg (CB)', -80, 0, 'dart_leg', true),
    pt('drill', 'Dart drill', -100, 160, 'dart_apex', true),
    pt('grainA', 'Grain', -40, 60, null),
    pt('grainB', 'Grain', -40, 360, null),
  ]),
  outline: [
    { ...line('cb', 'cbWaist', 'cbNeck'), seamAllowance: 0 },
    cubic('neck', 'cbNeck', 'hps', [-35, 425], [-70, 428]),
    line('shoulder', 'hps', 'shTip'),
    cubic('armhole', 'shTip', 'underarm', [-192, 340], [-200, 232]),
    line('side', 'underarm', 'sideWaist'),
    line('waistSide', 'sideWaist', 'dartOut'),
    { ...line('dartLegOut', 'dartOut', 'dartApex'), seamAllowance: 0 },
    { ...line('dartLegIn', 'dartApex', 'dartIn'), seamAllowance: 0 },
    line('waistCb', 'dartIn', 'cbWaist'),
  ],
  internals: [],
  notches: [
    notch('nArm', 'armhole', 'fromEnd', 80, 'double'),
    notch('nShoulder', 'shoulder', 'ratio', 0.5),
    notch('nSide', 'side', 'ratio', 0.5),
  ],
  darts: [{ id: 'waistDart', apex: 'dartApex', legA: 'dartOut', legB: 'dartIn' }],
  drillHoles: [{ id: 'dartDrill', pointId: 'drill' }],
  grainline: { from: 'grainA', to: 'grainB' },
};

const sleeve: Piece = {
  id: 'sleeve',
  name: 'Sleeve',
  quantity: 2,
  fabric: 'Self',
  placement: { x: 520, y: 300 },
  seamAllowance: 10,
  points: pointMap([
    pt('uaBack', 'Underarm (back)', -170, 0, 'sleeve_underarm', true),
    pt('capTop', 'Cap top', 0, 140, 'sleeve_cap'),
    pt('uaFront', 'Underarm (front)', 170, 0, 'sleeve_underarm'),
    pt('wristFront', 'Wrist (front)', 120, -460, 'sleeve_wrist'),
    pt('wristBack', 'Wrist (back)', -120, -460, 'sleeve_wrist', true),
    pt('grainA', 'Grain', 0, -380, null),
    pt('grainB', 'Grain', 0, 60, null),
  ]),
  outline: [
    cubic('capBack', 'uaBack', 'capTop', [-105, 12], [-75, 140]),
    cubic('capFront', 'capTop', 'uaFront', [75, 140], [105, 12]),
    line('seamFront', 'uaFront', 'wristFront'),
    line('hem', 'wristFront', 'wristBack'),
    line('seamBack', 'wristBack', 'uaBack'),
  ],
  internals: [{ id: 'bicepLine', name: 'Bicep line', kind: 'internal', segments: [line('bicep', 'uaBack', 'uaFront')] }],
  notches: [
    notch('nBack', 'capBack', 'fromStart', 80, 'double'),
    notch('nTop', 'capBack', 'ratio', 1),
    notch('nFront', 'capFront', 'fromEnd', 80),
  ],
  darts: [],
  drillHoles: [],
  grainline: { from: 'grainA', to: 'grainB' },
};

/**
 * Sewing relationships checked in every size. The sleeve cap range is set so
 * the sample shows a real finding: cap ease drifts upward in the larger sizes
 * because the cap grades faster than the armhole.
 */
const seamMatches: SeamMatch[] = [
  {
    id: 'sideSeam',
    name: 'Side seam (front / back)',
    a: [{ pieceId: 'front', segId: 'side' }],
    b: [{ pieceId: 'back', segId: 'side' }],
    easeMin: -1,
    easeMax: 1,
  },
  {
    id: 'shoulderSeam',
    name: 'Shoulder (front / back)',
    a: [{ pieceId: 'front', segId: 'shoulder' }],
    b: [{ pieceId: 'back', segId: 'shoulder' }],
    easeMin: 0,
    easeMax: 5,
  },
  {
    id: 'armhole',
    name: 'Armhole / sleeve cap',
    a: [
      { pieceId: 'front', segId: 'armhole' },
      { pieceId: 'back', segId: 'armhole' },
    ],
    b: [
      { pieceId: 'sleeve', segId: 'capBack' },
      { pieceId: 'sleeve', segId: 'capFront' },
    ],
    easeMin: 45,
    easeMax: 65,
    notches: [
      { a: { pieceId: 'front', notchId: 'nArm', from: 'end' }, b: { pieceId: 'sleeve', notchId: 'nFront', from: 'end' } },
      { a: { pieceId: 'back', notchId: 'nArm', from: 'end' }, b: { pieceId: 'sleeve', notchId: 'nBack', from: 'start' } },
    ],
  },
  {
    id: 'sleeveSeam',
    name: 'Sleeve underarm seam',
    a: [{ pieceId: 'sleeve', segId: 'seamFront' }],
    b: [{ pieceId: 'sleeve', segId: 'seamBack' }],
    easeMin: -1,
    easeMax: 1,
  },
];

export function createSampleProject(): Project {
  return structuredClone({
    format: 'gradecad-project',
    version: 1,
    name: 'Sample — Fitted bodice',
    units: 'mm',
    sizeChart,
    rules,
    pieces: [back, front, sleeve],
    seamMatches,
    settings: { handleMode: 'proportional' },
  } satisfies Project);
}
