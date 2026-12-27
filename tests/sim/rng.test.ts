import { describe, expect, it } from 'vitest';
import { createMulberry32 } from '../../src/sim/rng.ts';

describe('createMulberry32', () => {
  it('produz a mesma sequência para a mesma semente', () => {
    const a = createMulberry32(42);
    const b = createMulberry32(42);

    for (let i = 0; i < 100; i++) {
      expect(a.next()).toBe(b.next());
    }
    expect(a.getState()).toBe(b.getState());
  });

  it('produz sequências diferentes para sementes diferentes', () => {
    const a = createMulberry32(1);
    const b = createMulberry32(2);

    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());
    expect(seqA).not.toEqual(seqB);
  });

  it('mantém next() em [0, 1) e nextInt() dentro dos limites inclusivos', () => {
    const rng = createMulberry32(1337);
    for (let i = 0; i < 500; i++) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);

      const intVal = rng.nextInt(3, 7);
      expect(intVal).toBeGreaterThanOrEqual(3);
      expect(intVal).toBeLessThanOrEqual(7);
      expect(Number.isInteger(intVal)).toBe(true);
    }
  });
});
