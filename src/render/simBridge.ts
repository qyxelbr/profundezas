// Ponte entre simulação pura e render: o render só recebe SimEvent[], nunca lê RunState

import type { SimEvent } from '../sim/events.ts';
import { createRun, drainEvents, reviveRun, stepRun, strike, type RunState } from '../sim/run.ts';

export interface SimBridge {
  start(seed: number, pb: number): SimEvent[];
  step(): SimEvent[];
  strike(): SimEvent[];
  revive(): SimEvent[];
}

export function createSimBridge(): SimBridge {
  let state: RunState | null = null;

  return {
    start(seed: number, pb: number): SimEvent[] {
      state = createRun(seed, pb);
      return drainEvents(state);
    },

    step(): SimEvent[] {
      if (!state) return [];
      stepRun(state);
      return drainEvents(state);
    },

    strike(): SimEvent[] {
      if (!state) return [];
      strike(state);
      return drainEvents(state);
    },

    revive(): SimEvent[] {
      if (!state) return [];
      reviveRun(state);
      return drainEvents(state);
    },
  };
}
