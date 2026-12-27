// Gacha de artefatos com conjunto de 8, progresso dotado 2/8 e pity visível (soft 30, hard 40)

import { createMulberry32 } from '../sim/rng.ts';
import { ECONOMY } from './economy.ts';

export type ArtifactRarity = 'common' | 'rare' | 'legendary';

export interface ArtifactDefinition {
  id: string;
  name: string;
  rarity: ArtifactRarity;
  icon: string;
  bonusLabel: string;
}

export const ARTIFACT_SET: readonly ArtifactDefinition[] = [
  { id: 'lamp_brass', name: 'Lanterna de Latão', rarity: 'common', icon: '🏮', bonusLabel: '+4% minério' },
  { id: 'compass_iron', name: 'Bússola de Ferro', rarity: 'common', icon: '🧭', bonusLabel: '+4% minério' },
  { id: 'crystal_prism', name: 'Prisma de Quartzo', rarity: 'rare', icon: '💎', bonusLabel: '+8% minério' },
  { id: 'drill_core', name: 'Núcleo de Cobalto', rarity: 'rare', icon: '⚙️', bonusLabel: '+10% combo' },
  { id: 'canary_bell', name: 'Sino do Canário', rarity: 'rare', icon: '🔔', bonusLabel: '+3% jackpot' },
  { id: 'magma_heart', name: 'Coração de Magma', rarity: 'legendary', icon: '🔥', bonusLabel: '+18% minério' },
  { id: 'abyss_eye', name: 'Olho do Abismo', rarity: 'legendary', icon: '👁️', bonusLabel: '+22% minério' },
  { id: 'crown_deep', name: 'Coroa das Profundezas', rarity: 'legendary', icon: '👑', bonusLabel: '+30% jackpot' },
];

export interface GachaState {
  ownedIds: string[];
  pityCounter: number;
  totalPulls: number;
}

export interface GachaPullResult {
  artifact: ArtifactDefinition;
  isNew: boolean;
  isHardPity: boolean;
  isSoftPity: boolean;
  oreRefund: number;
  nextState: GachaState;
}

/** Inicia coleção já com 2/8 artefatos preenchidos (Progresso Dotado — SPEC-psych #9) */
export function createInitialGachaState(): GachaState {
  return {
    ownedIds: ARTIFACT_SET.slice(0, ECONOMY.initialArtifactsOwned).map((a) => a.id),
    pityCounter: 0,
    totalPulls: 0,
  };
}

/** Calcula chance atual de lendário considerando soft pity (>= 30) e hard pity (40) */
export function getLegendaryChance(pityCounter: number): number {
  const nextPullNumber = pityCounter + 1;
  if (nextPullNumber >= ECONOMY.gachaHardPity) return 1.0;
  if (nextPullNumber >= ECONOMY.gachaSoftPityStart) {
    const stepsIntoSoft = nextPullNumber - ECONOMY.gachaSoftPityStart + 1;
    return Math.min(1.0, ECONOMY.gachaBaseLegendaryRate + stepsIntoSoft * ECONOMY.gachaSoftPityIncrement);
  }
  return ECONOMY.gachaBaseLegendaryRate;
}

/** Executa 1 puxada determinística de artefato com pity visível (SPEC-psych #20) */
export function pullArtifact(state: GachaState, seed: number): GachaPullResult {
  const rng = createMulberry32(seed);
  const nextPullNumber = state.pityCounter + 1;
  const isHardPity = nextPullNumber >= ECONOMY.gachaHardPity;
  const isSoftPity = !isHardPity && nextPullNumber >= ECONOMY.gachaSoftPityStart;
  const legendaryChance = getLegendaryChance(state.pityCounter);

  const roll = rng.next();
  let rarity: ArtifactRarity;
  if (roll < legendaryChance) {
    rarity = 'legendary';
  } else if (roll < legendaryChance + 0.32) {
    rarity = 'rare';
  } else {
    rarity = 'common';
  }

  const pool = ARTIFACT_SET.filter((a) => a.rarity === rarity);
  // Prioriza artefato lendário ainda não obtido no hard pity para evitar frustração
  const missingLegendary =
    rarity === 'legendary' ? pool.filter((a) => !state.ownedIds.includes(a.id)) : [];
  const effectivePool = missingLegendary.length > 0 ? missingLegendary : pool;
  const picked = effectivePool[rng.nextInt(0, effectivePool.length - 1)]!;

  const isNew = !state.ownedIds.includes(picked.id);
  const nextOwned = isNew ? [...state.ownedIds, picked.id] : state.ownedIds;
  const nextPity = rarity === 'legendary' ? 0 : nextPullNumber;
  const oreRefund = isNew ? 0 : ECONOMY.gachaDuplicateOreRefund;

  return {
    artifact: picked,
    isNew,
    isHardPity,
    isSoftPity,
    oreRefund,
    nextState: {
      ownedIds: nextOwned,
      pityCounter: nextPity,
      totalPulls: state.totalPulls + 1,
    },
  };
}

export function getSetBonusMultiplier(ownedCount: number): number {
  if (ownedCount >= 8) return 1.5;
  if (ownedCount >= 6) return 1.3;
  if (ownedCount >= 4) return 1.15;
  if (ownedCount >= 2) return 1.05;
  return 1.0;
}

/** Soma bônus reais de minério e jackpot dos artefatos possuídos (não cosmético) */
export function computeArtifactBonuses(ownedIds: readonly string[]): {
  oreBonus: number;
  jackpotBonus: number;
} {
  let oreBonus = 0;
  let jackpotBonus = 0;
  for (const id of ownedIds) {
    switch (id) {
      case 'lamp_brass':
      case 'compass_iron':
        oreBonus += 0.04;
        break;
      case 'crystal_prism':
        oreBonus += 0.08;
        break;
      case 'drill_core':
        oreBonus += 0.1;
        break;
      case 'canary_bell':
        jackpotBonus += 0.03;
        break;
      case 'magma_heart':
        oreBonus += 0.18;
        break;
      case 'abyss_eye':
        oreBonus += 0.22;
        break;
      case 'crown_deep':
        jackpotBonus += 0.06;
        oreBonus += 0.15;
        break;
      default:
        break;
    }
  }
  return { oreBonus, jackpotBonus };
}
