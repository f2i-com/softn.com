import { StudioDialog } from './StudioDialog';

const groups = [
  ['Project', ['Save project file', 'Ctrl S'], ['Undo', 'Ctrl Z'], ['Redo', 'Ctrl Shift Z'], ['Browse examples', 'Ctrl K'], ['Keyboard shortcuts', '?']],
  ['Scene', ['Select', 'Q'], ['Move', 'W'], ['Rotate', 'E'], ['Scale', 'R'], ['Duplicate selection', 'Ctrl D'], ['Delete selection', 'Delete']],
  ['View', ['Frame selection', 'F'], ['Toggle grid', 'G'], ['Orbit', 'Drag'], ['Pan', 'Right drag'], ['Zoom', 'Scroll'], ['Exit tool or restore panels', 'Esc']],
  ['Play', ['Start or stop', 'Ctrl Enter'], ['Pause or resume', 'Pause'], ['Performance overlay', 'F3'], ['Restart game', 'R'], ['Stop game', 'Esc']],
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
