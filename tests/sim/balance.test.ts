import { describe, expect, it } from 'vitest';
import {
  BALANCE,
  clamp,
  computeHazardRatio,
  computeOreValue,
  computeSpacing,
  computeSpeed,
} from '../../src/sim/balance.ts';

describe('fórmulas de balanceamento', () => {
  it('clamp restringe valores aos limites', () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(15, 0, 10)).toBe(10);
  });

  it('computeSpeed respeita a fórmula e o teto de 9.0 m/s', () => {
    expect(computeSpeed(0)).toBeCloseTo(BALANCE.speedBase, 6);
    expect(computeSpeed(100)).toBeCloseTo(BALANCE.speedBase + 100 * BALANCE.speedPerMeter, 6);
    expect(computeSpeed(10_000)).toBe(BALANCE.speedMax);
    expect(computeSpeed(-20)).toBeCloseTo(BALANCE.speedBase, 6);
  });

  it('computeSpacing nunca sai de [380, 900]', () => {
    for (const depth of [-10, 0, 50, 120, 500, 2000]) {
      for (const pb of [-5, 0, 100, 500, 5000]) {
        const spacing = computeSpacing(depth, pb);
        expect(spacing).toBeGreaterThanOrEqual(BALANCE.spacingMinMs);
        expect(spacing).toBeLessThanOrEqual(BALANCE.spacingMaxMs);
      }
    }
  });

  it('computeHazardRatio nunca sai de [0.18, 0.62]', () => {
    for (const depth of [-50, 0, 10, 100, 300, 5000]) {
      for (const pb of [-10, 0, 50, 200, 1000]) {
        const ratio = computeHazardRatio(depth, pb);
        expect(ratio).toBeGreaterThanOrEqual(0.18);
        expect(ratio).toBeLessThanOrEqual(0.62);
      }
    }
  });

  it('computeOreValue cresce com profundidade e combo', () => {
    expect(computeOreValue(0, 0)).toBeCloseTo(1, 6);
    expect(computeOreValue(25, 0)).toBeCloseTo(2, 6);
    expect(computeOreValue(50, 10)).toBeCloseTo(3 * 1.8, 6);
  });
});
