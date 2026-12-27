// Catálogo central de monetização — toda oferta da UI lê exclusivamente daqui (AGENTS.md #7)

import { ECONOMY } from './economy.ts';

export type OfferCategory = 'gem_tier' | 'starter_pack' | 'season_pass' | 'subscription' | 'energy';

export interface ShopOffer {
  id: string;
  category: OfferCategory;
  title: string;
  subtitle: string;
  priceUsd: number;
  priceDisplay: string;
  gemsGranted: number;
  energyGranted: number;
  grantsSeasonPass?: boolean;
  grantsVip?: boolean;
  badge?: string;
  isDecoy?: boolean;
  isBestValue?: boolean;
}

/** Loja em 3 tiers com isco no tier médio (SPEC-psych #21) + ofertas de conversão */
export const SHOP_OFFERS: readonly ShopOffer[] = [
  // 3 tiers de gemas (pequeno, médio isco mal posicionado, grande melhor valor)
  {
    id: 'gems_small',
    category: 'gem_tier',
    title: 'Bolsa de Gemas',
    subtitle: '120 Gemas',
    priceUsd: 1.99,
    priceDisplay: '$1,99',
    gemsGranted: 120,
    energyGranted: 0,
  },
  {
    id: 'gems_medium_decoy',
    category: 'gem_tier',
    title: 'Baú de Gemas',
    subtitle: '520 Gemas',
    priceUsd: 9.99,
    priceDisplay: '$9,99',
    gemsGranted: 520,
    energyGranted: 0,
    isDecoy: true,
  },
  {
    id: 'gems_large_value',
    category: 'gem_tier',
    title: 'Cofre Abissal',
    subtitle: '1.350 Gemas (+260% valor)',
    priceUsd: 14.99,
    priceDisplay: '$14,99',
    gemsGranted: 1350,
    energyGranted: 0,
    badge: 'MELHOR VALOR',
    isBestValue: true,
  },
  // Pack inicial 72h — só aparece depois de um quase-acerto por volta da run 5 (SPEC-psych #19)
  {
    id: 'starter_pack_72h',
    category: 'starter_pack',
    title: 'Pack do Perfurador (72h)',
    subtitle: '350 Gemas + 5 Energia + 1 Freeze de Streak',
    priceUsd: 2.99,
    priceDisplay: '$2,99',
    gemsGranted: 350,
    energyGranted: 5,
    badge: 'OFERTA ÚNICA 72H',
  },
  // Passe de Temporada — inicia com 2 tiers já liberados (SPEC-psych #10)
  {
    id: 'season_pass_s1',
    category: 'season_pass',
    title: 'Passe de Temporada',
    subtitle: 'Desbloqueia recompensas VIP (já começa no Tier 2!)',
    priceUsd: 9.99,
    priceDisplay: '$9,99',
    gemsGranted: 200,
    energyGranted: 0,
    grantsSeasonPass: true,
    badge: 'TIER 2 LIBERADO',
  },
  // Assinatura VIP — conveniência recorrente
  {
    id: 'vip_monthly',
    category: 'subscription',
    title: 'Clube Subterrâneo VIP',
    subtitle: 'Sem anúncios + 100 gemas/dia + Energia Máx. +2',
    priceUsd: 6.99,
    priceDisplay: '$6,99/mês',
    gemsGranted: 100,
    energyGranted: 2,
    grantsVip: true,
    badge: 'RECORRENTE',
  },
  // Recarga rápida de energia
  {
    id: 'energy_refill_small',
    category: 'energy',
    title: 'Carga Térmica',
    subtitle: '+5 Energia imediata',
    priceUsd: 0.99,
    priceDisplay: '$0,99',
    gemsGranted: 0,
    energyGranted: 5,
  },
];

export function getOfferById(id: string): ShopOffer | undefined {
  return SHOP_OFFERS.find((o) => o.id === id);
}

export function getGemTierOffers(): ShopOffer[] {
  return SHOP_OFFERS.filter((o) => o.category === 'gem_tier');
}

/** Regra de gatilho do Pack Inicial: só após quase-acerto na run >= 5 e dentro das 72h (SPEC-psych #19) */
export function shouldShowStarterOffer(params: {
  totalRuns: number;
  wasNearMiss: boolean;
  alreadyPurchased: boolean;
  firstTriggeredAtMs: number | null;
  nowMs: number;
}): boolean {
  if (params.alreadyPurchased) return false;
  if (params.totalRuns < ECONOMY.starterOfferMinRun) return false;
  if (params.firstTriggeredAtMs === null) {
    return params.wasNearMiss;
  }
  return params.nowMs - params.firstTriggeredAtMs <= ECONOMY.starterOfferDurationMs;
}
