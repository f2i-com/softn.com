// This module runs in the guest VM, never on the host. An authorised host
// injects the per-mount API before starting the exported game's launcher.
import { createGameSession, type GameHooks, type GameProject, type GameSessionOptions, type LevelSession } from '@softn/game';
import type { GuestAgent } from '@softn/container/agent';

export type GameScript = GameHooks & {
  createHooks?(): GameHooks;
  requires?: GameSessionOptions['requires'];
};

export async function simulate(agent: GuestAgent, project: GameProject, script: GameScript,
  replayable: boolean, campaign?: LevelSession) {
  try {
    const session = createGameSession(project, () => ({
      ...(script.createHooks?.() ?? script), session: campaign,
    }), {
      mode: 'headless', clock: 'manual', seed: agent.seed ?? 42,
      projectDigest: agent.digest, replayable, requires: script.requires,
    });
    try {
      if (!await session.ready) throw new Error('Simulation stopped during setup.');
      let state = session.observe();
      agent.register({
        observe: () => ({ ...state }),
        status: () => state.status,
        actions: {
          'game.interact': {
            label: 'Interact with a nearby target', effect: 'game',
            inputSchema: { type: 'object', additionalProperties: false, required: ['target'],
              properties: { target: { type: 'string', minLength: 1, maxLength: 80 } } },
            enabled: () => !state.terminal && state.nearby.some(entity => entity.available),
            disabledReason: 'No available target in range.',
            canRun: args => state.nearby.some(entity => entity.available && entity.id === args.target),
            async run(args) {
              state = (await session.perform('game.interact', args)).state;
            },
          },
        },
        // A dialogue may offer Continue while the world clock is stopped.
        canAdvance: () => !state.terminal && !session.game.paused,
        async advance({ ticks, inputs }, signal) {
          const batch = await session.advance(ticks, inputs, signal);
          state = batch.state;
          return { ticksApplied: batch.ticksApplied };
        },
        async reset({ seed }) { state = await session.reset(seed); },
      });
      return true;
    } catch (error) {
      session.dispose();
      throw error;
    }
  } catch (error) {
    const failure = error as { code?: string; feature?: string };
    if (failure?.code === 'UNSUPPORTED_FEATURE') agent.fail(failure.code, failure.feature);
    else agent.fail('INTERNAL');
    return false;
  }
}

export type { GuestAgent };
