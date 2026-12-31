import { useEffect, useId, useState } from 'react';
import { useStore } from './store';
import './uniform-atom-color.css';

const SWATCHES = [
  ['Ivory', '#e1d7be'], ['Brass', '#d6a449'], ['Clay', '#e27855'],
  ['Jade', '#75c8b0'], ['Iris', '#b3a1e6'], ['Indigo', '#34456d'],
] as const;

export function UniformAtomColor() {
  const color = useStore(s => s.uniformAtomColor).toLowerCase();
  const trajectory = useStore(s => s.file?.trajectory);
  const [draft, setDraft] = useState<string | null>(null);
  const hint = useId();
  // Playback and sidecars refresh the file wrapper but keep the same trajectory.
  useEffect(() => setDraft(null), [color, trajectory]);
  const text = draft ?? color.toUpperCase();
  const digits = /^#?([a-f0-9]{6})$/i.exec(text.trim())?.[1];

  function choose(value: string) {
    setDraft(null);
    useStore.getState().setUniformAtomColor(value);
  }

  function apply() {
    if (digits) choose('#' + digits.toLowerCase());
  }

  return <div className="uniform-atom-color">
    <span>Atom color</span>
    <div className="uniform-atom-color__choices" role="group" aria-label="Uniform atom colors">
      {SWATCHES.map(([name, value]) => <button key={value} type="button" className="scene-controls__button"
        aria-pressed={color === value} onClick={() => choose(value)}>
        <span aria-hidden="true" style={{ backgroundColor: value, color: name === 'Indigo' ? 'white' : '#10231c' }}>{color === value && '✓'}</span>
        {name}
      </button>)}
    </div>
    <div className="uniform-atom-color__editor">
      <input type="color" aria-label="Atom color" value={color} onChange={e => choose(e.target.value)} />
      <input type="text" aria-label="Atom color hex" aria-invalid={!digits} aria-describedby={hint}
        value={text} autoComplete="off" spellCheck={false} autoCapitalize="off" enterKeyHint="done"
        onChange={e => setDraft(e.target.value)} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' || (e.key === 'Escape' && draft !== null)) {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') setDraft(null);
            else apply();
          }
        }} />
      <button type="button" className="scene-controls__button" aria-label="Apply color"
        disabled={!digits} onClick={apply}>Apply</button>
    </div>
    <p id={hint} className="scene-controls__hint" aria-live="polite">
      {!digits ? 'Enter six hex digits, like #E1D7BE. Color unchanged.'
        : draft !== null ? 'Press Enter or Apply to use this color.'
        : 'One display color for all atoms. Lighting affects the result.'}
    </p>
  </div>;
}
