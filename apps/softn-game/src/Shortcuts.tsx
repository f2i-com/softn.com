import { StudioDialog } from './StudioDialog';

const groups = [
  ['Project', ['Save project file', 'Ctrl S'], ['Undo', 'Ctrl Z'], ['Redo', 'Ctrl Shift Z'], ['Browse examples', 'Ctrl K'], ['Keyboard shortcuts', '?']],
  ['Scene', ['Select', 'Q'], ['Move', 'W'], ['Rotate', 'E'], ['Scale', 'R'], ['Nudge selection', 'Arrows'], ['Nudge up or down', 'Page Up / Down'],
    ['Drop to surface', 'End'], ['Duplicate selection', 'Ctrl D'], ['Delete selection', 'Delete']],
  ['Selection', ['Add or remove one', 'Ctrl click'], ['Select a range in the list', 'Shift click'], ['Select in a box', 'Shift drag'], ['Select everything', 'Ctrl A'],
    ['Copy, cut and paste', 'Ctrl C / X / V'], ['Group', 'Ctrl G'], ['Ungroup', 'Ctrl Shift G']],
  ['View', ['Frame selection', 'F'], ['Toggle grid', 'G'], ['Orbit', 'Drag'], ['Pan', 'Right drag'], ['Zoom', 'Scroll'], ['Exit tool or restore panels', 'Esc']],
  ['Play', ['Start or stop', 'Ctrl Enter'], ['Pause, and again to stop', 'Esc'], ['Pause or resume', 'Pause'], ['Performance overlay', 'F3'], ['Restart game', 'R']],
] as const;

export function Shortcuts({ cancel }: { cancel: () => void }) {
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  return <StudioDialog title="Keyboard shortcuts" className="shortcut-dialog" cancel={cancel}>
    <div className="shortcut-groups">{groups.map(([name, ...rows]) =>
      <section key={name}><h2>{name}</h2>{rows.map(([action, keys]) =>
        <div key={action}><span>{action}</span><kbd>{keys.replace('Ctrl', mod)}</kbd></div>
      )}</section>
    )}</div>
  </StudioDialog>;
}
