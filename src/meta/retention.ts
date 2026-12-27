// Retenção: energia sem parede antes da run 4, streak com freeze grátis, notificações e companheiro

import { ECONOMY } from './economy.ts';

export interface EnergyState {
  current: number;
  max: number;
  lastUpdatedAtMs: number;
}

export interface StreakState {
  days: number;
  lastRunDateIso: string | null;
  lastRunAtMs: number | null;
  freezesAvailable: number;
  usedFreezeToday: boolean;
}

export interface NotificationIntent {
  type: 'energy_full' | 'streak_risk';
  fireAtMs: number;
  title: string;
  body: string;
}

export function getMaxEnergy(isVip: boolean): number {
  return ECONOMY.maxEnergy + (isVip ? ECONOMY.vipBonusEnergy : 0);
}

/** Recalcula energia acumulada pelo tempo decorrido e retorna ms até a próxima recarga */
export function syncEnergy(
  energy: EnergyState,
  nowMs: number,
  isVip: boolean,
): { energy: EnergyState; msToNextUnit: number; fullAtMs: number | null } {
  const max = getMaxEnergy(isVip);
  if (energy.current >= max) {
    return {
      energy: { current: max, max, lastUpdatedAtMs: nowMs },
      msToNextUnit: 0,
      fullAtMs: null,
    };
  }

  const elapsed = Math.max(0, nowMs - energy.lastUpdatedAtMs);
  const gained = Math.floor(elapsed / ECONOMY.energyRechargeMs);
  const nextCurrent = Math.min(max, energy.current + gained);
  const remainder = elapsed % ECONOMY.energyRechargeMs;
  const updatedLast = nextCurrent >= max ? nowMs : nowMs - remainder;
  const msToNextUnit = nextCurrent >= max ? 0 : ECONOMY.energyRechargeMs - remainder;
  const missingUnits = max - nextCurrent;
  const fullAtMs =
    missingUnits > 0
      ? nowMs + msToNextUnit + (missingUnits - 1) * ECONOMY.energyRechargeMs
      : null;

  return {
    energy: { current: nextCurrent, max, lastUpdatedAtMs: updatedLast },
    msToNextUnit,
    fullAtMs,
  };
}

/** Consome 1 de energia apenas a partir da run 5 (nenhuma parede antes da run 4 — SPEC-psych #18) */
export function consumeEnergyForRun(
  energy: EnergyState,
  totalRunsCompleted: number,
  nowMs: number,
  isVip: boolean,
): { allowed: boolean; consumed: boolean; energy: EnergyState } {
  const synced = syncEnergy(energy, nowMs, isVip).energy;

  if (totalRunsCompleted < ECONOMY.freeRunsBeforeEnergyWall) {
    return { allowed: true, consumed: false, energy: synced };
  }

  if (synced.current <= 0) {
    return { allowed: false, consumed: false, energy: synced };
  }

  const wasFull = synced.current >= synced.max;
  return {
    allowed: true,
    consumed: true,
    energy: {
      current: synced.current - 1,
      max: synced.max,
      lastUpdatedAtMs: wasFull ? nowMs : synced.lastUpdatedAtMs,
    },
  };
}

export function getStreakStatus(
  streak: StreakState,
  nowMs: number,
): { isAtRisk: boolean; msUntilExpiry: number; expired: boolean } {
  if (!streak.lastRunAtMs || streak.days <= 0) {
    return { isAtRisk: false, msUntilExpiry: 0, expired: false };
  }

  const deadline = streak.lastRunAtMs + ECONOMY.streakWindowMs;
  const msUntilExpiry = Math.max(0, deadline - nowMs);
  const expired = nowMs > deadline;
  const isAtRisk = !expired && msUntilExpiry <= ECONOMY.streakRiskNoticeMs;

  return { isAtRisk, msUntilExpiry, expired };
}

