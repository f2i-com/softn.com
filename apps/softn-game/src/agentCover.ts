import { frameCamera, GameScene, type GameProject } from '@softn/game';
import { softwarePreview } from './softwarePreview';

// Draw the actual authored scene without running scripts, requesting a GPU
// or fetching an image. A missing 2D surface must never prevent playtesting.
export function agentCover(project: GameProject) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', {alpha: false});
  if (!context) return;
  const renderer = softwarePreview(canvas);
  const world = new GameScene(project);
  try {
    const width = 640, height = 400;
    frameCamera(world.camera, width / height, project.camera);
    renderer.setSize(width, height);
    renderer.render(world.scene, world.camera);
    const shade = context.createLinearGradient(0, 235, 0, height);
    shade.addColorStop(0, 'rgba(10, 18, 32, 0)');
    shade.addColorStop(1, 'rgba(10, 18, 32, .95)');
    context.fillStyle = shade;
    context.fillRect(0, 235, width, height - 235);
    context.fillStyle = '#fff';
    context.font = 'bold 36px "IBM Plex Sans", sans-serif';
    context.fillText(project.name, 26, 370, width - 52);
    const url = canvas.toDataURL('image/jpeg', 0.86);
    if (!url.startsWith('data:image/jpeg;base64,')) return;
    return { url, bytes: Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0)) };
  } finally {
    renderer.dispose();
    world.dispose();
  }
}
