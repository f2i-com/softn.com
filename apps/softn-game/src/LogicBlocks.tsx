// Controls for the blocks that count, wait, speak and finish a game.
import { useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, CircleX, Clock3, DoorOpen, Dices, FlagTriangleRight, Hand, Hash, Hourglass, ListPlus,
  MessageSquare, RotateCcw, Signpost, Sparkle, SquareMousePointer, Volume2 } from 'lucide-react';
import { maxNumber, numberNames, numberTests, validNumberName, type GameProject, type GraphKind, type GraphNode } from '@softn/game';
import { NumberField } from './Fields';

export const blockKinds = {
  button: ['Button pressed', SquareMousePointer], enter: ['Player arrives', DoorOpen], interact: ['On interact', Hand],
  fall: ['Player falls below', ArrowDownToLine], timer: ['Timer', Clock3], lose: ['On lose', CircleX],
  number: ['Number is…', Hash], chance: ['By chance', Dices],
  message: ['Show message', MessageSquare], sound: ['Play sound', Volume2], particles: ['Particles', Sparkle],
  wait: ['Wait', Hourglass], set: ['Set number', ListPlus],
  end: ['Win or lose', FlagTriangleRight], restart: ['Restart', RotateCcw], travel: ['Go to level', Signpost],
} as const;
export type BlockKind = keyof typeof blockKinds;
type Block = Extract<GraphNode, { kind: BlockKind }>;

/** The three lists of the menu, each in the order an author looks for them. */
export const menuGroups: { title: string; kinds: GraphKind[] }[][] = [
  [{ title: 'Events', kinds: ['start', 'update', 'key', 'button', 'collect', 'contact', 'enter', 'fall', 'interact'] },
    { title: 'Time', kinds: ['timer'] }, { title: 'Game', kinds: ['win', 'lose'] }],
  [{ title: 'Conditions', kinds: ['held', 'visible', 'score'] }, { title: 'Count', kinds: ['number', 'chance'] }],
  [{ title: 'Actions', kinds: ['speed', 'move', 'spin', 'jump', 'impulse', 'visibility', 'animation', 'motion', 'particles'] },
    { title: 'Say', kinds: ['message', 'sound'] }, { title: 'Time', kinds: ['wait'] }, { title: 'Count', kinds: ['set'] },
    { title: 'Game', kinds: ['end', 'restart', 'travel'] }],
];

export const blockHints: Partial<Record<GraphKind, string>> = {
  button: 'Fires when the player presses a button of the Display. Add one under Scene settings → Display.',
  enter: 'Fires each time the player comes this close. A hidden object can mark the place too.',
  interact: 'Fires when the player uses the object with E. Turn on Interaction in its Gameplay section.',
  fall: 'Fires each time the player drops under this height. Choose Open space under Physics → Ground to let it fall.',
  timer: 'Counts from the start of the game. A paused game stops it.',
  lose: 'Fires once, when Win or lose ends the game with a loss.',
  number: 'A number starts at 0, or at the value the player brought from another level.',
  set: 'A number starts at 0. The Display can show it and scripts can read game.numbers.',
  chance: 'Drawn from the game’s own random numbers, so a replay gives the same result.',
  message: 'Appears on the message line as plain text.',
  sound: 'Add clips under Scene settings → Sounds.',
  particles: 'Works on objects with a Particles section turned on.',
  wait: 'The path goes on after this time. Up to 16 can wait at once.',
  end: 'The first result counts until the game restarts. The player lets go of the controls.',
  restart: 'Starts the level again before the next frame. Numbers go back too.',
  travel: 'Add levels under Scene settings → Linked levels. Numbers go with the player.',
};

const tall: GraphKind[] = ['enter', 'timer', 'set', 'sound', 'particles'];
/** Extra height for blocks with two rows of controls. */
export const blockHeight = (n: GraphNode) => n.kind === 'number' ? 171 : tall.includes(n.kind) ? 119 : undefined;

/** Whether a new Win or lose block is more likely the win: not when the project has one, and not after a fall. */
function lacksWin({ graph }: GameProject, after?: string) {
  const nodes = graph?.nodes ?? [], path = new Set([after]);
  // The set grows while it is read, up to the events that start the path.
  for (const id of path) for (const n of nodes) if (id && (n.next === id || n.otherwise === id)) path.add(n.id);
  return !nodes.some(n => n.kind === 'end' && n.result === 'win' || n.kind === 'fall' && path.has(n.id));
}

