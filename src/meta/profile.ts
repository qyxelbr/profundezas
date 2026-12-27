// Perfil completo do jogador e ações de meta-progressão puras e testáveis

import {
  ECONOMY,
  computeVariableReward,
  createInitialUpgrades,
  getUpgradeCost,
  isNearMissPersonalBest,
  type UpgradeId,
  type UpgradeLevels,
  type VariableRewardResult,
} from './economy.ts';
import {
  computeArtifactBonuses,
  createInitialGachaState,
  pullArtifact,
  type GachaPullResult,
  type GachaState,
} from './gacha.ts';
import { getDailyRunSeed } from './leagues.ts';
import { getOfferById, shouldShowStarterOffer } from './offers.ts';
import {
  consumeEnergyForRun,
  getMaxEnergy,
  recordRunForStreak,
  syncEnergy,
  type EnergyState,
  type StreakState,
} from './retention.ts';
import { applyTelemetryEvent, createEmptyMetrics, type FunnelMetrics, type TelemetryEvent } from './telemetry.ts';

export const PROFILE_SCHEMA_VERSION = 1;

export interface PlayerProfile {
  schemaVersion: number;
  ore: number;
  gems: number;
  personalBestMeters: number;
  totalRuns: number;
  nextRunSeed: number;
  upgrades: UpgradeLevels;
  energy: EnergyState;
  streak: StreakState;
  gacha: GachaState;
  seasonPassTier: number;
  seasonPassXp: number;
  hasSeasonPass: boolean;
  isVip: boolean;
  lastVipClaimDateIso: string | null;
  starterOfferPurchased: boolean;
  starterOfferTriggeredAtMs: number | null;
  leagueTierIndex: number;
  dailyBestDateKey: string | null;
  dailyBestMeters: number;
  metrics: FunnelMetrics;
}

export function createInitialProfile(nowMs = Date.now()): PlayerProfile {
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    ore: ECONOMY.initialOre,
    gems: ECONOMY.initialGems,
    personalBestMeters: 45,
    totalRuns: 0,
    nextRunSeed: 101,
    upgrades: createInitialUpgrades(),
    energy: {
      current: ECONOMY.maxEnergy,
      max: ECONOMY.maxEnergy,
      lastUpdatedAtMs: nowMs,
    },
    streak: {
      days: 1,
      lastRunDateIso: null,
      lastRunAtMs: null,
      freezesAvailable: ECONOMY.initialFreeFreezes,
      usedFreezeToday: false,
    },
    gacha: createInitialGachaState(),
    // Passe inicia já com 2 tiers liberados (Progresso Dotado — SPEC-psych #10)
    seasonPassTier: ECONOMY.seasonPassInitialTier,
    seasonPassXp: 0,
    hasSeasonPass: false,
    isVip: false,
    lastVipClaimDateIso: null,
    starterOfferPurchased: false,
    starterOfferTriggeredAtMs: null,
    leagueTierIndex: 0,
    dailyBestDateKey: null,
    dailyBestMeters: 0,
    metrics: createEmptyMetrics(),
  };
}

export function trackMetric(profile: PlayerProfile, event: TelemetryEvent): PlayerProfile {
  return {
    ...profile,
    metrics: applyTelemetryEvent(profile.metrics, event),
  };
}

export function tryStartRun(
  profile: PlayerProfile,
  nowMs: number,
  isDailyRun: boolean,
): { allowed: boolean; seed: number; profile: PlayerProfile } {
  const energyRes = consumeEnergyForRun(profile.energy, profile.totalRuns, nowMs, profile.isVip);
  if (!energyRes.allowed) {
    return { allowed: false, seed: profile.nextRunSeed, profile: { ...profile, energy: energyRes.energy } };
  }

  const daily = getDailyRunSeed(nowMs);
  const seed = isDailyRun ? daily.seed : profile.nextRunSeed;

  let next: PlayerProfile = {
    ...profile,
    energy: energyRes.energy,
    nextRunSeed: isDailyRun ? profile.nextRunSeed : profile.nextRunSeed + 1,
  };
  next = trackMetric(next, { type: 'run_started', timestampMs: nowMs, payload: { isDailyRun } });

  return { allowed: true, seed, profile: next };
}

