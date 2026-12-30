/**
 * The interactive canvas: owns the viewport and translates pointer input into
 * store actions. It never edits geometry directly.
 *
 * Mouse map
 *   wheel                      zoom about the cursor
 *   middle / right / Space+drag pan
 *   click point                select (Shift toggles)
 *   drag point                 base size: move the point (and its handles)
 *                              other size: write a per-size override delta
 *   drag handle (base size)    reshape the curve
 *   drag empty space           marquee select
 */
import { useEffect, useRef } from 'react';
import { getGraded, resolvePointDelta } from '../grading/engine';
import { allSegments } from '../model/types';
import type { GradeDelta, Vec2 } from '../model/types';
import {
  beginTransaction,
  endTransaction,
  getState,
  movePointBase,
  mutateProject,
  selKey,
  setUI,
  subscribe,
  useApp,
} from '../state/store';
import { Notice, ScrubBar } from '../ui/CanvasOverlays';
import { render } from './renderer';
import { hitOutline, hitPoint, sceneBounds, selectedPoints, visibleHandles } from './scene';
import type { HandleRef } from './scene';
import { fitRect, screenToWorld, worldToScreen, zoomAt } from './viewport';
import type { Viewport } from './viewport';

type Drag =
  | { type: 'pan'; last: Vec2 }
  | { type: 'marquee'; a: Vec2; b: Vec2; additive: boolean }
  | {
      type: 'points';
      startWorld: Vec2;
      startScreen: Vec2;
      /** Piece-local position of the grabbed point, for grid snapping. */
      primary: Vec2;
      items: { pieceId: string; pointId: string; base: Vec2; delta: GradeDelta }[];
      moved: boolean;
    }
  | { type: 'handle'; ref: HandleRef; startWorld: Vec2; startScreen: Vec2; start: Vec2; moved: boolean };

const HIT_PX = 8;
const DRAG_THRESHOLD_PX = 3;
const round1 = (v: number) => Math.round(v * 10) / 10;

