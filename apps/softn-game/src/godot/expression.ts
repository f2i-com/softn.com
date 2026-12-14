// Compile a closed expression grammar. Source text is never evaluated or copied
// into JS. Only checked number literals, generated symbols and fixed calls leave
// this module. Vector operations keep the three components together.
import type { TreeBinding } from './animationTree';

export interface Expression {
  js: string;
  vector: boolean;
  readonly?: boolean;
  keys?: string[];
  event?: boolean;
  node?: boolean;
  tween?: boolean;
  keyOnly?: boolean;
  layer?: string;
  tree?: TreeBinding;
  playback?: string;
  collection?: 'array' | 'dictionary';
  size?: number;
}
export type Call = (name: string, args: Expression[], standalone: boolean) => Expression | undefined;
export type Scope = Map<string, Expression>;
export const scalar = (js: string): Expression => ({ js, vector: false });
export const vector = (js: string): Expression => ({ js, vector: true });
export const axes = ['x','y','z'];
const directions = new Map(Object.entries({
  UP: [0,1,0], DOWN: [0,-1,0], LEFT: [-1,0,0], RIGHT: [1,0,0],
  FORWARD: [0,0,-1], BACK: [0,0,1], ZERO: [0,0,0], ONE: [1,1,1],
}));
const actions = new Map(Object.entries({
  ui_accept: [' ', 'enter'], jump: [' '], ui_cancel: ['escape'],
  ui_left: ['arrowleft','a'], ui_right: ['arrowright','d'],
  ui_up: ['arrowup','w'], ui_down: ['arrowdown','s'],
  move_left: ['a','arrowleft'], move_right: ['d','arrowright'],
  move_forward: ['w','arrowup'], move_back: ['s','arrowdown'],
}));
const precedence = new Map([['or','||'], ['and','&&'], ['==','!='], ['<','>','<=','>='],
  ['+','-'], ['*','/','%']].flatMap((ops, i) => ops.map(op => [op, i+1] as const)));
const functions = new Set('abs sign sin cos tan asin acos atan atan2 min max ceil floor round sqrt pow exp log'.split(' '));

export function combine(a: Expression, op: string, b: Expression) {
  if (!precedence.has(op)) throw new Error('invalid operator');
  if (a.node || b.node) {
    if (!a.node || !b.node || !['==','!='].includes(op)) throw new Error('invalid node comparison');
    return scalar('(' + a.js + ' ' + op + '= ' + b.js + ')');
  }
  if (a.vector || b.vector) {
    if (!['+','-','*','/'].includes(op)) throw new Error('unsupported vector operator');
    return vector(`components(${a.js}, ${b.js}, (a, b) => a ${op} b)`);
  }
  const js = op === 'and' ? '&&' : op === 'or' ? '||' : op;
  return scalar(`(${a.js} ${js} ${b.js})`);
}

