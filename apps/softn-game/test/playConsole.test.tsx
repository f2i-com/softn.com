// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayConsole } from '../src/PlayConsole';
import { AppLog } from '@softn/runtime-shell/appLog';
import { locateError } from '../src/scriptErrors';

afterEach(() => vi.unstubAllGlobals());
const source = `// player is not defined here
const speed = 3;
export function start(game) {
  game.speed = speed;
  helper(game);
}
function helper(game) {
  const note = "missing is only text";
  game.speed = missing + 1;
}
export const update = (game, dt) => {
  game.player.hat.color = 'red';
};
`;
const line = (message: string, guestStack?: string, more = {}) => locateError({ message, guestStack, ...more }, source, 'js');

describe('finding the line of an error', () => {
  it('takes the position of an error the script threw', () => {
    expect(line('Error: Too far', 'Error: Too far\n    at update (game.js:12:3)\n    at tick (sdk.js:90:1)')).toEqual({ text: 'Error: Too far', line: 12 });
  });
  it('looks inside the function the engine names, past comments and strings', () => {
    expect(line('missing is not defined', 'ReferenceError: missing is not defined\n    at helper (<anonymous>)\n    at start (game.js:5:3)')).toEqual({ text: 'ReferenceError: missing is not defined', line: 9 });
    expect(line("Cannot set properties of undefined (setting 'color')", "TypeError: Cannot set properties of undefined (setting 'color')\n    at update (<anonymous>)\n    at tick (sdk.js:90:1)").line).toBe(12);
  });
  it('uses the call when the function itself does not settle it', () => {
    expect(line('value is not a function', 'TypeError: value is not a function\n    at nothing (<anonymous>)\n    at start (game.js:5:3)').line).toBe(5);
  });
  it('reads the position of a syntax error and claims none for an error of the SDK', () => {
    expect(line('Unexpected token', undefined, { file: 'game.js', line: 7 })).toEqual({ text: 'Unexpected token', line: 7 });
    expect(line('Error: Lost the picture', 'Error: Lost the picture\n    at draw (sdk.js:90:1)').line).toBeUndefined();
  });
});

describe('the console', () => {
  function frames() {
    const waiting: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => waiting.push(run));
    return () => { for (const run of waiting.splice(0)) run(); };
  }
  it('keeps the last 200 lines of a script that prints all the time, and tells the page once', () => {
    const next = frames(), log = new AppLog(), told = vi.fn();
    log.subscribe(told);
    for (let i = 0; i < 10000; i++) log.add('log', { text: 'line ' + i });
    expect(told).not.toHaveBeenCalled();
    next();
    expect(told).toHaveBeenCalledOnce();
    expect(log.entries()).toHaveLength(200);
    expect(log.entries()[199].text).toBe('line 9999');
    for (let i = 0; i < 500; i++) log.add('error', { text: 'same', line: 4 });
    log.add('debug', { text: 'x'.repeat(9000) });
    next();
    expect(log.entries().slice(-2)).toMatchObject([{ level: 'error', text: 'same', line: 4, count: 500 }, { level: 'log' }]);
    expect(log.entries()[199].text).toHaveLength(4001);
  });
  it('shows text as text and leads to the line', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const next = frames(), log = new AppLog(), host = document.createElement('div'), root = createRoot(host), open = vi.fn();
    const show = (tab?: 'console') => act(async () => root.render(<PlayConsole log={log} tab={tab} choose={() => {}} frames="" file="game.js" openLine={open}/>));
    await show('console');
    expect(host.textContent).toContain('Nothing yet');
    log.add('error', { text: '<img src=x onerror=alert(1)>', line: 9 });
    log.add('log', { text: 'plain' });
    await act(async () => next());
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('li.error')!.textContent).toContain('<img src=x onerror=alert(1)>');
    await act(async () => host.querySelector<HTMLButtonElement>('li.error button')!.click());
    expect(open).toHaveBeenCalledWith(9, '<img src=x onerror=alert(1)>', undefined);
    await show();
    // Folded, the count still tells that something was printed.
    expect(host.querySelector('ol')).toBeNull();
    expect(host.querySelector('.count.bad')!.textContent).toBe('2');
    act(() => root.unmount());
  });
});
