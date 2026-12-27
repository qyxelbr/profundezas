import { describe, expect, it } from 'vitest';
import { BALANCE } from '../../src/sim/balance.ts';
import { runBotBenchmark } from '../../src/sim/bench.ts';

describe('benchmark de sobrevivência (bot 0.85)', () => {
  it('estabiliza sobrevivência média entre 50% e 60% na faixa do PB em 1000 runs', () => {
    const summary = runBotBenchmark({
      runs: BALANCE.benchRuns,
      precision: BALANCE.benchBotPrecision,
      pb: BALANCE.benchTargetPbMeters,
    });

    expect(summary.runs).toBe(1000);
    expect(summary.survivalRate).toBeGreaterThanOrEqual(BALANCE.benchSurvivalMin);
    expect(summary.survivalRate).toBeLessThanOrEqual(BALANCE.benchSurvivalMax);
  });
});
