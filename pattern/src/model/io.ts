/**
 * Project and rule-library persistence.
 *
 * A project file is the Project object as indented JSON. Loading never trusts
 * the file: structure is checked, fatal problems are returned as `errors`
 * (nothing is loaded), and repairable ones are fixed and reported as `warnings`.
 */
import { allSegments } from './types';
import type { GradeRule, Project } from './types';

export const PROJECT_FORMAT = 'gradecad-project';
export const RULES_FORMAT = 'gradecad-rules';

export type ParseResult<T> = { ok: true; value: T; warnings: string[] } | { ok: false; errors: string[] };

export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function validateRules(raw: unknown, errors: string[]): GradeRule[] {
  if (!Array.isArray(raw)) {
    errors.push('"rules" must be an array.');
    return [];
  }
  const seen = new Set<string>();
  raw.forEach((r, i) => {
    if (!isObj(r) || typeof r.id !== 'string' || typeof r.name !== 'string') {
      errors.push(`Rule #${i + 1} needs a string "id" and "name".`);
      return;
    }
    if (seen.has(r.id)) errors.push(`Duplicate rule id "${r.id}".`);
    seen.add(r.id);
    if (r.kind === 'formula') {
      if (typeof r.dx !== 'string' || typeof r.dy !== 'string') errors.push(`Formula rule "${r.id}" needs string "dx" and "dy".`);
    } else if (r.kind === 'table') {
      if (!isObj(r.deltas)) errors.push(`Table rule "${r.id}" needs a "deltas" object.`);
      else
        for (const [size, d] of Object.entries(r.deltas))
          if (!isObj(d) || !isNum(d.dx) || !isNum(d.dy)) errors.push(`Rule "${r.id}", size ${size}: dx and dy must be numbers.`);
    } else errors.push(`Rule "${r.id}" has unknown kind "${String(r.kind)}".`);
  });
  return raw as GradeRule[];
}

