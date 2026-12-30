import { runDiagnostics } from '../grading/diagnostics';
import { mutateProject, redo, resetToSample, setUI, undo, useApp } from '../state/store';
import { runFileAction } from './fileActions';
import type { FileAction } from './fileActions';
import { TextInput } from './inputs';

/** Top bar: project file, size layers (active size + nest visibility) and view/history tools. */
export function Toolbar() {
  const project = useApp((s) => s.project);
  const ui = useApp((s) => s.ui);
  const canUndo = useApp((s) => s.past.length > 0);
  const canRedo = useApp((s) => s.future.length > 0);
  const chart = project.sizeChart;
  const issues = runDiagnostics(project);
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.length - errors;

  return (
    <header className="toolbar">
      <div className="brand">
        GradeCAD
        <TextInput className="project-name" title="Project name" value={project.name} onCommit={(v) => mutateProject((d) => (d.name = v))} />
      </div>
      <div className="tools">
        <select
          className="file-menu"
          value=""
          title="Open, save, import and export"
          onChange={(e) => {
            if (e.target.value) void runFileAction(e.target.value as FileAction);
          }}
        >
          <option value="">File ▾</option>
          <optgroup label="Project">
            <option value="open">Open project…</option>
            <option value="save">Save project (JSON)</option>
          </optgroup>
          <optgroup label="Import">
            <option value="import-dxf">Import DXF pieces…</option>
          </optgroup>
          <optgroup label="Export">
            <option value="dxf-all">DXF — all sizes (AAMA/ASTM layers)</option>
            <option value="dxf-active">DXF — {ui.activeSize} only</option>
            <option value="svg-active">SVG 1:1 — {ui.activeSize}</option>
            <option value="svg-nest">SVG 1:1 — nest of visible sizes</option>
            <option value="pdf-active">PDF 1:1 — {ui.activeSize}</option>
            <option value="pdf-nest">PDF 1:1 — nest of visible sizes</option>
            <option value="csv-rules">Grade rule table (CSV)</option>
          </optgroup>
        </select>
        <span className={`check-badge ${errors > 0 ? 'error' : warnings > 0 ? 'warning' : 'ok'}`} title="Diagnostics: see the Checks tab">
          {errors + warnings === 0 ? '✓ OK' : `${errors} ✕  ${warnings} ⚠`}
        </span>
      </div>

      <div className="sizes" role="group" aria-label="Sizes">
        {chart.sizes.map((s) => (
          <div key={s.id} className={`size-chip ${ui.activeSize === s.id ? 'active' : ''}`}>
            <button
              title={`View and edit size ${s.id}`}
              onClick={() => setUI({ activeSize: s.id })}
              style={{ borderBottomColor: s.color }}
            >
              {s.id}
              {s.id === chart.baseSize && <em>base</em>}
            </button>
            <input
              type="checkbox"
              title={`Show ${s.id} in the nest`}
              checked={!ui.hidden[s.id]}
              onChange={(e) => setUI({ hidden: { ...ui.hidden, [s.id]: !e.target.checked } })}
            />
          </div>
        ))}
      </div>

      <div className="tools right">
        <label title="Overlay all visible sizes">
          <input type="checkbox" checked={ui.showNest} onChange={(e) => setUI({ showNest: e.target.checked })} /> Nest
        </label>
        <label title="Show the seam allowance (cut line) of the active size">
          <input type="checkbox" checked={ui.showSA} onChange={(e) => setUI({ showSA: e.target.checked })} /> SA
        </label>
        <label title={`Snap dragged points to a ${ui.gridStep} mm grid`}>
          <input type="checkbox" checked={ui.snap} onChange={(e) => setUI({ snap: e.target.checked })} /> Snap
        </label>
        <button onClick={() => setUI({ fitNonce: ui.fitNonce + 1 })} title="Zoom to fit (F)">
          Fit
        </button>
        <button onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y)">
          Redo
        </button>
        <button onClick={resetToSample} title="Discard all edits and reload the sample pattern">
          Sample
        </button>
      </div>
    </header>
  );
}
