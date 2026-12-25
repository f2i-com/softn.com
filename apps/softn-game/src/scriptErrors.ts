import { tokenize } from '@softn/components/highlight';

/** What the container says of an error in the running game. */
export interface GuestError {
  message: string;
  file?: string;
  line?: number;
  guestStack?: string;
}
export interface ScriptFault {
  text: string;
  /** The line in the script, when it can be told. */
  line?: number;
  /** The script it is in, when it is not the game script. */
  file?: string;
}

/** The script with its comments and strings blanked, so a search only finds code. */
function codeOf(source: string, language: 'js' | 'ts') {
  if (source.length > 200000) return source;
  return tokenize(source, language === 'ts' ? 'typescript' : 'javascript').map(({ kind, text }) =>
    kind === 'comment' || kind === 'string' || kind === 'regex' ? text.replace(/[^\n]/g, ' ') : text).join('');
}
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Past the bracket that closes the one at `from`. */
function past(code: string, from: number) {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    if ('([{'.includes(code[i])) depth++;
    else if (')]}'.includes(code[i]) && !--depth) return i + 1;
  }
  return code.length;
}

/** Where in the script a function of this name is written. */
function rangeOf(name: string, code: string): [number, number] | undefined {
  const word = '(?<![\\w$.])' + escaped(name);
  const found = [
    new RegExp('\\bfunction\\s*\\*?\\s*' + escaped(name) + '\\s*\\('),
    new RegExp(word + '\\s*[=:]\\s*(?:async\\s+)?(?:function\\b|\\(|[\\w$]+\\s*=>)'),
    // A method. Skip calls, which no body follows.
    new RegExp(word + '\\s*\\([^()]*\\)\\s*(?::[^={;]+)?\\{'),
  ].map(pattern => pattern.exec(code)).find(match => match && !/^(?:if|for|while|switch|catch)$/.test(name));
  if (!found) return;
  const start = found.index, parameters = code.indexOf('(', start), arrow = code.indexOf('=>', start);
  let at = parameters >= 0 && (arrow < 0 || parameters < arrow) ? past(code, parameters) : arrow;
  const body = /^[^{;]*?(=>\s*)?\{/.exec(code.slice(at));
  if (body) return [start, past(code, at + body[0].length - 1)];
  // An arrow function without braces ends with its statement.
  at = code.slice(at).search(/;|\n\s*\n|\n(?=\S)/) + at;
  return [start, at > start ? at : code.length];
}

/** What to look for on the line: the engine names it in the message, and not where it stands. */
function subject(message: string): RegExp | undefined {
  const name = /^([\w$]+) is not defined/.exec(message)?.[1] ?? /before initialization.*?'([\w$]+)'|'?([\w$]+)'? before initialization/.exec(message)?.slice(1).find(Boolean);
  if (name) return new RegExp('(?<![\\w$.])' + escaped(name) + '(?![\\w$])');
  const property = /\((?:reading|setting) '([^']+)'\)/.exec(message)?.[1] ?? /\(property "([^"]+)"\)/.exec(message)?.[1];
  return property ? new RegExp('(?:\\.|\\?\\.)\\s*' + escaped(property) + '(?![\\w$])') : undefined;
}

/**
 * Point an error at the author's line. Errors a script throws, and the calls on the
 * way to one, carry a position. An error the engine raises names only the function
 * it happened in, so look there for what the message is about.
 */
export function locateError(error: GuestError, source: string, language: 'js' | 'ts', others: Record<string, unknown> = {}): ScriptFault {
  const own = (name?: string) => name !== undefined && typeof others[name] === 'string';
  const file = 'game.' + language, stack = error.guestStack?.split('\n') ?? [];
  // The container puts its own words and the first position it knows in front.
  let text = error.message.replace(/^This app has stopped — /, '').replace(/^\[SoftN [\w-]+\] /, '')
    .replace(/^[\w./-]+:\d+(?::\d+)? — /, '').replace(/\n\s*at [\s\S]*$/, '');
  const bare = text.replace(/^\w*Error: /, '');
  const where = / \(in ([^()]*)\)$/.exec(bare)?.[1];
  const kind = /^(\w*Error): /.exec(stack[0] ?? '')?.[1];
  if (kind && !/^\w*Error: /.test(text)) text = kind + ': ' + text;
  text = text.replace(/ \(in (?:<[^()]*>|[^()]*)\)$/, '');

  const code = codeOf(source, language), lineAt = (index: number) => code.slice(0, index).split('\n').length;
  const search = (range: [number, number] | undefined, about = subject(bare)) => {
    const found = range && about?.exec(code.slice(...range));
    return found ? lineAt(range[0] + found.index) : undefined;
  };
  const whole: [number, number] = [0, code.length];
  const missing = /Module not found[^:]*: (\S+)/.exec(bare)?.[1].split('/').pop();
  if (missing) {
    const at = source.indexOf(missing);
    return { text, line: at < 0 ? undefined : lineAt(at) };
  }
  if (error.file === file && !stack.length) return { text, line: error.line };
  if (own(error.file) && !stack.length) return { text, line: error.line, file: error.file };
  const frames = stack.flatMap(row => {
    const match = /^\s+at (?:(.*) \((.*)\)|(.*))$/.exec(row);
    if (!match) return [];
    const place = match[2] ?? match[3], position = /^(.*?):(\d+)(?::\d+)?$/.exec(place);
    return [{ name: match[1] ?? '<anonymous>', file: position?.[1], line: position && +position[2] }];
  });
  for (const [index, frame] of frames.entries()) {
    if (frame.file === file) return { text, line: frame.line || undefined };
    if (own(frame.file)) return { text, line: frame.line || undefined, file: frame.file };
    if (frame.file) continue;
    // A closure has no name to look for. Take it only when the message settles the line.
    const line = frame.name.startsWith('<') ? search(whole) : search(rangeOf(frame.name, code));
    if (line) return { text, line };
    // No word to look for. Called by the script itself, the call is nearer than the function's first line.
    const range = !frame.name.startsWith('<') && !subject(bare) && index + 1 < frames.length && frames[index + 1].file !== file &&
      hooks.has(frame.name) && rangeOf(frame.name, code);
    if (range) return { text, line: lineAt(range[0]) };
  }
  if (error.file === file) return { text, line: error.line };
  if (own(error.file)) return { text, line: error.line, file: error.file };
  return { text, line: where?.startsWith('<') || !frames.length ? search(whole) : undefined };
}
const hooks = new Set(['start', 'update', 'collect', 'win', 'lose', 'message', 'interact', 'contact', 'motionEvent', 'sound', 'press']);