export function parseProject(text: string): ParseResult<Project> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`Not valid JSON: ${(e as Error).message}`] };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(raw) || raw.format !== PROJECT_FORMAT) return { ok: false, errors: ['This is not a GradeCAD project file.'] };
  if (raw.version !== 1) return { ok: false, errors: [`Unsupported project version ${String(raw.version)} (this build reads version 1).`] };

  // --- size chart
  const chart = raw.sizeChart;
  const sizeIds = new Set<string>();
  if (!isObj(chart) || !Array.isArray(chart.sizes) || chart.sizes.length === 0) errors.push('"sizeChart.sizes" must be a non-empty array.');
  else {
    for (const s of chart.sizes) {
      if (!isObj(s) || typeof s.id !== 'string' || typeof s.color !== 'string') errors.push('Every size needs a string "id" and "color".');
      else if (sizeIds.has(s.id)) errors.push(`Duplicate size "${s.id}".`);
      else sizeIds.add(s.id);
    }
    if (typeof chart.baseSize !== 'string' || !sizeIds.has(chart.baseSize)) errors.push('"sizeChart.baseSize" must be one of the sizes.');
    if (!Array.isArray(chart.measurements)) errors.push('"sizeChart.measurements" must be an array.');
    else
      for (const m of chart.measurements)
        if (!isObj(m) || typeof m.id !== 'string' || !/^[A-Za-z_]\w*$/.test(m.id) || !isObj(m.values))
          errors.push(`Measurement "${isObj(m) ? String(m.id) : '?'}" needs an identifier "id" and a "values" object.`);
  }

  // --- rules
  const rules = validateRules(raw.rules, errors);
  const ruleIds = new Set(rules.map((r) => r?.id));

  // --- pieces
  if (!Array.isArray(raw.pieces)) errors.push('"pieces" must be an array.');
  else
    raw.pieces.forEach((pc, i) => {
      const where = `Piece #${i + 1}`;
      if (!isObj(pc) || typeof pc.id !== 'string' || !isObj(pc.points) || !Array.isArray(pc.outline)) {
        errors.push(`${where} needs "id", "points" and "outline".`);
        return;
      }
      const name = `Piece "${typeof pc.name === 'string' ? pc.name : pc.id}"`;
      // Optional parts default to empty so older or hand-written files load.
      pc.name ??= pc.id;
      pc.quantity ??= 1;
      pc.fabric ??= '';
      pc.placement ??= { x: 0, y: 0 };
      pc.internals ??= [];
      pc.notches ??= [];
      pc.darts ??= [];
      pc.drillHoles ??= [];
      pc.grainline ??= null;
      pc.seamAllowance ??= 0;

      for (const [id, p] of Object.entries(pc.points)) {
        if (!isObj(p) || !isNum(p.x) || !isNum(p.y)) {
          errors.push(`${name}: point "${id}" needs numeric x and y.`);
          continue;
        }
        p.id = id;
        p.ruleId ??= null;
        if (p.ruleId !== null && !ruleIds.has(p.ruleId as string)) {
          warnings.push(`${name}: point "${id}" used missing rule "${String(p.ruleId)}"; it no longer grades.`);
          p.ruleId = null;
        }
      }
      const piece = pc as unknown as Project['pieces'][number];
      let segs: ReturnType<typeof allSegments> = [];
      try {
        segs = allSegments(piece);
      } catch {
        errors.push(`${name}: internal paths are malformed.`);
      }
      for (const s of segs) {
        if (!isObj(s) || !(s.from in pc.points) || !(s.to in pc.points)) errors.push(`${name}: segment "${String(s?.id)}" references a missing point.`);
        else if (!['line', 'quad', 'cubic'].includes(s.kind)) errors.push(`${name}: segment "${s.id}" has unknown kind.`);
      }
      const outline = piece.outline;
      outline.forEach((s, k) => {
        const next = outline[(k + 1) % outline.length];
        if (s && next && s.to !== next.from) errors.push(`${name}: outline is not closed between "${s.id}" and "${next.id}".`);
      });
      const segIds = new Set(outline.map((s) => s?.id));
      const before = piece.notches.length;
      piece.notches = piece.notches.filter((n) => segIds.has(n.segmentId));
      if (piece.notches.length < before) warnings.push(`${name}: dropped ${before - piece.notches.length} notch(es) on missing edges.`);
    });

  if (raw.seamMatches !== undefined && !Array.isArray(raw.seamMatches)) {
    warnings.push('"seamMatches" was not a list and has been dropped.');
    delete raw.seamMatches;
  }

  if (errors.length > 0) return { ok: false, errors };
  raw.name = typeof raw.name === 'string' ? raw.name : 'Untitled';
  raw.units = 'mm';
  if (!isObj(raw.settings) || (raw.settings.handleMode !== 'rigid' && raw.settings.handleMode !== 'proportional')) {
    raw.settings = { handleMode: 'proportional' };
  }
  return { ok: true, value: raw as unknown as Project, warnings };
}

// ----------------------------------------------------------------- rule library

/** A rule library is just the rules, so it can be shared between projects. */
export function serializeRules(rules: GradeRule[]): string {
  return JSON.stringify({ format: RULES_FORMAT, version: 1, rules }, null, 2);
}

export function parseRules(text: string): ParseResult<GradeRule[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`Not valid JSON: ${(e as Error).message}`] };
  }
  if (!isObj(raw) || raw.format !== RULES_FORMAT) return { ok: false, errors: ['This is not a GradeCAD rule library file.'] };
  const errors: string[] = [];
  const rules = validateRules(raw.rules, errors);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: rules, warnings: [] };
}

/** Merge a library into existing rules: same id replaces, new ids are appended. */
export function mergeRules(existing: GradeRule[], incoming: GradeRule[]): { rules: GradeRule[]; added: number; replaced: number } {
  const rules = [...existing];
  let added = 0;
  let replaced = 0;
  for (const r of incoming) {
    const i = rules.findIndex((x) => x.id === r.id);
    if (i >= 0) {
      rules[i] = r;
      replaced++;
    } else {
      rules.push(r);
      added++;
    }
  }
  return { rules, added, replaced };
}