/** Atualiza streak diária aplicando freeze gratuito automaticamente na primeira perda (SPEC-psych #17) */
export function recordRunForStreak(streak: StreakState, nowMs: number): StreakState {
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);

  if (!streak.lastRunAtMs || !streak.lastRunDateIso) {
    return {
      days: 1,
      lastRunDateIso: todayIso,
      lastRunAtMs: nowMs,
      freezesAvailable: streak.freezesAvailable,
      usedFreezeToday: false,
    };
  }

  if (streak.lastRunDateIso === todayIso) {
    return { ...streak, lastRunAtMs: nowMs };
  }

  const elapsed = nowMs - streak.lastRunAtMs;
  if (elapsed <= ECONOMY.streakWindowMs) {
    return {
      days: streak.days + 1,
      lastRunDateIso: todayIso,
      lastRunAtMs: nowMs,
      freezesAvailable: streak.freezesAvailable,
      usedFreezeToday: false,
    };
  }

  // Passou da janela: se tem freeze gratuito, salva a streak na primeira perda
  if (streak.freezesAvailable > 0) {
    return {
      days: streak.days + 1,
      lastRunDateIso: todayIso,
      lastRunAtMs: nowMs,
      freezesAvailable: streak.freezesAvailable - 1,
      usedFreezeToday: true,
    };
  }

  return {
    days: 1,
    lastRunDateIso: todayIso,
    lastRunAtMs: nowMs,
    freezesAvailable: 0,
    usedFreezeToday: false,
  };
}

/** Gera intenções de notificação local (energia cheia + risco de streak 3h antes — SPEC-psych #15, #16) */
export function computeScheduledNotifications(
  energy: EnergyState,
  streak: StreakState,
  nowMs: number,
  isVip: boolean,
): NotificationIntent[] {
  const intents: NotificationIntent[] = [];
  const { fullAtMs } = syncEnergy(energy, nowMs, isVip);

  if (fullAtMs !== null && fullAtMs > nowMs) {
    intents.push({
      type: 'energy_full',
      fireAtMs: fullAtMs,
      title: 'Energia cheia em PROFUNDEZAS!',
      body: 'Sua broca esfriou e está 100% carregada. Hora de quebrar o recorde.',
    });
  }

  if (streak.lastRunAtMs && streak.days > 0) {
    const riskTime = streak.lastRunAtMs + ECONOMY.streakWindowMs - ECONOMY.streakRiskNoticeMs;
    if (riskTime > nowMs) {
      intents.push({
        type: 'streak_risk',
        fireAtMs: riskTime,
        title: `Sua sequência de ${streak.days} dias expira em 3h!`,
        body:
          streak.freezesAvailable > 0
            ? 'Entre para uma descida rápida ou guarde seu escudo de freeze.'
            : 'Faça uma run de 40s agora para não perder seu bônus de streak.',
      });
    }
  }

  return intents;
}

// Companheiro com nome próprio e falas contextuais (Efeito Dotação — SPEC-psych #11)
export const COMPANION_NAME = 'Faísca';
export const COMPANION_TITLE = 'Canário de Mina';

export type CompanionContext =
  | 'welcome'
  | 'near_miss'
  | 'new_pb'
  | 'jackpot'
  | 'streak_risk'
  | 'energy_low';

export function getCompanionLine(context: CompanionContext, depthMeters = 0, pbMeters = 0): string {
  switch (context) {
    case 'near_miss': {
      const gap = Math.max(0.5, pbMeters - depthMeters).toFixed(1);
      return `${COMPANION_NAME}: "Piu! Só faltaram ${gap}m pro recorde! Mais uma que a gente passa!"`;
    }
    case 'new_pb':
      return `${COMPANION_NAME}: "NOVO RECORDE de ${depthMeters.toFixed(1)}m! O estrato tá tremendo!"`;
    case 'jackpot':
      return `${COMPANION_NAME}: "JACKPOT! Minério brilhando até na minha gaiola!"`;
    case 'streak_risk':
      return `${COMPANION_NAME}: "Ei! Nossa sequência tá quase apagando — bora descer rapidinho!"`;
    case 'energy_low':
      return `${COMPANION_NAME}: "Broca esquentou! Recarrega ou pega energia extra pra continuar."`;
    case 'welcome':
    default:
      return `${COMPANION_NAME}: "Lanterna acesa! Faltam poucos artefatos pro conjunto completo."`;
  }
}
