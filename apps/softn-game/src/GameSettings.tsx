import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { settingIdProblem, settingTakes, type GameProject, type GameSetting } from '@softn/game';
import { ColorField, NumberField, Slider } from './Fields';

type Change = (data: Partial<GameProject>, group?: string) => boolean;
type Value = GameSetting['value'];

/** The control that fits a setting. */
function SettingField({ setting, change }: { setting: GameSetting; change: (value: Value) => void }) {
  const { id, name = id, value, min, max, step, options, color } = setting;
  if (typeof value === 'number') {
    return min !== undefined && max !== undefined ? <Slider label={name} min={min} max={max} step={step ?? (max - min) / 100} value={value} change={change}/> :
      <div className="field"><span>{name}</span><NumberField label={name} min={min ?? -1e9} max={max ?? 1e9} step={step} value={value} onChange={change}/></div>;
  }
  if (typeof value === 'boolean') {
    return <label className="field"><span>{name}</span><input type="checkbox" aria-label={name} checked={value} onChange={e => change(e.target.checked)}/></label>;
  }
  if (color) return <ColorField label={name} color={value} change={change}/>;
  if (options) {
    return <label className="field"><span>{name}</span><select aria-label={name} value={value} onChange={e => change(e.target.value)}>
      {options.map(option => <option key={option}>{option}</option>)}</select></label>;
  }
  return <label className="field words"><span>{name}</span><input type="text" aria-label={name} maxLength={4000} value={value} onChange={e => change(e.target.value)}/></label>;
}

/** The settings by the group they are in, each group where its first one stands. */
function grouped(settings: GameSetting[]) {
  const groups = new Map<string, GameSetting[]>();
  for (const setting of settings) groups.set(setting.group ?? '', [...groups.get(setting.group ?? '') ?? [], setting]);
  return [...groups];
}

/** What the author of a game left to set, for somebody who never opens its scripts. */
export function SettingFields({ project, change, edit }: { project: GameProject; change: Change; edit?: () => void }) {
  const settings = project.settings ?? [];
  const groups = grouped(settings);
  const set = (setting: GameSetting, value: Value) => change({ settings: settings.map(other => other === setting ? { ...other, value } : other) }, 'setting-' + setting.id);
  const list = (items: GameSetting[]) => items.map(setting => <div key={setting.id} className="setting" title={setting.help}>
    <SettingField setting={setting} change={value => set(setting, value)}/>{setting.help && <small>{setting.help}</small>}</div>);
  return <>
    {groups.length < 2 ? list(settings) : groups.map(([group, items], index) => <details key={group} className="setting-group" open={index === 0 || settings.length < 16}>
      <summary>{group || 'General'}<ChevronDown size={14}/></summary><div>{list(items)}</div></details>)}
    {edit && <div className="actions"><button onClick={edit}><SlidersHorizontal/>Add or change settings</button></div>}
  </>;
}

const kinds = ['Number', 'Switch', 'Text', 'Choice', 'Colour'] as const;
type Kind = typeof kinds[number];
const kindOf = ({ value, options, color }: GameSetting): Kind =>
  typeof value === 'number' ? 'Number' : typeof value === 'boolean' ? 'Switch' : color ? 'Colour' : options ? 'Choice' : 'Text';
const start: Record<Kind, Partial<GameSetting>> = {
  Number: { value: 1, min: 0, max: 10, step: 0.1 }, Switch: { value: true }, Text: { value: '' }, Choice: { value: 'Easy', options: ['Easy', 'Normal', 'Hard'] }, Colour: { value: '#71e2c1', color: true },
};

