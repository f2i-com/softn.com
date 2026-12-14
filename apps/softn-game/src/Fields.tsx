import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Vec3 } from '@softn/game';

export function NumberField({ label, value, onChange, min = -10000, max = 10000, step = 0.1 }: {
  label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number;
}) {
  const [draft, setDraft] = useState<string>();
  return <input aria-label={label} type="number" step={step} min={min} max={max}
    value={draft ?? Number(value.toFixed(3))}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onChange={e => {
      const n = e.currentTarget.valueAsNumber;
      setDraft(e.currentTarget.value);
      if (n >= min && n <= max) onChange(n);
    }}
    onBlur={() => setDraft(undefined)} />;
}

export function Vector({ title, value, onChange, min, max, step }: {
  title: string; value: Vec3; onChange: (v: Vec3) => void; min?: number; max?: number; step?: number;
}) {
  return <div className="vector">
    <span>{title}</span>
    <div>{value.map((v, i) => <label key={i}><b>{'XYZ'[i]}</b>
      <NumberField label={title + ' ' + 'XYZ'[i]} value={v} min={min} max={max} step={step}
        onChange={n => { const copy: Vec3 = [...value]; copy[i] = n; onChange(copy); }}/>
    </label>)}</div>
  </div>;
}

export function Slider({ label, value, change, max = 1, min = 0, step = 0.01 }: {
  label: string; value: number; change: (n: number) => void; max?: number; min?: number; step?: number;
}) {
  const filled = (value - min) / (max - min) * 100;
  return <div className="field">
    <span>{label}</span>
    <input aria-label={label} type="range" min={min} max={max} step={step} value={value}
      style={{ background: 'linear-gradient(to right, var(--accent) ' + filled + '%, var(--track) ' + filled + '%)' }}
      onChange={e => change(e.target.valueAsNumber)}/>
    <NumberField label={label + ' value'} min={min} max={max} step={step} value={value} onChange={change}/>
  </div>;
}

export function ColorField({ color, change, label = 'Color' }: { color: string; change: (v: string) => void; label?: string }) {
  return <div className="field">
    <span>{label}</span><label className="color"><input type="color" aria-label={label} value={color}
      onChange={e => change(e.target.value)}/><span>{color.toUpperCase()}</span><ChevronDown size={14}/></label>
  </div>;
}
