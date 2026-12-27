// Economia central de PROFUNDEZAS — zero números mágicos soltos fora deste arquivo

import { createMulberry32 } from '../sim/rng.ts';

export type UpgradeId = 'pickaxe' | 'armor' | 'magnet' | 'luck';

export interface UpgradeDefinition {
  id: UpgradeId;
  name: string;
  description: string;
  baseCost: number;
  costMultiplier: number;
  maxLevel: number;
  bonusPerLevel: number;
}

export const ECONOMY = {
  // Máximo de 2 moedas simultâneas (SPEC-psych #12)
  maxCurrencyTypes: 2,
  initialOre: 40,
  initialGems: 60,

  // Energia (SPEC-psych #15, #18)
  maxEnergy: 5,
  vipBonusEnergy: 2,
  energyRechargeMs: 18 * 60 * 1000, // 18 minutos
  freeRunsBeforeEnergyWall: 4,

  // Streak (SPEC-psych #8, #16, #17)
  streakWindowMs: 24 * 60 * 60 * 1000,
  streakRiskNoticeMs: 3 * 60 * 60 * 1000, // 3h antes
  initialFreeFreezes: 1,

  // Progresso dotado (SPEC-psych #9, #10)
  artifactSetSize: 8,
  initialArtifactsOwned: 2,
  seasonPassTotalTiers: 20,
  seasonPassInitialTier: 2,
  seasonPassXpPerTier: 100,

  // Gacha e pity (SPEC-psych #20)
  gachaSingleCostGems: 50,
  gachaTenCostGems: 450,
  gachaSoftPityStart: 30,
  gachaHardPity: 40,
  gachaBaseLegendaryRate: 0.03,
  gachaSoftPityIncrement: 0.08,
  gachaDuplicateOreRefund: 65,

  // Recompensa de magnitude variável (SPEC-psych #4)
  rewardMinMultiplier: 0.85,
  rewardMaxMultiplier: 1.45,
  rewardJackpotChance: 0.14,
  rewardJackpotMultiplier: 2.6,
  nearMissPbThresholdMeters: 15,

  // Revive (SPEC-psych #6)
  reviveGemCost: 30,
  reviveMaxAdPerRun: 1,

  // Oferta inicial pós quase-acerto (SPEC-psych #19)
  starterOfferMinRun: 5,
  starterOfferDurationMs: 72 * 60 * 60 * 1000,

  // Marcos de profundidade (SPEC-psych #3)
  milestonesMeters: [25, 50, 80, 120, 175, 250, 350, 500, 750, 1000] as readonly number[],
} as const;

export const UPGRADES: Record<UpgradeId, UpgradeDefinition> = {
  pickaxe: {
    id: 'pickaxe',
    name: 'Picareta de Tungstênio',
    description: '+12% minério por nível',
    baseCost: 50,
    costMultiplier: 1.45,
    maxLevel: 25,
    bonusPerLevel: 0.12,
  },
  armor: {
    id: 'armor',
    name: 'Escudo de Broca',
    description: '+10% bônus de resistência pós-run',
    baseCost: 70,
    costMultiplier: 1.5,
    maxLevel: 20,
    bonusPerLevel: 0.1,
  },
  magnet: {
    id: 'magnet',
    name: 'Ímã de Minério',
    description: '+8% multiplicador de combo na recompensa',
    baseCost: 60,
    costMultiplier: 1.48,
    maxLevel: 20,
    bonusPerLevel: 0.08,
  },
  luck: {
    id: 'luck',
    name: 'Amuleto de Veio',
    description: '+1.5% chance de Jackpot no resultado',
    baseCost: 85,
    costMultiplier: 1.55,
    maxLevel: 15,
    bonusPerLevel: 0.015,
  },
};

export type UpgradeLevels = Record<UpgradeId, number>;

export function createInitialUpgrades(): UpgradeLevels {
  return { pickaxe: 0, armor: 0, magnet: 0, luck: 0 };
}

export function getUpgradeCost(id: UpgradeId, currentLevel: number): number {
  const def = UPGRADES[id];
  return Math.round(def.baseCost * Math.pow(def.costMultiplier, Math.max(0, currentLevel)));
}

export interface HighlightedUpgrade {
  id: UpgradeId;
  name: string;
  description: string;
  level: number;
  cost: number;
  progressPct: number;
  canAfford: boolean;
}

