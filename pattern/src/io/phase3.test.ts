import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inflectionCount, polylineSelfIntersects, runDiagnostics, seamMatchReport } from '../grading/diagnostics';
import { getGraded } from '../grading/engine';
import { parseProject, serializeProject } from '../model/io';
import { createSampleProject } from '../model/sample';
import type { Project } from '../model/types';
import { exportDxf, importDxf } from './dxf';
import { buildPlot, plotToPdf, plotToSvg, rulesToCsv } from './plot';

const sample = createSampleProject();
const codes = (p: Project) => runDiagnostics(p).map((i) => i.code);
const edit = (fn: (p: Project) => void) => {
  const p = structuredClone(sample);
  fn(p);
  return p;
};
const piece = (p: Project, id: string) => p.pieces.find((x) => x.id === id)!;

describe('diagnostics', () => {
  it('reports only the known cap-ease drift on the sample', () => {
    const issues = runDiagnostics(sample);
    expect(issues.map((i) => `${i.code}:${i.size}`)).toEqual(['seam-ease:XL', 'seam-ease:XXL']);
  });

  it('measures seam matches in every size', () => {
    const side = seamMatchReport(sample).find((r) => r.match.id === 'sideSeam')!;
    for (const s of sample.sizeChart.sizes) expect(Math.abs(side.sizes[s.id].ease)).toBeLessThan(1e-6);
    const arm = seamMatchReport(sample).find((r) => r.match.id === 'armhole')!;
    expect(arm.sizes.M.ease).toBeCloseTo(58.4, 0);
    expect(arm.sizes.XXL.ok).toBe(false);
  });

  it('flags a flipped edge and an inverted, self-crossing outline', () => {
    // Push the front underarm far past the centre front in XL only.
    const p = edit((d) => (piece(d, 'front').points.underarm.overrides = { XL: { dx: -400, dy: 0 } }));
    const xl = runDiagnostics(p).filter((i) => i.size === 'XL' && i.pieceId === 'front');
    expect(xl.some((i) => i.code === 'outline-crossing' || i.code === 'inverted-piece')).toBe(true);
    expect(codes(p)).toContain('grade-reversal');

    // Pull the side waist inside the dart: the waist edge now runs backwards.
    const q = edit((d) => (piece(d, 'front').points.sideWaist.overrides = { XL: { dx: -200, dy: 0 } }));
    expect(runDiagnostics(q).some((i) => i.code === 'flipped-edge' && i.segId === 'waistSide' && i.size === 'XL')).toBe(true);
  });

  it('flags a formula error, a notch that falls off its edge and a notch mismatch', () => {
    expect(codes(edit((d) => { const r = d.rules[1]; if (r.kind === 'formula') r.dy = 'nonsense * 2'; }))).toContain('formula-error');
    expect(codes(edit((d) => (piece(d, 'front').notches[0].value = 205)))).toContain('notch-off-edge');
    expect(codes(edit((d) => (piece(d, 'sleeve').notches.find((n) => n.id === 'nFront')!.anchor = 'ratio')))).toContain('notch-mismatch');
  });

  it('flags a looping curve', () => {
    const p = edit((d) => {
      const seg = piece(d, 'sleeve').outline[0];
      if (seg.kind === 'cubic') {
        // Cross the handles hard so the cap curve loops in the graded sizes too.
        seg.c1 = { x: 200, y: 300 };
        seg.c2 = { x: -400, y: 300 };
      }
    });
    expect(codes(p)).toContain('curve-loop');
  });

  it('has working geometry helpers', () => {
    const bow = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
    expect(polylineSelfIntersects(bow, true)).toBe(true);
    expect(polylineSelfIntersects([bow[0], bow[2], bow[1], bow[3]], true)).toBe(false);
    const s = { p0: { x: 0, y: 0 }, c1: { x: 30, y: 60 }, c2: { x: 70, y: -60 }, p3: { x: 100, y: 0 } };
    expect(inflectionCount(s)).toBe(1);
    expect(inflectionCount({ ...s, c2: { x: 70, y: 60 } })).toBe(0);
  });

  it('keeps seam matches through a save/load round trip', () => {
    const res = parseProject(serializeProject(sample));
    expect(res.ok && res.value.seamMatches).toEqual(sample.seamMatches);
  });
});