/** `after` is the block it will follow, or the one selected as it is added. */
export function newBlock(kind: GraphKind, base: { id: string; x: number; y: number }, project: GameProject, after?: string): GraphNode | undefined {
  const first = (test: (n: GameProject['nodes'][number]) => unknown) =>
    (project.nodes.find(test) ?? project.nodes.find(n => n.role !== 'player') ?? project.nodes[0])?.id ?? '$player';
  const name = numberNames(project)[0] ?? 'points';
  switch (kind) {
    case 'enter': return { ...base, kind, radius: 1.5,
      // The object added last is a likelier goal than the ground, which comes first.
      target: [...project.nodes].reverse().find(n => n.role !== 'player')?.id ?? '$player' };
    case 'interact': return { ...base, kind, target: first(n => n.interaction) };
    // Well under the lowest object, so that a jump down from it does not count.
    case 'fall': return { ...base, kind, below: Math.max(-10000, Math.floor(Math.min(0, ...project.nodes.map(n => n.position[1])) - 5)) };
    case 'timer': return { ...base, kind, seconds: 10 };
    case 'number': return { ...base, kind, name, compare: '>=', value: 1 };
    case 'set': return { ...base, kind, name, mode: 'add', value: 1 };
    case 'chance': return { ...base, kind, percent: 50 };
    case 'message': return { ...base, kind, text: 'Well done!' };
    case 'sound': return { ...base, kind, clip: Object.keys(project.sounds ?? {})[0] ?? 'sound' };
    case 'particles': return { ...base, kind, target: first(n => n.particles), mode: 'burst' };
    case 'wait': return { ...base, kind, seconds: 1 };
    case 'button': return { ...base, kind, button: project.hud?.items.find(i => i.kind === 'button')?.id ?? 'button' };
    case 'end': return { ...base, kind, result: lacksWin(project, after) ? 'win' : 'lose' };
    case 'travel': return { ...base, kind, level: project.levels?.[0]?.id ?? 'home' };
    case 'lose': case 'restart': return { ...base, kind };
  }
}

/** Objects a block can work on, when that is not every object. */
export function blockTargets(kind: GraphKind, project: GameProject) {
  return kind === 'particles' ? project.nodes.filter(n => n.particles) :
    kind === 'enter' ? project.nodes.filter(n => n.role !== 'player') :
    kind === 'interact' ? project.nodes.filter(n => n.interaction) : undefined;
}

/** Keep what is typed on screen, and hand on only what the project accepts. */
function Text({ label, value, change, accept, maxLength, list }: {
  label: string; value: string; change: (value: string) => void; accept: (value: string) => boolean; maxLength: number; list?: string;
}) {
  const [draft, setDraft] = useState<string>();
  return <input type="text" aria-label={label} list={list} maxLength={maxLength} value={draft ?? value}
    aria-invalid={draft !== undefined && !accept(draft)}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onChange={e => {
      setDraft(e.target.value);
      if (accept(e.target.value) && e.target.value !== value) change(e.target.value);
    }} onBlur={() => setDraft(undefined)}/>;
}

