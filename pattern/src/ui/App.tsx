import { useEffect } from 'react';
import { CanvasView } from '../canvas/CanvasView';
import { getState, redo, setUI, undo } from '../state/store';
import { GradeTables } from './GradeTables';
import { PiecePanel } from './PiecePanel';
import { PointInspector } from './PointInspector';
import { Toolbar } from './Toolbar';

export function App() {
  // Global shortcuts; ignored while typing so inputs keep their native undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        redo();
      } else if (!mod && key === 'f') {
        setUI({ fitNonce: getState().ui.fitNonce + 1 });
      } else if (e.key === 'Escape') {
        setUI({ selection: [] });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <Toolbar />
      <PiecePanel />
      <CanvasView />
      <PointInspector />
      <GradeTables />
    </div>
  );
}