describe('DXF', () => {
  const dxf = exportDxf(sample, ['M']);

  it('writes AAMA-style blocks, layers and annotation', () => {
    expect(dxf.startsWith('0\r\nSECTION')).toBe(true);
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
    expect(dxf.match(/\r\nBLOCK\r\n/g)).toHaveLength(3);
    expect(dxf).toContain('Piece Name: Bodice Front');
    expect(dxf).toContain('Sample Size: M');
    expect(exportDxf(sample, sample.sizeChart.sizes.map((s) => s.id)).match(/\r\nBLOCK\r\n/g)).toHaveLength(18);
  });

  it('round-trips geometry through export and import', () => {
    const res = importDxf(dxf);
    expect(res.errors).toEqual([]);
    expect(res.pieces.map((p) => p.name).sort()).toEqual(['Bodice Back', 'Bodice Front', 'Sleeve']);
    const imported: Project = { ...structuredClone(sample), pieces: res.pieces, rules: [], seamMatches: [] };
    for (const p of res.pieces) {
      const original = sample.pieces.find((x) => x.name === p.name)!;
      const a = getGraded(sample, original, 'M');
      const b = getGraded(imported, p, 'M');
      // Curves are polylines after the trip: allow 0.1% on the perimeter.
      expect(Math.abs(a.perimeter - b.perimeter) / a.perimeter).toBeLessThan(0.001);
      expect(p.notches).toHaveLength(original.notches.length);
      expect(p.drillHoles).toHaveLength(original.drillHoles.length);
      expect(p.grainline).not.toBeNull();
      expect(p.internals).toHaveLength(original.internals.length);
      expect(p.quantity).toBe(original.quantity);
    }
    // The result must itself be a valid project.
    expect(parseProject(serializeProject(imported)).ok).toBe(true);
  });

  it('imports one size from a graded file and says so', () => {
    const res = importDxf(exportDxf(sample, ['S', 'M', 'L']));
    expect(res.pieces).toHaveLength(3);
    expect(res.report.join('\n')).toMatch(/imported M only/);
  });

  it('converts inches and reports unsupported entities', () => {
    const inch = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '1', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LWPOLYLINE', '8', '1', '90', '4', '70', '1', '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10',
      '0', 'CIRCLE', '8', '1', '10', '5', '20', '5', '40', '1',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');
    const res = importDxf(inch);
    expect(res.errors).toEqual([]);
    const pts = Object.values(res.pieces[0].points);
    expect(Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))).toBeCloseTo(254, 6);
    expect(res.report.join('\n')).toMatch(/Skipped 1 unsupported CIRCLE/);
  });

  it('rejects non-DXF input', () => {
    expect(importDxf('hello world').errors.length).toBe(1);
    expect(importDxf('{"format":"gradecad-project"}').errors.length).toBe(1);
  });
});

describe('plot export', () => {
  const single = buildPlot(sample, ['M']);
  const nest = buildPlot(sample, sample.sizeChart.sizes.map((s) => s.id));

  it('writes a true-scale SVG', () => {
    const svg = plotToSvg(single);
    const m = /width="([\d.]+)mm" height="([\d.]+)mm" viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!;
    expect(m[1]).toBe(m[3]); // 1 user unit = 1 mm
    expect(m[2]).toBe(m[4]);
    expect(parseFloat(m[1])).toBeGreaterThan(900);
    expect(svg).toContain('Bodice Front');
    expect(svg).toMatch(/C[\d.]+ /); // real Bezier curves, not polylines
    expect((plotToSvg(nest).match(/<path /g) ?? []).length).toBeGreaterThan((svg.match(/<path /g) ?? []).length);
  });

  it('writes a structurally valid PDF', () => {
    const pdf = plotToPdf(nest);
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(/[^\x00-\x7f]/.test(pdf)).toBe(false);
    // Every xref entry must point at the object it names.
    const xrefAt = parseInt(/startxref\n(\d+)/.exec(pdf)![1], 10);
    expect(pdf.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const entries = [...pdf.slice(xrefAt).matchAll(/(\d{10}) 00000 n /g)].map((m) => parseInt(m[1], 10));
    expect(entries).toHaveLength(5);
    entries.forEach((off, i) => expect(pdf.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const len = parseInt(/\/Length (\d+)/.exec(pdf)![1], 10);
    const start = pdf.indexOf('stream\n') + 7;
    expect(pdf.slice(start + len, start + len + 10)).toBe('\nendstream');
  });

  it('writes the grade rule table as CSV', () => {
    const rows = rulesToCsv(sample).trim().split('\r\n');
    expect(rows).toHaveLength(sample.rules.length + 1);
    expect(rows[0].split(',').slice(0, 7)).toEqual(['rule_id', 'rule_name', 'type', 'dx_formula', 'dy_formula', 'XS_dx', 'XS_dy']);
    expect(rows.find((r) => r.startsWith('underarm,'))).toContain(',45,-6');
  });

  // Run with WRITE_EXPORTS=1 to drop sample files into ./exports for inspection.
  it.runIf(process.env.WRITE_EXPORTS)('writes sample export files', () => {
    mkdirSync('exports', { recursive: true });
    writeFileSync('exports/sample-M.svg', plotToSvg(single));
    writeFileSync('exports/sample-nest.svg', plotToSvg(nest));
    writeFileSync('exports/sample-nest.pdf', plotToPdf(nest));
    writeFileSync('exports/sample-all-sizes.dxf', exportDxf(sample, sample.sizeChart.sizes.map((s) => s.id)));
    writeFileSync('exports/sample-rules.csv', rulesToCsv(sample));
  });
});
