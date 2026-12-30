/**
 * Plot export. `buildPlot` turns graded pieces into a small device-independent
 * drawing (paths and text in mm, Y up); `plotToSvg` and `plotToPdf` write that
 * drawing out at true 1:1 scale for plotters and cutters.
 *
 * Line conventions: cut line solid, sew line dashed, internals long-dashed.
 * One size prints in black; several sizes print nested in distinct colours.
 * The PDF is a single page sized to the pattern (no tiling onto A4/Letter).
 */
import { getGraded, pieceHasSize, resolveRuleDelta } from '../grading/engine';
import type { Curve } from '../grading/engine';
import type { Project, SizeId, Vec2 } from '../model/types';

type Cmd = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number];

interface PathItem {
  kind: 'path';
  cmds: Cmd[];
  closed: boolean;
  color: string;
  /** Stroke width and dash lengths in mm. */
  width: number;
  dash?: [number, number];
}
interface TextItem {
  kind: 'text';
  at: Vec2;
  /** Cap height in mm; text is centred on `at`. */
  size: number;
  text: string;
  color: string;
}
export interface Plot {
  min: Vec2;
  max: Vec2;
  items: (PathItem | TextItem)[];
}

/** Print-safe colours for nested sizes (readable on white paper). */
const PRINT_COLORS = ['#0072b2', '#009e73', '#000000', '#b8860b', '#d55e00', '#cc0033', '#7b3fa0', '#555555'];
const MARGIN = 10;

function curvePath(curves: Curve[], off: Vec2): Cmd[] {
  if (curves.length === 0) return [];
  const cmds: Cmd[] = [['M', curves[0].p0.x + off.x, curves[0].p0.y + off.y]];
  for (const c of curves) {
    if (c.kind === 'line') cmds.push(['L', c.p3.x + off.x, c.p3.y + off.y]);
    else cmds.push(['C', c.c1.x + off.x, c.c1.y + off.y, c.c2.x + off.x, c.c2.y + off.y, c.p3.x + off.x, c.p3.y + off.y]);
  }
  return cmds;
}
const polyPath = (pts: Vec2[], off: Vec2): Cmd[] => pts.map((p, i) => [i === 0 ? 'M' : 'L', p.x + off.x, p.y + off.y] as Cmd);

export function buildPlot(project: Project, sizes: SizeId[]): Plot {
  const items: Plot['items'] = [];
  const nested = sizes.length > 1;
  const chart = project.sizeChart;

  for (const piece of project.pieces) {
    const off = piece.placement;
    const pieceSizes = sizes.filter((s) => pieceHasSize(piece, s));
    for (const size of pieceSizes) {
      const g = getGraded(project, piece, size);
      const idx = chart.sizes.findIndex((s) => s.id === size);
      const color = nested ? PRINT_COLORS[Math.max(0, idx) % PRINT_COLORS.length] : '#000000';
      const line = (a: Vec2, b: Vec2, width = 0.25) =>
        items.push({ kind: 'path', cmds: polyPath([a, b], off), closed: false, color, width });

      if (g.cutLine.length >= 3) items.push({ kind: 'path', cmds: polyPath(g.cutLine, off), closed: true, color, width: 0.35 });
      items.push({ kind: 'path', cmds: curvePath(g.outline, off), closed: true, color, width: 0.25, dash: [3, 2] });
      for (const internal of g.internals) {
        items.push({ kind: 'path', cmds: curvePath(internal.curves, off), closed: false, color, width: 0.2, dash: [8, 3] });
      }
      for (const n of g.notches) {
        const nx = -n.tangent.y;
        const ny = n.tangent.x;
        for (const o of n.style === 'double' ? [-3, 3] : [0]) {
          const c = { x: n.pos.x + n.tangent.x * o, y: n.pos.y + n.tangent.y * o };
          line({ x: c.x - nx * 4, y: c.y - ny * 4 }, { x: c.x + nx * 4, y: c.y + ny * 4 }, 0.35);
        }
      }
      for (const d of piece.drillHoles) {
        const p = g.points[d.pointId];
        if (!p) continue;
        line({ x: p.x - 3, y: p.y }, { x: p.x + 3, y: p.y });
        line({ x: p.x, y: p.y - 3 }, { x: p.x, y: p.y + 3 });
      }
    }

    // Grainline and label once per piece, from the largest exported size.
    const labelSize = pieceSizes[pieceSizes.length - 1];
    if (!labelSize) continue;
    const g = getGraded(project, piece, labelSize);
    const black = '#000000';
    if (piece.grainline) {
      const a = g.points[piece.grainline.from];
      const b = g.points[piece.grainline.to];
      if (a && b) {
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const head = (p: Vec2, dir: number): Vec2[] => [
          { x: p.x + Math.cos(dir + 0.4) * 8, y: p.y + Math.sin(dir + 0.4) * 8 },
          p,
          { x: p.x + Math.cos(dir - 0.4) * 8, y: p.y + Math.sin(dir - 0.4) * 8 },
        ];
        items.push({ kind: 'path', cmds: polyPath([a, b], off), closed: false, color: black, width: 0.25 });
        items.push({ kind: 'path', cmds: polyPath(head(b, ang + Math.PI), off), closed: false, color: black, width: 0.25 });
        items.push({ kind: 'path', cmds: polyPath(head(a, ang), off), closed: false, color: black, width: 0.25 });
      }
    }
    const pts = g.outline.map((c) => c.p0);
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length + off.x;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length + off.y;
    const sizeText = pieceSizes.length > 1 ? `${pieceSizes[0]}-${pieceSizes[pieceSizes.length - 1]}` : pieceSizes[0];
    items.push({ kind: 'text', at: { x: cx, y: cy + 6 }, size: 6, text: piece.name, color: black });
    items.push({ kind: 'text', at: { x: cx, y: cy - 3 }, size: 4, text: `Size ${sizeText} - Cut ${piece.quantity} - ${piece.fabric}`, color: black });
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const it of items) {
    if (it.kind !== 'path') continue;
    for (const c of it.cmds) {
      for (let i = 1; i < c.length; i += 2) {
        minX = Math.min(minX, c[i] as number);
        maxX = Math.max(maxX, c[i] as number);
        minY = Math.min(minY, c[i + 1] as number);
        maxY = Math.max(maxY, c[i + 1] as number);
      }
    }
  }
  if (!Number.isFinite(minX)) return { min: { x: 0, y: 0 }, max: { x: 100, y: 100 }, items };
  return { min: { x: minX - MARGIN, y: minY - MARGIN }, max: { x: maxX + MARGIN, y: maxY + MARGIN }, items };
}

