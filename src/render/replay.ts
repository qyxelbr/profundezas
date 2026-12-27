// Buffer circular de 1,2s para replay do momento da morte e cálculo do erro em pixels (SPEC-psych #1)

import { OBSTACLE_LEAD_TIME_MS, STRIKE_LINE_Y_RATIO } from '../sim/balance.ts';
import type { ObstacleType } from '../sim/events.ts';

export const REPLAY_WINDOW_MS = 1200;

export interface ReplayObstacleSnapshot {
  id: number;
  type: ObstacleType;
  y: number;
  resolved: boolean;
}

export interface ReplayFrame {
  elapsedMs: number;
  depth: number;
  obstacles: ReplayObstacleSnapshot[];
  flashColor: number | null;
}

export interface FatalErrorMarker {
  errorPx: number;
  deltaMs: number | null;
  obstacleType: ObstacleType | null;
  strikeLineY: number;
  obstacleY: number;
}

/** Calcula a posição Y de um obstáculo baseado no tempo restante até a linha de golpe */
export function computeObstacleY(
  elapsedMs: number,
  hitAtMs: number,
  viewportHeight: number,
): number {
  const strikeLineY = viewportHeight * STRIKE_LINE_Y_RATIO;
  const progress = 1 - (hitAtMs - elapsedMs) / OBSTACLE_LEAD_TIME_MS;
  return progress * strikeLineY;
}

/** Converte erro temporal (ms) em distância vertical (px) na tela atual */
export function deltaMsToErrorPx(deltaMs: number, viewportHeight: number): number {
  const strikeLineY = viewportHeight * STRIKE_LINE_Y_RATIO;
  return Math.round((deltaMs / OBSTACLE_LEAD_TIME_MS) * strikeLineY);
}

export class ReplayBuffer {
  private frames: ReplayFrame[] = [];
  private fatalMarker: FatalErrorMarker | null = null;

  clear(): void {
    this.frames = [];
    this.fatalMarker = null;
  }

  record(frame: ReplayFrame): void {
    this.frames.push(frame);
    const cutoff = frame.elapsedMs - REPLAY_WINDOW_MS;
    while (this.frames.length > 0 && this.frames[0]!.elapsedMs < cutoff) {
      this.frames.shift();
    }
  }

  setFatalMarker(marker: FatalErrorMarker): void {
    this.fatalMarker = marker;
  }

  getFrames(): readonly ReplayFrame[] {
    return this.frames;
  }

  getFatalMarker(): FatalErrorMarker | null {
    return this.fatalMarker;
  }
}