export function CanvasView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const vp = useRef<Viewport>({ scale: 1, tx: 0, ty: 0 });
  const drag = useRef<Drag | null>(null);
  const spaceDown = useRef(false);
  const frame = useRef(0);
  const fitNonce = useApp((s) => s.ui.fitNonce);

  const draw = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const d = drag.current;
      render(ctx, canvas.clientWidth, canvas.clientHeight, vp.current, getState(), d?.type === 'marquee' ? d : null);
    });
  };

  const fit = () => {
    const canvas = canvasRef.current;
    const bounds = sceneBounds(getState().project);
    if (!canvas || !bounds || canvas.clientWidth === 0) return;
    vp.current = fitRect(bounds.min, bounds.max, canvas.clientWidth, canvas.clientHeight);
    draw();
  };

  // Size the backing store to the element, repaint on any state change.
  useEffect(() => {
    const canvas = canvasRef.current!;
    let first = true;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (first && canvas.clientWidth > 0) {
        first = false;
        fit();
      } else draw();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const unsubscribe = subscribe(draw);

    // Wheel must be registered non-passive to be able to preventDefault.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      vp.current = zoomAt(vp.current, { x: e.clientX - r.left, y: e.clientY - r.top }, Math.exp(-e.deltaY * 0.0015));
      draw();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const isTyping = (e: KeyboardEvent) => (e.target as HTMLElement | null)?.closest?.('input, select, textarea');
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      if (e.code === 'Space') {
        spaceDown.current = true;
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceDown.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      ro.disconnect();
      unsubscribe();
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      cancelAnimationFrame(frame.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (fitNonce > 0) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitNonce]);

  const screenPos = (e: React.PointerEvent): Vec2 => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const s = screenPos(e);
    const w = screenToWorld(vp.current, s);
    const { project, ui } = getState();
    canvasRef.current!.setPointerCapture(e.pointerId);

    if (e.button === 1 || e.button === 2 || spaceDown.current) {
      drag.current = { type: 'pan', last: s };
      return;
    }
    if (e.button !== 0) return;
    const tol = HIT_PX / vp.current.scale;

    // 1. Bezier handle
    const handle = visibleHandles(project, ui).find((h) => Math.hypot(h.pos.x - w.x, h.pos.y - w.y) <= tol);
    if (handle) {
      const piece = project.pieces.find((p) => p.id === handle.pieceId)!;
      const seg = allSegments(piece).find((x) => x.id === handle.segId)!;
      const start = (seg as unknown as Record<string, Vec2>)[handle.key];
      drag.current = { type: 'handle', ref: handle, startWorld: w, startScreen: s, start: { ...start }, moved: false };
      return;
    }

    // 2. Point
    const hit = hitPoint(project, ui, w, tol);
    if (hit) {
      const key = selKey(hit.pieceId, hit.pointId);
      let selection = ui.selection;
      if (e.shiftKey) selection = selection.includes(key) ? selection.filter((k) => k !== key) : [...selection, key];
      else if (!selection.includes(key)) selection = [key];
      setUI({ selection, activePieceId: hit.pieceId });
      if (!selection.includes(key)) return;

      const piece = project.pieces.find((p) => p.id === hit.pieceId)!;
      drag.current = {
        type: 'points',
        startWorld: w,
        startScreen: s,
        primary: getGraded(project, piece, ui.activeSize).points[hit.pointId],
        items: selectedPoints(project, selection).map(({ piece: pc, point }) => {
          const d = resolvePointDelta(project, point, ui.activeSize);
          return { pieceId: pc.id, pointId: point.id, base: { x: point.x, y: point.y }, delta: { dx: d.dx, dy: d.dy } };
        }),
        moved: false,
      };
      return;
    }

    // 3. Piece outline -> make it the active piece
    const pieceId = hitOutline(project, ui, w, tol);
    if (pieceId) {
      setUI({ activePieceId: pieceId, selection: e.shiftKey ? ui.selection : [] });
      return;
    }

    // 4. Empty space -> marquee
    drag.current = { type: 'marquee', a: s, b: s, additive: e.shiftKey };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const s = screenPos(e);
    const w = screenToWorld(vp.current, s);
    if (statusRef.current) {
      statusRef.current.textContent = `X ${w.x.toFixed(1)}  Y ${w.y.toFixed(1)} mm   ·   ${Math.round(vp.current.scale * 100)}%`;
    }
    const d = drag.current;
    if (!d) return;

    if (d.type === 'pan') {
      vp.current = { ...vp.current, tx: vp.current.tx + s.x - d.last.x, ty: vp.current.ty + s.y - d.last.y };
      d.last = s;
      draw();
      return;
    }
    if (d.type === 'marquee') {
      d.b = s;
      draw();
      return;
    }

    if (!d.moved) {
      if (Math.hypot(s.x - d.startScreen.x, s.y - d.startScreen.y) < DRAG_THRESHOLD_PX) return;
      d.moved = true;
      beginTransaction();
    }
    const { ui, project } = getState();
    let dx = w.x - d.startWorld.x;
    let dy = w.y - d.startWorld.y;

    if (d.type === 'handle') {
      mutateProject((draft) => {
        const piece = draft.pieces.find((p) => p.id === d.ref.pieceId);
        const seg = piece && allSegments(piece).find((x) => x.id === d.ref.segId);
        if (seg) (seg as unknown as Record<string, Vec2>)[d.ref.key] = { x: round1(d.start.x + dx), y: round1(d.start.y + dy) };
      }, 'replace');
      return;
    }

    // Snap the grabbed point to the grid; the rest of the selection follows.
    if (ui.snap) {
      const g = ui.gridStep;
      dx = Math.round((d.primary.x + dx) / g) * g - d.primary.x;
      dy = Math.round((d.primary.y + dy) / g) * g - d.primary.y;
    }
    const isBase = ui.activeSize === project.sizeChart.baseSize;
    mutateProject((draft) => {
      for (const item of d.items) {
        const piece = draft.pieces.find((p) => p.id === item.pieceId);
        const point = piece?.points[item.pointId];
        if (!piece || !point) continue;
        if (isBase) movePointBase(piece, item.pointId, item.base.x + dx, item.base.y + dy);
        else {
          point.overrides = {
            ...point.overrides,
            [ui.activeSize]: { dx: round1(item.delta.dx + dx), dy: round1(item.delta.dy + dy) },
          };
        }
      }
    }, 'replace');
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (canvasRef.current?.hasPointerCapture(e.pointerId)) canvasRef.current.releasePointerCapture(e.pointerId);
    if (!d) return;

    if (d.type === 'marquee') {
      const { project, ui } = getState();
      const isClick = Math.hypot(d.a.x - d.b.x, d.a.y - d.b.y) < DRAG_THRESHOLD_PX;
      const inside: string[] = [];
      if (!isClick) {
        const [x0, x1] = [Math.min(d.a.x, d.b.x), Math.max(d.a.x, d.b.x)];
        const [y0, y1] = [Math.min(d.a.y, d.b.y), Math.max(d.a.y, d.b.y)];
        for (const piece of project.pieces) {
          const g = getGraded(project, piece, ui.activeSize);
          for (const [id, p] of Object.entries(g.points)) {
            const sp = worldToScreen(vp.current, { x: p.x + piece.placement.x, y: p.y + piece.placement.y });
            if (sp.x >= x0 && sp.x <= x1 && sp.y >= y0 && sp.y <= y1) inside.push(selKey(piece.id, id));
          }
        }
      }
      setUI({ selection: d.additive ? [...new Set([...ui.selection, ...inside])] : inside });
      draw();
      return;
    }
    if ((d.type === 'points' || d.type === 'handle') && d.moved) endTransaction();
  };

  return (
    <div className="canvas-wrap">
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      />
      <ScrubBar />
      <Notice />
      <div className="canvas-status" ref={statusRef}>
        Wheel: zoom · Space/middle/right drag: pan · Drag: select or move
      </div>
    </div>
  );
}
