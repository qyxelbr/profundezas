// Constantes e fórmulas de balanceamento da simulação (SPEC-core.md)

export const SIM_STEP_MS = 16;
export const MAX_RUN_DURATION_MS = 120_000;
export const INITIAL_HEALTH = 3;
export const REVIVE_HEALTH = 2;
export const REVIVE_GRACE_MS = 750;
export const OBSTACLE_LEAD_TIME_MS = 1200;
export const STRIKE_LINE_Y_RATIO = 0.8;

// Janelas de golpe em milissegundos (|hitAtMs - elapsed|)
export const PERFECT_WINDOW_MS = 90;
export const VEIN_GOOD_WINDOW_MS = 190;
export const HAZARD_WINDOW_MS = 120;

// Recompensas e penalidades
export const PERFECT_ORE_MULTIPLIER = 3.0;
export const VEIN_BASE_ORE = 1;
export const HAZARD_PERFECT_BASE_ORE = 2;
export const HAZARD_GOOD_BASE_ORE = 1;
export const VEIN_MISS_DAMAGE = 1;
export const WHIFF_DAMAGE = 1;
export const HAZARD_MISS_DAMAGE = 2;

// Coeficientes da curva de dificuldade (tipados e exportados)
export const BALANCE = {
  // Ajustado de 3.2 para 3.5 para calibrar ritmo e sobrevivência em ~55% na faixa do PB
  speedBase: 3.5,
  speedPerMeter: 0.004,
  speedMax: 9.0,

  spacingBaseMs: 900,
  // Ajustado de 4 para 2.0 para estabilizar sobrevivência do bot 0.85 em ~55% na faixa do PB
  spacingDepthSlope: 2.0,
  spacingDepthCap: 120,
  spacingPbSlope: 0.15,
  spacingMinMs: 380,
  spacingMaxMs: 900,

  hazardBase: 0.18,
  // Ajustado de 0.0022 para 0.0016 para suavizar rampa inicial mantendo teto [0.18, 0.62]
  hazardDepthSlope: 0.0016,
  hazardPbSlope: 0.001,
  hazardMin: 0.18,
  hazardMax: 0.62,

  oreDepthStep: 25,
  oreComboBonus: 0.08,

  // Parâmetros do benchmark headless (1000 runs com bot de precisão 0.85)
  benchRuns: 1000,
  benchBotPrecision: 0.85,
  benchTargetPbMeters: 45,
  benchSurvivalMin: 0.5,
  benchSurvivalMax: 0.6,
} as const;

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** Velocidade de descida em m/s: min(9.0, 3.2 + 0.004 * d) */
export function computeSpeed(depth: number): number {
  const safeDepth = Math.max(0, depth);
  return Math.min(BALANCE.speedMax, BALANCE.speedBase + BALANCE.speedPerMeter * safeDepth);
}

/** Espaçamento entre obstáculos em ms: clamp(900 - 4*min(d,120) - 0.15*pb, 380, 900) */
export function computeSpacing(depth: number, pb: number): number {
  const safeDepth = Math.max(0, depth);
  const safePb = Math.max(0, pb);
  const raw =
    BALANCE.spacingBaseMs -
    BALANCE.spacingDepthSlope * Math.min(safeDepth, BALANCE.spacingDepthCap) -
    BALANCE.spacingPbSlope * safePb;
  return clamp(raw, BALANCE.spacingMinMs, BALANCE.spacingMaxMs);
}

/** Proporção de hazards: clamp(0.18 + 0.0022*d + 0.001*pb, 0.18, 0.62) */
export function computeHazardRatio(depth: number, pb: number): number {
  const safeDepth = Math.max(0, depth);
  const safePb = Math.max(0, pb);
  const raw =
    BALANCE.hazardBase +
    BALANCE.hazardDepthSlope * safeDepth +
    BALANCE.hazardPbSlope * safePb;
  return clamp(raw, BALANCE.hazardMin, BALANCE.hazardMax);
}

/** Valor base de minério: (1 + floor(d/25)) * (1 + 0.08*combo) */
export function computeOreValue(depth: number, combo: number): number {
  const safeDepth = Math.max(0, depth);
  const safeCombo = Math.max(0, combo);
  return (1 + Math.floor(safeDepth / BALANCE.oreDepthStep)) * (1 + BALANCE.oreComboBonus * safeCombo);
}
