/**
 * The tools the agent builds an app with: one list, from which the
 * Anthropic `tools`, the OpenAI-compatible `functions` and the text
 * protocol's documentation are all made, so the three cannot disagree.
 *
 * Descriptions are written for the model: what the tool does, when to use
 * it, and what its result looks like. Results are compact text.
 */

export interface ToolSpec {
  name: string;
  description: string;
  /** A JSON schema object. */
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description: string; items?: unknown; enum?: string[]; properties?: Record<string, unknown>; required?: string[]; minLength?: number; maxLength?: number }>;
    required: string[];
    additionalProperties?: boolean;
  };
}

const str = (description: string) => ({ type: 'string', description });
const int = (description: string) => ({ type: 'integer', description });
const bool = (description: string) => ({ type: 'boolean', description });
const vec3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const num = (description: string) => ({ type: 'number', description });
const gameBackend = { type: 'string', enum: ['js', 'ts'], description: 'Add a ZIPP JavaScript or TypeScript API with persistent XDB SQLite scores, only when requested.' };

export const AGENT_TOOLS: ToolSpec[] = [
  {
    name: 'create_designer_project',
    description: 'Create and compile an editable Flash Studio movie or a WinForms app in .NET Visual Studio. Start in an empty or untouched Web Container and read starter files first.',
    inputSchema: { type: 'object', properties: {
      editor: {type:'string',enum:['flash','mqvb'],description:'Use flash for Flash Studio or mqvb for .NET Visual Studio.'},
      language: {type:'string',enum:['as2','as3','csharp','vb'],description:'Flash Studio uses as2/as3 and .NET Visual Studio uses csharp/vb.'},
      name: str('Project name, up to 64 characters.'),
    }, required:['editor'] },
  },
  {
    name: 'inspect_designer_project',
    description: 'Read editable designer JSON and the current project revision before editing or rebuilding. Continue with nextOffset.',
    inputSchema: { type:'object', properties:{ offset:int('Character offset into source, default 0.') }, required:[] },
  },
  {
    name: 'edit_designer_project',
    description: 'Replace existing fields in designer source, compile the new revision and save source and executable together. Failed builds preserve the old project. Inspect before editing.',
    inputSchema: { type:'object', properties:{changes:{type:'array',description:'1–80 JSON pointer changes. A string must include its JSON quotes.',
      items:{ type:'object',properties:{path:str('Existing JSON pointer, e.g. /forms/0/text or /scenes/0/layers/0/keyframes/0/script'),valueJson:str('Replacement encoded as JSON.')},required:['path','valueJson'] }}}, required:['changes'] },
  },
  {
    name: 'build_designer_project',
    description: 'Compile the inspected Flash Studio or .NET Visual Studio project and update its executable. Returns diagnostics on failure.',
    inputSchema:{type:'object',properties:{},required:[]},
  },
  {
    name: 'create_game',
    description: 'Create a playable 3D Game Studio project in an empty Web Container or untouched web starter. Read any starter files being replaced first. For an existing game use inspect_game then edit_game.',
    inputSchema: { type: 'object', properties: {
      name: { ...str('Game title, up to 64 characters. Defaults to the brief name.'), minLength: 1, maxLength: 64 },
      language: { type: 'string', enum: ['js', 'ts'], description: 'Game hook language. Defaults to the brief language.' },
      template: { type: 'string', enum: ['arena', 'grove'], description: 'Minimal arena with player and three pickups, or a detailed shrine with a fox and five coins.' },
      backend: gameBackend,
    }, required: [] },
  },
  {
    name: 'inspect_game',
    description: 'Inspect the current Game Studio scene, its settings, player, score pickups, live game script path, backend and up to 32 objects. Call before edit_game and after manual changes.',
    inputSchema: { type: 'object', properties: { offset: int('First object index, starting at 0.') }, required: [] },
  },
  {
    name: 'edit_game',
    description: 'Edit 3D objects and world settings by id in one validated Game Studio step. Omitted fields are preserved. For game logic read and edit game.js or game.ts separately.',
    inputSchema: { type: 'object', properties: {
      nodes: {
        type: 'array', description: 'Add or update objects [{id,kind?,name?,position?,rotation?,scale?,role?,color?,roughness?,metalness?,hidden?,body?,interaction?,sound?,group?,clear?}]. New objects need a kind. XYZ, Y up, degrees, #rrggbb. Optional body {type:"static"|"dynamic"|"kinematic",shape?:"box"|"sphere"|"capsule",mass?,friction?,restitution?,velocity?}. Optional interaction {radius,objective,message,requires?,again?} makes scenery usable with E.',
        items: { type: 'object', required: ['id'], additionalProperties: false, properties: {
          id: str('Letters, digits, underscore or hyphen.'),
          kind: { type: 'string', enum: ['box', 'sphere', 'cylinder', 'cone', 'island', 'fox', 'maple', 'gate', 'coin', 'lantern', 'terrain'] },
          role: { type: 'string', enum: ['scenery', 'player', 'pickup', 'solid'] },
          name: { type: 'string' }, color: { type: 'string' }, hidden: { type: 'boolean' },
          position: vec3, rotation: vec3, scale: vec3, roughness: { type: 'number' }, metalness: { type: 'number' },
          body: { type: 'object', additionalProperties: false, required: ['type'], properties: {
            type: { type: 'string', enum: ['static', 'dynamic', 'kinematic'] },
            shape: { type: 'string', enum: ['box', 'sphere', 'capsule'] },
            mass: { type: 'number' }, friction: { type: 'number' }, restitution: { type: 'number' }, velocity: vec3,
          } },
          interaction: { type: 'object', additionalProperties: false, required: ['radius', 'objective', 'message'], properties: {
            radius: num('Reach, up to 50.'), objective: str('Id that this completes, a letter and then letters, digits, underscore or hyphen.'),
            message: str('Shown on use, up to 80 characters.'), requires: str('Objective that has to be complete first.'),
            again: bool('It can be used each time. Without it, once.'),
          } },
          sound: { type: 'object', additionalProperties: false, required: ['clip', 'on', 'volume'], properties: {
            clip: str('One of the sounds inspect_game lists.'), on: { type: 'string', enum: ['start', 'pickup', 'touch', 'interact'] },
            volume: num('0 to 1.'), loop: bool('Repeat. Only with start.'), range: num('Silent at this distance from the player.'),
          } },
          group: str('Folder in the scene list of the editor.'),
          clear: { type: 'array', items: { type: 'string', enum: ['interaction', 'sound', 'group'] }, description: 'Take these off the object.' },
        } },
      },
      remove: { type: 'array', items: { type: 'string' }, description: 'Object ids to delete from the scene.' },
      background: str('Background colour #rrggbb.'),
      speed: { type: 'number', description: 'Player movement speed, 0 to 30.' },
      radius: { type: 'number', description: 'Playable radius, 0.1 to 500.' },
      sun: { type: 'number', description: 'Sun intensity, 0 to 8.' },
      bloom: { type: 'number', description: 'Glow intensity, 0 to 2.' },
      camera: {
        type: 'object', description: 'Set {position:[x,y,z], target:[x,y,z], fov?:degrees} for a fixed camera, or {follow:{mode}} to keep it on the player.',
        properties: { position: vec3, target: vec3, fov: { type: 'number' },
          follow: { type: 'object', additionalProperties: false, required: ['mode'], properties: {
            mode: { type: 'string', enum: ['behind', 'side', 'above', 'first-person', 'fixed'] },
            distance: { type: 'number' }, height: { type: 'number' }, smoothing: num('Seconds, 0 to 2.'),
            angle: num('Side and above only. Degrees around the player.'), avoidWalls: bool('Move closer when a body is in between. Needs physics.'),
          } },
        },
      },
      graph: {
        type: 'object', description: 'Rules without script, in place of all rules there were: {nodes:[{id,kind,next?,otherwise?,...fields}]}, up to 64. next is the block that follows, and conditions go to otherwise when false. No loops: use a repeating timer. '
          + 'Events: start, update, collect, win, lose, key{key}, contact{target}, enter{target,radius}, interact{target}, timer{seconds,repeat?}, button{button}, fall{below}. '
          + 'Conditions: held{key}, score{value}, visible{target}, number{name,compare:"="|"<"|">"|"<="|">=",value}, chance{percent}. '
          + 'Actions: message{text}, set{name,mode:"set"|"add",value}, end{result:"win"|"lose"}, restart, wait{seconds}, travel{level}, visibility{target,mode:"show"|"hide"|"toggle"}, move|spin|impulse{target,axis:"x"|"y"|"z",value}, speed{value}, jump, particles{target,mode:"burst"|"start"|"stop"}, sound{clip,volume?}. '
          + 'target is an object id or "$player". A named number starts at 0.',
        properties: { nodes: { type: 'array', items: { type: 'object', required: ['id', 'kind'], properties: { id: { type: 'string' }, kind: { type: 'string' }, next: { type: 'string' }, otherwise: { type: 'string' } } } } },
        required: ['nodes'],
      },
      hud: {
        type: 'object', description: 'Display over the picture, in place of the one there was: {items:[{id,kind:"text"|"score"|"timer"|"bar"|"button",at,text?,size?,color?,plain?,number?,max?,from?}],title?,win?,lose?:{title,text?,button?},restart?:false}. at is top-left, top, top-right, left, center, right, bottom-left, bottom or bottom-right. {lives} in a text shows the number lives. A timer with from counts down. A title screen holds the game until Play. A button fires the button event with its id.',
        properties: { items: { type: 'array', items: { type: 'object' } }, title: { type: 'object' }, win: { type: 'object' }, lose: { type: 'object' }, restart: { type: 'boolean' } }, required: ['items'],
      },
      controls: {
        type: 'object', description: 'look turns a behind or first-person view, while dragging or after a click that holds the mouse (lock). stick puts a thumb stick on touch screens. Gamepads play along unless gamepad is false.',
        properties: { look: { type: 'string', enum: ['drag', 'lock'] }, sensitivity: num('0.1 to 5.'), invert: { type: 'boolean' }, stick: { type: 'boolean' }, gamepad: { type: 'boolean' } },
      },
      environment: { type: 'object', description: 'Light from the sky and, with sky, a drawn one: {preset:"alpine"|"sunset"|"studio"|"night",intensity:0..5,rotation:0,background:true,sky?:{style:"clear"|"clouds",zenith:"#rrggbb",horizon:"#rrggbb",cover:0..1,drift:0..5}}.' },
      sunDirection: { type: 'object', description: 'Where the sun stands.', properties: { elevation: num('0 to 90 degrees.'), azimuth: num('-360 to 360 degrees.') }, required: ['elevation', 'azimuth'] },
      sunColor: str('Sunlight colour #rrggbb.'),
      shadows: { type: 'object', description: 'Keep shadows around the camera, for scenes wider than 14 units.', properties: { distance: num('5 to 150.') }, required: ['distance'] },
      music: { type: 'object', description: 'Repeat one of the sounds inspect_game lists.', properties: { clip: { type: 'string' }, volume: num('0 to 1.') }, required: ['clip', 'volume'] },
      openSpace: bool('True takes away the flat ground at height 0, so the player can fall between solid bodies. Pair it with a fall rule and a radius that reaches past the edges. False puts it back.'),
      clear: { type: 'array', items: { type: 'string', enum: ['graph', 'hud', 'controls', 'environment', 'sunDirection', 'sunColor', 'shadows', 'music'] }, description: 'Settings to take away again.' },
      gravity: { type: 'number', description: 'Enable world physics and set downward acceleration from 0 to 100.' },
      tickRate: int('Enable world physics at 60 or 120 ticks per second.'),
      backend: gameBackend,
    }, required: [] },
  },
  {
    name: 'design_database',
    description: 'Create a local XDB collection or a FormLogic private SQLite table with typed fields. Read manifest.json first. Creates editable source and updates the manifest together. FormLogic tables get an integer primary key called id automatically and a new migration. Edit handlers separately to expose rows to an authorized caller.',
    inputSchema: { type: 'object', properties: {
      target: { type: 'string', description: 'Where records are stored.', enum: ['local', 'formlogic'] },
      name: str('Collection or table name. Start with a letter.'),
      fields: { type: 'array', description: 'Fields in display order.', items: { type: 'object', properties: {
        name: str('Field name'), type: { type: 'string', enum: ['string', 'number', 'integer', 'boolean', 'date', 'email', 'url'] },
        required: bool('Whether the field is required.'),
      }, required: ['name', 'type'] } },
    }, required: ['target', 'name', 'fields'] },
  },
  {
    name: 'sqlite_list_databases',
    description: 'List every embedded SQLite database (.db/.sqlite, manifest.databases, or .sql seed) in this project, along with its tables, views, row counts, and size.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'sqlite_schema',
    description: 'Inspect the schema of an embedded SQLite database: tables, views, columns (type, PK, NOT NULL, defaults), indexes, foreign keys, row counts, and CREATE DDL.',
    inputSchema: {
      type: 'object',
      properties: {
        database: str('Database name or file path (e.g. "app" or "app.db"). Optional when the project has one database.'),
        table: str('Inspect only this table or view. Optional.'),
      },
      required: [],
    },
  },
  {
    name: 'sqlite_query',
    description: 'Run a read-only SQL query (SELECT, WITH, EXPLAIN, or read-only PRAGMA) against an embedded SQLite database and return rows. Use sqlite_execute for writes or schema changes.',
    inputSchema: {
      type: 'object',
      properties: {
        sql: str('Read-only SQL query.'),
        params: { type: 'array', description: 'Optional positional ? parameters for a single statement.', items: {} },
        database: str('Database name or file path. Optional when the project has one database.'),
        limit: int('Maximum rows to return (default 50, max 200). Optional.'),
      },
      required: ['sql'],
    },
  },
  {
    name: 'sqlite_execute',
    description: 'Execute SQL DDL or DML (CREATE TABLE, ALTER TABLE, DROP TABLE, CREATE INDEX, INSERT, UPDATE, DELETE) directly against an embedded SQLite database (.db), persisting the updated binary database and manifest.databases entry as one undoable step. Creates app.db (or the named database) automatically if none exists yet. Set sync_seed_sql: true to also update the database\'s seed .sql file.',
    inputSchema: {
      type: 'object',
      properties: {
        sql: str('SQL statement(s) to execute (semicolon-separated for multiple statements).'),
        params: { type: 'array', description: 'Optional positional ? parameters for a single SQL statement.', items: {} },
        database: str('Database name or file path (e.g. "app" or "backend/data/app.db"). Defaults to the project\'s database or "app.db".'),
        sync_seed_sql: bool('Also export the resulting schema and rows into the database\'s seed SQL file (e.g. backend/schema.sql). Default false.'),
        seed_sql_path: str('Target .sql path when sync_seed_sql is true. Optional.'),
      },
      required: ['sql'],
    },
  },
  {
    name: 'list_files',
    description: 'List the project\'s files as a tree, each with its size and kind (page, logic, data, config, asset). Private editor state is not listed.',
    inputSchema: { type: 'object', properties: { prefix: str('Only list files under this folder, e.g. "pages/". Optional.') }, required: [] },
  },
  {
    name: 'read_file',
    description:
      'Read the exact source text beneath a header naming the file and line range. Give start_line/end_line (1-based, inclusive) to read part of a long file. A binary file answers with its type and size. Read a file before you edit it: edit_file needs it read in this run, write_file on an existing file needs it read whole.',
    inputSchema: {
      type: 'object',
      properties: { path: str('Project path, e.g. "index.html".'), start_line: int('First line to read. Optional.'), end_line: int('Last line to read. Optional.') },
      required: ['path'],
    },
  },
  {
    name: 'search_files',
    description: 'Search the project\'s text files for a regular expression (or plain text), answering path:line: text for each match, at most 50.',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: str('A JavaScript regular expression, or plain text when regex is false.'),
        regex: bool('Whether pattern is a regular expression. Default true.'),
        path_prefix: str('Only search under this folder. Optional.'),
      },
      required: ['pattern'],
    },
  },
  {
    name: 'write_file',
    description:
      'Create a file, or replace an existing one whole. Use it for new files; for a change to an existing file prefer edit_file. Replacing an existing file requires that you read it whole in this run.',
    inputSchema: { type: 'object', properties: { path: str('Project path.'), content: str('The complete file content.') }, required: ['path', 'content'] },
  },
  {
    name: 'edit_file',
    description:
      'The main editing tool. Replace old_string with new_string in a file you have read in this run. old_string must match the file exactly — whitespace and indentation included — and exactly once, unless replace_all is true. Include enough surrounding lines to make it unique. On a mismatch the error shows the closest lines.',
    inputSchema: {
      type: 'object',
      properties: {
        path: str('Project path.'),
        old_string: str('The exact text to replace.'),
        new_string: str('The text to put in its place.'),
        replace_all: bool('Replace every occurrence. Default false.'),
      },
      required: ['path', 'old_string', 'new_string'],
    },
  },
  {
    name: 'delete_file',
    description: 'Delete a file. Deleting more than a few files in one run asks the person first.',
    inputSchema: { type: 'object', properties: { path: str('Project path.') }, required: ['path'] },
  },
  {
    name: 'rename_file',
    description: 'Move or rename a file, keeping its content. Update any references to it (imports, <logic src>, manifest.json) with edit_file.',
    inputSchema: { type: 'object', properties: { from: str('Current path.'), to: str('New path.') }, required: ['from', 'to'] },
  },
  {
    name: 'check_app',
    description:
      'Check the app the way the runtime will run it: the bundle inspector and composer, then a real render of the main page (or the page given). Reports parse errors, composer refusals, script and Python load errors, runtime exceptions and console errors, and every name the markup uses that nothing defines — a handler calling a function the logic lacks, :bind to a name that is not state, a read of a name that is not state, a function, a computed value, a <data> alias or a loop variable — each with its file and line. The workspace also runs it automatically after each step that changes files.',
    inputSchema: { type: 'object', properties: { page: str('A page (e.g. "pages/home.html") to render instead of the manifest\'s main; a page the app imports is rendered with the app\'s logic and <data> around it, as it runs. Optional.') }, required: [] },
  },
  {
    name: 'inspect_preview',
    description:
      'Render a page and describe what it shows as text: headings, visible text, and interactive elements (buttons, inputs, checkboxes, links) with their labels and state — like an accessibility tree. Use it to confirm the page looks as intended.',
    inputSchema: { type: 'object', properties: { page: str('A page (e.g. "pages/home.html"); default the manifest\'s main.') }, required: [] },
  },
  {
    name: 'run_app_function',
    description:
      'Call one of the app\'s logic functions in a fresh, isolated runtime (the same engine as the preview), after its top level and _init() have run. Reports the return value, the state before and after (as a diff) and any error; a timer the call sets is not waited for. Pass setup_calls to call other functions first — e.g. set new_task then call add_task, then read the state.',
    inputSchema: {
      type: 'object',
      properties: {
        name: str('The function to call.'),
        args: { type: 'array', description: 'Arguments, as JSON values. Optional.', items: {} },
        setup_calls: {
          type: 'array',
          description: 'Calls to make first, each { "name": "...", "args": [...] } or { "set": "stateName", "value": ... }. Optional.',
          items: { type: 'object' },
        },
        page: str('The page whose logic to load; default the manifest\'s main.'),
      },
      required: ['name'],
    },
  },
  {
    name: 'lookup_components',
    description:
      'The full reference for components you are about to use: every prop with its type and allowed values, which are optional, its events (@name), whether it takes children, and a usage example. Generated from the component sources, so it is authoritative — check a component here before relying on a prop you are unsure of.',
    inputSchema: {
      type: 'object',
      properties: { names: { type: 'array', description: 'Component names, e.g. ["Table", "Tabs"]. Up to 12.', items: { type: 'string' } } },
      required: ['names'],
    },
  },
  {
    name: 'read_docs',
    description:
      // The examples are a guide and a section that exist, in every project's index: a model
      // copies what it is shown, and this once showed a section its guide does not have.
      'Read one of SoftN\'s published guides as text, by its slug from the guide index in your instructions, optionally narrowed to one section by adding # and the section\'s name (e.g. "xdb-data" or "ui-language#bindings").',
    inputSchema: { type: 'object', properties: { topic: str('A guide slug, optionally with #section.') }, required: ['topic'] },
  },
  {
    name: 'update_plan',
    description:
      'Set the short checklist the person sees for this run. Send the whole list each time, marking each item pending, active or done. Keep it to 3–8 items. Use it at the start and as you complete items.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: 'The checklist: [{ "text": "Write the task list page", "status": "active" }, …]',
          items: { type: 'object', properties: { text: { type: 'string' }, status: { type: 'string', enum: ['pending', 'active', 'done'] } }, required: ['text', 'status'] },
        },
      },
      required: ['items'],
    },
  },
  {
    name: 'ask_user',
    description:
      'Pause and ask the person one short question when you cannot proceed without their decision. The run waits; their answer comes back as this tool\'s result. Do not ask about things you can decide sensibly yourself.',
    inputSchema: { type: 'object', properties: { question: str('The question, in one or two sentences.') }, required: ['question'] },
  },
  {
    name: 'prepare_publish',
    description: 'When asked to publish to SoftN, check the final project and offer the person a private review in chat after finish. Only the person can select the listing and submit it. Never ask for an edit key or claim the app is live.',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    name: 'finish',
    description:
      'End the run and show the person your answer. For a question, put the direct answer in the summary. For an edit, report the actual changes once check_app is clean or you have explained what remains.',
    inputSchema: { type: 'object', properties: { summary: str('The answer to the question or a short account of the changes made in this run.') }, required: ['summary'] },
  },
];

