import { describe, expect, it } from 'vitest';
import { cubicLength, cubicTangent, lineToCubic, paramAtLength, quadToCubic, cubicPoint } from '../geometry/bezier';
import { createSampleProject } from '../model/sample';
import { gradePiece, resolvePointDelta, resolveRuleDelta } from './engine';
import { compileFormula, evalFormula } from './formula';

const project = createSampleProject();
const piece = (id: string) => project.pieces.find((p) => p.id === id)!;

describe('formula', () => {
  it('honours precedence, parentheses, unary minus and functions', () => {
    expect(compileFormula('1 + 2 * 3')({})).toBe(7);
    expect(compileFormula('-(a - b) / 4')({ a: 10, b: 2 })).toBe(-2);
    expect(compileFormula('max(a / 2, 3)')({ a: 4 })).toBe(3);
    expect(compileFormula('')({})).toBe(0);
  });
  it('reports errors instead of throwing', () => {
    expect(evalFormula('chest /', {}).error).toBeTruthy();
    expect(evalFormula('nope * 2', { chest: 1 }).error).toMatch(/Unknown measurement/);
    expect(evalFormula('1 / 0', {}).error).toBeTruthy();
  });
});

describe('bezier', () => {
  it('measures a straight line exactly', () => {
    expect(cubicLength(lineToCubic({ x: 0, y: 0 }, { x: 30, y: 40 }))).toBeCloseTo(50, 6);
  });
  it('measures a quarter-circle approximation to within 0.1%', () => {
    const k = 0.5522847498 * 100;
    const arc = { p0: { x: 100, y: 0 }, c1: { x: 100, y: k }, c2: { x: k, y: 100 }, p3: { x: 0, y: 100 } };
    expect(cubicLength(arc)).toBeCloseTo((Math.PI * 100) / 2, 0);
  });
  it('elevates a quadratic without changing the curve', () => {
    const c = quadToCubic({ x: 0, y: 0 }, { x: 50, y: 100 }, { x: 100, y: 0 });
    expect(cubicPoint(c, 0.5).x).toBeCloseTo(50, 9);
    expect(cubicPoint(c, 0.5).y).toBeCloseTo(50, 9);
  });
  it('finds the parameter for an arc length', () => {
    const c = lineToCubic({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(paramAtLength(c, 25)).toBeCloseTo(0.25, 4);
  });
});

describe('grading engine', () => {
  it('leaves the base size untouched', () => {
    const g = gradePiece(project, piece('front'), 'M');
    for (const p of Object.values(piece('front').points)) expect(g.points[p.id]).toEqual({ x: p.x, y: p.y });
  });

  it('applies formula rules from measurement increments', () => {
    // XXL: chest +180 -> dx 45; back_length +15, armhole_depth +21 -> dy -6
    expect(gradePiece(project, piece('front'), 'XXL').points.underarm).toEqual({ x: 295, y: 224 });
    // XS: chest -80 -> dx -20; back_length -10, armhole_depth -10 -> dy 0
    expect(gradePiece(project, piece('front'), 'XS').points.underarm).toEqual({ x: 230, y: 230 });
  });

  it('mirrors a shared rule with flipX', () => {
    expect(gradePiece(project, piece('back'), 'XXL').points.underarm).toEqual({ x: -295, y: 224 });
  });

  it('applies table rules and lets overrides win', () => {
    const rule = project.rules.find((r) => r.id === 'sleeve_wrist')!;
    expect(resolveRuleDelta(rule, 'XL', project.sizeChart)).toEqual({ dx: 8, dy: -4 });
    const p = structuredClone(project);
    const wrist = p.pieces.find((x) => x.id === 'sleeve')!.points.wristFront;
    wrist.overrides = { XL: { dx: 1, dy: 2 } };
    expect(resolvePointDelta(p, wrist, 'XL')).toMatchObject({ dx: 1, dy: 2, source: 'override' });
    expect(resolvePointDelta(p, wrist, 'L')).toMatchObject({ dx: 4, dy: -2, source: 'rule' });
  });

  it('preserves curve tangent directions at both ends in every size', () => {
    const base = gradePiece(project, piece('front'), 'M').outline.find((c) => c.segId === 'armhole')!;
    for (const size of ['XS', 'XXL']) {
      const g = gradePiece(project, piece('front'), size).outline.find((c) => c.segId === 'armhole')!;
      for (const t of [0, 1]) {
        const a = cubicTangent(base, t);
        const b = cubicTangent(g, t);
        expect(a.x * b.y - a.y * b.x).toBeCloseTo(0, 9);
        expect(a.x * b.x + a.y * b.y).toBeGreaterThan(0);
      }
    }
  });

  it('keeps fixed-distance notches at their distance and closes the outline', () => {
    for (const s of project.sizeChart.sizes) {
      const g = gradePiece(project, piece('front'), s.id);
      const armhole = g.outline.find((c) => c.segId === 'armhole')!;
      const n = g.notches.find((x) => x.id === 'nArm')!;
      // Remaining length from the notch to the underarm must be 80 mm.
      const t = paramAtLength(armhole, g.segLengths.armhole - 80);
      expect(Math.hypot(cubicPoint(armhole, t).x - n.pos.x, cubicPoint(armhole, t).y - n.pos.y)).toBeLessThan(1e-6);
      g.outline.forEach((c, i) => expect(c.p3).toEqual(g.outline[(i + 1) % g.outline.length].p0));
    }
  });
});
