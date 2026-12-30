/**
 * Inputs that edit a draft locally and commit once (Enter or blur), so each
 * edit is a single undo step instead of one per keystroke. Escape cancels.
 */
import { useState } from 'react';

export const fmt = (v: number) => String(Math.round(v * 100) / 100);

interface NumProps {
  value: number;
  onCommit: (v: number) => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}

export function NumInput({ value, onCommit, disabled, className, title }: NumProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = parseFloat(draft);
    if (Number.isFinite(v) && v !== value) onCommit(v);
    setDraft(null);
  };
  return (
    <input
      className={`num ${className ?? ''}`}
      type="text"
      inputMode="decimal"
      title={title}
      disabled={disabled}
      value={draft ?? fmt(value)}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

interface TextProps {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
  title?: string;
  placeholder?: string;
}

export function TextInput({ value, onCommit, className, title, placeholder }: TextProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      className={className}
      type="text"
      title={title}
      placeholder={placeholder}
      spellCheck={false}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
