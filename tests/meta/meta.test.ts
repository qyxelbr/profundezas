import { describe, expect, it } from 'vitest';
import {
  ECONOMY,
  computeVariableReward,
  createInitialUpgrades,
  getHighlightedUpgrade,
  getNextMilestone,
  getUpgradeCost,
  isNearMissPersonalBest,
} from '../../src/meta/economy.ts';
import {
  ARTIFACT_SET,
  createInitialGachaState,
  getLegendaryChance,
  pullArtifact,
} from '../../src/meta/gacha.ts';
import {
  buildDailyLeaderboard,
  buildWeeklyLeague,
  getDailyRunSeed,
  getWeeklyLeagueSeed,
} from '../../src/meta/leagues.ts';
import { getGemTierOffers, shouldShowStarterOffer } from '../../src/meta/offers.ts';
import {
  applyPurchasedOffer,
  buyGachaPull,
  buyUpgrade,
  claimVipDailyGems,
  settleCompletedRun,
  tryStartRun,
} from '../../src/meta/profile.ts';
import {
  computeScheduledNotifications,
  consumeEnergyForRun,
  getStreakStatus,
  recordRunForStreak,
  syncEnergy,
} from '../../src/meta/retention.ts';
import { createProfileStore } from '../../src/store/db.ts';

