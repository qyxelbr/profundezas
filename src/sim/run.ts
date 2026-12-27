// Motor determinístico da run — zero DOM, zero Phaser, passo fixo de 16ms

import {
  HAZARD_GOOD_BASE_ORE,
  HAZARD_MISS_DAMAGE,
  HAZARD_PERFECT_BASE_ORE,
  HAZARD_WINDOW_MS,
  INITIAL_HEALTH,
  MAX_RUN_DURATION_MS,
  OBSTACLE_LEAD_TIME_MS,
  PERFECT_ORE_MULTIPLIER,
  PERFECT_WINDOW_MS,
  REVIVE_GRACE_MS,
  REVIVE_HEALTH,
  SIM_STEP_MS,
  VEIN_BASE_ORE,
  VEIN_GOOD_WINDOW_MS,
  VEIN_MISS_DAMAGE,
  WHIFF_DAMAGE,
  computeHazardRatio,
  computeOreValue,
  computeSpacing,
  computeSpeed,
} from './balance.ts';
import type { ObstacleType, RunFinishReason, SimEvent, StrikeQuality } from './events.ts';
import { createMulberry32, type SeededRng } from './rng.ts';

export interface Obstacle {
  id: number;
  type: ObstacleType;
  spawnAtMs: number;
  hitAtMs: number;
  resolved: boolean;
}

export interface RunState {
  depth: number;
  speed: number;
  health: number;
  ore: number;
  combo: number;
  maxCombo: number;
  elapsed: number;
  seed: number;
  pb: number;
  finished: boolean;
  finishReason: RunFinishReason | null;
  obstacles: Obstacle[];
  nextSpawnAtMs: number;
  nextObstacleId: number;
  events: SimEvent[];
  rng: SeededRng;
}

export interface StrikeResult {
  quality: StrikeQuality;
  obstacleId: number | null;
  obstacleType: ObstacleType | null;
  deltaMs: number | null;
  oreGained: number;
  damageTaken: number;
}

export function createRun(seed: number, pb = 0): RunState {
  const safePb = Math.max(0, pb);
  const rng = createMulberry32(seed);
  const initialSpeed = computeSpeed(0);

  const state: RunState = {
    depth: 0,
    speed: initialSpeed,
    health: INITIAL_HEALTH,
    ore: 0,
    combo: 0,
    maxCombo: 0,
    elapsed: 0,
    seed,
    pb: safePb,
    finished: false,
    finishReason: null,
    obstacles: [],
    nextSpawnAtMs: 0,
    nextObstacleId: 1,
    events: [],
    rng,
  };

  state.events.push({
    type: 'run_started',
    elapsed: 0,
    seed,
    pb: safePb,
    health: INITIAL_HEALTH,
  });

  // Gera o primeiro obstáculo já no início para manter ritmo constante
  spawnObstacleIfDue(state);

  return state;
}

/** Retira e retorna todos os eventos pendentes da fila para consumo do render */
export function drainEvents(state: RunState): SimEvent[] {
  if (state.events.length === 0) return [];
  const drained = state.events;
  state.events = [];
  return drained;
}

/** Revive uma run encerrada por morte preservando profundidade, minério e determinismo */
export function reviveRun(state: RunState): boolean {
  if (!state.finished || state.finishReason !== 'death') return false;

  state.finished = false;
  state.finishReason = null;
  state.health = REVIVE_HEALTH;
  state.combo = 0;

  // Limpa obstáculos imediatamente em cima da linha para dar janela justa ao retomar
  for (const obstacle of state.obstacles) {
    if (!obstacle.resolved && obstacle.hitAtMs <= state.elapsed + REVIVE_GRACE_MS) {
      obstacle.resolved = true;
    }
  }

  state.nextSpawnAtMs = Math.max(state.nextSpawnAtMs, state.elapsed + REVIVE_GRACE_MS);
  state.events.push({
    type: 'run_revived',
    elapsed: state.elapsed,
    health: state.health,
    depth: state.depth,
  });
  return true;
}

