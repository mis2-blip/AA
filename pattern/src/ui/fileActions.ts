/**
 * File menu actions: project open/save, DXF import, and all exports.
 * Each action reads the current state, calls a pure io/ function and either
 * downloads the result or reports problems in the canvas notice.
 */
import { sceneBounds } from '../canvas/scene';
import { exportDxf, importDxf } from '../io/dxf';
import { buildPlot, plotToPdf, plotToSvg, rulesToCsv } from '../io/plot';
import { parseProject, serializeProject } from '../model/io';
import { getState, loadProject, mutateProject, setUI } from '../state/store';
import { downloadText, fileStem, pickTextFile } from './files';

export type FileAction =
  | 'open'
  | 'save'
  | 'import-dxf'
  | 'dxf-all'
  | 'dxf-active'
  | 'svg-active'
  | 'svg-nest'
  | 'pdf-active'
  | 'pdf-nest'
  | 'csv-rules';

/** Sizes currently switched on in the toolbar, in chart order. */
function visibleSizes(): string[] {
  const { project, ui } = getState();
  const sizes = project.sizeChart.sizes.filter((s) => !ui.hidden[s.id]).map((s) => s.id);
  return sizes.length > 0 ? sizes : [ui.activeSize];
}

async function openProject() {
  const file = await pickTextFile('.json,application/json');
  if (!file) return;
  const res = parseProject(file.text);
  if (!res.ok) {
    setUI({ notice: { kind: 'error', lines: [`Could not open ${file.name}:`, ...res.errors] } });
    return;
  }
  loadProject(
    res.value,
    res.warnings.length > 0 ? { kind: 'info', lines: [`Opened ${file.name} with repairs:`, ...res.warnings] } : null,
  );
}

async function importDxfFile() {
  const file = await pickTextFile('.dxf');
  if (!file) return;
  const bounds = sceneBounds(getState().project);
  const res = importDxf(file.text, bounds ? bounds.max.x + 80 : 0);
  if (res.errors.length > 0) {
    setUI({ notice: { kind: 'error', lines: [`Could not import ${file.name}:`, ...res.errors, ...res.report] } });
    return;
  }
  mutateProject((d) => {
    d.pieces.push(...res.pieces);
  });
  const { ui } = getState();
  setUI({
    activePieceId: res.pieces[0].id,
    selection: [],
    fitNonce: ui.fitNonce + 1,
    notice: { kind: 'info', lines: [`DXF import report for ${file.name}:`, ...res.report] },
  });
}

export async function runFileAction(action: FileAction) {
  const { project, ui } = getState();
  const stem = fileStem(project.name);
  const all = project.sizeChart.sizes.map((s) => s.id);
  switch (action) {
    case 'open':
      return openProject();
    case 'save':
      return downloadText(`${stem}.gradecad.json`, serializeProject(project));
    case 'import-dxf':
      return importDxfFile();
    case 'dxf-all':
      return downloadText(`${stem}-all-sizes.dxf`, exportDxf(project, all), 'application/dxf');
    case 'dxf-active':
      return downloadText(`${stem}-${ui.activeSize}.dxf`, exportDxf(project, [ui.activeSize]), 'application/dxf');
    case 'svg-active':
      return downloadText(`${stem}-${ui.activeSize}.svg`, plotToSvg(buildPlot(project, [ui.activeSize])), 'image/svg+xml');
    case 'svg-nest':
      return downloadText(`${stem}-nest.svg`, plotToSvg(buildPlot(project, visibleSizes())), 'image/svg+xml');
    case 'pdf-active':
      return downloadText(`${stem}-${ui.activeSize}.pdf`, plotToPdf(buildPlot(project, [ui.activeSize])), 'application/pdf');
    case 'pdf-nest':
      return downloadText(`${stem}-nest.pdf`, plotToPdf(buildPlot(project, visibleSizes())), 'application/pdf');
    case 'csv-rules':
      return downloadText(`${stem}-grade-rules.csv`, rulesToCsv(project), 'text/csv');
  }
}
