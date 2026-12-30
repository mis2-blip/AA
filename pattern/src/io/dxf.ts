/**
 * DXF import/export following the AAMA / ASTM D6673 pattern-data conventions
 * as far as this app's model allows.
 *
 * Conventions used (both directions)
 *   - R12 ASCII DXF, millimetres, one BLOCK per piece per size.
 *   - Layers: 1 cut line (piece boundary), 14 sew line, 4 notches (POINT),
 *     7 grain line (LINE), 8 internal lines, 13 drill holes (POINT).
 *   - Piece annotation as TEXT on layer 1: "Piece Name:", "Size:",
 *     "Quantity:", "Material:", plus "Sample Size:" on export.
 *
 * Deliberate limits, reported rather than hidden
 *   - Export: curves are written as polylines (DXF R12 has no Bezier), and
 *     graded sizes are written as one block per size. No .RUL grade-rule
 *     file is produced.
 *   - Import: geometry comes in as straight segments with no grade rules.
 *     When a file holds several sizes of a piece only one is imported.
 *     Arcs, splines and polyline bulges are skipped and counted.
 */
import { flattenCubic } from '../geometry/bezier';
import { distToSegment } from '../geometry/vec';
import { getGraded, pieceHasSize } from '../grading/engine';
import type { Curve } from '../grading/engine';
import { uid } from '../model/types';
import type { PatternPoint, Piece, Project, Segment, SizeId, Vec2 } from '../model/types';

export const LAYER = { cut: '1', notch: '4', grain: '7', internal: '8', drill: '13', sew: '14' } as const;

// ===================================================================== export

const num = (v: number) => (Math.abs(v) < 5e-5 ? '0' : parseFloat(v.toFixed(4)).toString());
const blockName = (pieceName: string, size: string) =>
  `${pieceName}_${size}`.toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').slice(0, 31);

class DxfWriter {
  private out: string[] = [];
  pair(code: number, value: string | number) {
    this.out.push(String(code), String(value));
  }
  polyline(layer: string, pts: Vec2[], closed: boolean) {
    this.pair(0, 'POLYLINE');
    this.pair(8, layer);
    this.pair(66, 1);
    this.pair(70, closed ? 1 : 0);
    for (const p of pts) {
      this.pair(0, 'VERTEX');
      this.pair(8, layer);
      this.pair(10, num(p.x));
      this.pair(20, num(p.y));
      this.pair(30, 0);
    }
    this.pair(0, 'SEQEND');
    this.pair(8, layer);
  }
  line(layer: string, a: Vec2, b: Vec2) {
    this.pair(0, 'LINE');
    this.pair(8, layer);
    this.pair(10, num(a.x));
    this.pair(20, num(a.y));
    this.pair(30, 0);
    this.pair(11, num(b.x));
    this.pair(21, num(b.y));
    this.pair(31, 0);
  }
  point(layer: string, p: Vec2, angleDeg?: number) {
    this.pair(0, 'POINT');
    this.pair(8, layer);
    this.pair(10, num(p.x));
    this.pair(20, num(p.y));
    this.pair(30, 0);
    if (angleDeg !== undefined) this.pair(50, num(angleDeg));
  }
  text(layer: string, p: Vec2, height: number, value: string) {
    this.pair(0, 'TEXT');
    this.pair(8, layer);
    this.pair(10, num(p.x));
    this.pair(20, num(p.y));
    this.pair(30, 0);
    this.pair(40, height);
    this.pair(1, value.replace(/[\r\n]+/g, ' '));
  }
  toString() {
    return this.out.join('\r\n') + '\r\n';
  }
}

/** Flatten curves to one polyline; `closed` drops the duplicated end point. */
function curvesToPolyline(curves: Curve[], closed: boolean): Vec2[] {
  const pts: Vec2[] = [];
  curves.forEach((c, i) => {
    const part = flattenCubic(c, c.kind === 'line' ? 1 : 32);
    pts.push(...(i === 0 ? part : part.slice(1)));
  });
  if (closed && pts.length > 1) pts.pop();
  return pts;
}

