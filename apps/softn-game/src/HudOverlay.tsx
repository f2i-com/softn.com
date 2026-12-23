// The display drawn over the viewport while editing. It is the code that Play runs.
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GameProject, HudScreenName } from '@softn/game';
import { aboveStick, createHud, hudCss } from './hudView';
import './sections.css';

/** Sizes in CSS pixels. The window is shown as it is. */
export const hudShapes = {
  window: { name: 'This window' },
  wide: { name: 'Computer 16:9', width: 1280, height: 720 },
  portrait: { name: 'Phone upright', width: 390, height: 844, touch: true },
  landscape: { name: 'Phone sideways', width: 844, height: 390, touch: true },
} as const;
export type HudShape = keyof typeof hudShapes;
interface Preview { visible: boolean; shape: HudShape; screen?: HudScreenName }

// How the author looks at the display. It is not part of the project.
let preview: Preview = { visible: true, shape: 'wide' };
const listeners = new Set<() => void>();
export function setHudPreview(next: Partial<Preview>) {
  if ((Object.keys(next) as (keyof Preview)[]).every(key => next[key] === preview[key])) return;
  preview = { ...preview, ...next };
  for (const tell of listeners) tell();
}
export const useHudPreview = () => useSyncExternalStore(tell => {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}, () => preview);

type Size = { width: number; height: number };
const shownAt = (size: Size, width: number, height: number) => Math.min(width / size.width, height / size.height) * 0.96 || 1;

/** The frame of the chosen screen in a viewport of this size. Nothing while the window is shown as it is. */
export function hudFrame({ hud }: GameProject, width: number, height: number) {
  const size = hudShapes[preview.shape];
  if (!hud || !preview.visible || !('width' in size)) return;
  return { aspect: size.width / size.height, share: size.height * shownAt(size, width, height) / height };
}

// A picture of the display. Its buttons ask for the mouse, which belongs to the scene below.
const padCss = `
  :host{all:initial}
  *{pointer-events:none!important}
  .pad{position:absolute;bottom:16px;left:16px;right:16px;display:flex;gap:4px;align-items:flex-end;opacity:.75}
  .pad i,.restart{box-sizing:border-box;border:1px solid #ffffff26;border-radius:9px;background:#10151ed9;color:#fff;font:19px/42px system-ui,sans-serif;text-align:center;width:44px;height:44px}
  .pad div{display:grid;gap:4px}.pad .use,.pad .jump{margin-left:auto;width:68px;font-size:14px}.pad .use{width:56px}.pad .use+.jump{margin-left:0}
  .pad .thumb{box-sizing:border-box;width:112px;height:112px;margin:0 0 8px 8px;border-radius:50%;border:2px solid #ffffff40;background:radial-gradient(#e9f0f8b0 25px,#10151e80 26px)}
  .restart{position:absolute;top:16px;right:16px;width:auto;height:auto;padding:9px 16px;font:14px system-ui,sans-serif;opacity:.75}
`;

export function HudOverlay({ project }: { project: GameProject }) {
  const { visible, shape, screen } = useHudPreview();
  const { hud, graph } = project, lives = project.flat?.lives;
  const stick = project.controls?.stick;
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const size = hudShapes[shape];
  const fixed = 'width' in size ? size : undefined;
  const shown = visible && !!hud;
  useLayoutEffect(() => {
    if (!shown || !fixed) return;
    const node = box.current!;
    const fit = () => setScale(shownAt(fixed, node.clientWidth, node.clientHeight));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [shown, fixed]);
  useLayoutEffect(() => {
    if (!shown) return;
    const root = page.current!.shadowRoot ?? page.current!.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = hudCss + padCss + (stick && shape === 'portrait' ? ':host{' + aboveStick + '}' : '');
    const touch = !!fixed && 'touch' in fixed;
    const view = createHud(document, hud, { press() {}, play() {}, restart() {} }, { touch });
    view.root.setAttribute('inert', '');
    root.replaceChildren(style, view.root);
    if (touch) {
      const pad = document.createElement('div');
      pad.className = 'pad';
      const key = (parent: Element, text: string, name = '') => {
        const node = document.createElement('i');
        node.textContent = text;
        node.className = name;
        parent.append(node);
      };
      if (stick) pad.append(Object.assign(document.createElement('b'), { className: 'thumb' }));
      else {
        key(pad, '←');
        const pair = document.createElement('div');
        pad.append(pair);
        key(pair, '↑');
        key(pair, '↓');
        key(pad, '→');
      }
      if (project.nodes.some(n => n.interaction)) key(pad, 'Use', 'use');
      key(pad, 'Jump', 'jump');
      root.append(pad);
    }
    if (hud.restart !== false) {
      const restart = document.createElement('div');
      restart.className = 'restart';
      restart.textContent = 'Restart';
      root.append(restart);
    }
    // Start values, with the numbers that a 2D game and Logic set at the start.
    const numbers = new Map<string, number>(lives === undefined ? [] : [['lives', lives]]);
    const nodes = new Map(graph?.nodes.map(n => [n.id, n]));
    for (const start of graph?.nodes ?? []) if (start.kind === 'start') {
      for (let node = nodes.get(start.next ?? ''); node?.kind === 'set'; node = nodes.get(node.next ?? '')) {
        numbers.set(node.name, node.value + (node.mode === 'add' ? numbers.get(node.name) ?? 0 : 0));
      }
    }
    view.update({ time: 0, score: 0, pickups: project.nodes.filter(n => n.role === 'pickup' && !n.hidden), numbers });
    view.screen(screen);
  }, [shown, hud, graph, project.nodes, lives, fixed, shape, screen, stick]);
  if (!shown) return null;
  return <div ref={box} className="hud-preview" aria-hidden data-shape={shape}>
    <div ref={page} style={fixed && { width: fixed.width, height: fixed.height, transform: 'translate(-50%,-50%) scale(' + scale + ')' }}/>
  </div>;
}
