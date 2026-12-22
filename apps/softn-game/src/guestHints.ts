// What the player can do and with which button, named for what was used last: the keys, a touch
// screen or a gamepad. The message line, the title screen, the pause and the line above it ask here.
import type { Game, GameProject } from '@softn/game';

const gap = '   ·   ';

/** The controls that every game has, without those that mean nothing in this one. */
export function controlLine({ controls, camera, nodes }: GameProject, { input }: Pick<Game, 'input'>): string {
  const { device } = input, pad = device === 'gamepad', look = controls?.look;
  const turns = (pad || look) && ['behind', 'first-person'].includes(camera?.follow?.mode ?? '');
  const uses = nodes.some(node => node.interaction);
  const to = (name: Parameters<typeof input.nameOf>[0], does: string) => input.nameOf(name) + ' to ' + does;
  const parts = device === 'touch' ? [
    controls?.stick ? 'Move with the left thumb' : 'Hold an arrow to move', turns && 'Drag to look', uses && 'Tap Use to interact',
  ] : [
    pad ? to('move', 'move') : input.nameOf('move'), to('jump', 'jump'), uses && to('use', 'use'),
    turns && (pad || look === 'lock' ? to('look', 'look') : 'Drag to look'), !pad && to('restart', 'restart'), pad ? 'Start to pause' : 'Esc to pause',
  ];
  return parts.filter(Boolean).join(gap);
}

/** Said when a game is over and has no screen for it. */
export const againLine = (result: string, { input }: Pick<Game, 'input'>, again = 'play again') =>
  result + gap + (input.device === 'gamepad' ? input.nameOf('restart') : 'Restart') + ' to ' + again;

const promptCss = `
  .prompt{position:absolute;z-index:2;left:50%;bottom:26%;transform:translateX(-50%);padding:9px 16px;border-radius:9px;background:#10151ed9;font-weight:600;line-height:1.6;text-align:center;white-space:pre;pointer-events:none}
  .prompt:empty{display:none}
`;

interface PromptOptions {
  game: Game;
  /** The project has things to use, and no script that decides which ones. */
  uses: boolean;
  playing(): boolean;
  /** How the mouse turns the view, while it does not yet. */
  mouse(): string;
}

/** What the player can do at this very moment, over the picture. On a touch screen the Use button lights up instead. */
export function bindPrompt({ game, uses, playing, mouse }: PromptOptions) {
  const use = document.getElementById('use')!;
  let line: HTMLElement | undefined, said = '', lit = false;
  return () => {
    const near = uses && game.interactions().some(target => target.available), { input } = game;
    if (near !== lit) {
      lit = near;
      use.className = near ? 'ready' : '';
    }
    const text = input.device === 'touch' || !playing() ? '' :
      [near && input.nameOf('use') + gap + 'Use', input.device === 'keys' && mouse()].filter(Boolean).join('\n');
    if (text === said) return;
    if (!line) {
      const style = document.createElement('style');
      style.textContent = promptCss;
      document.head.appendChild(style);
      line = document.createElement('div');
      line.className = 'prompt';
      line.setAttribute('role', 'status');
      document.body.appendChild(line);
    }
    line.textContent = said = text;
  };
}
