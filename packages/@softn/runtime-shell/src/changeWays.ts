/** The editors a copy of an app can be opened in, and what each is called wherever SoftN offers "Change it". */
export type ChangeWay = 'studio' | 'builder' | 'game';

export const CHANGE_WAYS: Record<ChangeWay, { label: string; note: string }> = {
  studio: { label: 'With AI', note: 'Opens a copy in Agent' },
  builder: { label: 'By hand', note: 'Opens a copy in Builder' },
  game: { label: 'In 3D', note: 'Opens a copy in Game Studio' },
};

/** Beside them, where the host itself has the app's source: no copy, and the app stays on screen. */
export const CHANGE_HERE = { label: 'Here, while it runs', note: 'Opens its files beside it' };
