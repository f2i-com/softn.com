import { Eye } from 'lucide-react';
import { followDefaults, followModes, type CameraFollow, type CameraPose, type FollowMode, type GameProject } from '@softn/game';
import { NumberField, Slider, Vector } from './Fields';

const modeNames: Record<FollowMode, string> = {
  behind: 'Behind the player', side: 'Beside the player', above: 'Above the player', 'first-person': 'First person',
};
const startingPose: CameraPose = { position: [8, 8.5, 15], target: [0, 0.3, 0] };
const viewAngle = (mode?: FollowMode) => mode === 'first-person' ? 70 : mode ? 50 : undefined;

export function CameraFields({ project, change, show }: {
  project: GameProject;
  change: (patch: Partial<GameProject>, group?: string) => boolean;
  /** Look through the game camera in the viewport. */
  show?: () => void;
}) {
  const { camera } = project;
  const follow = camera?.follow;
  const player = project.nodes.some(n => n.role === 'player' && !n.hidden);
  function choose(mode?: FollowMode) {
    const { follow: before, ...pose } = camera ?? startingPose;
    const fov = pose.fov === viewAngle(before?.mode) ? viewAngle(mode) : pose.fov;
    change({ camera: { ...pose, fov, follow: mode && { ...followDefaults[mode] },
      ...(mode === 'first-person' ? { orthoHeight: undefined } : {}) } });
  }
  const adjust = (fields: Partial<CameraFollow>, group?: string) =>
    change({ camera: { ...camera!, follow: { ...follow!, ...fields } } }, group && 'follow-' + group);
  const height = camera?.orthoHeight;
  const first = follow?.mode === 'first-person';
  return <>
    <label className="field"><span>Camera</span><select value={follow?.mode ?? ''}
      onChange={e => choose(e.target.value as FollowMode || undefined)}>
      <option value="">Fixed view</option>
      {followModes.map(mode => <option key={mode} value={mode}>{modeNames[mode]}</option>)}
    </select></label>
    {!camera && <p>Choose how the camera follows the player, or frame a shot and pick Use view for play from the camera menu.</p>}
    {follow && !player && <p>Give an object the Player role. Without one the camera stays at its saved place.</p>}
    {follow && <>
      {!first && <Slider label="Distance" max={40} step={0.1} value={follow.distance} change={distance => adjust({ distance }, 'distance')}/>}
      <Slider label={first ? 'Eye height' : 'Height'} min={first ? 0 : -10} max={first ? 5 : 40} step={0.1} value={follow.height}
        change={value => adjust({ height: value }, 'height')}/>
      {(follow.mode === 'side' || follow.mode === 'above') && <Slider label="Direction °" min={-180} max={180} step={1}
        value={follow.angle ?? 0} change={angle => adjust({ angle }, 'angle')}/>}
      <Slider label="Smoothing (s)" value={follow.smoothing} change={smoothing => adjust({ smoothing }, 'smoothing')}/>
      {!first && <label className="field"><span>Avoid walls</span><input type="checkbox" checked={!!follow.avoidWalls}
        onChange={e => adjust({ avoidWalls: e.target.checked || undefined })}/></label>}
      {follow.avoidWalls && !project.physics && !project.nodes.some(n => n.body) &&
        <p>Walls need a body. Select one and add it under Physics.</p>}
    </>}
    {camera && <>
      {!first && <label className="field"><span>Projection</span><select value={height ? 'ortho' : 'perspective'}
        onChange={e => change({ camera: { ...camera, orthoHeight: e.target.value === 'ortho' ? 10 : undefined } })}>
        <option value="perspective">Perspective</option><option value="ortho">Orthographic</option>
      </select></label>}
      {height ? <div className="field"><span>View height</span><NumberField label="View height" min={0.01} value={height}
        onChange={orthoHeight => change({ camera: { ...camera, orthoHeight } }, 'view-height')}/></div>
        : <Slider label="Vertical FOV" min={5} max={150} step={0.1} value={camera.fov ?? 32}
          change={fov => change({ camera: { ...camera, fov } }, 'view-fov')}/>}
      {!follow && <>
        <Vector title="Position" value={camera.position} onChange={position => change({ camera: { ...camera, position } }, 'view-position')}/>
        <Vector title="Look at" value={camera.target} onChange={target => change({ camera: { ...camera, target } }, 'view-target')}/>
      </>}
      {show && <div className="actions"><button onClick={show}><Eye/>Look through it</button></div>}
    </>}
    {follow && <p>{{
      behind: 'The view turns with the player. A script that moves the camera keeps it until the next restart.',
      side: 'The view keeps its direction. Use 90° or -90° to look along the other axis.',
      above: 'The view keeps its direction. Set the distance to 0 to look straight down.',
      'first-person': (project.controls?.look
        ? 'W and S walk, A and D step aside, the left and right arrows turn.'
        : 'W and S walk, A and D turn. To turn with the mouse, choose Look around under Controls.') + ' The player’s own model is not drawn.',
    }[follow.mode]}</p>}
  </>;
}
