// Benchmark headless da simulação: roda 1000 runs com bot de precisão configurável

import { BALANCE, SIM_STEP_MS } from './balance.ts';
import { createMulberry32 } from './rng.ts';
import { createRun, drainEvents, stepRun, strike } from './run.ts';

export interface BenchOptions {
  runs?: number;
  precision?: number;
  pb?: number;
  baseSeed?: number;
}

export interface BenchSummary {
  runs: number;
  precision: number;
  pb: number;
  survivedPbCount: number;
  survivalRate: number;
  avgDepth: number;
  medianDepth: number;
  p90Depth: number;
  avgOre: number;
  avgElapsedMs: number;
  deathCount: number;
  timeoutCount: number;
}

/** Simula uma run completa controlada por um bot determinístico de precisão dada */
export function runBotSingle(seed: number, pb: number, precision: number): {
  depth: number;
  ore: number;
  elapsed: number;
  survivedPb: boolean;
  finishReason: 'death' | 'timeout' | null;
} {
  const state = createRun(seed, pb);
  const botRng = createMulberry32((seed ^ 0x9e3779b9) >>> 0);
  const decidedObstacles = new Map<number, boolean>();
  let survivedPb = false;

  while (!state.finished) {
    // Avalia se algum obstáculo chegou à linha de golpe neste tick
    for (const obstacle of state.obstacles) {
      if (obstacle.resolved) continue;
      if (Math.abs(state.elapsed - obstacle.hitAtMs) <= SIM_STEP_MS / 2) {
        let shouldHit = decidedObstacles.get(obstacle.id);
        if (shouldHit === undefined) {
          shouldHit = botRng.next() < precision;
          decidedObstacles.set(obstacle.id, shouldHit);
        }
        if (shouldHit) {
          strike(state);
        }
      }
    }

    if (!state.finished && state.depth >= pb && state.health > 0) {
      survivedPb = true;
    }

    stepRun(state);
    drainEvents(state);
  }

  return {
    depth: state.depth,
    ore: state.ore,
    elapsed: state.elapsed,
    survivedPb,
    finishReason: state.finishReason,
  };
}

/** Roda N runs headless e agrega métricas de sobrevivência e profundidade */
export function runBotBenchmark(options: BenchOptions = {}): BenchSummary {
  const runs = options.runs ?? BALANCE.benchRuns;
  const precision = options.precision ?? BALANCE.benchBotPrecision;
  const pb = options.pb ?? BALANCE.benchTargetPbMeters;
  const baseSeed = options.baseSeed ?? 1;

  const depths: number[] = [];
  let survivedPbCount = 0;
  let totalDepth = 0;
  let totalOre = 0;
  let totalElapsed = 0;
  let deathCount = 0;
  let timeoutCount = 0;

  for (let i = 0; i < runs; i++) {
    const result = runBotSingle(baseSeed + i, pb, precision);
    depths.push(result.depth);
    totalDepth += result.depth;
    totalOre += result.ore;
    totalElapsed += result.elapsed;
    if (result.survivedPb) survivedPbCount += 1;
    if (result.finishReason === 'death') deathCount += 1;
    if (result.finishReason === 'timeout') timeoutCount += 1;
  }

  depths.sort((a, b) => a - b);
  const medianDepth = depths[Math.floor(depths.length * 0.5)] ?? 0;
  const p90Depth = depths[Math.floor(depths.length * 0.9)] ?? 0;

  return {
    runs,
    precision,
    pb,
    survivedPbCount,
    survivalRate: runs > 0 ? survivedPbCount / runs : 0,
    avgDepth: runs > 0 ? totalDepth / runs : 0,
    medianDepth,
    p90Depth,
    avgOre: runs > 0 ? totalOre / runs : 0,
    avgElapsedMs: runs > 0 ? totalElapsed / runs : 0,
    deathCount,
    timeoutCount,
  };
}

// Execução direta via `pnpm sim:bench`
const cliArgv = (globalThis as { process?: { argv?: string[] } }).process?.argv;
const isDirectCli =
  cliArgv !== undefined &&
  cliArgv[1] !== undefined &&
  cliArgv[1].replace(/\\/g, '/').endsWith('src/sim/bench.ts');

if (isDirectCli) {
  const summary = runBotBenchmark();
  const pct = (summary.survivalRate * 100).toFixed(2);
  const inRange =
    summary.survivalRate >= BALANCE.benchSurvivalMin &&
    summary.survivalRate <= BALANCE.benchSurvivalMax;

  console.log('=== PROFUNDEZAS — SIM BENCHMARK ===');
  console.log(`Runs:            ${summary.runs}`);
  console.log(`Bot precisão:    ${(summary.precision * 100).toFixed(0)}%`);
  console.log(`Faixa PB alvo:   ${summary.pb} m`);
  console.log(`Sobrevivência:   ${summary.survivedPbCount}/${summary.runs} (${pct}%) [${inRange ? 'OK: 50%-60%' : 'FORA DA FAIXA'}]`);
  console.log(`Prof. média:     ${summary.avgDepth.toFixed(2)} m`);
  console.log(`Prof. mediana:   ${summary.medianDepth.toFixed(2)} m`);
  console.log(`Prof. P90:       ${summary.p90Depth.toFixed(2)} m`);
  console.log(`Minério médio:   ${summary.avgOre.toFixed(1)}`);
  console.log(`Duração média:   ${(summary.avgElapsedMs / 1000).toFixed(2)} s`);
  console.log(`Mortes/Timeout:  ${summary.deathCount} / ${summary.timeoutCount}`);
}