export function BlockFields({ node, project, edit }: {
  node: GraphNode; project: GameProject; edit: (patch: Partial<GraphNode>) => void;
}) {
  if (node.kind === 'restart') return <span>Begin the level again</span>;
  if (node.kind === 'lose') return <span>The game is lost</span>;
  if (!(node.kind in blockKinds)) return null;
  const block = node as Exclude<Block, { kind: 'start' | 'restart' }>;
  const list = 'numbers-' + block.id;
  const name = 'name' in block && <label>Name
    <Text label="Number name" value={block.name} maxLength={24} list={list} accept={validNumberName} change={value => edit({ name: value })}/>
    <datalist id={list}>{numberNames(project).map(n => <option key={n}>{n}</option>)}</datalist>
  </label>;
  switch (block.kind) {
    case 'enter': return <label>Within
      <NumberField label="Arrival distance" min={0.1} max={500} value={block.radius} onChange={radius => edit({ radius })}/>units</label>;
    case 'fall': return <label>Height
      <NumberField label="Fall height" step={0.5} value={block.below} onChange={below => edit({ below })}/>units</label>;
    case 'timer': return <>
      <label>After<NumberField label="Timer seconds" min={0.1} max={3600} step={0.1} value={block.seconds} onChange={seconds => edit({ seconds })}/>s</label>
      <label><input type="checkbox" checked={!!block.repeat} onChange={e => edit({ repeat: e.target.checked || undefined })}/>Repeat</label>
    </>;
    case 'button': {
      const buttons = (project.hud?.items ?? []).filter(i => i.kind === 'button'), missing = !buttons.some(b => b.id === block.button);
      return <select aria-label="Display button" className={missing ? 'missing' : ''} value={block.button} onChange={e => edit({ button: e.target.value })}>
        {missing && <option value={block.button}>{buttons.length ? 'Missing · ' + block.button : 'No buttons yet'}</option>}
        {buttons.map(b => <option key={b.id} value={b.id}>{b.text}</option>)}
      </select>;
    }
    case 'wait': return <label>For<NumberField label="Wait seconds" min={0.1} max={600} step={0.1} value={block.seconds}
      onChange={seconds => edit({ seconds })}/>s</label>;
    case 'number': return <>{name}<label>
      <select aria-label="Comparison" value={block.compare} onChange={e => edit({ compare: e.target.value as typeof block.compare })}>
        {numberTests.map(test => <option key={test} value={test}>{{ '=': '=', '<': '<', '>': '>', '<=': '≤', '>=': '≥' }[test]}</option>)}
      </select>
      <NumberField label="Compared value" min={-maxNumber} max={maxNumber} step={1} value={block.value} onChange={value => edit({ value })}/>
    </label></>;
    case 'set': return <>{name}<label>
      <select aria-label="Number action" value={block.mode} onChange={e => edit({ mode: e.target.value as typeof block.mode })}>
        <option value="add">Add</option><option value="set">Set to</option>
      </select>
      <NumberField label="Number value" min={-maxNumber} max={maxNumber} step={1} value={block.value} onChange={value => edit({ value })}/>
    </label></>;
    case 'chance': return <label>Chance<NumberField label="Chance percent" min={0} max={100} step={1} value={block.percent}
      onChange={percent => edit({ percent })}/>%</label>;
    case 'message': return <label><Text label="Message text" value={block.text} maxLength={200} accept={text => !!text.trim()}
      change={text => edit({ text })}/></label>;
    case 'sound': {
      const clips = Object.keys(project.sounds ?? {}), missing = !clips.includes(block.clip);
      return <>
        <select aria-label="Sound clip" className={missing ? 'missing' : ''} value={block.clip} onChange={e => edit({ clip: e.target.value })}>
          {missing && <option value={block.clip}>{clips.length ? 'Missing · ' + block.clip : 'No sounds yet'}</option>}
          {clips.map(clip => <option key={clip}>{clip}</option>)}
        </select>
        <label>Volume<NumberField label="Sound volume" min={0} max={1} step={0.1} value={block.volume ?? 1} onChange={volume => edit({ volume })}/></label>
      </>;
    }
    case 'particles': return <label>Mode
      <select aria-label="Particle action" value={block.mode} onChange={e => edit({ mode: e.target.value as typeof block.mode })}>
        <option value="burst">One burst</option><option value="start">Start</option><option value="stop">Stop</option>
      </select></label>;
    case 'end': return <label><ArrowRightLeft/><select aria-label="Game result" value={block.result}
      onChange={e => edit({ result: e.target.value as typeof block.result })}>
      <option value="win">The player wins</option><option value="lose">The player loses</option></select></label>;
    case 'travel': {
      const levels = [{ id: 'home', name: 'Home' }, ...project.levels ?? []];
      return <select aria-label="Destination level" value={block.level} onChange={e => edit({ level: e.target.value })}
        className={levels.some(l => l.id === block.level) ? '' : 'missing'}>
        {!levels.some(l => l.id === block.level) && <option value={block.level}>Missing · {block.level}</option>}
        {levels.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>;
    }
    default: return null;
  }
}
