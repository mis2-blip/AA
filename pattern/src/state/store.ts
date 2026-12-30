/**
 * Application state: one immutable Project plus view state, with an undo stack.
 *
 * Every project edit goes through `mutateProject`, which clones the project,
 * applies the change to the clone and swaps it in. Because the project object
 * is replaced on every edit, (a) undo is just a list of earlier objects and
 * (b) the grading cache can key on object identity.
 */
import { useSyncExternalStore } from 'react';
import { parseProject, serializeProject } from '../model/io';
import { createSampleProject } from '../model/sample';
import { allSegments } from '../model/types';
import type { Piece, Project, SizeId } from '../model/types';

export interface UIState {
  /** Size shown as the editable, highlighted layer. */
  activeSize: SizeId;
  /** Sizes switched off in the nest. */
  hidden: Record<SizeId, boolean>;
  /** Draw all visible sizes stacked behind the active one. */
  showNest: boolean;
  snap: boolean;
  /** Snap grid in mm. */
  gridStep: number;
  activePieceId: string | null;
  /** Selected points as `pieceId/pointId` keys. */
  selection: string[];
  /** Incremented to ask the canvas to zoom-to-fit. */
  fitNonce: number;
  /** Draw the seam allowance (cut line) of the active size. */
  showSA: boolean;
  /** Grade-scrub position as a fractional index into the size list; null = off. */
  scrub: number | null;
  /** Stack point per piece: the nest is aligned so this point coincides in all sizes. */
  nestAnchor: Record<string, string>;
  /** Message shown above the canvas (load results, validation reports). */
  notice: { kind: 'info' | 'error'; lines: string[] } | null;
}

export interface AppState {
  project: Project;
  ui: UIState;
  past: Project[];
  future: Project[];
}

const HISTORY_LIMIT = 200;

const AUTOSAVE_KEY = 'gradecad.autosave.v1';

/** The last autosaved project, if there is a valid one. */
function loadAutosave(): Project | null {
  try {
    const text = typeof localStorage === 'undefined' ? null : localStorage.getItem(AUTOSAVE_KEY);
    const res = text ? parseProject(text) : null;
    return res?.ok ? res.value : null;
  } catch {
    return null;
  }
}

function initialState(project: Project = createSampleProject()): AppState {
  return {
    project,
    ui: {
      activeSize: project.sizeChart.baseSize,
      hidden: {},
      showNest: true,
      snap: false,
      gridStep: 5,
      activePieceId: project.pieces[0]?.id ?? null,
      selection: [],
      fitNonce: 0,
      showSA: true,
      scrub: null,
      nestAnchor: {},
      notice: null,
    },
    past: [],
    future: [],
  };
}

let state = initialState(loadAutosave() ?? undefined);
const listeners = new Set<() => void>();

let autosaveTimer: ReturnType<typeof setTimeout> | undefined;

function setState(next: AppState) {
  if (next.project !== state.project && typeof localStorage !== 'undefined') {
    // Debounced so a drag does not serialise the project on every frame.
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, serializeProject(state.project));
      } catch {
        /* storage full or blocked: autosave is best-effort */
      }
    }, 400);
  }
  state = next;
  listeners.forEach((l) => l());
}

export const getState = (): AppState => state;
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook. The selector must return a stable reference (a slice of state). */
export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

// ------------------------------------------------------------------ actions

/**
 * Apply an edit to the project.
 *  - 'push'    records an undo step (normal edits)
 *  - 'replace' does not (intermediate frames of a drag; see beginTransaction)
 */
export function mutateProject(edit: (draft: Project) => void, mode: 'push' | 'replace' = 'push') {
  const draft = structuredClone(state.project);
  edit(draft);
  if (mode === 'push') {
    setState({ ...state, project: draft, past: [...state.past, state.project].slice(-HISTORY_LIMIT), future: [] });
  } else {
    setState({ ...state, project: draft });
  }
}

/** Start a drag: one undo step now, then 'replace' edits until endTransaction. */
export function beginTransaction() {
  setState({ ...state, past: [...state.past, state.project].slice(-HISTORY_LIMIT), future: [] });
}

/** Finish a drag; drops the undo step if nothing actually changed. */
export function endTransaction() {
  if (state.past[state.past.length - 1] === state.project) setState({ ...state, past: state.past.slice(0, -1) });
}

export function undo() {
  const prev = state.past[state.past.length - 1];
  if (!prev) return;
  setState({ ...state, project: prev, past: state.past.slice(0, -1), future: [state.project, ...state.future] });
}

export function redo() {
  const next = state.future[0];
  if (!next) return;
  setState({ ...state, project: next, past: [...state.past, state.project], future: state.future.slice(1) });
}

export function setUI(patch: Partial<UIState>) {
  setState({ ...state, ui: { ...state.ui, ...patch } });
}

export function resetToSample() {
  const fresh = initialState();
  setState({ ...fresh, ui: { ...fresh.ui, fitNonce: state.ui.fitNonce + 1 } });
}

/** Replace the whole project (file open). Undoable; view state is reset to fit it. */
export function loadProject(project: Project, notice: UIState['notice'] = null) {
  const fresh = initialState(project);
  setState({
    project,
    ui: { ...fresh.ui, fitNonce: state.ui.fitNonce + 1, notice },
    past: [...state.past, state.project].slice(-HISTORY_LIMIT),
    future: [],
  });
}

// ------------------------------------------------------------------ helpers

export const selKey = (pieceId: string, pointId: string) => `${pieceId}/${pointId}`;
export function parseSelKey(key: string): { pieceId: string; pointId: string } {
  const i = key.indexOf('/');
  return { pieceId: key.slice(0, i), pointId: key.slice(i + 1) };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Move a base-size point, carrying the Bezier handles attached to it so the
 * curve keeps its shape around the anchor.
 */
export function movePointBase(piece: Piece, pointId: string, x: number, y: number) {
  const p = piece.points[pointId];
  if (!p) return;
  const dx = x - p.x;
  const dy = y - p.y;
  p.x = round2(x);
  p.y = round2(y);
  for (const seg of allSegments(piece)) {
    if (seg.kind !== 'cubic') continue;
    if (seg.from === pointId) seg.c1 = { x: round2(seg.c1.x + dx), y: round2(seg.c1.y + dy) };
    if (seg.to === pointId) seg.c2 = { x: round2(seg.c2.x + dx), y: round2(seg.c2.y + dy) };
  }
}
