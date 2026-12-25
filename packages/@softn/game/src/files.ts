/** A file a game brings along next to its scene: text as a string, everything else as bytes. */
export type GameFile = string | Uint8Array;

export const maxGameFiles = 4000;
/** The most characters of the game script. */
export const maxScriptText = 1_000_000;
/** The most characters of any other text file or script. */
export const maxFileText = 4_000_000;
const maxFileBytes = 64 * 1024 * 1024;

// Written from the project on every Play and export.
const made = /^(?:manifest\.json|scene\.json|sdk\.js|game\.[jt]s|level-game\.[jt]s|studio-(?:edit|levels|render)\.json|environment\.rgbe|levels\/.*|world\/-?\d+_-?\d+\.json|textures\/\d+\.rgba)$/;
const madeForBackend = /^backend\/(?:index\.[jt]s|schema\.sql)$/;
const path = /^(?!\/)(?!.*(?:^|\/)\.{0,2}(?:\/|$))[^\\<>:"|?*\p{Cc}]{1,200}$/u;

/** Scripts can be written next to the game script and imported by it. */
export const isScript = (name: string) => /\.[cm]?[jt]s$/i.test(name);

/** Game Studio writes a file of this name from the project. Those of a backend only if the project has one. */
export const isMadeFile = (name: string, backend = false) => made.test(name) || backend && madeForBackend.test(name);

/** Why a file cannot have this name, or undefined if it can. */
export function fileNameProblem(name: string, backend = false): string | undefined {
  if (!path.test(name)) return 'Use a name like scripts/enemies.js, without spaces at the ends or special characters.';
  if (name !== name.trim()) return 'Leave out the spaces at the ends of the name.';
  if (isMadeFile(name, backend)) return 'Game Studio writes ' + name + ' itself. Choose another name.';
}

export function validateFiles(files: Record<string, GameFile>, preload?: string[], backend = false) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('Invalid game files.');
  const names = Object.keys(files);
  if (names.length > maxGameFiles) throw new Error('A game holds up to ' + maxGameFiles + ' files of its own.');
  const lower = new Set<string>();
  for (const name of names) {
    const problem = fileNameProblem(name, backend), content = files[name];
    if (problem) throw new Error(problem);
    if (typeof content === 'string' ? content.length > maxFileText : !ArrayBuffer.isView(content) || content.byteLength > maxFileBytes) {
      throw new Error(name + (typeof content === 'string' ? ' is too long to edit as text.' : ' is not a file of up to 64 MB.'));
    }
    if (lower.has(name.toLowerCase())) throw new Error('Two files are named ' + name + '.');
    lower.add(name.toLowerCase());
  }
  if (preload !== undefined && (!Array.isArray(preload) || new Set(preload).size !== preload.length ||
      preload.some(name => typeof name !== 'string' || !isScript(name) || typeof files[name] !== 'string'))) {
    throw new Error('Scripts that run first must be among the files of the game.');
  }
}
