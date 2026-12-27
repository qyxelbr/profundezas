import { describe, expect, it } from 'vitest';
import { createSimBridge } from '../../src/render/simBridge.ts';

describe('SimBridge (desacoplamento render -> sim via fila de eventos)', () => {
  it('emite apenas SimEvent[] no start, step e strike sem expor RunState', () => {
    const bridge = createSimBridge();
    const startEvents = bridge.start(42, 45);

    expect(startEvents.some((e) => e.type === 'run_started')).toBe(true);
    expect(startEvents.some((e) => e.type === 'obstacle_spawned')).toBe(true);

    const strikeEvents = bridge.strike();
    expect(strikeEvents.some((e) => e.type === 'strike_resolved')).toBe(true);

    const stepEvents = bridge.step();
    expect(Array.isArray(stepEvents)).toBe(true);
  });
});
