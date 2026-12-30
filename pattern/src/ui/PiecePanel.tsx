import { getGraded } from '../grading/engine';
import type { Piece } from '../model/types';
import { mutateProject, setUI, useApp } from '../state/store';
import { NumInput, TextInput, fmt } from './inputs';

/** Left panel: piece list, metadata of the active piece and its seam lengths. */
export function PiecePanel() {
  const project = useApp((s) => s.project);
  const ui = useApp((s) => s.ui);
  const piece = project.pieces.find((p) => p.id === ui.activePieceId) ?? null;
  const base = project.sizeChart.baseSize;

  const edit = (fn: (p: Piece) => void) =>
    mutateProject((draft) => {
      const p = draft.pieces.find((x) => x.id === ui.activePieceId);
      if (p) fn(p);
    });

  return (
    <aside className="panel left">
      <h2>Pieces</h2>
      <ul className="piece-list">
        {project.pieces.map((p) => (
          <li key={p.id}>
            <button className={p.id === ui.activePieceId ? 'active' : ''} onClick={() => setUI({ activePieceId: p.id, selection: [] })}>
              <span>{p.name}</span>
              <small>×{p.quantity}</small>
            </button>
          </li>
        ))}
      </ul>

      {piece && (
        <>
          <h2>Piece</h2>
          <div className="form">
            <label>Name</label>
            <TextInput value={piece.name} onCommit={(v) => edit((p) => (p.name = v))} />
            <label>Quantity</label>
            <NumInput value={piece.quantity} onCommit={(v) => edit((p) => (p.quantity = Math.max(1, Math.round(v))))} />
            <label>Fabric</label>
            <TextInput value={piece.fabric} onCommit={(v) => edit((p) => (p.fabric = v))} />
            <label title="Default seam allowance in mm; override single edges in the table below">Seam allow.</label>
            <NumInput value={piece.seamAllowance} onCommit={(v) => edit((p) => (p.seamAllowance = Math.max(0, v)))} />
            <label>Base size</label>
            <span className="static">{base}</span>
          </div>

          <h2>
            Seam lengths <small>{ui.activeSize} vs {base}, mm</small>
          </h2>
          <SeamTable piece={piece} />
        </>
      )}
    </aside>
  );
}

function SeamTable({ piece }: { piece: Piece }) {
  const project = useApp((s) => s.project);
  const activeSize = useApp((s) => s.ui.activeSize);
  const g = getGraded(project, piece, activeSize);
  const b = getGraded(project, piece, project.sizeChart.baseSize);
  const diff = (v: number) => (Math.abs(v) < 0.005 ? '—' : `${v > 0 ? '+' : ''}${fmt(v)}`);

  return (
    <table className="grid seams">
      <thead>
        <tr>
          <th>Edge</th>
          <th>Length</th>
          <th>Δ</th>
          <th title="Seam allowance for this edge, mm. Set it equal to the piece default to clear the override.">SA</th>
        </tr>
      </thead>
      <tbody>
        {piece.outline.map((seg) => (
          <tr key={seg.id}>
            <td title={`${piece.points[seg.from]?.label} → ${piece.points[seg.to]?.label}`}>{seg.id}</td>
            <td>{fmt(g.segLengths[seg.id] ?? 0)}</td>
            <td>{diff((g.segLengths[seg.id] ?? 0) - (b.segLengths[seg.id] ?? 0))}</td>
            <td className={seg.seamAllowance !== undefined ? 'sa-override' : ''}>
              <NumInput
                value={seg.seamAllowance ?? piece.seamAllowance}
                onCommit={(v) =>
                  mutateProject((d) => {
                    const s = d.pieces.find((p) => p.id === piece.id)?.outline.find((x) => x.id === seg.id);
                    if (!s) return;
                    if (v === piece.seamAllowance) delete s.seamAllowance;
                    else s.seamAllowance = Math.max(0, v);
                  })
                }
              />
            </td>
          </tr>
        ))}
        <tr className="total">
          <td>Perimeter</td>
          <td>{fmt(g.perimeter)}</td>
          <td>{diff(g.perimeter - b.perimeter)}</td>
          <td />
        </tr>
      </tbody>
    </table>
  );
}