export interface RunSettlement {
  reward: VariableRewardResult;
  wasNearMiss: boolean;
  isNewPb: boolean;
  showStarterOffer: boolean;
  profile: PlayerProfile;
}

export function settleCompletedRun(
  profile: PlayerProfile,
  params: {
    depthMeters: number;
    rawOre: number;
    seed: number;
    isDailyRun: boolean;
    nowMs: number;
  },
): RunSettlement {
  const wasNearMiss = isNearMissPersonalBest(params.depthMeters, profile.personalBestMeters);
  const isNewPb = params.depthMeters > profile.personalBestMeters;
  const artifactBonuses = computeArtifactBonuses(profile.gacha.ownedIds);
  const reward = computeVariableReward(
    params.rawOre,
    params.depthMeters,
    profile.upgrades,
    (params.seed ^ 0x45d9f3b) >>> 0,
    profile.gacha.ownedIds.length,
    artifactBonuses.oreBonus,
    artifactBonuses.jackpotBonus,
  );

  const nextTotalRuns = profile.totalRuns + 1;
  const nextStreak = recordRunForStreak(profile.streak, params.nowMs);

  // Avança XP do passe de temporada
  const xpGained = Math.max(15, Math.round(params.depthMeters * 0.8));
  const totalXp = profile.seasonPassXp + xpGained;
  const tiersGained = Math.floor(totalXp / ECONOMY.seasonPassXpPerTier);
  const nextTier = Math.min(ECONOMY.seasonPassTotalTiers, profile.seasonPassTier + tiersGained);
  const remainingXp = totalXp % ECONOMY.seasonPassXpPerTier;

  const daily = getDailyRunSeed(params.nowMs);
  const dailyBestDateKey = params.isDailyRun ? daily.dateKey : profile.dailyBestDateKey;
  const dailyBestMeters = params.isDailyRun
    ? profile.dailyBestDateKey === daily.dateKey
      ? Math.max(profile.dailyBestMeters, params.depthMeters)
      : params.depthMeters
    : profile.dailyBestMeters;

  const showStarterOffer = shouldShowStarterOffer({
    totalRuns: nextTotalRuns,
    wasNearMiss,
    alreadyPurchased: profile.starterOfferPurchased,
    firstTriggeredAtMs: profile.starterOfferTriggeredAtMs,
    nowMs: params.nowMs,
  });

  const starterOfferTriggeredAtMs =
    showStarterOffer && profile.starterOfferTriggeredAtMs === null
      ? params.nowMs
      : profile.starterOfferTriggeredAtMs;

  let next: PlayerProfile = {
    ...profile,
    ore: profile.ore + reward.totalOre,
    gems: profile.gems + reward.gemsBonus,
    personalBestMeters: isNewPb
      ? Math.round(params.depthMeters * 10) / 10
      : profile.personalBestMeters,
    totalRuns: nextTotalRuns,
    streak: nextStreak,
    seasonPassTier: nextTier,
    seasonPassXp: remainingXp,
    starterOfferTriggeredAtMs,
    dailyBestDateKey,
    dailyBestMeters,
  };

  next = trackMetric(next, {
    type: 'run_finished',
    timestampMs: params.nowMs,
    payload: { depth: Math.round(params.depthMeters), ore: reward.totalOre, isJackpot: reward.isJackpot },
  });
  if (wasNearMiss) {
    next = trackMetric(next, { type: 'near_miss', timestampMs: params.nowMs });
  }
  if (showStarterOffer) {
    next = trackMetric(next, {
      type: 'offer_shown',
      timestampMs: params.nowMs,
      payload: { offerId: 'starter_pack_72h' },
    });
  }

  return { reward, wasNearMiss, isNewPb, showStarterOffer, profile: next };
}

