import { useState } from 'react';
import { runDiagnostics } from '../grading/diagnostics';
import { getGraded, resolveRuleDelta } from '../grading/engine';
import { ChecksPanel } from './ChecksPanel';
import { mergeRules, parseRules, serializeRules } from '../model/io';
import { downloadText, fileStem, pickTextFile } from './files';
import { SIZE_COLORS } from '../model/sample';
import { uid } from '../model/types';
import type { GradeRule, Project } from '../model/types';
import { getState, mutateProject, setUI, useApp } from '../state/store';
import { NumInput, TextInput, fmt } from './inputs';

/** Bottom panel: the size chart and the grade rule library, as editable tables. */
export function GradeTables() {
  const [tab, setTab] = useState<'rules' | 'chart' | 'compare' | 'checks'>('rules');
  const issueCount = useApp((s) => runDiagnostics(s.project).length);
  const hints = {
    rules: 'Formula rules use measurement ids as increments from the base size, e.g. chest / 4. Edits update every point using the rule.',
    chart: 'Body/garment measurements per size in mm. Formula rules read the difference from the base size.',
    compare: 'Edge lengths of the active piece in every size, with the change from the base size.',
    checks: 'Ease = length(B) − length(A) for seams that are sewn together, checked in every size. Hover a cell for the two lengths.',
  };
  return (
    <section className="panel bottom">
      <div className="tabs">
        <button className={tab === 'rules' ? 'active' : ''} onClick={() => setTab('rules')}>
          Grade rules
        </button>
        <button className={tab === 'chart' ? 'active' : ''} onClick={() => setTab('chart')}>
          Size chart
        </button>
        <button className={tab === 'compare' ? 'active' : ''} onClick={() => setTab('compare')}>
          Compare sizes
        </button>
        <button className={tab === 'checks' ? 'active' : ''} onClick={() => setTab('checks')}>
          Checks{issueCount > 0 ? ` (${issueCount})` : ''}
        </button>
        <span className="hint">{hints[tab]}</span>
        {tab === 'rules' && (
          <span className="lib-tools">
            <button onClick={importLibrary} title="Merge a rule library file: same id replaces, new ids are added">
              Import library
            </button>
            <button onClick={exportLibrary} title="Save these rules as a reusable library file">
              Export library
            </button>
          </span>
        )}
      </div>
      <div className="table-scroll">
        {tab === 'rules' && <RulesTable />}
        {tab === 'chart' && <SizeChartTable />}
        {tab === 'compare' && <CompareTable />}
        {tab === 'checks' && <ChecksPanel />}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- rule library

function exportLibrary() {
  const { project } = getState();
  downloadText(`${fileStem(project.name)}.rules.json`, serializeRules(project.rules));
}

async function importLibrary() {
  const file = await pickTextFile('.json,application/json');
  if (!file) return;
  const res = parseRules(file.text);
  if (!res.ok) {
    setUI({ notice: { kind: 'error', lines: [`Could not import ${file.name}:`, ...res.errors] } });
    return;
  }
  const merged = mergeRules(getState().project.rules, res.value);
  mutateProject((d) => {
    d.rules = merged.rules;
  });
  setUI({ notice: { kind: 'info', lines: [`Imported ${file.name}: ${merged.added} rule(s) added, ${merged.replaced} replaced.`] } });
}

// --------------------------------------------------------------- compare sizes

function CompareTable() {
  const project = useApp((s) => s.project);
  const activePieceId = useApp((s) => s.ui.activePieceId);
  const piece = project.pieces.find((p) => p.id === activePieceId);
  const chart = project.sizeChart;
  if (!piece) return <p className="hint">Select a piece to compare its sizes.</p>;

  const graded = Object.fromEntries(chart.sizes.map((s) => [s.id, getGraded(project, piece, s.id)]));
  const base = graded[chart.baseSize];
  const cell = (sizeId: string, value: number, baseValue: number) => {
    const d = value - baseValue;
    return (
      <td key={sizeId} className={`delta-cell ${sizeId === chart.baseSize ? 'base-col' : ''}`}>
        {fmt(value)}
        {sizeId !== chart.baseSize && <small>{Math.abs(d) < 0.005 ? '±0' : `${d > 0 ? '+' : ''}${fmt(d)}`}</small>}
      </td>
    );
  };

  return (
    <table className="grid">
      <thead>
        <tr>
          <th>{piece.name} — edge</th>
          <th>From → to</th>
          {chart.sizes.map((s) => (
            <th key={s.id} className={s.id === chart.baseSize ? 'base-col' : ''}>
              <i className="swatch" style={{ background: s.color }} />
              {s.id} <small>mm</small>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {piece.outline.map((seg) => (
          <tr key={seg.id}>
            <td>{seg.id}</td>
            <td className="muted">
              {piece.points[seg.from]?.label} → {piece.points[seg.to]?.label}
            </td>
            {chart.sizes.map((s) => cell(s.id, graded[s.id].segLengths[seg.id] ?? 0, base.segLengths[seg.id] ?? 0))}
          </tr>
        ))}
        <tr>
          <td>
            <b>Perimeter</b>
          </td>
          <td />
          {chart.sizes.map((s) => cell(s.id, graded[s.id].perimeter, base.perimeter))}
        </tr>
      </tbody>
    </table>
  );
}

// ------------------------------------------------------------------ size chart

function SizeChartTable() {
  const project = useApp((s) => s.project);
  const chart = project.sizeChart;
  const [newSize, setNewSize] = useState('');

  const addSize = () => {
    const id = newSize.trim();
    if (!id || chart.sizes.some((s) => s.id === id)) return;
    mutateProject((d) => {
      const c = d.sizeChart;
      const last = c.sizes[c.sizes.length - 1].id;
      c.sizes.push({ id, color: SIZE_COLORS[c.sizes.length % SIZE_COLORS.length] });
      for (const m of c.measurements) m.values[id] = m.values[last] ?? 0;
    });
    setNewSize('');
  };

  const removeSize = (id: string) => {
    if (getState().ui.activeSize === id) setUI({ activeSize: chart.baseSize });
    mutateProject((d) => {
      d.sizeChart.sizes = d.sizeChart.sizes.filter((s) => s.id !== id);
    });
  };

  return (
    <table className="grid">
      <thead>
        <tr>
          <th>Measurement</th>
          <th>Formula id</th>
          {chart.sizes.map((s) => (
            <th key={s.id}>
              <i className="swatch" style={{ background: s.color }} />
              {s.id}
              {s.id === chart.baseSize ? (
                <em> base</em>
              ) : (
                <button className="mini" title={`Remove size ${s.id}`} onClick={() => removeSize(s.id)}>
                  ×
                </button>
              )}
            </th>
          ))}
          <th>
            <input
              className="new-size"
              placeholder="new size"
              value={newSize}
              onChange={(e) => setNewSize(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addSize()}
            />
            <button className="mini" onClick={addSize} title="Add a size after the last one">
              +
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        {chart.measurements.map((m, i) => (
          <tr key={m.id}>
            <td>
              <TextInput value={m.name} onCommit={(v) => mutateProject((d) => (d.sizeChart.measurements[i].name = v))} />
            </td>
            <td>
              <code>{m.id}</code>
            </td>
            {chart.sizes.map((s) => (
              <td key={s.id} className={s.id === chart.baseSize ? 'base-col' : ''}>
                <NumInput
                  value={m.values[s.id] ?? 0}
                  onCommit={(v) => mutateProject((d) => (d.sizeChart.measurements[i].values[s.id] = v))}
                />
              </td>
            ))}
            <td>
              <button
                className="mini"
                title="Delete measurement (formulas that use it will report an error)"
                onClick={() => mutateProject((d) => void d.sizeChart.measurements.splice(i, 1))}
              >
                ×
              </button>
            </td>
          </tr>
        ))}
        <tr>
          <td colSpan={chart.sizes.length + 3}>
            <button
              onClick={() =>
                mutateProject((d) => {
                  const n = d.sizeChart.measurements.length + 1;
                  d.sizeChart.measurements.push({
                    id: `m${n}_${uid('').slice(-3)}`,
                    name: `Measurement ${n}`,
                    values: Object.fromEntries(d.sizeChart.sizes.map((s) => [s.id, 0])),
                  });
                })
              }
            >
              + Add measurement
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

// ----------------------------------------------------------------- grade rules

function ruleUsage(project: Project, ruleId: string): number {
  let n = 0;
  for (const piece of project.pieces) for (const p of Object.values(piece.points)) if (p.ruleId === ruleId) n++;
  return n;
}

function RulesTable() {
  const project = useApp((s) => s.project);
  const chart = project.sizeChart;

  const editRule = (id: string, fn: (r: GradeRule, d: Project) => void) =>
    mutateProject((d) => {
      const r = d.rules.find((x) => x.id === id);
      if (r) fn(r, d);
    });

  /** Switch a rule between formula and table, keeping its current values. */
  const setKind = (id: string, kind: GradeRule['kind']) =>
    mutateProject((d) => {
      const i = d.rules.findIndex((x) => x.id === id);
      const r = d.rules[i];
      if (!r || r.kind === kind) return;
      if (kind === 'table') {
        const deltas = Object.fromEntries(
          d.sizeChart.sizes.map((s) => {
            const v = resolveRuleDelta(r, s.id, d.sizeChart);
            return [s.id, { dx: Math.round(v.dx * 100) / 100, dy: Math.round(v.dy * 100) / 100 }];
          }),
        );
        d.rules[i] = { id: r.id, name: r.name, note: r.note, kind: 'table', deltas };
      } else {
        d.rules[i] = { id: r.id, name: r.name, note: r.note, kind: 'formula', dx: '0', dy: '0' };
      }
    });

  return (
    <table className="grid rules">
      <thead>
        <tr>
          <th>Rule</th>
          <th>Type</th>
          <th>dX formula</th>
          <th>dY formula</th>
          {chart.sizes.map((s) => (
            <th key={s.id} className={s.id === chart.baseSize ? 'base-col' : ''}>
              <i className="swatch" style={{ background: s.color }} />
              {s.id} <small>dX / dY</small>
            </th>
          ))}
          <th title="Points using this rule">Used</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {project.rules.map((rule) => {
          const used = ruleUsage(project, rule.id);
          return (
            <tr key={rule.id}>
              <td>
                <TextInput value={rule.name} onCommit={(v) => editRule(rule.id, (r) => (r.name = v))} />
              </td>
              <td>
                <select value={rule.kind} onChange={(e) => setKind(rule.id, e.target.value as GradeRule['kind'])}>
                  <option value="formula">formula</option>
                  <option value="table">table</option>
                </select>
              </td>
              {rule.kind === 'formula' ? (
                <>
                  <td>
                    <TextInput
                      className="mono"
                      value={rule.dx}
                      onCommit={(v) => editRule(rule.id, (r) => r.kind === 'formula' && (r.dx = v))}
                    />
                  </td>
                  <td>
                    <TextInput
                      className="mono"
                      value={rule.dy}
                      onCommit={(v) => editRule(rule.id, (r) => r.kind === 'formula' && (r.dy = v))}
                    />
                  </td>
                </>
              ) : (
                <td colSpan={2} className="muted">
                  explicit values per size →
                </td>
              )}
              {chart.sizes.map((s) => {
                const d = resolveRuleDelta(rule, s.id, chart);
                const isBase = s.id === chart.baseSize;
                if (rule.kind === 'table' && !isBase) {
                  const set = (axis: 'dx' | 'dy', v: number) =>
                    editRule(rule.id, (r) => {
                      if (r.kind !== 'table') return;
                      r.deltas[s.id] = { dx: d.dx, dy: d.dy, [axis]: v };
                    });
                  return (
                    <td key={s.id} className="pair">
                      <NumInput value={d.dx} onCommit={(v) => set('dx', v)} />
                      <NumInput value={d.dy} onCommit={(v) => set('dy', v)} />
                    </td>
                  );
                }
                return (
                  <td key={s.id} className={`calc ${isBase ? 'base-col' : ''} ${d.error ? 'error' : ''}`} title={d.error}>
                    {d.error ? 'error' : `${fmt(d.dx)} / ${fmt(d.dy)}`}
                  </td>
                );
              })}
              <td className="muted">{used}</td>
              <td>
                <button
                  className="mini"
                  title={used ? 'Delete rule (points using it stop grading)' : 'Delete rule'}
                  onClick={() =>
                    mutateProject((d) => {
                      d.rules = d.rules.filter((r) => r.id !== rule.id);
                      for (const pc of d.pieces) for (const p of Object.values(pc.points)) if (p.ruleId === rule.id) p.ruleId = null;
                    })
                  }
                >
                  ×
                </button>
              </td>
            </tr>
          );
        })}
        <tr>
          <td colSpan={chart.sizes.length + 6}>
            <button
              onClick={() =>
                mutateProject((d) => {
                  d.rules.push({ id: uid('rule'), name: `New rule ${d.rules.length + 1}`, kind: 'formula', dx: '0', dy: '0' });
                })
              }
            >
              + Add rule
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}
