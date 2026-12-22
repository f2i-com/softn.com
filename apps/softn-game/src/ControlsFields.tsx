import { useEffect, useState } from 'react';
import { gamepadButtons, gamepadKeys, type GameControls, type GameProject } from '@softn/game';
import { Slider } from './Fields';
import './sections.css';

const arrows: Record<string, string> = { arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓' };
const keyName = (key: string) => key === ' ' ? 'Space' : arrows[key] ?? (key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));
const stick = 'Left stick';
/** As they are printed on the two most common kinds. */
const buttonNames: Partial<Record<typeof gamepadButtons[number], string>> = {
  south: 'A / Cross', west: 'X / Square', east: 'B / Circle', 'left-shoulder': 'LB / L1', 'right-shoulder': 'RB / R1',
  'left-trigger': 'LT / L2', 'right-trigger': 'RT / R2', up: stick, down: stick, left: stick, right: stick,
};

/** What each key does in this project, with the gamepad's buttons that do the same, for the author to read. */
function keyList(project: GameProject) {
  const mode = project.camera?.follow?.mode, { controls } = project, pad = controls?.gamepad !== false;
  const views = mode === 'behind' || mode === 'first-person', first = mode === 'first-person', look = !!controls?.look;
  const vehicle = project.nodes.some(n => n.body?.vehicle);
  const own = [...new Set((project.graph?.nodes ?? []).flatMap(n => n.kind === 'key' || n.kind === 'held' ? [n.key.toLowerCase()] : []))];
  const buttons = (key: string) => pad ? gamepadButtons.flatMap(name => gamepadKeys(name, vehicle).includes(key) ? buttonNames[name] ?? [] : []) : [];
  const row = (keys: string[], does: string) => ({ keys: keys.map(keyName), does,
    // The stick is what a player tries first.
    pad: [...new Set(keys.flatMap(buttons))].sort((a, b) => +(b === stick) - +(a === stick)) });
  const only = (key: string, button: string, does: string) => key || pad ? [{ keys: key ? [key] : [], pad: pad ? [button] : [], does }] : [];
  const rows = [
    ...(vehicle ? [row(['w'], 'Forward'), row(['s'], 'Back')] : [row(['w', 's'], 'Forward and back')]),
    // In first person a stick always steps aside. On the keyboard one pair of keys turns.
    ...(!first ? [row(['a', 'd'], 'Left and right')] : look ? [row(['a', 'd'], 'Step aside'), { keys: ['←', '→'], pad: [], does: 'Turn' }] :
      [{ keys: ['A', 'D'], pad: [], does: 'Turn' }, ...only('', stick, 'Step aside')]),
    ...(views ? only(look ? 'Mouse' : '', 'Right stick', 'Look around') : []),
    row([' '], 'Jump'),
    ...(project.nodes.some(n => n.interaction) ? [row(['e'], 'Use an object')] : []),
    row(['r'], 'Restart'),
    ...only('Esc', 'Start', 'Pause'),
  ];
  for (const key of own) {
    // It does both, so say both in one place.
    const taken = rows.find(({ keys }) => keys.join() === keyName(key));
    if (taken) taken.does += ' and your Logic';
    else rows.push(row([key], 'Your Logic'));
  }
  return rows;
}

/** A browser shows a gamepad once a button on it has been pressed. */
function connected() {
  try { return !!navigator.getGamepads?.().some(pad => pad); }
  catch { return false; }
}
function useGamepad() {
  const [here, setHere] = useState(connected);
  useEffect(() => {
    const look = () => setHere(connected());
    look();
    for (const type of ['gamepadconnected', 'gamepaddisconnected']) window.addEventListener(type, look);
    return () => { for (const type of ['gamepadconnected', 'gamepaddisconnected']) window.removeEventListener(type, look); };
  }, []);
  return here;
}

const lookText = {
  drag: 'Drag with a finger, or hold the mouse button and move. The keys walk where the camera looks.',
  lock: 'A click in the game takes the mouse. Escape gives it back and pauses the game. A finger drags. The keys walk where the camera looks.',
};

export function ControlsFields({ project, change }: {
  project: GameProject; change: (patch: Partial<GameProject>, group?: string) => boolean;
}) {
  const { controls, camera } = project, plugged = useGamepad();
  const edit = (fields: Partial<GameControls>, group?: string) => {
    const next = Object.fromEntries(Object.entries({ ...controls, ...fields }).filter(([, v]) => v !== undefined)) as GameControls;
    if (!next.look) { delete next.sensitivity; delete next.invert; }
    return change({ controls: Object.keys(next).length ? next : undefined }, group && 'controls-' + group);
  };
  const mode = camera?.follow?.mode, pad = controls?.gamepad !== false;
  const choosing = pad && project.hud?.items.some(item => item.kind === 'button');
  return <>
    <dl className="key-list">{keyList(project).map(({ keys, pad, does }) => <div key={[...keys, ...pad].join()}>
      <dt>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dt><dd>{does}</dd>
      {pad.length > 0 && <dd className="pad">{pad.map(name => <kbd key={name}>{name}</kbd>)}</dd>}</div>)}</dl>
    <p>{mode === 'first-person' && controls?.look ? 'The up and down arrows work like W and S.' : 'The arrow keys work like W, A, S and D.'}
      {choosing ? ' The d-pad chooses a button of the display, and A or Cross presses it.' : pad && ' The d-pad works like the left stick.'}</p>
    <label className="field"><span>Look around</span><select value={controls?.look ?? ''}
      onChange={e => edit({ look: e.target.value as GameControls['look'] || undefined })}>
      <option value="">Off</option><option value="drag">Drag</option><option value="lock">Mouse moves the view</option>
    </select></label>
    {controls?.look && <>
      <p>{mode === 'behind' || mode === 'first-person' ? lookText[controls.look] :
        'Choose Behind the player or First person under Game camera. The other views keep their direction.'}</p>
      <Slider label="Sensitivity" min={0.1} max={5} step={0.1} value={controls.sensitivity ?? 1} change={sensitivity => edit({ sensitivity }, 'sensitivity')}/>
      <label className="field"><span>Invert up and down</span><input type="checkbox" checked={!!controls.invert}
        onChange={e => edit({ invert: e.target.checked || undefined })}/></label>
    </>}
    <label className="field"><span>Gamepad</span><input type="checkbox" checked={pad}
      onChange={e => edit({ gamepad: e.target.checked ? undefined : false })}/></label>
    {pad && <p role="status">{plugged ? 'A gamepad is connected.' : 'Connect a gamepad and press a button on it.'}</p>}
    <label className="field"><span>Touch stick</span><input type="checkbox" checked={!!controls?.stick}
      onChange={e => edit({ stick: e.target.checked || undefined })}/></label>
    <p>{controls?.stick ? 'On a touch screen, a stick appears under the left thumb. Leaning it a little walks slowly.' : 'On a touch screen, arrow buttons move the player.'}</p>
  </>;
}
