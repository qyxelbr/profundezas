import { describe, expect, it } from 'vitest';
import {
  HAZARD_MISS_DAMAGE,
  INITIAL_HEALTH,
  MAX_RUN_DURATION_MS,
  PERFECT_ORE_MULTIPLIER,
  SIM_STEP_MS,
  WHIFF_DAMAGE,
} from '../../src/sim/balance.ts';
import type { SimEvent } from '../../src/sim/events.ts';
import { createRun, drainEvents, reviveRun, stepRun, strike } from '../../src/sim/run.ts';

describe('simulação da run (src/sim/run.ts)', () => {
  it('é estritamente determinística para mesma seed e mesma sequência de inputs', () => {
    const runWithSchedule = (seed: number, strikeTicks: Set<number>) => {
      const state = createRun(seed, 50);
      const allEvents: SimEvent[] = [...drainEvents(state)];

      for (let tick = 1; tick <= 600 && !state.finished; tick++) {
        stepRun(state);
        if (strikeTicks.has(tick)) {
          strike(state);
        }
        allEvents.push(...drainEvents(state));
      }

      return {
        depth: state.depth,
        ore: state.ore,
        health: state.health,
        combo: state.combo,
        elapsed: state.elapsed,
        finished: state.finished,
        finishReason: state.finishReason,
        events: allEvents,
      };
    };

    const schedule = new Set([75, 130, 185, 240, 310, 380]);
    const a = runWithSchedule(2026, schedule);
    const b = runWithSchedule(2026, schedule);

    expect(a).toEqual(b);
  });

  it('mantém invariantes: depth nunca decresce e health nunca sobe durante a run', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const state = createRun(seed, 60);
      let prevDepth = state.depth;
      let prevHealth = state.health;

      let depthDecreased = false;
      let healthIncreased = false;

      while (!state.finished) {
        // Golpeia sempre que um obstáculo está próximo da linha
        const target = state.obstacles.find(
          (o) => !o.resolved && Math.abs(state.elapsed - o.hitAtMs) <= SIM_STEP_MS / 2,
        );
        if (target && seed % 3 !== 0) {
          strike(state);
        }

        stepRun(state);
        if (state.depth < prevDepth) depthDecreased = true;
        if (state.health > prevHealth) healthIncreased = true;
        prevDepth = state.depth;
        prevHealth = state.health;
      }

      expect(depthDecreased).toBe(false);
      expect(healthIncreased).toBe(false);

      expect(state.health <= 0 || state.elapsed >= MAX_RUN_DURATION_MS).toBe(true);
    }
  });

  it('encerra por timeout ao atingir 120000ms quando o jogador acerta todos os obstáculos', () => {
    const state = createRun(99, 40);
    while (!state.finished) {
      const target = state.obstacles.find(
        (o) => !o.resolved && Math.abs(state.elapsed - o.hitAtMs) <= SIM_STEP_MS / 2,
      );
      if (target) {
        const res = strike(state);
        expect(res.quality).toBe('perfect');
        expect(res.damageTaken).toBe(0);
      }
      stepRun(state);
    }

    expect(state.finishReason).toBe('timeout');
    expect(state.elapsed).toBe(MAX_RUN_DURATION_MS);
    expect(state.health).toBe(INITIAL_HEALTH);
    expect(state.ore).toBeGreaterThan(0);
  });

  it('aplica dano ao errar golpe sem obstáculo na janela e zera combo', () => {
    const state = createRun(123, 0);
    const res = strike(state);

    expect(res.quality).toBe('miss');
    expect(res.damageTaken).toBe(WHIFF_DAMAGE);
    expect(state.health).toBe(INITIAL_HEALTH - WHIFF_DAMAGE);
    expect(state.combo).toBe(0);
  });

  it('cobra 2 de vida ao deixar um hazard passar e dá bônus em acerto perfeito', () => {
    // Encontra uma seed cujo primeiro obstáculo é hazard
    let hazardSeed = 1;
    while (createRun(hazardSeed, 200).obstacles[0]?.type !== 'hazard') {
      hazardSeed += 1;
    }

    // Caso 1: deixa o hazard passar sem golpear
    const missRun = createRun(hazardSeed, 200);
    const firstHazard = missRun.obstacles[0]!;
    while (missRun.elapsed <= firstHazard.hitAtMs + 160 && !missRun.finished) {
      stepRun(missRun);
    }
    expect(missRun.health).toBe(INITIAL_HEALTH - HAZARD_MISS_DAMAGE);

    // Caso 2: acerta o hazard perfeitamente
    const hitRun = createRun(hazardSeed, 200);
    const target = hitRun.obstacles[0]!;
    while (Math.abs(hitRun.elapsed - target.hitAtMs) > SIM_STEP_MS / 2) {
      stepRun(hitRun);
    }
    const result = strike(hitRun);
    expect(result.quality).toBe('perfect');
    expect(result.damageTaken).toBe(0);
    expect(result.oreGained).toBeGreaterThanOrEqual(Math.round(2 * PERFECT_ORE_MULTIPLIER));
    expect(hitRun.combo).toBe(1);
  });

  it('drena a fila de eventos corretamente sem duplicar entregas', () => {
    const state = createRun(7, 10);
    const initial = drainEvents(state);
    expect(initial.some((e) => e.type === 'run_started')).toBe(true);
    expect(initial.some((e) => e.type === 'obstacle_spawned')).toBe(true);
    expect(drainEvents(state)).toEqual([]);
  });

  it('reviveRun retoma uma run morta preservando profundidade e emitindo run_revived', () => {
    const state = createRun(55, 45);
    while (!state.finished) {
      stepRun(state);
    }
    expect(state.finishReason).toBe('death');
    const depthAtDeath = state.depth;
    drainEvents(state);

    const revived = reviveRun(state);
    expect(revived).toBe(true);
    expect(state.finished).toBe(false);
    expect(state.health).toBeGreaterThan(0);
    expect(state.depth).toBe(depthAtDeath);
    const events = drainEvents(state);
    expect(events.some((e) => e.type === 'run_revived')).toBe(true);
  });
});