export type AgentAppMode = 'web' | 'legacy-ui';

export const TOOL_NAMES = new Set(AGENT_TOOLS.map((t) => t.name));

/** The tools that change files. */
export const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'delete_file', 'rename_file', 'design_database', 'sqlite_execute', 'create_game', 'edit_game', 'create_designer_project', 'edit_designer_project', 'build_designer_project']);

const LEGACY_UI_ONLY_TOOLS = new Set(['lookup_components', 'run_app_function']);
const CONTAINER_TOOLS = new Set(['create_game', 'inspect_game', 'edit_game', 'create_designer_project', 'inspect_designer_project', 'edit_designer_project', 'build_designer_project']);

export function agentToolsForMode(mode: AgentAppMode = 'legacy-ui'): ToolSpec[] {
  if (mode !== 'web') return AGENT_TOOLS.filter((t) => !CONTAINER_TOOLS.has(t.name));
  return AGENT_TOOLS.filter((t) => !LEGACY_UI_ONLY_TOOLS.has(t.name)).map((t): ToolSpec => {
    if (t.name === 'rename_file') {
      return {
        ...t,
        description: 'Move or rename a file, keeping its content. Update any references to it (ES module imports, <script src>, <link href>, manifest.json) with edit_file.',
      };
    }
    if (t.name === 'check_app') {
      return {
        ...t,
        description:
          'Validate manifest.json, permission.json, HTML/CSS/module references, and boot the Web App Container headlessly inside the ZIPP WASM sandbox. Reports syntax/module errors, missing files, runtime exceptions, console errors, and visible rendered text. The workspace also runs it automatically after each step that changes files.',
        inputSchema: {
          type: 'object',
          properties: { page: str('An HTML page (e.g. "index.html") to render instead of the manifest\'s main. Optional.') },
          required: [],
        },
      };
    }
    if (t.name === 'finish') {
      return {
        ...t,
        inputSchema: {
          ...t.inputSchema, properties: {
            ...t.inputSchema.properties,
            preparePlayer: bool('If asked to run a game, a Flash Studio movie or a .NET Visual Studio app, set true to prepare it for Runtime, the page that runs a .softn file. The person opens the link in chat.'),
          },
        },
      };
    }
    if (t.name === 'inspect_preview') {
      return {
        ...t,
        inputSchema: {
          type: 'object',
          properties: {
            page: str('An HTML page (e.g. "index.html"); default the manifest\'s main.'),
            holdKey: { type: 'string', enum: ['w', 'a', 's', 'd', 'space'], description: 'Game Studio only. Test one control in a fresh isolated game and read the score and message before and after.' },
            holdMs: int('How long to hold holdKey, 100 to 5000 milliseconds. Default 2500.'),
          },
          required: [],
        },
      };
    }
    if (t.name === 'read_docs') {
      return {
        ...t,
        description:
          'Read one of SoftN\'s published guides as text, by its slug from the guide index in your instructions, optionally narrowed to one section by adding # and the section\'s name (e.g. "xdb-data" or "permissions#declaration").',
      };
    }
    return t;
  });
}

