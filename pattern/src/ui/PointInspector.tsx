import { selectedPoints } from '../canvas/scene';
import { resolvePointDelta } from '../grading/engine';
import type { PatternPoint, SizeId } from '../model/types';
import { movePointBase, mutateProject, setUI, useApp } from '../state/store';
import { NumInput, TextInput } from './inputs';

/**
 * Right panel: grade inspector for the selected point(s).
 * Rule and mirror flags apply to the whole selection (bulk assignment);
 * coordinates and the per-size delta table apply to a single point.
 */
export function PointInspector() {
  const project = useApp((s) => s.project);
  const ui = useApp((s) => s.ui);
  const sel = selectedPoints(project, ui.selection);
  const chart = project.sizeChart;

  if (sel.length === 0) {
    return (
      <aside className="panel right">
        <h2>Point grade</h2>
        <p className="hint">
          Select a point to see its dX/dY in every size. Shift-click or drag a box to select several and assign a rule in
          bulk.
        </p>
        <p className="hint">
          Point colours: <b className="dot rule" /> rule · <b className="dot override" /> override ·{' '}
          <b className="dot none" /> not graded
        </p>
      </aside>
    );
  }

  /** Apply an edit to every selected point as one undo step. */
  const editAll = (fn: (p: PatternPoint) => void) =>
    mutateProject((draft) => {
      for (const { piece, point } of selectedPoints(draft, ui.selection)) {
        void piece;
        fn(point);
      }
    });

  const single = sel.length === 1 ? sel[0] : null;
  const commonRule = sel.every((s) => s.point.ruleId === sel[0].point.ruleId) ? (sel[0].point.ruleId ?? '') : '__mixed';
  const allFlipX = sel.every((s) => s.point.flipX);
  const allFlipY = sel.every((s) => s.point.flipY);

  const setOverride = (size: SizeId, axis: 'dx' | 'dy', v: number) =>
    editAll((p) => {
      const cur = resolvePointDelta(project, p, size);
      p.overrides = { ...p.overrides, [size]: { dx: cur.dx, dy: cur.dy, [axis]: v } };
    });
  const clearOverride = (size?: SizeId) =>
    editAll((p) => {
      if (!p.overrides) return;
      if (size) delete p.overrides[size];
      if (!size || Object.keys(p.overrides).length === 0) delete p.overrides;
    });

  return (
    <aside className="panel right">
      <h2>Point grade</h2>
      <div className="form">
        {single ? (
          <>
            <label>Piece</label>
            <span className="static">{single.piece.name}</span>
            <label>Label</label>
            <TextInput value={single.point.label ?? ''} onCommit={(v) => editAll((p) => (p.label = v))} />
            <label>Base X</label>
            <NumInput
              value={single.point.x}
              onCommit={(v) =>
                mutateProject((d) => {
                  const pc = d.pieces.find((x) => x.id === single.piece.id);
                  if (pc) movePointBase(pc, single.point.id, v, single.point.y);
                })
              }
            />
            <label>Base Y</label>
            <NumInput
              value={single.point.y}
              onCommit={(v) =>
                mutateProject((d) => {
                  const pc = d.pieces.find((x) => x.id === single.piece.id);
                  if (pc) movePointBase(pc, single.point.id, single.point.x, v);
                })
              }
            />
          </>
        ) : (
          <>
            <label>Selection</label>
            <span className="static">{sel.length} points</span>
          </>
        )}

        <label>Grade rule</label>
        <select value={commonRule} onChange={(e) => editAll((p) => (p.ruleId = e.target.value || null))}>
          {commonRule === '__mixed' && <option value="__mixed">(mixed)</option>}
          <option value="">(none — does not grade)</option>
          {project.rules.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>

        <label>Mirror</label>
        <span className="checks">
          <label title="Negate the rule's dX (use on the mirrored half or piece)">
            <input type="checkbox" checked={allFlipX} onChange={(e) => editAll((p) => (p.flipX = e.target.checked))} /> flip X
          </label>
          <label title="Negate the rule's dY">
            <input type="checkbox" checked={allFlipY} onChange={(e) => editAll((p) => (p.flipY = e.target.checked))} /> flip Y
          </label>
        </span>
      </div>

      {single && <BulkTools pieceId={single.piece.id} pointId={single.point.id} />}

      {single && (
        <>
          <h2>
            Offsets from {chart.baseSize} <small>mm</small>
          </h2>
          <table className="grid deltas">
            <thead>
              <tr>
                <th>Size</th>
                <th>dX</th>
                <th>dY</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {chart.sizes.map((s) => {
                const d = resolvePointDelta(project, single.point, s.id);
                const isBase = s.id === chart.baseSize;
                return (
                  <tr key={s.id} className={s.id === ui.activeSize ? 'current' : ''}>
                    <td>
                      <i className="swatch" style={{ background: s.color }} />
                      {s.id}
                    </td>
                    <td>
                      <NumInput value={d.dx} disabled={isBase} onCommit={(v) => setOverride(s.id, 'dx', v)} />
                    </td>
                    <td>
                      <NumInput value={d.dy} disabled={isBase} onCommit={(v) => setOverride(s.id, 'dy', v)} />
                    </td>
                    <td className={`src ${d.source}`} title={d.error}>
                      {d.error ? 'error' : d.source}
                      {d.source === 'override' && (
                        <button className="mini" title="Remove override, return to the rule" onClick={() => clearOverride(s.id)}>
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">
            Typing a value, or dragging the point while a non-base size is active, creates an override for that size only.
          </p>
        </>
      )}
      {sel.some((s) => s.point.overrides) && (
        <button className="wide" onClick={() => clearOverride()}>
          Clear all overrides on selection
        </button>
      )}
    </aside>
  );
}

/**
 * Library tools for one point: copy its rule to every like-named point in the
 * project, and use it as the stack point for comparing sizes in the nest.
 */
function BulkTools({ pieceId, pointId }: { pieceId: string; pointId: string }) {
  const project = useApp((s) => s.project);
  const ui = useApp((s) => s.ui);
  const point = project.pieces.find((p) => p.id === pieceId)?.points[pointId];
  if (!point) return null;

  const label = point.label?.trim() ?? '';
  const matches = label
    ? project.pieces.flatMap((pc) => Object.values(pc.points).filter((p) => p !== point && p.label?.trim() === label))
    : [];
  const differing = matches.filter((p) => p.ruleId !== point.ruleId).length;
  const stacked = ui.nestAnchor[pieceId] === pointId;

  const applyToMatching = () =>
    mutateProject((d) => {
      // Mirror flags stay as they are: they describe each piece, not the rule.
      for (const pc of d.pieces)
        for (const p of Object.values(pc.points)) if (p.label?.trim() === label) p.ruleId = point.ruleId;
    });

  const toggleStack = () => {
    const next = { ...ui.nestAnchor };
    if (stacked) delete next[pieceId];
    else next[pieceId] = pointId;
    setUI({ nestAnchor: next });
  };

  let applyText = 'No other points share this label';
  if (matches.length > 0) {
    applyText =
      differing === 0
        ? `Matching points already use this rule (${matches.length})`
        : `Apply rule to ${differing} matching point${differing === 1 ? '' : 's'}`;
  }

  return (
    <div className="bulk">
      <button
        className="wide"
        disabled={differing === 0}
        onClick={applyToMatching}
        title="Assign this point's rule to every point with the same label, in all pieces"
      >
        {applyText}
      </button>
      <button
        className={`wide ${stacked ? 'on' : ''}`}
        onClick={toggleStack}
        title="Align every size of this piece on this point in the nest"
      >
        {stacked ? 'Unstack nest' : 'Stack nest at this point'}
      </button>
    </div>
  );
}
