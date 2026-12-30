import { useState } from 'react';
import { runDiagnostics, seamMatchReport } from '../grading/diagnostics';
import type { Issue } from '../grading/diagnostics';
import { uid } from '../model/types';
import type { Project } from '../model/types';
import { mutateProject, selKey, setUI, useApp } from '../state/store';
import { NumInput, TextInput, fmt } from './inputs';

/** Jump the canvas to where an issue is: its size, piece and (if any) point. */
function focusIssue(issue: Issue) {
  setUI({
    ...(issue.size ? { activeSize: issue.size } : {}),
    ...(issue.pieceId ? { activePieceId: issue.pieceId } : {}),
    selection: issue.pieceId && issue.pointId ? [selKey(issue.pieceId, issue.pointId)] : [],
  });
}

/** Checks tab: seam-length matching across sizes, then every diagnostic issue. */
export function ChecksPanel() {
  const project = useApp((s) => s.project);
  const activeSize = useApp((s) => s.ui.activeSize);
  const chart = project.sizeChart;
  const rows = seamMatchReport(project);
  const issues = runDiagnostics(project);

  const editMatch = (id: string, fn: (m: NonNullable<Project['seamMatches']>[number]) => void) =>
    mutateProject((d) => {
      const m = d.seamMatches?.find((x) => x.id === id);
      if (m) fn(m);
    });
  const edgeNames = (refs: { pieceId: string; segId: string }[]) =>
    refs.map((r) => `${project.pieces.find((p) => p.id === r.pieceId)?.name ?? r.pieceId} · ${r.segId}`).join(' + ');

  return (
    <div className="checks-panel">
      <table className="grid">
        <thead>
          <tr>
            <th>Seam match</th>
            <th>A</th>
            <th>B</th>
            <th title="Allowed ease, length(B) − length(A), in mm">Ease min</th>
            <th>Ease max</th>
            {chart.sizes.map((s) => (
              <th key={s.id} className={s.id === chart.baseSize ? 'base-col' : ''}>
                <i className="swatch" style={{ background: s.color }} />
                {s.id} <small>ease</small>
              </th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ match, sizes, missing }) => (
            <tr key={match.id}>
              <td>
                <TextInput value={match.name} onCommit={(v) => editMatch(match.id, (m) => (m.name = v))} />
              </td>
              <td className="muted">{edgeNames(match.a)}</td>
              <td className="muted">{edgeNames(match.b)}</td>
              <td>
                <NumInput value={match.easeMin} onCommit={(v) => editMatch(match.id, (m) => (m.easeMin = v))} />
              </td>
              <td>
                <NumInput value={match.easeMax} onCommit={(v) => editMatch(match.id, (m) => (m.easeMax = v))} />
              </td>
              {chart.sizes.map((s) => {
                const c = sizes[s.id];
                return (
                  <td
                    key={s.id}
                    className={`delta-cell ${missing.length > 0 ? 'error' : c.ok ? 'pass' : 'fail'}`}
                    title={`A ${fmt(c.a)} mm · B ${fmt(c.b)} mm`}
                  >
                    {missing.length > 0 ? 'missing' : `${c.ease > 0 ? '+' : ''}${fmt(c.ease)}`}
                  </td>
                );
              })}
              <td>
                <button
                  className="mini"
                  title="Delete this seam match"
                  onClick={() => mutateProject((d) => void (d.seamMatches = d.seamMatches?.filter((m) => m.id !== match.id)))}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
          <tr>
            <td colSpan={chart.sizes.length + 6}>
              <AddMatch />
            </td>
          </tr>
        </tbody>
      </table>

      <h2>
        Issues <small>{issues.length === 0 ? 'none — every check passes in every size' : `${issues.length} found · click to locate`}</small>
      </h2>
      {issues.length > 0 && (
        <table className="grid issues">
          <tbody>
            {issues.map((issue, i) => (
              <tr key={i} className={issue.size === activeSize ? 'current' : ''} onClick={() => focusIssue(issue)}>
                <td className={`sev ${issue.severity}`}>{issue.severity}</td>
                <td>
                  <code>{issue.code}</code>
                </td>
                <td>{issue.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Minimal builder for a one-edge-to-one-edge match; multi-edge matches live in the project file. */
function AddMatch() {
  const project = useApp((s) => s.project);
  const edges = project.pieces.flatMap((p) => p.outline.map((s) => ({ key: `${p.id}/${s.id}`, label: `${p.name} · ${s.id}` })));
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const ref = (key: string) => ({ pieceId: key.slice(0, key.indexOf('/')), segId: key.slice(key.indexOf('/') + 1) });
  const label = (key: string) => edges.find((e) => e.key === key)?.label ?? key;

  return (
    <span className="add-match">
      <select value={a} onChange={(e) => setA(e.target.value)}>
        <option value="">Edge A…</option>
        {edges.map((e) => (
          <option key={e.key} value={e.key}>
            {e.label}
          </option>
        ))}
      </select>
      <select value={b} onChange={(e) => setB(e.target.value)}>
        <option value="">Edge B…</option>
        {edges.map((e) => (
          <option key={e.key} value={e.key}>
            {e.label}
          </option>
        ))}
      </select>
      <button
        disabled={!a || !b || a === b}
        onClick={() => {
          mutateProject((d) => {
            d.seamMatches = [
              ...(d.seamMatches ?? []),
              { id: uid('match'), name: `${label(a)} / ${label(b)}`, a: [ref(a)], b: [ref(b)], easeMin: -1, easeMax: 1 },
            ];
          });
          setA('');
          setB('');
        }}
      >
        + Add seam match
      </button>
    </span>
  );
}