export function expression(source: string, scope: Scope, call?: Call, statement = false): Expression {
  const tokens = source.match(/(?:"[\w ./-]+"|'[\w ./-]+'|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[a-zA-Z_]\w*|==|!=|<=|>=|&&|\|\||\S)/g) ?? [];
  if (tokens.length > 160 || source.length > 2048) throw new Error('expression too long');
  let i = 0;
  const take = (t: string) => {
    if (tokens[i] !== t) throw new Error('expected ' + t);
    i++;
  };
  function literalName() {
    if (tokens[i] === '&') i++;
    const name = tokens[i++];
    if (!/^["'][\w ./-]+["']$/.test(name)) throw new Error('expected a name');
    return name.slice(1, -1);
  }
  function action(previous = false, event = false) {
    const name = literalName();
    const keys = scope.get('input:' + name)?.keys ?? actions.get(name);
    if (!keys) throw new Error('unsupported input action ' + name);
    if (event) return JSON.stringify(keys) + '.includes(eventKey)';
    return '(' + keys.map(k => (previous ? 'prior' : 'game.keys') + '.has(' + JSON.stringify(k) + ')').join(' || ') + ')';
  }
  function argumentsList() {
    take('(');
    const args: Expression[] = [];
    while (tokens[i] !== ')') {
      if (args.length) take(',');
      const raw = scope.get(tokens[i]);
      // super(event) forwards both the event key and its pressed state.
      if (!args.length && raw?.event && tokens[i+1] === ')') {
        args.push(raw);
        i++;
      } else args.push(parse());
    }
    take(')');
    return args;
  }
  function atom(): Expression {
    const token = tokens[i++];
    if (!token) throw new Error('incomplete expression');
    if (token === '(') {
      const result = parse();
      take(')');
      return result;
    }
    if (token === '-' || token === 'not' || token === '!' || token === '+') {
      const term = parse(token === 'not' ? 3 : 7);
      if (term.node) throw new Error('expected a value');
      if (term.vector && token === '-') return combine(scalar('-1'), '*', term);
      if (term.vector) throw new Error('invalid vector operation');
      return scalar('(' + (token === 'not' ? '!' : token) + term.js + ')');
    }
    if (Number.isFinite(Number(token))) return scalar(String(Number(token)));
    if (token === 'true' || token === 'false') return scalar(token);
    if (token === 'PI' || token === 'TAU') return scalar(token === 'PI' ? 'Math.PI' : '(2 * Math.PI)');
    if (token==='AnimationNodeOneShot' && tokens[i]==='.') {
      i++;
      const code=['NONE','FIRE','ABORT','FADE_OUT'].findIndex(k=>tokens[i]==='ONE_SHOT_REQUEST_'+k);
      if (code<0) throw new Error('unknown one-shot request');
      i++;
      return scalar(String(code));
    }
    if ((token === 'Vector3' || token === 'Vector2') && tokens[i] === '.') {
      i++;
      const v = directions.get(tokens[i++]);
      if (!v) throw new Error('unsupported direction');
      if (token === 'Vector2' && !v[0] && !v[1] && v[2]) throw new Error('unsupported Vector2 direction');
      return vector(JSON.stringify(token === 'Vector3' ? v : [v[0], v[2] ? v[1] : -v[1], 0]));
    }
    const symbol = scope.get(token);
    if (symbol?.tree) {
      const tree = symbol.tree;
      const status = 'game.motionState(' + JSON.stringify(tree.layer) + ')';
      let playback = symbol.playback;
      if (tokens[i] === '[' || tokens[i] === '.' && tokens[i+1] === 'get') {
        const bracket = tokens[i] === '[';
        if (bracket) i++;
        else { i += 2; take('('); }
        const path = literalName();
        take(bracket ? ']' : ')');
        const selector=tree.switches.get(path.slice(0,path.lastIndexOf('/')));
        if (selector) {
          const data=status+'?.inputs['+JSON.stringify(selector.state)+']';
          if (path.endsWith('/current_index')) return scalar('('+data+'?.index ?? -1)');
          if (path.endsWith('/current_state')) {
            const value='('+data+'?.name ?? "")';
            if (['==','!='].includes(tokens[i]) && /^(?:&|["'])/.test(tokens[i+1])) {
              const op=tokens[i++];
              return scalar('('+value+' '+op+'= '+JSON.stringify(literalName())+')');
            }
            return {...scalar(value),keyOnly:true};
          }
        }
        if (tree.seeks.has(path)) return scalar('(-1)');
        const shot=tree.shots.get(path.slice(0,path.lastIndexOf('/')));
        if (shot && /\/(?:active|internal_active)$/.test(path)) {
          return scalar('Boolean('+status+'?.shots['+JSON.stringify(shot)+']?.active)');
        }
        if (shot && path.endsWith('/request')) return scalar('0');
        if (tree.playback.has(path)) playback = tree.playback.get(path);
        else {
          const params = tree.parameters.get(path);
          if (!params) throw new Error('unsupported animation parameter ' + path);
          const values = params.map(p => '(' + status + '?.parameters[' + JSON.stringify(p) + '] ?? 0)');
          return values.length === 2 ? vector('[' + values.join(', ') + ', 0]') : scalar(values[0]);
        }
      }
      if (playback !== undefined && tokens[i] === '.') {
        i++;
        const method = tokens[i++];
        take('(');
        take(')');
        if (method === 'is_playing') return scalar('Boolean(' + status + '?.playing)');
        if (method === 'get_current_play_position') return scalar('(' + status + '?.time ?? 0)');
        if (method === 'get_current_length') return scalar('(' + status + '?.duration ?? 0)');
        if (method === 'get_current_node' && ['==','!='].includes(tokens[i])) {
          const op = tokens[i++];
          const target = playback + literalName();
          const state = tree.states.get(target);
          if (!state) throw new Error('unknown AnimationTree state');
          // The parent reports its machine state while any descendant is active.
          const descendants = new Set([state]);
          for (const [path,value] of tree.states) if (path.startsWith(target + '/')) descendants.add(value);
          if (descendants.size > 1) return scalar('(' + (op === '!=' ? '!' : '') +
            JSON.stringify([...descendants]) + '.includes(' + status + '?.current))');
          return scalar('(' + status + '?.current ' + op + '= ' + JSON.stringify(state) + ')');
        }
        throw new Error('unsupported AnimationTree playback query');
      }
    }
    if (symbol?.tween) throw new Error('expected tween_property, tween_interval or finished');
    if (symbol?.keyOnly) {
      if (['==', '!='].includes(tokens[i]) && /^(?:&|["'])/.test(tokens[i+1])) {
        const op = tokens[i++];
        return scalar('(' + symbol.js + ' ' + op + '= ' + JSON.stringify(literalName()) + ')');
      }
      throw new Error('use a dictionary key for lookup or comparison');
    }
    if (symbol?.collection) {
      const { js, vector } = symbol;
      const dict = symbol.collection === 'dictionary';
      const index = () => {
        if (dict && /^["']/.test(tokens[i])) return JSON.stringify(literalName());
        if (dict && scope.get(tokens[i])?.keyOnly) return scope.get(tokens[i++])!.js;
        const key = parse();
        if (key.vector || key.event || key.node) throw new Error('expected an integer or name');
        return key.js;
      };
      if (tokens[i] === '.') {
        i++;
        const method = tokens[i++];
        if (dict && tokens[i] !== '(' && /^[A-Za-z_]\w*$/.test(method)) {
          return { js: 'dictItem(' + js + ', ' + JSON.stringify(method) + ')', vector };
        }
        take('(');
        if (method === 'get' && dict || method === 'has') {
          const key = index();
          if (method === 'has') {
            take(')');
            if (vector && !dict) throw new Error('has expects scalar elements');
            return scalar(js + (dict ? '.has(' : '.includes(') + key + ')');
          }
          let fallback = '';
          if (tokens[i] === ',') {
            i++;
            const value = parse();
            if (value.vector !== vector || value.node || value.event) throw new Error('wrong dictionary fallback');
            fallback = ', ' + value.js;
          }
          take(')');
          return { js: 'dictItem(' + js + ', ' + key + fallback + ')', vector };
        }
        take(')');
        const size = js + (dict ? '.size' : '.length');
        if (method === 'size') return scalar(size);
        if (method === 'is_empty' || method === 'empty') return scalar('(' + size + ' === 0)');
        if (!dict) {
          if (method === 'front' || method === 'back') return { js: 'arrayItem(' + js + (method === 'front' ? ', 0)' : ', -1)'), vector };
          if ((method === 'pop_front' || method === 'pop_back') && !symbol.readonly) {
            return { js: js + (method === 'pop_front' ? '.shift()' : '.pop()'), vector };
          }
        }
        throw new Error('unsupported collection method ' + method);
      }
      take('[');
      const key = index();
      take(']');
      return { js: (dict ? 'dictItem(' : 'arrayItem(') + js + ', ' + key + ')', vector };
    }
    if (symbol?.event) {
      take('.');
      const method = tokens[i++];
      if (method === 'pressed') return scalar('pressed');
      take('(');
      if (method === 'is_pressed' || method === 'is_released') {
        take(')');
        return scalar(method === 'is_pressed' ? 'pressed' : '!pressed');
      }
      const test = action(false, true);
      take(')');
      if (method === 'is_action') return scalar(test);
      if (method !== 'is_action_pressed' && method !== 'is_action_released') throw new Error('unsupported input event');
      return scalar('(' + (method === 'is_action_pressed' ? '' : '!') + 'pressed && ' + test + ')');
    }
    const qualified = symbol?.node && tokens[i] === '.';
    const player = qualified ? symbol : scope.get('godot:player');
    if (player?.layer !== undefined) {
      const layer = JSON.stringify(player.layer);
      const field = qualified ? tokens[i+1] : token;
      const end = qualified ? i + 2 : i;
      if (field === 'has_animation') {
        i = end;
        take('(');
        const clip = JSON.stringify(literalName());
        take(')');
        return scalar('game.hasMotion(' + clip + ', ' + layer + ')');
      }
      if (/^(is_playing|get_playing_speed|get_current_animation_position|get_current_animation_length)$/.test(field)) {
        i = end;
        take('(');
        take(')');
        const state = 'game.motionState(' + layer + ')';
        if (field === 'is_playing') return scalar('Boolean(' + state + '?.playing)');
        if (field === 'get_playing_speed') return scalar('(' + state + '?.playing ? ' + state + '.speed : 0)');
        return scalar('(' + state + '?.' + (field.endsWith('length') ? 'duration' : 'time') + ' ?? 0)');
      }
      if ((field === 'current_animation' || field === 'assigned_animation') && ['==','!='].includes(tokens[end])) {
        i = end + 1;
        return scalar('(game.motionState(' + layer + ')?.current ' + tokens[end] + '= ' + JSON.stringify(literalName()) + ')');
      }
    }
    if (symbol?.node && tokens[i] === '.') {
      if (tokens[i+1] === 'is_in_group') {
        i += 2;
        take('(');
        const group = literalName();
        take(')');
        return scalar('inGroup(' + symbol.js + ', ' + JSON.stringify(group) + ')');
      }
      if (tokens[i+1] === 'name' && ['==','!='].includes(tokens[i+2])) {
        const op = tokens[i+2];
        i += 3;
        return scalar('(nodeName(' + symbol.js + ') ' + op + '= ' + JSON.stringify(literalName()) + ')');
      }
      if (tokens[i+1] === 'is_stopped' && scope.has(token + '.time_left')) {
        i += 2;
        take('(');
        take(')');
        return scalar('(' + scope.get(token + '.time_left')!.js + ' <= 0)');
      }
    }
    if (token === 'Input') {
      take('.');
      const method = tokens[i++];
      take('(');
      const at = i;
      const held = action();
      let result = held;
      if (method === 'is_action_just_pressed' || method === 'is_action_just_released') {
        i = at;
        result = method.endsWith('released') ? '(!' + held + ' && ' + action(true) + ')' :
          '(' + held + ' && !' + action(true) + ')';
      } else if (method === 'get_action_strength') {
        result = 'Number(' + held + ')';
      } else if (method === 'get_axis') {
        take(',');
        result = '(Number(' + action() + ') - Number(' + held + '))';
      } else if (method === 'get_vector') {
        take(',');
        const right = action();
        take(',');
        const up = action();
        take(',');
        const down = action();
        take(')');
        return vector('normalized([Number(' + right + ') - Number(' + held + '), Number(' +
          down + ') - Number(' + up + '), 0])');
      } else if (method !== 'is_action_pressed') throw new Error('unsupported Input method');
      take(')');
      return scalar(result);
    }
    if (tokens[i] === '(') {
      const args = argumentsList();
      const result = call?.(token, args, statement && i === tokens.length);
      if (result) return result;
      if (args.some(a => a.vector || a.node || a.event)) throw new Error('expected scalar arguments');
      const js = args.map(a => a.js);
      if (token === 'Vector2' && (args.length === 2 || !args.length)) return vector('[' + (js.join(', ') || '0, 0') + ', 0]');
      if (token === 'Vector3' && (args.length === 3 || !args.length)) return vector('[' + (js.join(', ') || '0, 0, 0') + ']');
      if (/^(?:deg_to_rad|deg2rad|rad_to_deg|rad2deg)$/.test(token) && args.length === 1) {
        return scalar('(' + js[0] + (token.startsWith('deg') ? ' * Math.PI / 180)' : ' * 180 / Math.PI)'));
      }
      if ((token === 'clamp' || token === 'clampf') && js.length === 3) return scalar(`Math.min(${js[2]}, Math.max(${js[1]}, ${js[0]}))`);
      if ((token === 'lerp' || token === 'lerpf') && js.length === 3) return scalar('lerp(' + js.join(', ') + ')');
      if (token === 'move_toward' && js.length === 3) return scalar('moveToward(' + js.join(', ') + ')');
      if (token === 'int' && js.length === 1) return scalar('Math.trunc(' + js[0] + ')');
      if (token === 'float' && js.length === 1) return scalar('Number(' + js[0] + ')');
      if (functions.has(token) && js.length) return scalar(`Math.${token}(${js.join(', ')})`);
      throw new Error('unsupported call ' + token);
    }
    if (tokens[i] === '.' && scope.has(token + '.' + tokens[i + 1])) {
      i += 2;
      return scope.get(token + '.' + tokens[i - 1])!;
    }
    if (!symbol) throw new Error('unknown variable ' + token);
    return symbol;
  }
  function parse(min = 1, conditional = true): Expression {
    let left = atom();
    while (tokens[i] === '.') {
      i++;
      const key = tokens[i++];
      if (!left.vector) throw new Error('expected a vector');
      if (tokens[i] !== '(') {
        const index = axes.indexOf(key);
        if (index < 0) throw new Error('unknown component');
        left = scalar(left.js + '[' + index + ']');
        continue;
      }
      const args = argumentsList();
      if (!args.length && key === 'normalized') left = vector('normalized(' + left.js + ')');
      else if (!args.length && key === 'length') left = scalar('Math.hypot(...' + left.js + ')');
      else if (args.length === 1 && args[0].vector && key === 'distance_to') {
        left = scalar('Math.hypot(...' + combine(left, '-', args[0]).js + ')');
      } else if (args.length === 1 && args[0].vector && key === 'dot') {
        left = scalar('dot(' + left.js + ', ' + args[0].js + ')');
      } else if (args.length === 2 && args[0].vector && !args[1].vector && (key === 'move_toward' || key === 'lerp')) {
        const fn = key === 'lerp' ? 'vectorLerp' : 'vectorMove';
        left = vector(fn + '(' + left.js + ', ' + args[0].js + ', ' + args[1].js + ')');
      } else throw new Error('unsupported vector method ' + key);
    }
    for (;;) {
      const op = tokens[i];
      const level = precedence.get(op) ?? 0;
      if (level < min) {
        if (!conditional || min !== 1 || op !== 'if') return left;
        i++;
        const condition = parse(1, false);
        take('else');
        const other = parse();
        if (left.node || other.node || condition.vector || other.vector !== left.vector) throw new Error('invalid conditional expression');
        return { vector: left.vector, js: '(' + condition.js + ' ? ' + left.js + ' : ' + other.js + ')' };
      }
      i++;
      left = combine(left, op, parse(level + 1));
    }
  }
  const result = parse();
  if (i !== tokens.length) throw new Error('unexpected expression token');
  return result;
}