/** Export the given sizes of every piece. Sizes of a piece nest at its placement. */
export function exportDxf(project: Project, sizes: SizeId[]): string {
  const w = new DxfWriter();
  const blocks: { name: string; at: Vec2 }[] = [];

  w.pair(0, 'SECTION');
  w.pair(2, 'HEADER');
  w.pair(9, '$ACADVER');
  w.pair(1, 'AC1009');
  w.pair(9, '$INSUNITS');
  w.pair(70, 4); // millimetres
  w.pair(9, '$MEASUREMENT');
  w.pair(70, 1); // metric
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'TABLES');
  w.pair(0, 'TABLE');
  w.pair(2, 'LAYER');
  w.pair(70, Object.keys(LAYER).length);
  for (const name of Object.values(LAYER)) {
    w.pair(0, 'LAYER');
    w.pair(2, name);
    w.pair(70, 0);
    w.pair(62, 7);
    w.pair(6, 'CONTINUOUS');
  }
  w.pair(0, 'ENDTAB');
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'BLOCKS');
  for (const piece of project.pieces) {
    for (const size of sizes) {
      if (!pieceHasSize(piece, size)) continue;
      const g = getGraded(project, piece, size);
      const name = blockName(piece.name, size);
      blocks.push({ name, at: piece.placement });
      w.pair(0, 'BLOCK');
      w.pair(8, '0');
      w.pair(2, name);
      w.pair(70, 0);
      w.pair(10, 0);
      w.pair(20, 0);
      w.pair(30, 0);
      w.pair(3, name);

      const sew = curvesToPolyline(g.outline, true);
      w.polyline(LAYER.cut, g.cutLine.length >= 3 ? g.cutLine : sew, true);
      w.polyline(LAYER.sew, sew, true);
      for (const internal of g.internals) w.polyline(LAYER.internal, curvesToPolyline(internal.curves, false), false);
      for (const n of g.notches) {
        w.point(LAYER.notch, n.pos, (Math.atan2(n.tangent.y, n.tangent.x) * 180) / Math.PI + 90);
      }
      for (const d of piece.drillHoles) {
        const p = g.points[d.pointId];
        if (p) w.point(LAYER.drill, p);
      }
      if (piece.grainline) {
        const a = g.points[piece.grainline.from];
        const b = g.points[piece.grainline.to];
        if (a && b) w.line(LAYER.grain, a, b);
      }

      const xs = sew.map((p) => p.x);
      const ys = sew.map((p) => p.y);
      const at = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      const lines = [
        `Piece Name: ${piece.name}`,
        `Size: ${size}`,
        `Sample Size: ${project.sizeChart.baseSize}`,
        `Quantity: ${piece.quantity}`,
        `Material: ${piece.fabric}`,
      ];
      lines.forEach((t, i) => w.text(LAYER.cut, { x: at.x, y: at.y - i * 8 }, 5, t));

      w.pair(0, 'ENDBLK');
      w.pair(8, '0');
    }
  }
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');
  for (const b of blocks) {
    w.pair(0, 'INSERT');
    w.pair(8, '0');
    w.pair(2, b.name);
    w.pair(10, num(b.at.x));
    w.pair(20, num(b.at.y));
    w.pair(30, 0);
  }
  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');
  return w.toString();
}

// ===================================================================== import

interface Rec {
  type: string;
  pairs: [number, string][];
}
interface Ent {
  type: 'polyline' | 'line' | 'point' | 'text';
  layer: string;
  pts: Vec2[];
  closed: boolean;
  text: string;
}

export interface DxfImportResult {
  pieces: Piece[];
  /** Human-readable account of what was imported, assumed, repaired or skipped. */
  report: string[];
  /** Fatal problems; when non-empty nothing should be imported. */
  errors: string[];
}

const first = (r: Rec, code: number) => r.pairs.find((p) => p[0] === code)?.[1];
const numOf = (r: Rec, code: number) => parseFloat(first(r, code) ?? '0') || 0;