export function buyUpgrade(
  profile: PlayerProfile,
  id: UpgradeId,
  nowMs: number,
): { success: boolean; profile: PlayerProfile } {
  const cost = getUpgradeCost(id, profile.upgrades[id]);
  if (profile.ore < cost) {
    return { success: false, profile };
  }

  let next: PlayerProfile = {
    ...profile,
    ore: profile.ore - cost,
    upgrades: {
      ...profile.upgrades,
      [id]: profile.upgrades[id] + 1,
    },
  };
  next = trackMetric(next, { type: 'upgrade_bought', timestampMs: nowMs, payload: { id, cost } });
  return { success: true, profile: next };
}

export function buyGachaPull(
  profile: PlayerProfile,
  nowMs: number,
): { success: boolean; result: GachaPullResult | null; profile: PlayerProfile } {
  if (profile.gems < ECONOMY.gachaSingleCostGems) {
    return { success: false, result: null, profile };
  }

  const seed = ((profile.gacha.totalPulls + 1) * 7919 + profile.nextRunSeed * 31) >>> 0;
  const result = pullArtifact(profile.gacha, seed);

  let next: PlayerProfile = {
    ...profile,
    gems: profile.gems - ECONOMY.gachaSingleCostGems,
    ore: profile.ore + result.oreRefund,
    gacha: result.nextState,
  };
  next = trackMetric(next, {
    type: 'gacha_pull',
    timestampMs: nowMs,
    payload: { artifactId: result.artifact.id, rarity: result.artifact.rarity },
  });
  return { success: true, result, profile: next };
}

export function applyPurchasedOffer(
  profile: PlayerProfile,
  offerId: string,
  nowMs: number,
): { success: boolean; profile: PlayerProfile } {
  const offer = getOfferById(offerId);
  if (!offer) return { success: false, profile };

  const isVip = profile.isVip || Boolean(offer.grantsVip);
  const synced = syncEnergy(profile.energy, nowMs, isVip).energy;
  const maxEnergy = getMaxEnergy(isVip);
  const nextEnergyCurrent =
    offer.energyGranted > 0
      ? Math.min(maxEnergy + offer.energyGranted, synced.current + offer.energyGranted)
      : synced.current;

  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  let next: PlayerProfile = {
    ...profile,
    gems: profile.gems + offer.gemsGranted,
    isVip,
    lastVipClaimDateIso: offer.grantsVip ? todayIso : profile.lastVipClaimDateIso,
    hasSeasonPass: profile.hasSeasonPass || Boolean(offer.grantsSeasonPass),
    starterOfferPurchased:
      profile.starterOfferPurchased || offer.category === 'starter_pack',
    streak:
      offer.category === 'starter_pack'
        ? { ...profile.streak, freezesAvailable: profile.streak.freezesAvailable + 1 }
        : profile.streak,
    energy: {
      current: nextEnergyCurrent,
      max: maxEnergy,
      lastUpdatedAtMs: nowMs,
    },
  };

  next = trackMetric(next, {
    type: 'offer_purchased',
    timestampMs: nowMs,
    payload: { offerId: offer.id, priceBrl: offer.priceBrl },
  });

  return { success: true, profile: next };
}

/** Entrega 100 gemas diárias reais para assinantes VIP uma vez por dia */
export function claimVipDailyGems(
  profile: PlayerProfile,
  nowMs: number,
): { claimed: boolean; gemsGranted: number; profile: PlayerProfile } {
  if (!profile.isVip) return { claimed: false, gemsGranted: 0, profile };
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  if (profile.lastVipClaimDateIso === todayIso) {
    return { claimed: false, gemsGranted: 0, profile };
  }
  const gemsGranted = 100;
  return {
    claimed: true,
    gemsGranted,
    profile: {
      ...profile,
      gems: profile.gems + gemsGranted,
      lastVipClaimDateIso: todayIso,
    },
  };
}
