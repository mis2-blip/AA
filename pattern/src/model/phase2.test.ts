import { describe, expect, it } from 'vitest';
import { lineToCubic } from '../geometry/bezier';
import { offsetOutline, signedArea2 } from '../geometry/offset';
import { gradePiece, gradePieceAt, scrubLabel } from '../grading/engine';
import { mergeRules, parseProject, parseRules, serializeProject, serializeRules } from './io';
import { createSampleProject } from './sample';

const project = createSampleProject();
const piece = (id: string) => project.pieces.find((p) => p.id === id)!;
const area = (pts: { x: number; y: number }[]) => Math.abs(signedArea2(pts)) / 2;

const square = (pts: [number, number][], d: number | number[]) =>
  pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length];
    return {
      curve: lineToCubic({ x: p[0], y: p[1] }, { x: q[0], y: q[1] }),
      distance: Array.isArray(d) ? d[i] : d,
      straight: true,
    };
  });

describe('seam allowance offset', () => {
  const ccw: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
  it('offsets outward with mitred corners in either winding', () => {
    expect(area(offsetOutline(square(ccw, 10)))).toBeCloseTo(120 * 120, 6);
    expect(area(offsetOutline(square([...ccw].reverse(), 10)))).toBeCloseTo(120 * 120, 6);
  });
  it('supports a different allowance per edge, including zero', () => {
    // bottom 10, right 0, top 20, left 0 -> 100 wide, 130 tall
    expect(area(offsetOutline(square(ccw, [10, 0, 20, 0])))).toBeCloseTo(100 * 130, 6);
  });
  it('trims concave corners instead of overlapping', () => {
    // L-shape: 100x100 with a 50x50 bite out of the top-right; offset 10.
    const L: [number, number][] = [[0, 0], [100, 0], [100, 50], [50, 50], [50, 100], [0, 100]];
    // Expanded L = 120x120 minus the bite, which moves to (60..110, 60..110): still 50x50.
    expect(area(offsetOutline(square(L, 10)))).toBeCloseTo(120 * 120 - 50 * 50, 6);
  });
  it('gives every sample piece a cut line larger than its stitch line', () => {
    for (const pc of project.pieces)
      for (const s of ['XS', 'M', 'XXL']) {
        const g = gradePiece(project, pc, s);
        const stitch = g.outline.map((c) => c.p0);
        expect(g.cutLine.length).toBeGreaterThan(stitch.length);
        expect(area(g.cutLine)).toBeGreaterThan(area(stitch));
        for (const p of g.cutLine) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      }
  });
});

describe('grade scrubbing', () => {
  it('matches real sizes at whole positions', () => {
    expect(gradePieceAt(project, piece('front'), 5).points.underarm).toEqual(gradePiece(project, piece('front'), 'XXL').points.underarm);
    expect(gradePieceAt(project, piece('front'), 2).points.underarm).toEqual({ x: 250, y: 230 });
  });
  it('interpolates between sizes and extrapolates past the ends', () => {
    // L underarm dx 15, XL 30, XXL 45
    expect(gradePieceAt(project, piece('front'), 3.5).points.underarm.x).toBeCloseTo(250 + 22.5, 9);
    expect(gradePieceAt(project, piece('front'), 6).points.underarm.x).toBeCloseTo(250 + 60, 9);
    expect(gradePieceAt(project, piece('front'), -1).points.underarm.x).toBeCloseTo(250 - 30, 9);
  });
  it('labels positions', () => {
    expect(scrubLabel(project.sizeChart, 3)).toBe('L');
    expect(scrubLabel(project.sizeChart, 3.4)).toBe('L → XL 40%');
    expect(scrubLabel(project.sizeChart, 5.5)).toBe('beyond XXL +50%');
  });
});

describe('project files', () => {
  it('round-trips a project unchanged', () => {
    const res = parseProject(serializeProject(project));
    expect(res.ok && res.warnings).toEqual([]);
    expect(res.ok && res.value).toEqual(project);
  });
  it('rejects files that are not projects', () => {
    expect(parseProject('{ nope').ok).toBe(false);
    expect(parseProject('{"format":"other"}').ok).toBe(false);
  });
  it('reports broken references and repairs missing rules', () => {
    const broken = structuredClone(project);
    broken.pieces[0].outline[0].from = 'ghost';
    const res = parseProject(serializeProject(broken));
    expect(!res.ok && res.errors.join(' ')).toMatch(/missing point/);

    const orphan = structuredClone(project);
    orphan.rules = orphan.rules.filter((r) => r.id !== 'underarm');
    const res2 = parseProject(serializeProject(orphan));
    expect(res2.ok && res2.warnings.length).toBe(2);
    expect(res2.ok && res2.value.pieces[0].points.underarm.ruleId).toBeNull();
  });
  it('round-trips and merges rule libraries', () => {
    const res = parseRules(serializeRules(project.rules));
    expect(res.ok && res.value).toEqual(project.rules);
    const merged = mergeRules(project.rules, [
      { id: 'zero', name: 'Zero v2', kind: 'formula', dx: '0', dy: '0' },
      { id: 'brand_new', name: 'New', kind: 'formula', dx: '1', dy: '1' },
    ]);
    expect(merged).toMatchObject({ added: 1, replaced: 1 });
    expect(merged.rules).toHaveLength(project.rules.length + 1);
  });
});
