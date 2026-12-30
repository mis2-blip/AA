/**
 * Canvas 2D renderer. Stateless: given app state and a viewport it repaints
 * the whole scene. Draw order is grid -> nest sizes -> active size -> points
 * -> selection overlays, so the size being edited is always on top.
 */
import { runDiagnostics } from '../grading/diagnostics';
import { getGraded, gradePieceAt, pieceHasSize } from '../grading/engine';
import type { Curve, GradedPiece } from '../grading/engine';
import type { Piece, Vec2 } from '../model/types';
import type { AppState } from '../state/store';
import { nestOffset, selectedPoints, visibleHandles } from './scene';
import { screenToWorld, worldToScreen } from './viewport';
import type { Viewport } from './viewport';

const C = {
  bg: '#13161b',
  gridMinor: '#1b2027',
  gridMajor: '#262d37',
  axis: '#3a4453',
  internal: '#8b98a9',
  pointRule: '#60a5fa',
  pointNone: '#7c8797',
  pointOverride: '#e879f9',
  selected: '#fb923c',
  handle: '#fbbf24',
  label: '#aab4c2',
};

type ToScreen = (v: Vec2) => Vec2;

function tracePath(ctx: CanvasRenderingContext2D, curves: Curve[], S: ToScreen, closed: boolean) {
  if (curves.length === 0) return;
  ctx.beginPath();
  const start = S(curves[0].p0);
  ctx.moveTo(start.x, start.y);
  for (const c of curves) {
    const p3 = S(c.p3);
    if (c.kind === 'line') ctx.lineTo(p3.x, p3.y);
    else {
      const c1 = S(c.c1);
      const c2 = S(c.c2);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p3.x, p3.y);
    }
  }
  if (closed) ctx.closePath();
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, vp: Viewport) {
  const steps = [1, 5, 10, 50, 100, 500, 1000, 5000];
  const idx = Math.max(0, steps.findIndex((s) => s * vp.scale >= 9));
  const minor = steps[idx === -1 ? steps.length - 2 : idx];
  const major = steps[Math.min(steps.length - 1, (idx === -1 ? steps.length - 2 : idx) + 1)];
  const tl = screenToWorld(vp, { x: 0, y: 0 });
  const br = screenToWorld(vp, { x: w, y: h });

  const lines = (step: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
      const sx = Math.round(x * vp.scale + vp.tx) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = Math.floor(br.y / step) * step; y <= tl.y; y += step) {
      const sy = Math.round(-y * vp.scale + vp.ty) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();
  };
  lines(minor, C.gridMinor);
  lines(major, C.gridMajor);

  // World axes
  ctx.strokeStyle = C.axis;
  ctx.beginPath();
  ctx.moveTo(Math.round(vp.tx) + 0.5, 0);
  ctx.lineTo(Math.round(vp.tx) + 0.5, h);
  ctx.moveTo(0, Math.round(vp.ty) + 0.5);
  ctx.lineTo(w, Math.round(vp.ty) + 0.5);
  ctx.stroke();
}

function drawNotches(ctx: CanvasRenderingContext2D, g: GradedPiece, S: ToScreen, vp: Viewport, color: string) {
  const half = Math.max(4, 4 * vp.scale);
  const gap = Math.max(3, 3 * vp.scale);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const n of g.notches) {
    const p = S(n.pos);
    // Tangent in screen space (Y flipped); the tick is drawn across the seam.
    const tx = n.tangent.x;
    const ty = -n.tangent.y;
    const offsets = n.style === 'double' ? [-gap, gap] : [0];
    for (const o of offsets) {
      const cx = p.x + tx * o;
      const cy = p.y + ty * o;
      ctx.moveTo(cx - ty * half, cy + tx * half);
      ctx.lineTo(cx + ty * half, cy - tx * half);
    }
  }
  ctx.stroke();
}

function drawGrainline(ctx: CanvasRenderingContext2D, piece: Piece, g: GradedPiece, S: ToScreen) {
  if (!piece.grainline) return;
  const a = g.points[piece.grainline.from];
  const b = g.points[piece.grainline.to];
  if (!a || !b) return;
  const sa = S(a);
  const sb = S(b);
  const ang = Math.atan2(sb.y - sa.y, sb.x - sa.x);
  ctx.strokeStyle = C.internal;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(sa.x, sa.y);
  ctx.lineTo(sb.x, sb.y);
  for (const [p, dir] of [
    [sb, ang + Math.PI],
    [sa, ang],
  ] as const) {
    for (const side of [-0.4, 0.4]) {
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + Math.cos(dir + side) * 9, p.y + Math.sin(dir + side) * 9);
    }
  }
  ctx.stroke();
}