function readRecords(text: string): Rec[] | null {
  const lines = text.split(/\r\n|\r|\n/);
  const recs: Rec[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) return lines[i].trim() === '' ? recs : null;
    const value = lines[i + 1].trim();
    if (code === 0) recs.push({ type: value.toUpperCase(), pairs: [] });
    else if (recs.length > 0) recs[recs.length - 1].pairs.push([code, value]);
  }
  return recs;
}

const samePoint = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
const polyArea = (pts: Vec2[]) => Math.abs(pts.reduce((s, p, i) => s + p.x * pts[(i + 1) % pts.length].y - pts[(i + 1) % pts.length].x * p.y, 0)) / 2;

/**
 * Read a DXF into pieces. `startX` is where the first piece is laid out;
 * pieces are placed in a row so they never land on top of existing ones.
 */
export function importDxf(text: string, startX = 0): DxfImportResult {
  const report: string[] = [];
  const recs = readRecords(text);
  if (!recs || !recs.some((r) => r.type === 'SECTION')) {
    return { pieces: [], report, errors: ['This does not look like an ASCII DXF file (binary DXF and DWG are not supported).'] };
  }

  // ---- pass 1: units, blocks and their entities
  let unit = 1;
  let unitsDeclared = false;
  let section = '';
  let block: { name: string; ents: Ent[] } | null = null;
  const blocks: { name: string; ents: Ent[] }[] = [];
  const loose: Ent[] = [];
  const skipped = new Map<string, number>();
  let bulges = 0;
  let poly: Ent | null = null;

  for (const r of recs) {
    if (r.type === 'SECTION') {
      section = (first(r, 2) ?? '').toUpperCase();
      if (section === 'HEADER') {
        r.pairs.forEach((p, i) => {
          if (p[0] === 9 && p[1].toUpperCase() === '$INSUNITS') {
            const code = parseInt(r.pairs[i + 1]?.[1] ?? '', 10);
            const factor = ({ 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 } as Record<number, number>)[code];
            if (factor) {
              unit = factor;
              unitsDeclared = true;
            }
          }
          if (p[0] === 9 && p[1].toUpperCase() === '$MEASUREMENT' && !unitsDeclared) {
            if (r.pairs[i + 1]?.[1].trim() === '0') {
              unit = 25.4;
              unitsDeclared = true;
            }
          }
        });
      }
      continue;
    }
    if (r.type === 'ENDSEC') {
      section = '';
      continue;
    }
    if (section !== 'BLOCKS' && section !== 'ENTITIES') continue;
    if (r.type === 'BLOCK') {
      block = { name: first(r, 2) ?? first(r, 3) ?? `BLOCK${blocks.length + 1}`, ents: [] };
      continue;
    }
    if (r.type === 'ENDBLK') {
      if (block && !block.name.startsWith('*')) blocks.push(block);
      block = null;
      continue;
    }
    const target = section === 'BLOCKS' ? block?.ents : loose;
    if (!target) continue;
    const layer = first(r, 8) ?? '0';
    const P = (cx: number, cy: number): Vec2 => ({ x: numOf(r, cx) * unit, y: numOf(r, cy) * unit });

    switch (r.type) {
      case 'POLYLINE':
        poly = { type: 'polyline', layer, pts: [], closed: (parseInt(first(r, 70) ?? '0', 10) & 1) === 1, text: '' };
        target.push(poly);
        break;
      case 'VERTEX':
        if (poly) {
          poly.pts.push(P(10, 20));
          if (numOf(r, 42) !== 0) bulges++;
        }
        break;
      case 'SEQEND':
        poly = null;
        break;
      case 'LWPOLYLINE': {
        const e: Ent = { type: 'polyline', layer, pts: [], closed: (parseInt(first(r, 70) ?? '0', 10) & 1) === 1, text: '' };
        let x: number | null = null;
        for (const [code, value] of r.pairs) {
          if (code === 10) x = parseFloat(value) * unit;
          else if (code === 20 && x !== null) {
            e.pts.push({ x, y: parseFloat(value) * unit });
            x = null;
          } else if (code === 42 && parseFloat(value) !== 0) bulges++;
        }
        target.push(e);
        break;
      }
      case 'LINE':
        target.push({ type: 'line', layer, pts: [P(10, 20), P(11, 21)], closed: false, text: '' });
        break;
      case 'POINT':
        target.push({ type: 'point', layer, pts: [P(10, 20)], closed: false, text: '' });
        break;
      case 'TEXT':
      case 'MTEXT':
        target.push({ type: 'text', layer, pts: [P(10, 20)], closed: false, text: first(r, 1) ?? '' });
        break;
      case 'INSERT':
        break; // placement only; pieces are laid out afresh
      default:
        skipped.set(r.type, (skipped.get(r.type) ?? 0) + 1);
    }
  }

  report.push(unitsDeclared ? `Units: converted to mm (×${unit}).` : 'Units are not declared in the file; assumed millimetres.');
  const groups = blocks.length > 0 ? blocks : loose.length > 0 ? [{ name: 'DXF piece', ents: loose }] : [];
  if (blocks.length === 0 && loose.length > 0) report.push('No BLOCK definitions found; treated all loose entities as one piece.');
  if (groups.length === 0) return { pieces: [], report, errors: ['The file contains no pattern geometry (no blocks or entities).'] };

  // ---- pass 2: one candidate piece per block
  interface Candidate {
    name: string;
    size: string;
    sample: string;
    piece: Piece;
    width: number;
    minX: number;
    minY: number;
  }
  const candidates: Candidate[] = [];

  for (const b of groups) {
    const meta: Record<string, string> = {};
    for (const e of b.ents) {
      const m = e.type === 'text' ? /^\s*(piece name|size|sample size|quantity|material)\s*:\s*(.*)$/i.exec(e.text) : null;
      if (m) meta[m[1].toLowerCase()] = m[2].trim();
    }
    const name = meta['piece name'] || b.name;

    // Normalise polylines: an explicit closing vertex also means "closed".
    const polys = b.ents.filter((e) => e.type === 'polyline' && e.pts.length >= 2);
    for (const p of polys) {
      if (p.pts.length > 2 && samePoint(p.pts[0], p.pts[p.pts.length - 1])) {
        p.pts.pop();
        p.closed = true;
      }
      p.pts = p.pts.filter((pt, i) => i === 0 || !samePoint(pt, p.pts[i - 1]));
    }
    const closed = polys.filter((p) => p.closed && p.pts.length >= 3);
    const biggest = (list: Ent[]) => [...list].sort((x, y) => polyArea(y.pts) - polyArea(x.pts))[0];
    const sew = biggest(closed.filter((p) => p.layer === LAYER.sew));
    const cut = biggest(closed.filter((p) => p.layer === LAYER.cut));
    const outline = sew ?? cut ?? biggest(closed);
    if (!outline) {
      report.push(`"${name}": skipped, no closed boundary polyline found.`);
      continue;
    }
    if (!sew && !cut) report.push(`"${name}": no layer 1 or 14 boundary; used the largest closed polyline (layer ${outline.layer}).`);
    else if (sew && cut) report.push(`"${name}": used the sew line (layer 14); the cut line was not imported, so seam allowance is 0 until you set it.`);
    else if (cut) report.push(`"${name}": only a cut line (layer 1) exists; it was imported as the outline with seam allowance 0.`);

    const points: Record<string, PatternPoint> = {};
    const addPoint = (p: Vec2, label: string): string => {
      const id = `p${Object.keys(points).length + 1}`;
      points[id] = { id, label, x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000, ruleId: null };
      return id;
    };
    const ids = outline.pts.map((p, i) => addPoint(p, `P${i + 1}`));
    const outlineSegs: Segment[] = ids.map((id, i) => ({ id: `e${i + 1}`, kind: 'line', from: id, to: ids[(i + 1) % ids.length] }));

    const piece: Piece = {
      id: uid('dxf'),
      name,
      quantity: Math.max(1, parseInt(meta.quantity ?? '1', 10) || 1),
      fabric: meta.material ?? '',
      placement: { x: 0, y: 0 },
      points,
      outline: outlineSegs,
      internals: [],
      notches: [],
      darts: [],
      drillHoles: [],
      grainline: null,
      seamAllowance: 0,
    };

    let ignored = 0;
    for (const e of b.ents) {
      if (e === outline || e === sew || e === cut || e.type === 'text') continue;
      if ((e.type === 'polyline' || e.type === 'line') && e.layer === LAYER.internal && e.pts.length >= 2) {
        const pid = e.pts.map((p) => addPoint(p, 'Internal'));
        const segs: Segment[] = [];
        for (let i = 0; i + 1 < pid.length; i++) segs.push({ id: `i${piece.internals.length + 1}_${i + 1}`, kind: 'line', from: pid[i], to: pid[i + 1] });
        if (e.closed && pid.length > 2) segs.push({ id: `i${piece.internals.length + 1}_${pid.length}`, kind: 'line', from: pid[pid.length - 1], to: pid[0] });
        piece.internals.push({ id: `int${piece.internals.length + 1}`, name: `Internal ${piece.internals.length + 1}`, kind: 'internal', segments: segs });
      } else if (e.type === 'line' && e.layer === LAYER.grain && !piece.grainline) {
        piece.grainline = { from: addPoint(e.pts[0], 'Grain'), to: addPoint(e.pts[1], 'Grain') };
      } else if (e.type === 'point' && e.layer === LAYER.drill) {
        piece.drillHoles.push({ id: `drill${piece.drillHoles.length + 1}`, pointId: addPoint(e.pts[0], 'Drill') });
      } else if (e.type === 'point' && e.layer === LAYER.notch) {
        // Attach the notch to the nearest outline edge, by distance from its start.
        let best = { d: Infinity, i: 0 };
        outline.pts.forEach((a, i) => {
          const d = distToSegment(e.pts[0], a, outline.pts[(i + 1) % outline.pts.length]);
          if (d < best.d) best = { d, i };
        });
        if (best.d <= 30) {
          const a = outline.pts[best.i];
          piece.notches.push({
            id: `n${piece.notches.length + 1}`,
            segmentId: `e${best.i + 1}`,
            anchor: 'fromStart',
            value: Math.round(Math.hypot(e.pts[0].x - a.x, e.pts[0].y - a.y) * 100) / 100,
            style: 'single',
          });
        } else ignored++;
      } else ignored++;
    }
    if (ignored > 0) report.push(`"${name}": ${ignored} entit${ignored === 1 ? 'y' : 'ies'} on unrecognised layers were ignored.`);

    const xs = outline.pts.map((p) => p.x);
    const ys = outline.pts.map((p) => p.y);
    candidates.push({
      name,
      size: meta.size ?? '',
      sample: meta['sample size'] ?? '',
      piece,
      width: Math.max(...xs) - Math.min(...xs),
      minX: Math.min(...xs),
      minY: Math.min(...ys),
    });
  }

  // ---- pass 3: one size per piece name (graded nests are not converted to rules)
  const byName = new Map<string, Candidate[]>();
  for (const c of candidates) byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
  const pieces: Piece[] = [];
  let cursor = startX;
  for (const [name, list] of byName) {
    const chosen = list.find((c) => c.sample && c.size === c.sample) ?? list[0];
    if (list.length > 1) {
      const others = list.filter((c) => c !== chosen).map((c) => c.size || '?');
      report.push(`"${name}": the file has ${list.length} sizes; imported ${chosen.size || 'the first'} only. Grading (${others.join(', ')}) was not converted to rules.`);
    }
    chosen.piece.placement = { x: Math.round(cursor - chosen.minX), y: Math.round(-chosen.minY) };
    cursor += chosen.width + 60;
    pieces.push(chosen.piece);
  }

  if (bulges > 0) report.push(`${bulges} polyline arc segment(s) (bulges) were imported as straight lines.`);
  for (const [type, n] of skipped) report.push(`Skipped ${n} unsupported ${type} entit${n === 1 ? 'y' : 'ies'}.`);
  const vertexCount = pieces.reduce((s, p) => s + p.outline.length, 0);
  report.unshift(`Imported ${pieces.length} piece(s), ${vertexCount} outline points. Curves arrive as straight segments and points have no grade rules yet.`);
  return { pieces, report, errors: pieces.length === 0 ? ['No usable pieces were found in the file.'] : [] };
}