/** Anthropic Messages API `tools`. */
export function anthropicTools(mode: AgentAppMode = 'legacy-ui'): Array<{ name: string; description: string; input_schema: ToolSpec['inputSchema'] }> {
  return agentToolsForMode(mode).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
}

/** OpenAI-compatible Chat Completions `tools`. */
export function openAITools(mode: AgentAppMode = 'legacy-ui'): Array<{ type: 'function'; function: { name: string; description: string; parameters: ToolSpec['inputSchema'] } }> {
  return agentToolsForMode(mode).map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
}

/**
 * The text protocol, for a provider that cannot carry tool calls natively.
 * The `<arg>` form carries file content raw — no JSON escaping for the model
 * to get wrong — and is what the prompt teaches; a JSON object body is also
 * accepted.
 */
export function textProtocolGuide(mode: AgentAppMode = 'legacy-ui'): string {
  const tools = agentToolsForMode(mode);
  const lines = tools.map((t) => {
    const params = Object.entries(t.inputSchema.properties)
      .map(([name, p]) => `${name}${t.inputSchema.required.includes(name) ? '' : '?'} (${p.type}): ${p.description}`)
      .join('; ');
    return `- **${t.name}** — ${t.description}${params ? `\n  Arguments: ${params}` : ''}`;
  });
  const sampleOld = mode === 'web' ? '<h1>Hello</h1>' : '<Text>Hello</Text>';
  const sampleNew = mode === 'web' ? '<h1>Hello, world</h1>' : '<Text>Hello, world</Text>';
  return `## Calling tools (text protocol)

This provider does not carry tool calls natively, so you call tools by writing blocks in your reply. Each block is one call:

<tool_call name="edit_file">
<arg name="path">index.html</arg>
<arg name="old_string">${sampleOld}</arg>
<arg name="new_string">${sampleNew}</arg>
</tool_call>

An argument's value is written raw between <arg> and </arg> — file content exactly as it should be, no escaping. Arrays, objects, numbers and booleans are written as JSON (\`<arg name="replace_all">true</arg>\`). You may instead write a JSON object as the block's body: \`<tool_call name="read_file">{"path": "index.html"}</tool_call>\`.

You may make several calls in one reply; they run in order. Then stop and wait: the results come back in the next message as <tool_result> blocks. Never write a <tool_result> yourself. A reply with no <tool_call> block ends the run, so when you are done call finish.

### Tools
${lines.join('\n')}`;
}
