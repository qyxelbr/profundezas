// Liga semanal de 50 jogadores (promoção/rebaixamento) e Run Diária com semente fixa (SPEC-psych #13, #14)

import { createMulberry32 } from '../sim/rng.ts';

export const LEAGUE_CONFIG = {
  size: 50,
  promotionCount: 10,
  demotionCount: 10,
  tiers: ['Bronze', 'Prata', 'Ouro', 'Safira', 'Abissal'] as readonly string[],
} as const;

export interface LeaderboardEntry {
  rank: number;
  name: string;
  depthMeters: number;
  isPlayer: boolean;
  zone: 'promotion' | 'safe' | 'demotion';
}

const BOT_PREFIXES = [
  'Broca', 'Pico', 'Rocha', 'Magma', 'Fosso', 'Brava', 'Ferro', 'Cristal', 'Vulto', 'Sonda',
];
const BOT_SUFFIXES = ['77', 'X', '99', 'BR', 'Pro', 'Deep', '01', 'Max', 'K', 'Neo'];

/** Semente semanal dinâmica baseada no número da semana ISO (Efeito de Recomeço — Dai et al.) */
export function getWeeklyLeagueSeed(nowMs: number): number {
  const d = new Date(nowMs);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return utc.getUTCFullYear() * 100 + weekNo;
}

/** Semente fixa determinística para a Run Diária no formato YYYYMMDD */
export function getDailyRunSeed(nowMs: number): { dateKey: string; seed: number } {
  const dateKey = new Date(nowMs).toISOString().slice(0, 10);
  const numeric = Number(dateKey.replace(/-/g, ''));
  return { dateKey, seed: numeric };
}

/** Gera tabela semanal de 50 jogadores ancorada no tier/PB atual (SPEC-psych #13) */
export function buildWeeklyLeague(
  playerDepthMeters: number,
  leagueTierIndex: number,
  weekSeed: number,
): { tierName: string; entries: LeaderboardEntry[]; playerEntry: LeaderboardEntry } {
  const rng = createMulberry32(weekSeed);
  const clampedTier = Math.max(0, Math.min(LEAGUE_CONFIG.tiers.length - 1, leagueTierIndex));
  const tierName = LEAGUE_CONFIG.tiers[clampedTier]!;
  const baseDepth = 30 + clampedTier * 35;

  const rawEntries: Array<{ name: string; depthMeters: number; isPlayer: boolean }> = [
    { name: 'VOCÊ', depthMeters: Math.round(playerDepthMeters * 10) / 10, isPlayer: true },
  ];

  for (let i = 0; i < LEAGUE_CONFIG.size - 1; i++) {
    const prefix = BOT_PREFIXES[rng.nextInt(0, BOT_PREFIXES.length - 1)]!;
    const suffix = BOT_SUFFIXES[rng.nextInt(0, BOT_SUFFIXES.length - 1)]!;
    const spread = rng.next() * 75;
    const depth = Math.round((baseDepth + spread) * 10) / 10;
    rawEntries.push({
      name: `${prefix}${suffix}_${i + 1}`,
      depthMeters: depth,
      isPlayer: false,
    });
  }

  rawEntries.sort((a, b) => b.depthMeters - a.depthMeters);

  const entries: LeaderboardEntry[] = rawEntries.map((item, idx) => {
    const rank = idx + 1;
    const zone: LeaderboardEntry['zone'] =
      rank <= LEAGUE_CONFIG.promotionCount
        ? 'promotion'
        : rank > LEAGUE_CONFIG.size - LEAGUE_CONFIG.demotionCount
          ? 'demotion'
          : 'safe';
    return { ...item, rank, zone };
  });

  const playerEntry = entries.find((e) => e.isPlayer)!;
  return { tierName, entries, playerEntry };
}

/** Gera ranking separado da Run Diária (SPEC-psych #14) */
export function buildDailyLeaderboard(
  playerDailyDepth: number,
  dailySeed: number,
): { entries: LeaderboardEntry[]; playerEntry: LeaderboardEntry } {
  const rng = createMulberry32((dailySeed ^ 0x517cc1b7) >>> 0);
  const rawEntries: Array<{ name: string; depthMeters: number; isPlayer: boolean }> = [
    { name: 'VOCÊ', depthMeters: Math.round(playerDailyDepth * 10) / 10, isPlayer: true },
  ];

  for (let i = 0; i < 19; i++) {
    const prefix = BOT_PREFIXES[rng.nextInt(0, BOT_PREFIXES.length - 1)]!;
    const depth = Math.round((25 + rng.next() * 95) * 10) / 10;
    rawEntries.push({ name: `${prefix}Dia${i + 1}`, depthMeters: depth, isPlayer: false });
  }

  rawEntries.sort((a, b) => b.depthMeters - a.depthMeters);
  const entries: LeaderboardEntry[] = rawEntries.map((item, idx) => ({
    ...item,
    rank: idx + 1,
    zone: idx < 3 ? 'promotion' : 'safe',
  }));

  return { entries, playerEntry: entries.find((e) => e.isPlayer)! };
}