/** Seam allowance: the cut line, dashed, outside the solid stitch line. */
function drawCutLine(ctx: CanvasRenderingContext2D, g: GradedPiece, S: ToScreen, color: string) {
  if (g.cutLine.length < 3) return;
  ctx.beginPath();
  g.cutLine.forEach((p, i) => {
    const s = S(p);
    if (i === 0) ctx.moveTo(s.x, s.y);
    else ctx.lineTo(s.x, s.y);
  });
  ctx.closePath();
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.globalAlpha = 0.75;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawActivePiece(ctx: CanvasRenderingContext2D, state: AppState, piece: Piece, vp: Viewport, color: string) {
  const { project, ui } = state;
  const g = getGraded(project, piece, ui.activeSize);
  const S: ToScreen = (v) => worldToScreen(vp, { x: v.x + piece.placement.x, y: v.y + piece.placement.y });
  const isActivePiece = piece.id === ui.activePieceId;

  tracePath(ctx, g.outline, S, true);
  ctx.fillStyle = isActivePiece ? 'rgba(148, 163, 184, 0.10)' : 'rgba(148, 163, 184, 0.05)';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = isActivePiece ? 2.25 : 1.75;
  ctx.lineJoin = 'round';
  ctx.stroke();

  if (ui.showSA) drawCutLine(ctx, g, S, color);

  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = C.internal;
  ctx.lineWidth = 1;
  for (const internal of g.internals) {
    tracePath(ctx, internal.curves, S, false);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  drawNotches(ctx, g, S, vp, color);
  drawGrainline(ctx, piece, g, S);

  // Drill holes: small crossed circles
  ctx.strokeStyle = C.internal;
  for (const d of piece.drillHoles) {
    const p = g.points[d.pointId];
    if (!p) continue;
    const s = S(p);
    ctx.beginPath();
    ctx.arc(s.x, s.y, 4, 0, Math.PI * 2);
    ctx.moveTo(s.x - 6, s.y);
    ctx.lineTo(s.x + 6, s.y);
    ctx.moveTo(s.x, s.y - 6);
    ctx.lineTo(s.x, s.y + 6);
    ctx.stroke();
  }

  // Points, coloured by where their grade comes from
  const selected = new Set(ui.selection);
  for (const p of Object.values(piece.points)) {
    const s = S(g.points[p.id]);
    const isSel = selected.has(`${piece.id}/${p.id}`);
    const hasOverride = p.overrides && Object.keys(p.overrides).length > 0;
    ctx.fillStyle = isSel ? C.selected : hasOverride ? C.pointOverride : p.ruleId ? C.pointRule : C.pointNone;
    const r = isSel ? 4.5 : 3;
    ctx.fillRect(s.x - r, s.y - r, r * 2, r * 2);
    if (isSel) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.strokeRect(s.x - r - 0.5, s.y - r - 0.5, r * 2 + 1, r * 2 + 1);
      if (p.label) {
        ctx.fillStyle = '#fff';
        ctx.font = '11px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(p.label, s.x + 9, s.y - 8);
      }
    }
  }

  // Piece label at the centre of its points
  const pts = Object.values(g.points);
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const sc = S({ x: cx, y: cy });
  ctx.fillStyle = isActivePiece ? '#e5e9ef' : C.label;
  ctx.textAlign = 'center';
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText(piece.name, sc.x, sc.y);
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = C.label;
  ctx.fillText(`${ui.activeSize} · cut ${piece.quantity} · ${piece.fabric}`, sc.x, sc.y + 15);
}

export function render(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  vp: Viewport,
  state: AppState,
  marquee: { a: Vec2; b: Vec2 } | null,
) {
  const { project, ui } = state;
  const chart = project.sizeChart;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  drawGrid(ctx, w, h, vp);

  // 1. Nest: every other visible size as a thin colour-coded layer.
  if (ui.showNest) {
    ctx.lineWidth = 1;
    for (const piece of project.pieces) {
      for (const size of chart.sizes) {
        if (size.id === ui.activeSize || ui.hidden[size.id] || !pieceHasSize(piece, size.id)) continue;
        const off = nestOffset(project, ui, piece.id, size.id);
        const S: ToScreen = (v) =>
          worldToScreen(vp, { x: v.x + piece.placement.x + off.x, y: v.y + piece.placement.y + off.y });
        const g = getGraded(project, piece, size.id);
        ctx.globalAlpha = 0.8;
        ctx.strokeStyle = size.color;
        tracePath(ctx, g.outline, S, true);
        ctx.stroke();
        drawNotches(ctx, g, S, vp, size.color);
        ctx.globalAlpha = 1;
      }
    }
  }

  // 2. Active size, fully detailed.
  const activeColor = chart.sizes.find((s) => s.id === ui.activeSize)?.color ?? '#fff';
  for (const piece of project.pieces) drawActivePiece(ctx, state, piece, vp, activeColor);

  // Diagnostics for the size on screen: problem edges in red/amber, problem points ringed.
  for (const issue of runDiagnostics(project)) {
    if (issue.size !== ui.activeSize || !issue.pieceId) continue;
    const piece = project.pieces.find((p) => p.id === issue.pieceId);
    if (!piece) continue;
    const g = getGraded(project, piece, ui.activeSize);
    const S: ToScreen = (v) => worldToScreen(vp, { x: v.x + piece.placement.x, y: v.y + piece.placement.y });
    const color = issue.severity === 'error' ? '#ef4444' : '#f59e0b';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.globalAlpha = 0.85;
    const curve = issue.segId && [...g.outline, ...g.internals.flatMap((i) => i.curves)].find((c) => c.segId === issue.segId);
    if (curve) {
      tracePath(ctx, [curve], S, false);
      ctx.stroke();
    } else if (issue.pointId && g.points[issue.pointId]) {
      const s = S(g.points[issue.pointId]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
      ctx.stroke();
    } else if (!issue.segId) {
      ctx.setLineDash([10, 6]);
      tracePath(ctx, g.outline, S, true);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Grade path of each selected point: where it lands in every size.
  for (const { piece, point } of selectedPoints(project, ui.selection)) {
    const path = chart.sizes.map((s) => {
      const off = nestOffset(project, ui, piece.id, s.id);
      const p = getGraded(project, piece, s.id).points[point.id];
      return { size: s, p: worldToScreen(vp, { x: p.x + piece.placement.x + off.x, y: p.y + piece.placement.y + off.y }) };
    });
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    path.forEach(({ p }, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    for (const { size, p } of path) {
      if (size.id === ui.activeSize) continue;
      ctx.fillStyle = size.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Grade scrub: a ghost of every piece at a fractional or extrapolated size.
  if (ui.scrub !== null) {
    ctx.save();
    ctx.setLineDash([8, 4]);
    ctx.strokeStyle = '#e879f9';
    ctx.lineWidth = 2;
    for (const piece of project.pieces) {
      const S: ToScreen = (v) => worldToScreen(vp, { x: v.x + piece.placement.x, y: v.y + piece.placement.y });
      const g = gradePieceAt(project, piece, ui.scrub);
      tracePath(ctx, g.outline, S, true);
      ctx.stroke();
      drawNotches(ctx, g, S, vp, '#e879f9');
    }
    ctx.restore();
  }

  // 4. Bezier handles (base size only).
  for (const hnd of visibleHandles(project, ui)) {
    const a = worldToScreen(vp, hnd.anchor);
    const p = worldToScreen(vp, hnd.pos);
    ctx.strokeStyle = C.handle;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.fillStyle = C.bg;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (marquee) {
    const x = Math.min(marquee.a.x, marquee.b.x);
    const y = Math.min(marquee.a.y, marquee.b.y);
    const mw = Math.abs(marquee.a.x - marquee.b.x);
    const mh = Math.abs(marquee.a.y - marquee.b.y);
    ctx.fillStyle = 'rgba(96, 165, 250, 0.12)';
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.9)';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, mw, mh);
    ctx.strokeRect(x + 0.5, y + 0.5, mw, mh);
  }
}
