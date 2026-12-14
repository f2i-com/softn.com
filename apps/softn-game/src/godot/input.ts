import type { Scope } from './expression';
import type { Warn } from './text';

const specialKeys = new Map([
  [1,'escape'],[2,'tab'],[4,'backspace'],[5,'enter'],[6,'enter'],[7,'insert'],[8,'delete'],
  [13,'home'],[14,'end'],[15,'arrowleft'],[16,'arrowup'],[17,'arrowright'],[18,'arrowdown'],
  [19,'pageup'],[20,'pagedown'],[21,'shift'],
]);

function keyName(code: number) {
  if (code >= 32 && code <= 126) return String.fromCharCode(code).toLowerCase();
  // Godot 3 and 4 use different flags for non-printable keys.
  for (const flag of [1 << 22, 1 << 24]) {
    const key = specialKeys.get(code - flag);
    if (key) return key;
  }
}

// Read only numeric keyboard fields from serialized project.godot InputMap
// resources. Object(...) is never executed or forwarded to the guest.
export function inputBindings(props: Record<string, string>, warn: Warn) {
  const scope: Scope = new Map();
  for (const [name, value] of Object.entries(props)) {
    if (!/^input\/[\w .-]{1,80}$/.test(name)) continue;
    if (scope.size >= 128 || value.length > 65536) {
      warn('Some input actions exceeded the supported project limits.');
      continue;
    }
    const keys = new Set<string>();
    for (const event of value.matchAll(/Object\(\s*InputEventKey\s*,([^()]+)\)/g)) {
      if (/"(?:ctrl|alt|meta|shift)(?:_pressed)?"\s*:\s*true/.test(event[1])) continue;
      for (const key of event[1].matchAll(/"(?:physical_)?(?:keycode|scancode)"\s*:\s*(\d+)/g)) {
        const mapped = keyName(Number(key[1]));
        if (mapped) { keys.add(mapped); break; }
      }
      if (keys.size >= 12) break;
    }
    if (keys.size) scope.set('input:' + name.slice(6), { js: '', vector: false, keys: [...keys] });
    if (!keys.size || /Object\(\s*InputEvent(?!Key)/.test(value)) {
      warn('Only simple keyboard bindings were imported. Review modified keys, mouse and controller actions.');
    }
  }
  return scope;
}
