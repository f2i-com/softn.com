import flash from '../../../../../examples/flash-arcade/catalog.json';
import office from '../../../../../examples/office-bi-suite/catalog.json';
import native from '../../../../../examples/native-apps-suite/catalog.json';

/** One file from another system, as /runtimes shows it. */
export interface Demo {
  id: string;
  /** The bundle's name in /examples, without its extension. */
  file: string;
  name: string;
  /** What it is, in two or three words. */
  kind: string;
  /** What to try. */
  line: string;
  /** The size it draws itself at, if it does not fill the stage: a phone's screen, or a program's window. */
  size?: readonly [width: number, height: number];
  /** Drawn as a phone's screen. */
  phone: boolean;
  /**
   * Drawn without the add-on's own margin and shadow. Not for Android: without them the container makes its canvas
   * as large as its pixels, so on a phone's or a laptop's dense screen only a corner of the app was to be seen.
   */
  frameless: boolean;
  /** Runs on the iPhone add-on, which is still experimental and has to be allowed. */
  experimental: boolean;
}

export interface DemoGroup {
  /** The section's id, which links from elsewhere use. */
  id: string;
  /** The query name that chooses a demo in this group. */
  query: string;
  title: string;
  line: string;
  /** How the licence line begins: the add-ons are not under SoftN's own licence. */
  licence: 'This add-on is' | 'These add-ons are';
  /** The name each demo's saved data is kept under; it must not change. */
  storagePrefix: string;
  /** Options for the add-on, beside the ones every demo has. */
  extension: { showLicenseNotice?: boolean; resourceLimits?: { dispatchTimeoutMs: number } };
  demos: Demo[];
}

type Entry = { id: string; file: string; platform?: string; experimental?: boolean };

/** What a person reads about each demo; the files themselves are the catalogues' (examples/). */
const demos = (catalog: Entry[], words: Record<string, [name: string, kind: string, line: string, size?: readonly [number, number]]>): Demo[] =>
  Object.entries(words).map(([id, [name, kind, line, window]]) => {
    const entry = catalog.find((item) => item.id === id);
    if (!entry) throw new Error('No example called ' + id);
    const phone = entry.platform === 'android' || entry.platform === 'ios';
    return {
      id, name, kind, line, file: entry.file, phone,
      size: phone ? [360, 640] : window,
      frameless: entry.platform === 'dotnet' || entry.platform === 'ios',
      experimental: entry.experimental === true,
    };
  });

export const DEMO_GROUPS: DemoGroup[] = [
  {
    id: 'flash-showcase',
    query: 'flash',
    title: 'Old Flash games run again',
    line: 'Pick a game and press Play. The arcade puts two of them side by side.',
    licence: 'This add-on is',
    storagePrefix: 'softn-site-flash-',
    extension: {},
    demos: demos(flash, {
      'brick-breaker': ['Brick Breaker', 'Game', 'Press Space or click to take over, then move with the mouse or the arrow keys.'],
      'starfield-shooter': ['Starfield Shooter', 'Game', 'Steer with the mouse or the arrow keys. The ship fires by itself.'],
      'vector-clock': ['Vector Clock', 'Animation', 'Press Space to make the hands run 24 times faster, and again to go back to the real time.'],
      'as3-particles': ['Starweave', 'Animation', 'Click for a burst of stars, or drag to lead them.'],
      'flash-arcade': ['Flash Arcade', 'All four in one app', 'Choose Dual to play two at once.'],
    }),
  },
  {
    id: 'office-bi-showcase',
    query: 'officebi',
    title: 'Open Excel and Access files',
    line: 'Change a number in the sheet and watch the total.',
    licence: 'These add-ons are',
    storagePrefix: 'softn-site-office-bi-',
    extension: { resourceLimits: { dispatchTimeoutMs: 15000 } },
    demos: demos(office, {
      'office-excel-invoice': ['Invoice', 'Excel sheet', 'Click a cell and type a new number. The macros in the file only run if you allow them.'],
      'office-access-crm': ['Customer list', 'Access database', 'Open a table, a form or a report from the list at the left.'],
      'bi-executive-analytics': ['Sales dashboard', 'Report', 'Press a region or a bar and the other charts follow.'],
      'office-bi-workspace': ['All three', 'One app', 'Switch between the sheet, the database and the dashboard with the tabs.'],
    }),
  },
  {
    id: 'native-apps-showcase',
    query: 'native',
    title: 'Run Windows and Android apps',
    line: 'Small programs, opened from the files they were built as. iPhone apps are an early experiment.',
    licence: 'These add-ons are',
    storagePrefix: 'softn-site-native-',
    extension: { showLicenseNotice: false, resourceLimits: { dispatchTimeoutMs: 20000 } },
    demos: demos(native, {
      'dotnet-budget-studio': ['Budget Studio', 'Windows', 'Add an expense, then open the second tab and draw.', [742, 529]],
      'dotnet-crm': ['Accounts', 'Windows', 'Pick a region in the tree and filter the list.', [862, 594]],
      'dotnet-order-calc': ['Order form', 'Windows', 'Type a quantity, turn tax on or off and work out the total.', [422, 452]],
      'android-pocket-pulse': ['Pocket Pulse', 'Android', 'Tick off a habit, then add what you spent today.'],
      'android-notes': ['Notes', 'Android', 'Tick a note and switch between all, active and done.'],
      'ios-focus-pulse': ['Focus Pulse', 'iPhone, early', 'Start the timer, or change how long it runs.'],
      'ios-packing': ['Packing list', 'iPhone, early', 'Scroll the list and tap a thing to pack it.'],
      'ios-counter': ['Counter', 'iPhone, early', 'Tap plus and minus, or change the step.'],
    }),
  },
];