/** Make settings, and give them the names scripts use. */
export function SettingsEditor({ project, change, picker }: { project: GameProject; change: Change; picker: ReactNode }) {
  const settings = project.settings ?? [];
  const [open, setOpen] = useState<string>();
  const [problem, setProblem] = useState('');
  const save = (next: GameSetting[], group?: string) => change({ settings: next.length ? next : undefined }, group);
  function patch(setting: GameSetting, fields: Partial<GameSetting>, group?: string) {
    const next = { ...setting, ...fields };
    for (const key of Object.keys(next) as (keyof GameSetting)[]) if (next[key] === undefined || next[key] === '' && key !== 'value') delete next[key];
    // A narrower range or shorter list takes the value along.
    if (!settingTakes(next, next.value)) {
      if (typeof next.value === 'number') next.value = Math.min(next.max ?? Infinity, Math.max(next.min ?? -Infinity, next.value));
      else if (next.options) next.value = next.options[0];
    }
    return save(settings.map(other => other === setting ? next : other), group && setting.id + group);
  }
  function add() {
    let number = settings.length + 1;
    while (settings.some(({ id }) => id === 'setting' + number)) number++;
    if (save([...settings, { id: 'setting' + number, name: 'Setting ' + number, ...start.Number } as GameSetting])) setOpen('setting' + number);
  }
  return <>
    <div className="bar"><h2><SlidersHorizontal/>Settings</h2>{picker}
      <div className="tools"><button onClick={add}><Plus/>Add setting</button></div></div>
    <div className="settings-editor">
      <p>Values to change without touching a script. A script reads them as <code>game.settings.{settings[0]?.id ?? 'walkSpeed'}</code>, and they also stand in the Inspector under Scene settings. The arrow before one opens its name, range and words.</p>
      {problem && <p role="alert">{problem}</p>}
      {grouped(settings).map(([part, items], _, all) => <section key={part}>
      {all.length > 1 && <h3>{part || 'General'}</h3>}
      <ul>{items.map(setting => {
        const { id, name = '', group = '', help = '', min, max, step, options } = setting, kind = kindOf(setting), shown = open === id;
        const words = (label: string, key: 'name' | 'help', value: string, length: number) => <label className="field words"><span>{label}</span>
          <input type="text" aria-label={label + ' of ' + id} maxLength={length} value={value} onChange={e => patch(setting, { [key]: e.target.value }, key)}/></label>;
        const limit = (label: string, key: 'min' | 'max' | 'step', value?: number) => <label className="field"><span>{label}</span>
          <input type="number" step="any" aria-label={label + ' of ' + id} defaultValue={value} key={value} onBlur={e => {
            const next = e.currentTarget.value === '' ? undefined : e.currentTarget.valueAsNumber;
            if (next !== value && !(Number.isFinite(next ?? 0) && patch(setting, { [key]: next }))) e.currentTarget.value = String(value ?? '');
          }}/></label>;
        return <li key={id}>
          <div className="setting-row">
            <button className="icon" title={shown ? 'Fold' : 'Change ' + (name || id)} aria-expanded={shown} onClick={() => setOpen(shown ? undefined : id)}>{shown ? <ChevronDown/> : <ChevronRight/>}</button>
            <SettingField setting={setting} change={value => patch(setting, { value }, 'value')}/>
            <code>{id}</code>
            <button className="icon" title={'Remove ' + (name || id)} onClick={() => save(settings.filter(other => other !== setting))}><Trash2/></button>
          </div>
          {help && !shown && <small>{help}</small>}
          {shown && <div className="setting-details">
            {words('Name', 'name', name, 80)}
            <label className="field words"><span>In scripts</span><input type="text" aria-label={'Script name of ' + id} spellCheck={false} maxLength={64} defaultValue={id} onBlur={e => {
              const next = e.currentTarget.value.trim();
              if (next === id) return;
              const wrong = settingIdProblem(next) ?? (settings.some(other => other.id === next) ? 'There is already a setting called ' + next + '.' : undefined);
              setProblem(wrong ?? '');
              if (wrong || !patch(setting, { id: next })) e.currentTarget.value = id;
              else setOpen(next);
            }}/></label>
            <label className="field"><span>Kind</span><select aria-label={'Kind of ' + id} value={kind} onChange={e => {
              const next: GameSetting = { id, name: name || undefined, group: group || undefined, help: help || undefined, value: 0, ...start[e.target.value as Kind] };
              save(settings.map(other => other === setting ? next : other));
            }}>{kinds.map(item => <option key={item}>{item}</option>)}</select></label>
            {/* Taken when it is finished: the setting moves to the group it names. */}
            <label className="field words"><span>Group</span><input type="text" aria-label={'Group of ' + id} maxLength={80} defaultValue={group} key={group} onBlur={e => {
              if (e.currentTarget.value !== group) patch(setting, { group: e.currentTarget.value });
            }}/></label>
            {kind === 'Number' && <>{limit('Least', 'min', min)}{limit('Most', 'max', max)}{limit('Step', 'step', step)}</>}
            {kind === 'Choice' && <label className="field words"><span>Choices</span><input type="text" aria-label={'Choices of ' + id} defaultValue={options!.join(', ')} onBlur={e => {
              const next = [...new Set(e.currentTarget.value.split(',').map(item => item.trim()).filter(Boolean))];
              if (next.length) patch(setting, { options: next });
              else e.currentTarget.value = options!.join(', ');
            }}/></label>}
            {words('Help', 'help', help, 400)}
          </div>}
        </li>;
      })}</ul></section>)}
      {!settings.length && <button className="first-setting" onClick={add}><Plus/>Add the first setting</button>}
    </div>
  </>;
}
