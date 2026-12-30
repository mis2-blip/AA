/**
 * Scene queries shared by the renderer and the pointer tools, so that what is
 * drawn and what can be clicked are always derived the same way.
 * "World" coordinates are piece-local coordinates plus the piece placement.
 */
import { distToCubic, flattenCubic } from '../geometry/bezier';
import { add, dist } from '../geometry/vec';
import { getGraded } from '../grading/engine';
import { allSegments } from '../model/types';
import type { Project, Vec2 } from '../model/types';
import { parseSelKey } from '../state/store';
import type { UIState } from '../state/store';

export interface HandleRef {
  pieceId: string;
  segId: string;
  key: 'c1' | 'c2' | 'c';
  /** World position of the handle and of the anchor it hangs from. */
  pos: Vec2;
  anchor: Vec2;
}

/**
 * Bezier handles currently editable: those on curves touching a selected
 * point, and only while viewing the base size (handles are base geometry).
 */
export function visibleHandles(project: Project, ui: UIState): HandleRef[] {
  if (ui.activeSize !== project.sizeChart.baseSize) return [];
  const out: HandleRef[] = [];
  const selected = new Set(ui.selection);
  for (const piece of project.pieces) {
    const world = (v: Vec2) => add(v, piece.placement);
    for (const seg of allSegments(piece)) {
      if (seg.kind === 'line') continue;
      const touches = selected.has(`${piece.id}/${seg.from}`) || selected.has(`${piece.id}/${seg.to}`);
      if (!touches) continue;
      const from = piece.points[seg.from];
      const to = piece.points[seg.to];
      if (!from || !to) continue;
      if (seg.kind === 'cubic') {
        out.push({ pieceId: piece.id, segId: seg.id, key: 'c1', pos: world(seg.c1), anchor: world(from) });
        out.push({ pieceId: piece.id, segId: seg.id, key: 'c2', pos: world(seg.c2), anchor: world(to) });
      } else {
        out.push({ pieceId: piece.id, segId: seg.id, key: 'c', pos: world(seg.c), anchor: world(from) });
      }
    }
  }
  return out;
}

/**
 * Offset applied to one size of a piece in the nest. With a stack point set,
 * every size is shifted so that point lands on the active size's copy of it,
 * which shows growth relative to that point instead of to the piece origin.
 */
export function nestOffset(project: Project, ui: UIState, pieceId: string, size: string): Vec2 {
  const anchor = ui.nestAnchor[pieceId];
  const piece = project.pieces.find((p) => p.id === pieceId);
  if (!anchor || !piece) return { x: 0, y: 0 };
  const a = getGraded(project, piece, ui.activeSize).points[anchor];
  const b = getGraded(project, piece, size).points[anchor];
  return a && b ? { x: a.x - b.x, y: a.y - b.y } : { x: 0, y: 0 };
}

/** Nearest point (in the active size) within `tol` world units of `w`. */
export function hitPoint(project: Project, ui: UIState, w: Vec2, tol: number): { pieceId: string; pointId: string } | null {
  let best: { pieceId: string; pointId: string } | null = null;
  let bestD = tol;
  for (const piece of project.pieces) {
    const g = getGraded(project, piece, ui.activeSize);
    for (const [id, p] of Object.entries(g.points)) {
      const d = dist(add(p, piece.placement), w);
      if (d <= bestD) {
        bestD = d;
        best = { pieceId: piece.id, pointId: id };
      }
    }
  }
  return best;
}

/** Piece whose active-size outline passes within `tol` world units of `w`. */
export function hitOutline(project: Project, ui: UIState, w: Vec2, tol: number): string | null {
  for (const piece of project.pieces) {
    const local = { x: w.x - piece.placement.x, y: w.y - piece.placement.y };
    const g = getGraded(project, piece, ui.activeSize);
    if (g.outline.some((c) => distToCubic(local, c) <= tol)) return piece.id;
  }
  return null;
}

/** World-space bounding box of every piece across every size in the chart. */
export function sceneBounds(project: Project): { min: Vec2; max: Vec2 } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const piece of project.pieces) {
    for (const size of project.sizeChart.sizes) {
      for (const c of getGraded(project, piece, size.id).outline) {
        for (const p of flattenCubic(c, 8)) {
          minX = Math.min(minX, p.x + piece.placement.x);
          maxX = Math.max(maxX, p.x + piece.placement.x);
          minY = Math.min(minY, p.y + piece.placement.y);
          maxY = Math.max(maxY, p.y + piece.placement.y);
        }
      }
    }
  }
  return Number.isFinite(minX) ? { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } } : null;
}

/** Resolve selection keys to pieces/points, skipping any that no longer exist. */
export function selectedPoints(project: Project, selection: string[]) {
  const out = [];
  for (const key of selection) {
    const { pieceId, pointId } = parseSelKey(key);
    const piece = project.pieces.find((p) => p.id === pieceId);
    const point = piece?.points[pointId];
    if (piece && point) out.push({ piece, point });
  }
  return out;
}