function finishRun(state: RunState, reason: RunFinishReason): void {
  if (state.finished) return;
  state.finished = true;
  state.finishReason = reason;
  state.events.push({
    type: 'run_finished',
    elapsed: state.elapsed,
    reason,
    depth: state.depth,
    ore: state.ore,
    maxCombo: state.maxCombo,
    health: state.health,
  });
}

function applyDamage(state: RunState, amount: number): void {
  if (amount <= 0) return;
  state.health = Math.max(0, state.health - amount);
  state.combo = 0;
  if (state.health <= 0) {
    finishRun(state, 'death');
  }
}

function spawnObstacleIfDue(state: RunState): void {
  while (!state.finished && state.elapsed >= state.nextSpawnAtMs) {
    const hitAtMs = state.elapsed + OBSTACLE_LEAD_TIME_MS;
    if (hitAtMs > MAX_RUN_DURATION_MS) {
      state.nextSpawnAtMs = Number.POSITIVE_INFINITY;
      break;
    }

    const hazardRatio = computeHazardRatio(state.depth, state.pb);
    const obstacleType: ObstacleType = state.rng.next() < hazardRatio ? 'hazard' : 'vein';

    const obstacle: Obstacle = {
      id: state.nextObstacleId++,
      type: obstacleType,
      spawnAtMs: state.elapsed,
      hitAtMs,
      resolved: false,
    };

    state.obstacles.push(obstacle);
    state.events.push({
      type: 'obstacle_spawned',
      elapsed: state.elapsed,
      obstacleId: obstacle.id,
      obstacleType: obstacle.type,
      hitAtMs: obstacle.hitAtMs,
      depth: state.depth,
    });

    const spacingMs = computeSpacing(state.depth, state.pb);
    state.nextSpawnAtMs = state.elapsed + spacingMs;
  }
}

function getObstacleWindowMs(type: ObstacleType): number {
  return type === 'hazard' ? HAZARD_WINDOW_MS : VEIN_GOOD_WINDOW_MS;
}

/** Avança a simulação em um passo fixo de 16ms */
export function stepRun(state: RunState): RunState {
  if (state.finished) return state;

  state.elapsed = Math.min(MAX_RUN_DURATION_MS, state.elapsed + SIM_STEP_MS);
  state.speed = computeSpeed(state.depth);
  state.depth += state.speed * (SIM_STEP_MS / 1000);

  // Verifica obstáculos que passaram da janela sem golpe
  for (const obstacle of state.obstacles) {
    if (obstacle.resolved) continue;
    const windowMs = getObstacleWindowMs(obstacle.type);
    if (state.elapsed - obstacle.hitAtMs > windowMs) {
      obstacle.resolved = true;
      const damage = obstacle.type === 'hazard' ? HAZARD_MISS_DAMAGE : VEIN_MISS_DAMAGE;
      applyDamage(state, damage);
      state.events.push({
        type: 'obstacle_missed',
        elapsed: state.elapsed,
        obstacleId: obstacle.id,
        obstacleType: obstacle.type,
        damageTaken: damage,
        health: state.health,
        depth: state.depth,
      });
      if (state.finished) break;
    }
  }

  // Remove obstáculos antigos já resolvidos para manter a lista enxuta
  if (state.obstacles.length > 32) {
    state.obstacles = state.obstacles.filter((o) => !o.resolved);
  }

  if (!state.finished) {
    if (state.elapsed >= MAX_RUN_DURATION_MS) {
      finishRun(state, 'timeout');
    } else {
      spawnObstacleIfDue(state);
    }
  }

  return state;
}