/** Escolhe UMA única chamada de upgrade destacada (Efeito Zeigarnik — SPEC-psych #7) */
export function getHighlightedUpgrade(
  ore: number,
  levels: UpgradeLevels,
): HighlightedUpgrade | null {
  const candidates: HighlightedUpgrade[] = [];

  for (const id of Object.keys(UPGRADES) as UpgradeId[]) {
    const def = UPGRADES[id];
    const level = levels[id];
    if (level >= def.maxLevel) continue;
    const cost = getUpgradeCost(id, level);
    const progressPct = Math.min(100, Math.round((ore / cost) * 100));
    candidates.push({
      id,
      name: def.name,
      description: def.description,
      level,
      cost,
      progressPct,
      canAfford: ore >= cost,
    });
  }

  if (candidates.length === 0) return null;

  // Prioriza o upgrade mais próximo de completar (ou já comprável de menor custo)
  candidates.sort((a, b) => {
    if (a.canAfford !== b.canAfford) return a.canAfford ? -1 : 1;
    if (b.progressPct !== a.progressPct) return b.progressPct - a.progressPct;
    return a.cost - b.cost;
  });

  return candidates[0]!;
}

export interface MilestoneProgress {
  previousMeters: number;
  nextMeters: number;
  currentMeters: number;
  remainingMeters: number;
  progressPct: number;
}

/** Calcula a barra de progresso do próximo marco com % exata (SPEC-psych #3) */
export function getNextMilestone(depthMeters: number): MilestoneProgress {
  const safeDepth = Math.max(0, depthMeters);
  let previousMeters = 0;
  let nextMeters = ECONOMY.milestonesMeters[ECONOMY.milestonesMeters.length - 1]!;

  for (const milestone of ECONOMY.milestonesMeters) {
    if (safeDepth < milestone) {
      nextMeters = milestone;
      break;
    }
    previousMeters = milestone;
  }

  if (safeDepth >= nextMeters) {
    // Além do último marco fixo, cria marcos dinâmicos de 250m
    const step = 250;
    previousMeters = Math.floor(safeDepth / step) * step;
    nextMeters = previousMeters + step;
  }

  const span = Math.max(1, nextMeters - previousMeters);
  const progressPct = Math.min(100, Math.round(((safeDepth - previousMeters) / span) * 1000) / 10);

  return {
    previousMeters,
    nextMeters,
    currentMeters: safeDepth,
    remainingMeters: Math.max(0, nextMeters - safeDepth),
    progressPct,
  };
}

export interface VariableRewardResult {
  baseOre: number;
  multiplier: number;
  setBonusMultiplier: number;
  totalOre: number;
  gemsBonus: number;
  isJackpot: boolean;
  label: string;
}

/** Recompensa de magnitude variável com bônus de upgrades, artefatos e chance de Jackpot (SPEC-psych #4) */
export function computeVariableReward(
  rawRunOre: number,
  depthMeters: number,
  upgrades: UpgradeLevels,
  seed: number,
  ownedArtifactCount = 0,
  artifactOreBonus = 0,
  artifactJackpotBonus = 0,
): VariableRewardResult {
  const rng = createMulberry32(seed);
  const setBonusMultiplier =
    ownedArtifactCount >= 8
      ? 1.5
      : ownedArtifactCount >= 6
        ? 1.3
        : ownedArtifactCount >= 4
          ? 1.15
          : ownedArtifactCount >= 2
            ? 1.05
            : 1.0;

  // Todos os 4 upgrades agora impactam de fato a economia (pickaxe, armor, magnet, luck)
  const upgradeBonus =
    1 +
    upgrades.pickaxe * UPGRADES.pickaxe.bonusPerLevel +
    upgrades.armor * UPGRADES.armor.bonusPerLevel +
    upgrades.magnet * UPGRADES.magnet.bonusPerLevel +
    artifactOreBonus;

  const baseOre = Math.max(
    5,
    Math.round((rawRunOre + Math.floor(depthMeters * 0.6)) * upgradeBonus * setBonusMultiplier),
  );
  const jackpotChance =
    ECONOMY.rewardJackpotChance +
    upgrades.luck * UPGRADES.luck.bonusPerLevel +
    artifactJackpotBonus;

  const isJackpot = rng.next() < jackpotChance;
  const multiplier = isJackpot
    ? ECONOMY.rewardJackpotMultiplier
    : ECONOMY.rewardMinMultiplier +
      rng.next() * (ECONOMY.rewardMaxMultiplier - ECONOMY.rewardMinMultiplier);

  const roundedMult = Math.round(multiplier * 100) / 100;
  const totalOre = Math.max(1, Math.round(baseOre * roundedMult));
  const gemsBonus = isJackpot ? 5 : rng.next() < 0.25 ? 2 : 0;

  return {
    baseOre,
    multiplier: roundedMult,
    setBonusMultiplier,
    totalOre,
    gemsBonus,
    isJackpot,
    label: isJackpot ? 'JACKPOT SUBTERRÂNEO!' : roundedMult >= 1.2 ? 'VEIO RICO!' : 'EXTRAÇÃO CONCLUÍDA',
  };
}

/** Verifica se a morte ocorreu em quase-acerto (< 15m do PB — SPEC-psych #2) */
export function isNearMissPersonalBest(depthMeters: number, pbMeters: number): boolean {
  if (pbMeters <= 0) return false;
  const gap = pbMeters - depthMeters;
  return gap > 0 && gap < ECONOMY.nearMissPbThresholdMeters;
}
