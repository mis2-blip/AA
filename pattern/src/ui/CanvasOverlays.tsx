import { scrubLabel } from '../grading/engine';
import { setUI, useApp } from '../state/store';

/**
 * Grade scrub: slides a ghost outline continuously through the size run and
 * one full step past either end, to expose kinks and proportion errors that
 * only show at extreme sizes. It never changes the project.
 */
export function ScrubBar() {
  const chart = useApp((s) => s.project.sizeChart);
  const scrub = useApp((s) => s.ui.scrub);
  const baseIndex = Math.max(0, chart.sizes.findIndex((s) => s.id === chart.baseSize));
  const on = scrub !== null;

  return (
    <div className="scrub">
      <label title="Preview in-between and extrapolated sizes">
        <input type="checkbox" checked={on} onChange={(e) => setUI({ scrub: e.target.checked ? baseIndex : null })} />
        Grade scrub
      </label>
      {on && (
        <>
          <input
            type="range"
            min={-1}
            max={chart.sizes.length}
            step={0.05}
            value={scrub}
            onChange={(e) => setUI({ scrub: parseFloat(e.target.value) })}
          />
          <b>{scrubLabel(chart, scrub)}</b>
        </>
      )}
    </div>
  );
}

/** Dismissible message for file-open results and validation reports. */
export function Notice() {
  const notice = useApp((s) => s.ui.notice);
  if (!notice) return null;
  return (
    <div className={`notice ${notice.kind}`} role="status">
      <button className="mini" onClick={() => setUI({ notice: null })} title="Dismiss">
        ×
      </button>
      {notice.lines.slice(0, 12).map((l, i) => (
        <div key={i}>{l}</div>
      ))}
      {notice.lines.length > 12 && <div>…and {notice.lines.length - 12} more</div>}
    </div>
  );
}
