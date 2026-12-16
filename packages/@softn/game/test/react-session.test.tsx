// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { GameCanvas } from '../src/react';
import { Game } from '../src/game';
import { createProject, makeNode } from '../src/project';
import { createRenderer } from '../src/scene';
import { createGameSession } from '../src/session';

vi.mock('../src/scene',async importOriginal=>({
  ...await importOriginal<typeof import('../src/scene')>(),
  createRenderer:vi.fn(),
}));

afterEach(()=>{
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function rendered() {
  const renderer={setSize:vi.fn(),render:vi.fn(),dispose:vi.fn()};
  vi.mocked(createRenderer).mockReturnValue(renderer as unknown as ReturnType<typeof createRenderer>);
  const frame=vi.fn((_callback:FrameRequestCallback)=>1);
  const cancel=vi.fn();
  vi.stubGlobal('requestAnimationFrame',frame);
  vi.stubGlobal('cancelAnimationFrame',cancel);
  return {frame,cancel,renderer};
}

it('keeps normal React play live through HUD updates and unregisters interaction handlers on unmount',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const {frame,cancel,renderer}=rendered();
  const project={...createProject(),nodes:[
    makeNode('box','hero',{role:'player'}),
    makeNode('box','door',{interaction:{objective:'opened',radius:2,message:'Welcome'}}),
  ]};
  const root=createRoot(document.createElement('div'));
  const old=vi.fn(),current=vi.fn();
  try {
    await act(()=>root.render(<GameCanvas project={project} hooks={{interact:old}}/>));
    await act(()=>root.render(<GameCanvas project={project} hooks={{interact:current}}/>));
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'E'}));
    expect(current).toHaveBeenCalledOnce();
    expect(old).not.toHaveBeenCalled();
    expect(createRenderer).toHaveBeenCalledOnce();
    expect(frame).toHaveBeenCalledOnce();
  } finally {
    await act(()=>root.unmount());
  }
  expect(cancel).toHaveBeenCalledOnce();
  expect(renderer.dispose).toHaveBeenCalledOnce();
});

it('draws after manual batches and never schedules realtime input or frames',async()=>{
  const {frame,renderer}=rendered();
  const canvas=document.createElement('canvas');
  const session=createGameSession(createProject(),{},{mode:'rendered',clock:'manual',canvas});
  try {
    await session.ready;
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'w'}));
    expect(session.game.keys.size).toBe(0);
    expect(renderer.render).toHaveBeenCalledOnce();
    expect((await session.advance(60)).state.tick).toBe(60);
    expect(renderer.render).toHaveBeenCalledTimes(2);
    expect(frame).not.toHaveBeenCalled();
  } finally {
    session.dispose();
  }
});

it('keeps rendered realtime available and pause blocks elapsed time',async()=>{
  const {frame}=rendered();
  const canvas=document.createElement('canvas');
  const session=createGameSession(createProject(),{},{mode:'rendered',clock:'realtime',canvas});
  try {
    await session.ready;
    await expect(session.advance(1)).rejects.toMatchObject({code:'NOT_READY'});
    frame.mock.calls[0][0](100);
    frame.mock.calls[1][0](120);
    expect(session.game.time).toBeCloseTo(.02);
    session.pause();
    frame.mock.calls[2][0](1000);
    session.resume();
    frame.mock.calls[3][0](1500);
    expect(session.game.time).toBeCloseTo(.02);
  } finally {
    session.dispose();
  }
});

it('disposes a failed graphics mount before any script startup',()=>{
  const {frame}=rendered();
  vi.mocked(createRenderer).mockImplementationOnce(()=>{throw Error('No WebGL');});
  const dispose=vi.spyOn(Game.prototype,'dispose');
  const start=vi.fn();
  const canvas=document.createElement('canvas');
  expect(()=>createGameSession(createProject(),{start},{mode:'rendered',clock:'manual',canvas})).toThrow('No WebGL');
  expect(dispose).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(frame).not.toHaveBeenCalled();
});