// ------------------------------------------------------------------------ SVG

const f2 = (v: number) => parseFloat(v.toFixed(2)).toString();
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 1:1 SVG: width/height are in mm and one user unit is one millimetre. */
export function plotToSvg(plot: Plot): string {
  const W = plot.max.x - plot.min.x;
  const H = plot.max.y - plot.min.y;
  const X = (x: number) => f2(x - plot.min.x);
  const Y = (y: number) => f2(plot.max.y - y); // SVG Y runs down
  const out = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f2(W)}mm" height="${f2(H)}mm" viewBox="0 0 ${f2(W)} ${f2(H)}">`,
    `<g fill="none" stroke-linejoin="round" stroke-linecap="round">`,
  ];
  for (const it of plot.items) {
    if (it.kind === 'text') {
      out.push(
        `<text x="${X(it.at.x)}" y="${Y(it.at.y)}" font-family="Helvetica, Arial, sans-serif" font-size="${it.size}" text-anchor="middle" fill="${it.color}" stroke="none">${xml(it.text)}</text>`,
      );
      continue;
    }
    const d = it.cmds
      .map((c) =>
        c[0] === 'C' ? `C${X(c[1])} ${Y(c[2])} ${X(c[3])} ${Y(c[4])} ${X(c[5])} ${Y(c[6])}` : `${c[0]}${X(c[1])} ${Y(c[2])}`,
      )
      .join('');
    const dash = it.dash ? ` stroke-dasharray="${it.dash[0]} ${it.dash[1]}"` : '';
    out.push(`<path d="${d}${it.closed ? 'Z' : ''}" stroke="${it.color}" stroke-width="${it.width}"${dash}/>`);
  }
  out.push('</g>', '</svg>');
  return out.join('\n');
}

// ------------------------------------------------------------------------ PDF

const PT_PER_MM = 72 / 25.4;
/** The built-in Helvetica font only covers basic Latin; anything else becomes "-". */
const pdfText = (s: string) => s.replace(/[^\x20-\x7e]/g, '-').replace(/([\\()])/g, '\\$1');

/**
 * Minimal single-page vector PDF (PDF 1.4, ASCII only, built-in Helvetica).
 * The page is exactly the size of the plot, so printing at 100% is true scale.
 */
export function plotToPdf(plot: Plot): string {
  const k = PT_PER_MM;
  const W = (plot.max.x - plot.min.x) * k;
  const H = (plot.max.y - plot.min.y) * k;
  const X = (x: number) => f2((x - plot.min.x) * k);
  const Y = (y: number) => f2((y - plot.min.y) * k); // PDF Y runs up, like the pattern
  const rgb = (hex: string) =>
    [1, 3, 5].map((i) => f2(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

  const ops: string[] = ['1 J 1 j'];
  for (const it of plot.items) {
    if (it.kind === 'text') {
      const size = it.size * k;
      const width = it.text.length * size * 0.5; // average Helvetica advance
      ops.push(`BT /F1 ${f2(size)} Tf ${rgb(it.color)} rg ${f2((it.at.x - plot.min.x) * k - width / 2)} ${Y(it.at.y)} Td (${pdfText(it.text)}) Tj ET`);
      continue;
    }
    ops.push(`${rgb(it.color)} RG ${f2(it.width * k)} w ${it.dash ? `[${f2(it.dash[0] * k)} ${f2(it.dash[1] * k)}]` : '[]'} 0 d`);
    for (const c of it.cmds) {
      if (c[0] === 'C') ops.push(`${X(c[1])} ${Y(c[2])} ${X(c[3])} ${Y(c[4])} ${X(c[5])} ${Y(c[6])} c`);
      else ops.push(`${X(c[1])} ${Y(c[2])} ${c[0] === 'M' ? 'm' : 'l'}`);
    }
    ops.push(it.closed ? 's' : 'S');
  }
  const stream = ops.join('\n');

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(W)} ${f2(H)}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

// ------------------------------------------------------------------------ CSV

/** Grade rule table: one row per rule, resolved dX/dY for every size. */
export function rulesToCsv(project: Project): string {
  const chart = project.sizeChart;
  const q = (v: string | number) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const rows = [
    ['rule_id', 'rule_name', 'type', 'dx_formula', 'dy_formula', ...chart.sizes.flatMap((s) => [`${s.id}_dx`, `${s.id}_dy`])],
    ...project.rules.map((rule) => [
      rule.id,
      rule.name,
      rule.kind,
      rule.kind === 'formula' ? rule.dx : '',
      rule.kind === 'formula' ? rule.dy : '',
      ...chart.sizes.flatMap((s) => {
        const d = resolveRuleDelta(rule, s.id, chart);
        return [r2(d.dx), r2(d.dy)];
      }),
    ]),
  ];
  return rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
