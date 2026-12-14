import { useRef } from 'react';
import { FolderOpen } from 'lucide-react';
import { samplerPatch, shaderSamplers, type ShaderProgram } from '@softn/game';
import { readTexture } from './importShader';

type Images = Pick<ShaderProgram, 'texture'|'maps'>;

export function TextureField({ program, slot, select, change, report }: {
  program: Images; slot: number; select: (slot: number) => void;
  change: (patch: Images) => void; report: (message: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const textures = [program.texture, ...program.maps ?? []];
  const texture = textures[slot];
  const latest = useRef({ program, change });
  latest.current = { program, change };
  return <>
    <label className="field"><span>Texture slot</span>
      <select aria-label="Texture slot" value={slot} onChange={e => select(Number(e.target.value))}>
        {shaderSamplers.map((name, i) => <option value={i} key={name}>{i+1} · {name}{textures[i] ? ' ✓' : ''}</option>)}
      </select>
    </label>
    <input ref={picker} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const next = await readTexture(file);
        if (picker.current) latest.current.change(samplerPatch(latest.current.program, slot, { ...next, linear: texture?.linear }));
      } catch { report('Choose a PNG, JPEG or WebP image up to 16 MB.'); }
    }}/>
    <div className="actions">
      <button onClick={() => picker.current?.click()}><FolderOpen/>{texture ? 'Replace texture' : 'Load texture'}</button>
      {texture && <button onClick={() => change(samplerPatch(program, slot))}>Clear</button>}
    </div>
    {texture && <label><input type="checkbox" checked={!!texture.linear}
      onChange={() => change(samplerPatch(program, slot, { ...texture, linear: !texture.linear }))}/> Linear data · {texture.width} × {texture.height}</label>}
    <p>Slots are shared within this material. Use linear data for normal and roughness maps.</p>
  </>;
}