/** Executa o único comando de entrada da run: golpe na linha de impacto */
export function strike(state: RunState): StrikeResult {
  if (state.finished) {
    return {
      quality: 'miss',
      obstacleId: null,
      obstacleType: null,
      deltaMs: null,
      oreGained: 0,
      damageTaken: 0,
    };
  }

  // Localiza o obstáculo não resolvido mais próximo da linha de golpe
  let nearest: Obstacle | null = null;
  let nearestAbsDelta = Number.POSITIVE_INFINITY;
  let nearestDelta = 0;

  for (const obstacle of state.obstacles) {
    if (obstacle.resolved) continue;
    const delta = state.elapsed - obstacle.hitAtMs;
    const absDelta = Math.abs(delta);
    if (absDelta < nearestAbsDelta) {
      nearestAbsDelta = absDelta;
      nearestDelta = delta;
      nearest = obstacle;
    }
  }

  // Nenhum obstáculo ou golpe completamente fora da janela máxima
  if (!nearest || nearestAbsDelta > VEIN_GOOD_WINDOW_MS) {
    applyDamage(state, WHIFF_DAMAGE);
    state.events.push({
      type: 'strike_resolved',
      elapsed: state.elapsed,
      obstacleId: null,
      obstacleType: null,
      quality: 'miss',
      deltaMs: nearest ? nearestDelta : null,
      oreGained: 0,
      damageTaken: WHIFF_DAMAGE,
      combo: state.combo,
      health: state.health,
      depth: state.depth,
    });
    return {
      quality: 'miss',
      obstacleId: null,
      obstacleType: null,
      deltaMs: nearest ? nearestDelta : null,
      oreGained: 0,
      damageTaken: WHIFF_DAMAGE,
    };
  }

  // Avaliação do obstáculo dentro do alcance de golpe
  const maxWindow = getObstacleWindowMs(nearest.type);
  nearest.resolved = true;

  if (nearestAbsDelta > maxWindow) {
    // Caso típico: hazard golpeado entre 120ms e 190ms (fora da janela reduzida)
    const damage = nearest.type === 'hazard' ? HAZARD_MISS_DAMAGE : VEIN_MISS_DAMAGE;
    applyDamage(state, damage);
    state.events.push({
      type: 'strike_resolved',
      elapsed: state.elapsed,
      obstacleId: nearest.id,
      obstacleType: nearest.type,
      quality: 'miss',
      deltaMs: nearestDelta,
      oreGained: 0,
      damageTaken: damage,
      combo: state.combo,
      health: state.health,
      depth: state.depth,
    });
    return {
      quality: 'miss',
      obstacleId: nearest.id,
      obstacleType: nearest.type,
      deltaMs: nearestDelta,
      oreGained: 0,
      damageTaken: damage,
    };
  }

  const isPerfect = nearestAbsDelta <= PERFECT_WINDOW_MS;
  const quality: StrikeQuality = isPerfect ? 'perfect' : 'good';

  const baseOre =
    nearest.type === 'hazard'
      ? isPerfect
        ? HAZARD_PERFECT_BASE_ORE
        : HAZARD_GOOD_BASE_ORE
      : VEIN_BASE_ORE;

  const multiplier = isPerfect ? PERFECT_ORE_MULTIPLIER : 1;
  const oreGained = Math.round(computeOreValue(state.depth, state.combo) * baseOre * multiplier);

  state.ore += oreGained;
  state.combo += 1;
  if (state.combo > state.maxCombo) {
    state.maxCombo = state.combo;
  }

  state.events.push({
    type: 'strike_resolved',
    elapsed: state.elapsed,
    obstacleId: nearest.id,
    obstacleType: nearest.type,
    quality,
    deltaMs: nearestDelta,
    oreGained,
    damageTaken: 0,
    combo: state.combo,
    health: state.health,
    depth: state.depth,
  });

  return {
    quality,
    obstacleId: nearest.id,
    obstacleType: nearest.type,
    deltaMs: nearestDelta,
    oreGained,
    damageTaken: 0,
  };
}
