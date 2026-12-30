/**
 * World <-> screen mapping. World space is mm with Y up; screen space is CSS
 * pixels with Y down, so the Y axis is flipped here and nowhere else.
 */
import type { Vec2 } from '../model/types';

export interface Viewport {
  /** Pixels per mm. */
  scale: number;
  /** Screen position of the world origin. */
  tx: number;
  ty: number;
}

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 60;

export function worldToScreen(vp: Viewport, p: Vec2): Vec2 {
  return { x: p.x * vp.scale + vp.tx, y: -p.y * vp.scale + vp.ty };
}

export function screenToWorld(vp: Viewport, p: Vec2): Vec2 {
  return { x: (p.x - vp.tx) / vp.scale, y: -(p.y - vp.ty) / vp.scale };
}

/** Zoom by `factor`, keeping the world point under `anchor` (screen px) fixed. */
export function zoomAt(vp: Viewport, anchor: Vec2, factor: number): Viewport {
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, vp.scale * factor));
  const w = screenToWorld(vp, anchor);
  return { scale, tx: anchor.x - w.x * scale, ty: anchor.y + w.y * scale };
}

/** Viewport that shows the world rectangle centred with a margin. */
export function fitRect(min: Vec2, max: Vec2, width: number, height: number, margin = 48): Viewport {
  const w = Math.max(1, max.x - min.x);
  const h = Math.max(1, max.y - min.y);
  const scale = Math.max(
    MIN_SCALE,
    Math.min(MAX_SCALE, Math.min((width - margin * 2) / w, (height - margin * 2) / h)),
  );
  const cx = (min.x + max.x) / 2;
  const cy = (min.y + max.y) / 2;
  return { scale, tx: width / 2 - cx * scale, ty: height / 2 + cy * scale };
}
