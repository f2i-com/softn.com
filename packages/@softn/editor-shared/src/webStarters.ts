import catalog from '../../../../examples/offline-web-apps/catalog.json';
import ratioBar from '../../../../apps/softn-site/public/examples/RatioBar.webp';
import swatchbook from '../../../../apps/softn-site/public/examples/Swatchbook.webp';
import trailPack from '../../../../apps/softn-site/public/examples/TrailPack.webp';
import { isMissingChunk } from './missingChunk';

/** A finished app to start from: the same three the site and the runtime offer (examples/offline-web-apps). */
export interface StarterApp {
  id: 'vanilla' | 'react' | 'vue';
  name: string;
  /** What it is, in two words: "Hiking checklist". */
  kind: string;
  /** What it is written in, for a small label: "React". */
  tag: string;
  description: string;
  /** The file to open first. */
  sourceFile: string;
  /** A screenshot, 620 by 465. It is one of the editor's own files, so it is there offline too. */
  picture: string;
}

const pictures: Record<string, string> = { TrailPack: trailPack, RatioBar: ratioBar, Swatchbook: swatchbook };

export const STARTER_APPS: readonly StarterApp[] = catalog.map(({ id, name, kind, tag, description, source, file }) => ({
  id: id as StarterApp['id'], name, kind, tag, description, sourceFile: source, picture: pictures[file],
}));

/** The small templates a new project is written from under a name of its own. */
export const WEB_STARTERS = [
  { id: 'vanilla', label: 'JavaScript', sourceFile: 'app.js', name: 'Trail log', description: 'Count the sections you finish on a walk.' },
  { id: 'react', label: 'React', sourceFile: 'app.js', name: 'Practice set', description: 'Keep track of the rounds in a practice session.' },
  { id: 'vue', label: 'Vue', sourceFile: 'app.js', name: 'Reading log', description: 'Log the pages you read in a sitting.' },
] as const;

export const COMPONENT_STARTERS = {
  react: { ...WEB_STARTERS[1], id: 'react-jsx', label: 'React JSX', format: 'JSX', sourceFile: 'App.jsx' },
  vue: { ...WEB_STARTERS[2], id: 'vue-sfc', label: 'Vue SFC', format: 'Vue single-file component', sourceFile: 'App.vue' },
} as const;
export type WebStarter = typeof WEB_STARTERS[number] | typeof COMPONENT_STARTERS[keyof typeof COMPONENT_STARTERS];
export type WebStarterId = WebStarter['id'];
export interface StarterFile { path: string; content: string }

interface StarterOptions {
  name?: string;
  description?: string;
  theme?: 'light' | 'dark' | 'system';
}

/** Keep the project picker small. App source and the selected production framework load on creation. */
export async function createWebStarter(id: WebStarterId, options: StarterOptions = {}): Promise<StarterFile[]> {
  const metadata = [...WEB_STARTERS, ...Object.values(COMPONENT_STARTERS)].find((starter) => starter.id === id);
  if (!metadata) throw new Error(`Unknown web starter: ${id}`);
  return explainMissingFiles(`${metadata.label} starter`, async () => {
    const { buildStarter } = await import('./starters/buildStarter');
    return buildStarter(id, options.name?.trim() || metadata.name, options.description ?? metadata.description, options.theme ?? 'system');
  });
}

/** One of STARTER_APPS as an editable project: its own source, which both editors compile as they show and save it. */
export async function createStarterApp(id: StarterApp['id'], options: Pick<StarterOptions, 'name' | 'description'> = {}): Promise<StarterFile[]> {
  const app = STARTER_APPS.find((starter) => starter.id === id);
  if (!app) throw new Error(`Unknown starter app: ${id}`);
  return explainMissingFiles(app.name, async () => {
    const { buildStarterApp } = await import('./starters/starterApps');
    return buildStarterApp(id, options.name?.trim() || app.name, options.description ?? app.description);
  });
}

async function explainMissingFiles<T>(what: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (cause) {
    // A stale editor tab or an incomplete offline install can lose a lazy chunk.
    if (isMissingChunk(cause)) {
      throw new Error(`The ${what} files are unavailable. Save your work and reload the editor while online, then try again.`, { cause });
    }
    throw cause;
  }
}
