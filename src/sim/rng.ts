// PRNG determinístico Mulberry32 (nunca usar Math.random em src/sim/)

export interface SeededRng {
  /** Retorna float determinístico em [0, 1) */
  next(): number;
  /** Retorna inteiro determinístico em [min, max] inclusivo */
  nextInt(min: number, max: number): number;
  /** Retorna o estado interno atual para depuração ou snapshot */
  getState(): number;
}

export function createMulberry32(seed: number): SeededRng {
  let state = seed >>> 0;

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function nextInt(min: number, max: number): number {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    return lo + Math.floor(next() * (hi - lo + 1));
  }

  function getState(): number {
    return state;
  }

  return { next, nextInt, getState };
}
