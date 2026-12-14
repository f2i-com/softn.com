/** File picker, drag-and-drop and site handoffs use the same input policy. */
export const LOCAL_APP_ACCEPT = '.softn,.zip,.game.json';
export const gameProject = /\.game\.json$/i;
const MAX_PROJECT_BYTES = 96 * 1024 * 1024;

export function isLocalApp(name: string): boolean {
  return /\.(?:softn|zip)$/i.test(name) || gameProject.test(name);
}

/** Check before allocating. Keep the ZIP reader out of the landing page's initial graph. */
export async function readPlayerFile(file: File): Promise<Uint8Array> {
  if (!isLocalApp(file.name)) {
    throw new Error('Choose a .softn or .zip app, or a .game.json Game Studio project.');
  }
  if (gameProject.test(file.name) && file.size > MAX_PROJECT_BYTES) {
    throw new Error('This Game Studio project is too large to open. Choose a project of 96 MB or less.');
  }
  const { MAX_ZIP_INPUT_BYTES } = await import('@softn/bundle-format/zip');
  if (file.size > MAX_ZIP_INPUT_BYTES) {
    throw new Error(`This app is too large to open. Choose an archive of ${MAX_ZIP_INPUT_BYTES / 1024 / 1024} MB or less.`);
  }
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error(`“${file.name}” could not be read. Try selecting the file again or copying it to a local folder first.`);
  }
}
