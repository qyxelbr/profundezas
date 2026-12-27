import { describe, expect, it } from 'vitest';
import { OBSTACLE_LEAD_TIME_MS, STRIKE_LINE_Y_RATIO } from '../../src/sim/balance.ts';
import {
  REPLAY_WINDOW_MS,
  ReplayBuffer,
  computeObstacleY,
  deltaMsToErrorPx,
} from '../../src/render/replay.ts';

describe('replay do erro (src/render/replay.ts)', () => {
  it('posiciona o obstáculo em y=0 no spawn e em y=0.8*altura no instante de impacto', () => {
    const height = 800;
    const hitAtMs = 2000;
    expect(computeObstacleY(hitAtMs - OBSTACLE_LEAD_TIME_MS, hitAtMs, height)).toBeCloseTo(0, 6);
    expect(computeObstacleY(hitAtMs, hitAtMs, height)).toBeCloseTo(
      height * STRIKE_LINE_Y_RATIO,
      6,
    );
  });

  it('converte delta temporal em distância em pixels proporcional à linha de golpe', () => {
    const height = 800;
    // 1200ms percorre 640px -> 150ms = 80px
    expect(deltaMsToErrorPx(150, height)).toBe(80);
    expect(deltaMsToErrorPx(-150, height)).toBe(-80);
    expect(deltaMsToErrorPx(0, height)).toBe(0);
  });

  it('mantém exatamente a janela circular de 1,2s de frames e armazena o marcador fatal', () => {
    const buffer = new ReplayBuffer();
    for (let ms = 0; ms <= 3200; ms += 16) {
      buffer.record({
        elapsedMs: ms,
        depth: ms * 0.003,
        obstacles: [],
        flashColor: null,
      });
    }

    const frames = buffer.getFrames();
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[frames.length - 1]!.elapsedMs).toBe(3200);
    expect(frames[0]!.elapsedMs).toBeGreaterThanOrEqual(3200 - REPLAY_WINDOW_MS);

    buffer.setFatalMarker({
      errorPx: 14,
      deltaMs: 26,
      obstacleType: 'hazard',
      strikeLineY: 640,
      obstacleY: 654,
    });
    expect(buffer.getFatalMarker()?.errorPx).toBe(14);
  });
});
