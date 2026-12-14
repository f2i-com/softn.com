import { afterEach, describe, expect, it, vi } from 'vitest';
import { Game, validateProject, type GameHooks } from '@softn/game';
import stunt from '../../../examples/game-studio/Stunt-Lab.game.json';
import puppet from '../../../examples/game-studio/Puppet-Lab.game.json';

afterEach(() => vi.unstubAllGlobals());

describe('ragdoll demo results', () => {
  it.each([stunt, puppet])('holds a scored landing and can play again in $name', async project => {
    vi.stubGlobal('ProgressEvent', class {});
    const score = { textContent: '' }, message = { textContent: '' };
    vi.stubGlobal('document', { getElementById: (id: string) => id === 'score' ? score : message });
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(project.code);
    const hooks: GameHooks = await import(/* @vite-ignore */ url);
    const game = new Game(validateProject(project), hooks);
    const step = (frames: number) => {
      for (let i = 0; i < frames; i++) game.step(1 / 60);
    };
    const press = () => {
      game.setKey(' ', true);
      step(2);
      game.setKey(' ', false);
    };
    try {
      if (project === puppet) {
        await vi.waitFor(() => expect(game.objects.get('pip')!.children.length).toBeGreaterThan(0));
      }
      game.restart();
      step(60);
      press();
      step(18);
      expect(game.physics.paused).toBe(false);
      for (let i = 0; i < 300 && !game.physics.paused; i++) step(1);
      expect(message.textContent).toContain('On target!');
      expect(game.physics.paused).toBe(true);
      const torso = game.objects.get(project === stunt ? 'dummy' : 'pip-body-0')!;
      const held = torso.position.clone();
      step(30);
      expect(torso.position).toEqual(held);
      if (project === puppet) {
        press();
        expect(game.physics.paused).toBe(false);
        step(60);
        expect(message.textContent).toContain('Space to launch');
        expect(score.textContent).toBe('1 hit');
      }
      game.restart();
      expect(game.physics.paused).toBe(false);
      expect(score.textContent).toBe('Ready');
      press();
      step(12);
      expect(score.textContent).not.toBe('Ready');
    } finally {
      game.dispose();
    }
  });
});
