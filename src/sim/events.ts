// Eventos emitidos pela simulação para consumo desacoplado do render

export type ObstacleType = 'vein' | 'hazard';
export type StrikeQuality = 'perfect' | 'good' | 'miss';
export type RunFinishReason = 'death' | 'timeout';

export type SimEvent =
  | {
      type: 'run_started';
      elapsed: number;
      seed: number;
      pb: number;
      health: number;
    }
  | {
      type: 'obstacle_spawned';
      elapsed: number;
      obstacleId: number;
      obstacleType: ObstacleType;
      hitAtMs: number;
      depth: number;
    }
  | {
      type: 'strike_resolved';
      elapsed: number;
      obstacleId: number | null;
      obstacleType: ObstacleType | null;
      quality: StrikeQuality;
      deltaMs: number | null;
      oreGained: number;
      damageTaken: number;
      combo: number;
      health: number;
      depth: number;
    }
  | {
      type: 'obstacle_missed';
      elapsed: number;
      obstacleId: number;
      obstacleType: ObstacleType;
      damageTaken: number;
      health: number;
      depth: number;
    }
  | {
      type: 'run_finished';
      elapsed: number;
      reason: RunFinishReason;
      depth: number;
      ore: number;
      maxCombo: number;
      health: number;
    }
  | {
      type: 'run_revived';
      elapsed: number;
      health: number;
      depth: number;
    };