describe('economia, retenção, gacha, ligas e ofertas (src/meta/)', () => {
  it('recompensa de resultado tem magnitude variável (nunca fixa) e respeita upgrades', () => {
    const upgrades = createInitialUpgrades();
    const totals = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const res = computeVariableReward(50, 42, upgrades, seed);
      totals.add(res.totalOre);
    }
    expect(totals.size).toBeGreaterThan(5);
  });

  it('barra de próximo marco calcula % exata e quase-acerto detecta < 15m do PB', () => {
    const milestone = getNextMilestone(40);
    expect(milestone.nextMeters).toBe(50);
    expect(milestone.progressPct).toBeCloseTo(60, 1);

    expect(isNearMissPersonalBest(35, 45)).toBe(true);
    expect(isNearMissPersonalBest(20, 45)).toBe(false);
    expect(isNearMissPersonalBest(50, 45)).toBe(false);
  });

  it('destaca uma única chamada de upgrade mais próxima de completar', () => {
    const levels = createInitialUpgrades();
    const pick = getHighlightedUpgrade(45, levels);
    expect(pick).not.toBeNull();
    expect(pick?.id).toBe('pickaxe');
    expect(pick?.progressPct).toBe(Math.round((45 / getUpgradeCost('pickaxe', 0)) * 100));
  });

  it('não aplica parede de energia antes da run 4 e recarrega a cada 18 min', () => {
    const now = 1_700_000_000_000;
    const emptyEnergy = { current: 0, max: 5, lastUpdatedAtMs: now };

    // Runs 0..3 passam mesmo com energia 0 (SPEC-psych #18)
    for (let run = 0; run < ECONOMY.freeRunsBeforeEnergyWall; run++) {
      const res = consumeEnergyForRun(emptyEnergy, run, now, false);
      expect(res.allowed).toBe(true);
      expect(res.consumed).toBe(false);
    }

    // Run 4+ exige energia
    const blocked = consumeEnergyForRun(emptyEnergy, 4, now, false);
    expect(blocked.allowed).toBe(false);

    // Após 36 min, ganha 2 de energia
    const synced = syncEnergy(emptyEnergy, now + 2 * ECONOMY.energyRechargeMs, false);
    expect(synced.energy.current).toBe(2);
  });

  it('streak aplica freeze gratuito na primeira perda e agenda notificações corretamente', () => {
    const day1 = Date.UTC(2026, 0, 1, 12, 0, 0);
    const day3 = Date.UTC(2026, 0, 3, 18, 0, 0); // > 24h depois

    let streak = recordRunForStreak(
      { days: 0, lastRunDateIso: null, lastRunAtMs: null, freezesAvailable: 1, usedFreezeToday: false },
      day1,
    );
    expect(streak.days).toBe(1);

    // 22h depois: em risco (< 3h restantes)
    const status = getStreakStatus(streak, day1 + 22 * 60 * 60 * 1000);
    expect(status.isAtRisk).toBe(true);

    // Perda salva pelo freeze gratuito (SPEC-psych #17)
    streak = recordRunForStreak(streak, day3);
    expect(streak.days).toBe(2);
    expect(streak.freezesAvailable).toBe(0);
    expect(streak.usedFreezeToday).toBe(true);

    // Notificações de energia cheia e risco de streak (SPEC-psych #15, #16)
    const intents = computeScheduledNotifications(
      { current: 3, max: 5, lastUpdatedAtMs: day3 },
      streak,
      day3,
      false,
    );
    expect(intents.some((i) => i.type === 'energy_full')).toBe(true);
    expect(intents.some((i) => i.type === 'streak_risk')).toBe(true);
  });

  it('gacha inicia em 2/8, ativa soft pity em 30 e garante lendário em hard pity 40', () => {
    let state = createInitialGachaState();
    expect(state.ownedIds.length).toBe(2);
    expect(ARTIFACT_SET.length).toBe(8);

    expect(getLegendaryChance(29)).toBeGreaterThan(ECONOMY.gachaBaseLegendaryRate);
    expect(getLegendaryChance(39)).toBe(1.0);

    // Simula 40 puxadas forçando pity até garantir lendário
    let sawLegendary = false;
    for (let i = 0; i < 40; i++) {
      const pull = pullArtifact(state, 500 + i);
      state = pull.nextState;
      if (pull.artifact.rarity === 'legendary') {
        sawLegendary = true;
        expect(state.pityCounter).toBe(0);
        break;
      }
    }
    expect(sawLegendary).toBe(true);
  });

  it('liga semanal tem 50 jogadores com faixa de promoção e run diária usa semente fixa', () => {
    const league = buildWeeklyLeague(62, 0, 202601);
    expect(league.entries.length).toBe(50);
    expect(league.entries.filter((e) => e.zone === 'promotion').length).toBe(10);

    const d1 = getDailyRunSeed(Date.UTC(2026, 5, 10, 8, 0, 0));
    const d2 = getDailyRunSeed(Date.UTC(2026, 5, 10, 22, 0, 0));
    expect(d1.seed).toBe(d2.seed);

    const dailyBoard = buildDailyLeaderboard(75, d1.seed);
    expect(dailyBoard.playerEntry.isPlayer).toBe(true);
  });

  it('ofertas: loja tem 3 tiers com isco médio e starter pack só dispara pós quase-acerto na run >= 5', () => {
    const tiers = getGemTierOffers();
    expect(tiers.length).toBe(3);
    expect(tiers[1]?.isDecoy).toBe(true);
    expect(tiers[2]?.isBestValue).toBe(true);

    const now = Date.now();
    expect(
      shouldShowStarterOffer({
        totalRuns: 4,
        wasNearMiss: true,
        alreadyPurchased: false,
        firstTriggeredAtMs: null,
        nowMs: now,
      }),
    ).toBe(false);

    expect(
      shouldShowStarterOffer({
        totalRuns: 5,
        wasNearMiss: true,
        alreadyPurchased: false,
        firstTriggeredAtMs: null,
        nowMs: now,
      }),
    ).toBe(true);
  });

  it('fluxo completo do perfil + persistência versionada funciona de ponta a ponta', async () => {
    const store = createProfileStore();
    let profile = await store.load(1_000_000);
    expect(profile.seasonPassTier).toBe(2); // SPEC-psych #10
    expect(profile.gacha.ownedIds.length).toBe(2); // SPEC-psych #9

    const started = tryStartRun(profile, 1_000_000, false);
    expect(started.allowed).toBe(true);
    profile = started.profile;

    const settled = settleCompletedRun(profile, {
      depthMeters: 42,
      rawOre: 120,
      seed: started.seed,
      isDailyRun: false,
      nowMs: 1_020_000,
    });
    expect(settled.wasNearMiss).toBe(true);
    profile = settled.profile;

    const up = buyUpgrade(profile, 'pickaxe', 1_021_000);
    expect(up.success).toBe(true);
    profile = up.profile;

    const pull = buyGachaPull(profile, 1_022_000);
    expect(pull.success).toBe(true);
    profile = pull.profile;

    const purchase = applyPurchasedOffer(profile, 'starter_pack_72h', 1_023_000);
    expect(purchase.success).toBe(true);
    profile = purchase.profile;
    expect(profile.starterOfferPurchased).toBe(true);

    await store.save(profile);
    const reloaded = await store.load(1_024_000);
    expect(reloaded.upgrades.pickaxe).toBe(1);
    expect(reloaded.starterOfferPurchased).toBe(true);
  });

  it('correções Bloco F: bônus de artefatos, upgrade armor, semente semanal ISO e 100 gemas diárias VIP', () => {
    const baseUpgrades = createInitialUpgrades();
    const withArmor = { ...baseUpgrades, armor: 5 };

    const rBase = computeVariableReward(100, 50, baseUpgrades, 99, 0, 0, 0);
    const rArmor = computeVariableReward(100, 50, withArmor, 99, 0, 0, 0);
    const rArtifacts = computeVariableReward(100, 50, baseUpgrades, 99, 8, 0.5, 0.05);

    expect(rArmor.totalOre).toBeGreaterThan(rBase.totalOre);
    expect(rArtifacts.totalOre).toBeGreaterThan(rBase.totalOre);
    expect(rArtifacts.setBonusMultiplier).toBe(1.5);

    // Semente semanal muda entre semanas diferentes
    const w1 = getWeeklyLeagueSeed(Date.UTC(2026, 0, 5));
    const w2 = getWeeklyLeagueSeed(Date.UTC(2026, 0, 12));
    expect(w1).not.toBe(w2);

    // VIP entrega 100 gemas no dia seguinte, nunca duas vezes no mesmo dia
    const day1 = Date.UTC(2026, 3, 1, 10, 0, 0);
    const day2 = Date.UTC(2026, 3, 2, 10, 0, 0);
    const vipPurchase = applyPurchasedOffer(
      {
        ...tryStartRun(
          {
            schemaVersion: 1,
            ore: 0,
            gems: 0,
            personalBestMeters: 45,
            totalRuns: 0,
            nextRunSeed: 1,
            upgrades: baseUpgrades,
            energy: { current: 5, max: 5, lastUpdatedAtMs: day1 },
            streak: { days: 1, lastRunDateIso: null, lastRunAtMs: null, freezesAvailable: 1, usedFreezeToday: false },
            gacha: createInitialGachaState(),
            seasonPassTier: 2,
            seasonPassXp: 0,
            hasSeasonPass: false,
            isVip: false,
            lastVipClaimDateIso: null,
            starterOfferPurchased: false,
            starterOfferTriggeredAtMs: null,
            leagueTierIndex: 0,
            dailyBestDateKey: null,
            dailyBestMeters: 0,
            metrics: {
              runsStarted: 0,
              runsFinished: 0,
              nearMisses: 0,
              rewardedAdsWatched: 0,
              gemRevives: 0,
              offersShown: 0,
              offersPurchased: 0,
              estimatedAdRevenueUsd: 0,
              estimatedIapRevenueUsd: 0,
            },
          },
          day1,
          false,
        ).profile,
      },
      'vip_monthly',
      day1,
    );

    const sameDay = claimVipDailyGems(vipPurchase.profile, day1 + 3600_000);
    expect(sameDay.claimed).toBe(false);

    const nextDay = claimVipDailyGems(vipPurchase.profile, day2);
    expect(nextDay.claimed).toBe(true);
    expect(nextDay.gemsGranted).toBe(100);
    expect(nextDay.profile.gems).toBe(vipPurchase.profile.gems + 100);
  });
});
