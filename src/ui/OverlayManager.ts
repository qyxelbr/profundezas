// Gerenciador de UI (Hub, Resultado, Gacha, Liga/Diária, Loja e Anúncio Recompensado)
// Lê ofertas exclusivamente de src/meta/offers.ts e nunca acessa RunState diretamente.

import {
  ESTIMATED_REWARDED_AD_VALUE_USD,
  createAdaptiveAdProvider,
  createWebIapProvider,
  type AdProvider,
  type IapProvider,
  type RewardedAdPlacement,
} from '../meta/ads.ts';
import {
  ECONOMY,
  getHighlightedUpgrade,
  getNextMilestone,
  type VariableRewardResult,
} from '../meta/economy.ts';
import { ARTIFACT_SET, getLegendaryChance, getSetBonusMultiplier } from '../meta/gacha.ts';
import {
  buildDailyLeaderboard,
  buildWeeklyLeague,
  getDailyRunSeed,
  getWeeklyLeagueSeed,
} from '../meta/leagues.ts';
import { NotificationScheduler } from '../meta/notifications.ts';
import { SHOP_OFFERS, getGemTierOffers, getOfferById } from '../meta/offers.ts';
import {
  applyPurchasedOffer,
  buyGachaPull,
  buyUpgrade,
  claimVipDailyGems,
  settleCompletedRun,
  trackMetric,
  tryStartRun,
  type PlayerProfile,
} from '../meta/profile.ts';
import {
  COMPANION_NAME,
  COMPANION_TITLE,
  computeScheduledNotifications,
  getCompanionLine,
  getStreakStatus,
  syncEnergy,
  type CompanionContext,
} from '../meta/retention.ts';
import type { ProfileStore } from '../store/db.ts';

export interface RunFinishedPayload {
  depthMeters: number;
  rawOre: number;
  maxCombo: number;
  reason: 'death' | 'timeout';
  errorPx: number | null;
  errorDir: 'tarde' | 'cedo' | null;
}

export interface OverlayCallbacks {
  onStartRun: (seed: number, pbMeters: number, isDailyRun: boolean) => void;
  onReviveRun: () => void;
  onPlayReplay: () => void;
}

type ActiveModal = 'none' | 'gacha' | 'league' | 'shop' | 'telemetry';

export class OverlayManager {
  private root: HTMLElement;
  private store: ProfileStore;
  private callbacks: OverlayCallbacks;
  private adProvider: AdProvider;
  private iapProvider: IapProvider;
  private notifications = new NotificationScheduler();

  private profile!: PlayerProfile;
  private preSettleProfile: PlayerProfile | null = null;
  private screen: 'hub' | 'playing' | 'result' = 'hub';
  private modal: ActiveModal = 'none';
  private leagueTab: 'weekly' | 'daily' = 'weekly';

  // Estado da última run encerrada
  private activeRunSeed = 1;
  private activeRunIsDaily = false;
  private revivesUsedInRun = 0;
  private adReviveUsedInRun = false;
  private jackpotDoubled = false;
  private lastResult: RunFinishedPayload | null = null;
  private lastReward: VariableRewardResult | null = null;
  private lastWasNearMiss = false;
  private lastIsNewPb = false;
  private showStarterOfferNow = false;
  private lastGachaFeedback = '';
  private toastMessage = '';

  constructor(root: HTMLElement, store: ProfileStore, callbacks: OverlayCallbacks) {
    this.root = root;
    this.store = store;
    this.callbacks = callbacks;
    this.adProvider = createAdaptiveAdProvider((placement) => this.presentSimulatedAdModal(placement));
    this.iapProvider = createWebIapProvider();
  }

  async init(): Promise<void> {
    this.profile = await this.store.load(Date.now());
    const vipClaim = claimVipDailyGems(this.profile, Date.now());
    if (vipClaim.claimed) {
      this.profile = vipClaim.profile;
      this.toastMessage = `👑 VIP: +${vipClaim.gemsGranted} gemas diárias creditadas!`;
      await this.persist();
    }
    this.syncAndSchedule();
    this.render();
  }

  private syncAndSchedule(): void {
    const now = Date.now();
    const synced = syncEnergy(this.profile.energy, now, this.profile.isVip);
    this.profile = { ...this.profile, energy: synced.energy };

    // Agenda notificações reais locais (SPEC-psych #15, #16)
    const intents = computeScheduledNotifications(
      this.profile.energy,
      this.profile.streak,
      now,
      this.profile.isVip,
    );
    this.notifications.schedule(intents, now);
  }

  private async persist(): Promise<void> {
    await this.store.save(this.profile);
  }

  private showToast(msg: string): void {
    this.toastMessage = msg;
    this.render();
    window.setTimeout(() => {
      if (this.toastMessage === msg) {
        this.toastMessage = '';
        this.render();
      }
    }, 2600);
  }

  public startRunFlow(isDailyRun: boolean): void {
    const now = Date.now();
    const res = tryStartRun(this.profile, now, isDailyRun);
    this.profile = res.profile;
    void this.persist();

    if (!res.allowed) {
      this.modal = 'shop';
      this.showToast('Sem energia! Recarregue ou aguarde 18 min.');
      return;
    }

    this.activeRunSeed = res.seed;
    this.activeRunIsDaily = isDailyRun;
    this.revivesUsedInRun = 0;
    this.adReviveUsedInRun = false;
    this.jackpotDoubled = false;
    this.lastResult = null;
    this.screen = 'playing';
    this.modal = 'none';
    this.render();

    this.callbacks.onStartRun(res.seed, this.profile.personalBestMeters, isDailyRun);
  }

  public onRunFinished(payload: RunFinishedPayload): void {
    const now = Date.now();
    // Guarda snapshot pré-liquidação para evitar dupla contagem caso o jogador reviva esta run
    this.preSettleProfile = this.profile;

    const settled = settleCompletedRun(this.profile, {
      depthMeters: payload.depthMeters,
      rawOre: payload.rawOre,
      seed: this.activeRunSeed,
      isDailyRun: this.activeRunIsDaily,
      nowMs: now,
    });

    this.profile = settled.profile;
    this.lastResult = payload;
    this.lastReward = settled.reward;
    this.lastWasNearMiss = settled.wasNearMiss;
    this.lastIsNewPb = settled.isNewPb;
    this.showStarterOfferNow = settled.showStarterOffer;
    this.screen = 'result';
    this.syncAndSchedule();
    void this.persist();
    this.render();
  }

  private async handleReviveWithAd(): Promise<void> {
    // Anúncio recompensado apenas no pico emocional de morte (SPEC-psych #6, #22)
    const adRes = await this.adProvider.showRewardedAd('revive_peak');
    if (!adRes.completed) return;

    // Restaura perfil pré-liquidação para que a run seja contabilizada apenas 1 vez ao terminar de verdade
    if (this.preSettleProfile) {
      this.profile = this.preSettleProfile;
      this.preSettleProfile = null;
    }

    this.adReviveUsedInRun = true;
    this.revivesUsedInRun += 1;
    this.profile = trackMetric(this.profile, {
      type: 'revive_ad_completed',
      timestampMs: Date.now(),
      payload: { revenueUsd: adRes.estimatedRevenueUsd },
    });
    await this.persist();

    this.screen = 'playing';
    this.render();
    this.callbacks.onReviveRun();
  }

  private async handleReviveWithGems(): Promise<void> {
    const baseProfile = this.preSettleProfile ?? this.profile;
    if (baseProfile.gems < ECONOMY.reviveGemCost) {
      this.modal = 'shop';
      this.showToast(`Precisa de ${ECONOMY.reviveGemCost} gemas para reviver.`);
      return;
    }

    this.profile = {
      ...baseProfile,
      gems: baseProfile.gems - ECONOMY.reviveGemCost,
    };
    this.preSettleProfile = null;
    this.profile = trackMetric(this.profile, {
      type: 'revive_gem_purchased',
      timestampMs: Date.now(),
      payload: { costGems: ECONOMY.reviveGemCost },
    });
    this.revivesUsedInRun += 1;
    await this.persist();

    this.screen = 'playing';
    this.render();
    this.callbacks.onReviveRun();
  }

  private async handleDoubleJackpotWithAd(): Promise<void> {
    if (!this.lastReward || this.jackpotDoubled) return;
    const adRes = await this.adProvider.showRewardedAd('jackpot_double');
    if (!adRes.completed) return;

    this.jackpotDoubled = true;
    this.profile = {
      ...this.profile,
      ore: this.profile.ore + this.lastReward.totalOre,
    };
    this.profile = trackMetric(this.profile, {
      type: 'revive_ad_completed',
      timestampMs: Date.now(),
      payload: { revenueUsd: adRes.estimatedRevenueUsd, placement: 'jackpot_double' },
    });
    await this.persist();
    this.showToast(`+${this.lastReward.totalOre} minério dobrado!`);
  }

  private async handleBuyOffer(offerId: string): Promise<void> {
    const offer = getOfferById(offerId);
    if (!offer) return;

    // Tenta gerar cobrança Pix real via Cloudflare Pages Function (/api/pix/create -> Mercado Pago)
    try {
      const res = await fetch('/api/pix/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerId }),
      });

      if (res.ok) {
        const pix = (await res.json()) as {
          paymentId: string;
          qrCode: string;
          qrCodeBase64: string;
          amountBrl: number;
        };
        const approved = await this.presentPixPaymentModal(offer.title, offer.priceDisplay, pix);
        if (!approved) return;
        const applied = applyPurchasedOffer(this.profile, offerId, Date.now());
        if (applied.success) {
          this.profile = applied.profile;
          this.showStarterOfferNow = false;
          await this.persist();
          this.showToast(`✅ Pix confirmado! ${offer.title} ativado!`);
        }
        return;
      }

      const err = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
      if (err.code === 'MP_NOT_CONFIGURED') {
        this.showToast('Configure MP_ACCESS_TOKEN no Cloudflare Pages para cobrar Pix real.');
        return;
      }
      this.showToast(err.error ?? 'Erro ao gerar Pix. Tente novamente.');
      return;
    } catch {
      // Fallback apenas para ambiente local sem Pages Functions (pnpm dev)
      const tx = await this.iapProvider.purchaseOffer(offerId);
      if (!tx.success) return;
      const applied = applyPurchasedOffer(this.profile, offerId, Date.now());
      if (applied.success) {
        this.profile = applied.profile;
        this.showStarterOfferNow = false;
        await this.persist();
        this.showToast(`${offer.title} ativado (modo local)!`);
      }
    }
  }

  private presentPixPaymentModal(
    title: string,
    priceDisplay: string,
    pix: { paymentId: string; qrCode: string; qrCodeBase64: string },
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'ad-modal';
      let settled = false;

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearInterval(pollTimer);
        overlay.remove();
        resolve(ok);
      };

      overlay.innerHTML = `
        <div class="ad-box" style="border-color:#38bdf8;">
          <span class="badge green">PIX INSTANTÂNEO • MERCADO PAGO</span>
          <h3 style="margin:10px 0 4px;">${title}</h3>
          <div style="font-size:22px;font-weight:900;color:#facc15;margin-bottom:10px;">${priceDisplay}</div>
          ${
            pix.qrCodeBase64
              ? `<img src="data:image/png;base64,${pix.qrCodeBase64}" alt="QR Code Pix" style="width:190px;height:190px;border-radius:12px;background:#fff;padding:8px;" />`
              : ''
          }
          <p id="pix-status-msg" class="small-muted" style="margin:10px 0;">Aguardando pagamento Pix... libera automaticamente na hora!</p>
          <button id="pix-copy-btn" class="btn btn-primary" style="margin-bottom:8px;padding:11px;font-size:14px;">📋 COPIAR CÓDIGO PIX</button>
          <button id="pix-close-btn" class="btn btn-secondary" style="padding:9px;font-size:12px;">Cancelar</button>
        </div>
      `;

      document.body.appendChild(overlay);

      overlay.querySelector('#pix-copy-btn')?.addEventListener('click', () => {
        if (navigator.clipboard && pix.qrCode) {
          void navigator.clipboard.writeText(pix.qrCode);
          const btn = overlay.querySelector('#pix-copy-btn');
          if (btn) btn.textContent = '✅ CÓDIGO PIX COPIADO!';
        }
      });

      overlay.querySelector('#pix-close-btn')?.addEventListener('click', () => finish(false));

      const pollTimer = window.setInterval(async () => {
        try {
          const r = await fetch(`/api/pix/status?id=${encodeURIComponent(pix.paymentId)}`);
          if (!r.ok) return;
          const data = (await r.json()) as { status?: string };
          if (data.status === 'approved') {
            finish(true);
          } else if (data.status === 'rejected' || data.status === 'cancelled') {
            const msg = overlay.querySelector('#pix-status-msg');
            if (msg) msg.textContent = 'Pagamento cancelado ou recusado.';
          }
        } catch {
          // Mantém polling silencioso em caso de oscilação de rede móvel
        }
      }, 3000);
    });
  }

  private shareChallenge(): void {
    if (!this.lastResult) return;
    const depth = this.lastResult.depthMeters.toFixed(1);
    const errPart =
      this.lastResult.errorPx !== null
        ? ` e morri POR ${Math.max(1, Math.abs(this.lastResult.errorPx))} px`
        : '';
    const url = window.location.origin;
    const text = `⛏️ Cheguei a ${depth}m em PROFUNDEZAS${errPart}! Duvido você bater meu recorde agora: ${url}`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      void navigator.share({ title: 'PROFUNDEZAS — Desafio', text, url }).catch(() => {});
      return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  }

  private presentSimulatedAdModal(placement: RewardedAdPlacement): Promise<boolean> {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'ad-modal';
      let remaining = 3;

      const label =
        placement === 'revive_peak'
          ? 'REVIVER NA PROFUNDIDADE ATUAL'
          : 'DOBRAR RECOMPENSA DO JACKPOT';

      const renderAd = () => {
        overlay.innerHTML = `
          <div class="ad-box">
            <span class="badge green">ANÚNCIO RECOMPENSADO (ADMOB SANDBOX)</span>
            <h3 style="margin: 12px 0 6px;">${label}</h3>
            <p class="small-muted">Recompensa liberada em <strong style="color:#4ade80;font-size:18px;">${remaining}s</strong></p>
            <p class="small-muted" style="margin-top:8px;">eCPM estimado: $${(ESTIMATED_REWARDED_AD_VALUE_USD * 1000).toFixed(0)} ($${ESTIMATED_REWARDED_AD_VALUE_USD.toFixed(3)}/view)</p>
            <div style="margin-top:14px;">
              <button id="ad-cancel-btn" class="btn btn-secondary">Cancelar (sem recompensa)</button>
            </div>
          </div>
        `;
        overlay.querySelector('#ad-cancel-btn')?.addEventListener('click', () => {
          window.clearInterval(timer);
          overlay.remove();
          resolve(false);
        });
      };

      document.body.appendChild(overlay);
      renderAd();

      const timer = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          window.clearInterval(timer);
          overlay.remove();
          resolve(true);
        } else {
          renderAd();
        }
      }, 1000);
    });
  }

  private renderTopBar(): string {
    const streakStatus = getStreakStatus(this.profile.streak, Date.now());
    const riskClass = streakStatus.isAtRisk ? 'risk' : '';
    const freezeBadge = this.profile.streak.freezesAvailable > 0 ? ' 🛡️' : '';
    // Máximo de 2 contadores de moeda: Minério e Gemas (SPEC-psych #12)
    return `
      <div class="top-bar">
        <div class="pill-group">
          <span class="pill ore">◆ ${this.profile.ore}</span>
          <span class="pill gems">💎 ${this.profile.gems}</span>
        </div>
        <div class="pill-group">
          <span class="pill streak ${riskClass}">🔥 ${this.profile.streak.days}d${freezeBadge}</span>
        </div>
      </div>
    `;
  }

  private renderHub(): string {
    const now = Date.now();
    const { energy, msToNextUnit } = syncEnergy(this.profile.energy, now, this.profile.isVip);
    const streakStatus = getStreakStatus(this.profile.streak, now);
    const freeLeft = Math.max(0, ECONOMY.freeRunsBeforeEnergyWall - this.profile.totalRuns);

    const context: CompanionContext = streakStatus.isAtRisk
      ? 'streak_risk'
      : energy.current === 0 && freeLeft === 0
        ? 'energy_low'
        : 'welcome';
    const companionLine = getCompanionLine(context, this.profile.personalBestMeters, this.profile.personalBestMeters);

    const artifactCount = this.profile.gacha.ownedIds.length;
    const artifactPct = Math.round((artifactCount / ECONOMY.artifactSetSize) * 100);
    const passPct = Math.round((this.profile.seasonPassTier / ECONOMY.seasonPassTotalTiers) * 100);
    const league = buildWeeklyLeague(this.profile.personalBestMeters, this.profile.leagueTierIndex, getWeeklyLeagueSeed(Date.now()));
    const daily = getDailyRunSeed(now);
    const nextMin = Math.ceil(msToNextUnit / 60_000);

    return `
      <div class="ui-shell ui-backdrop">
        <div>
          ${this.renderTopBar()}

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <div>
              <h1 class="title-xl">PROFUNDEZAS</h1>
              <div class="small-muted">Recorde: <strong>${this.profile.personalBestMeters.toFixed(1)} m</strong> • Liga ${league.tierName} #${league.playerEntry.rank}</div>
            </div>
            <button id="btn-telemetry" class="btn btn-secondary" style="width:auto;padding:6px 10px;font-size:11px;">📊 Funil</button>
          </div>

          <div class="card">
            <div class="companion-box">
              <div class="companion-avatar">🐤</div>
              <div>
                <div class="companion-name">${COMPANION_NAME} • ${COMPANION_TITLE}</div>
                <div class="companion-line">${companionLine}</div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="progress-row">
              <span>⚡ Energia ${energy.current}/${energy.max} ${this.profile.isVip ? '<span class="badge gold">VIP</span>' : ''}</span>
              <span>${
                freeLeft > 0
                  ? `<span class="badge green">${freeLeft} runs grátis</span>`
                  : msToNextUnit > 0
                    ? `+1 em ${nextMin}m`
                    : 'CHEIA'
              }</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${Math.round((energy.current / energy.max) * 100)}%"></div>
            </div>
          </div>

          <div class="grid-2">
            <div class="card" id="open-gacha-card" style="cursor:pointer;margin-bottom:0;">
              <div class="progress-row">
                <span>🏺 Artefatos</span>
                <span>${artifactCount}/${ECONOMY.artifactSetSize}</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill gold" style="width:${artifactPct}%"></div>
              </div>
              <div class="small-muted" style="margin-top:5px;">Pity: ${this.profile.gacha.pityCounter}/${ECONOMY.gachaHardPity}</div>
            </div>

            <div class="card" id="open-pass-card" style="cursor:pointer;margin-bottom:0;">
              <div class="progress-row">
                <span>🎟️ Passe S1</span>
                <span>Tier ${this.profile.seasonPassTier}/${ECONOMY.seasonPassTotalTiers}</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${passPct}%"></div>
              </div>
              <div class="small-muted" style="margin-top:5px;">${this.profile.hasSeasonPass ? 'VIP Ativo' : '2 tiers liberados!'}</div>
            </div>
          </div>

          <div class="card" style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;">
            <div>
              <div style="font-weight:800;font-size:13px;">🗓️ Run Diária (${daily.dateKey})</div>
              <div class="small-muted">Semente fixa #${daily.seed} • Seu melhor: ${this.profile.dailyBestMeters.toFixed(1)}m</div>
            </div>
            <button id="btn-daily-run" class="btn btn-cyan" style="width:auto;padding:8px 12px;font-size:12px;">JOGAR</button>
          </div>
        </div>

        <div>
          ${this.toastMessage ? `<div class="card highlight" style="text-align:center;padding:8px;font-weight:700;font-size:13px;">${this.toastMessage}</div>` : ''}
          <button id="btn-play" class="btn btn-primary">⛏️ DESCER AGORA</button>
          <div class="nav-bar">
            <button id="nav-gacha" class="btn btn-secondary">🏺 Gacha</button>
            <button id="nav-league" class="btn btn-secondary">🏆 Liga</button>
            <button id="nav-shop" class="btn btn-secondary">💎 Loja</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderResult(): string {
    if (!this.lastResult || !this.lastReward) return '';
    const r = this.lastResult;
    const reward = this.lastReward;
    const milestone = getNextMilestone(r.depthMeters);
    const upgrade = getHighlightedUpgrade(this.profile.ore, this.profile.upgrades);
    const streakStatus = getStreakStatus(this.profile.streak, Date.now());
    const starterOffer = this.showStarterOfferNow ? getOfferById('starter_pack_72h') : null;

    const companionCtx: CompanionContext = reward.isJackpot
      ? 'jackpot'
      : this.lastIsNewPb
        ? 'new_pb'
        : this.lastWasNearMiss
          ? 'near_miss'
          : 'welcome';

    const canRevive = r.reason === 'death';
    const showAdRevive = canRevive && !this.adReviveUsedInRun && !this.profile.isVip;

    return `
      <div class="ui-shell ui-result-backdrop">
        ${this.renderTopBar()}

        <div class="card ${this.lastWasNearMiss ? 'danger' : reward.isJackpot ? 'highlight' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="badge ${reward.isJackpot ? 'gold' : this.lastWasNearMiss ? 'danger' : ''}">${reward.label}</span>
            ${
              r.reason === 'death' && r.errorPx !== null
                ? `<button id="btn-replay" class="btn btn-secondary" style="width:auto;padding:4px 9px;font-size:11px;">⏪ Replay (${Math.max(1, Math.abs(r.errorPx))}px ${r.errorDir ?? ''})</button>`
                : ''
            }
          </div>

          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;">
            <div style="font-size:28px;font-weight:900;">${r.depthMeters.toFixed(1)} m</div>
            <div style="text-align:right;">
              <div style="color:var(--accent-gold);font-weight:900;font-size:20px;">+◆ ${reward.totalOre} <span class="badge gold">x${reward.multiplier}</span></div>
              ${reward.gemsBonus > 0 ? `<div class="small-muted" style="color:var(--accent-cyan);">+💎 ${reward.gemsBonus} bônus!</div>` : ''}
            </div>
          </div>

          ${
            this.lastWasNearMiss
              ? `<div style="margin-top:6px;color:var(--accent-danger);font-weight:800;font-size:13px;">🔥 QUASE! Faltaram ${(this.profile.personalBestMeters - r.depthMeters).toFixed(1)}m para o seu PB (${this.profile.personalBestMeters.toFixed(1)}m)!</div>`
              : this.lastIsNewPb
                ? `<div style="margin-top:6px;color:var(--accent-gold);font-weight:800;font-size:13px;">👑 NOVO RECORDE PESSOAL!</div>`
                : ''
          }

          <div style="margin-top:10px;">
            <div class="progress-row">
              <span>Próximo marco: ${milestone.nextMeters} m</span>
              <span>${milestone.progressPct.toFixed(1)}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${this.lastWasNearMiss ? 'danger' : 'gold'}" style="width:${milestone.progressPct}%"></div>
            </div>
          </div>
        </div>

        <div class="card" style="padding:9px 12px;">
          <div class="companion-line" style="font-size:12px;">🐤 ${getCompanionLine(companionCtx, r.depthMeters, this.profile.personalBestMeters)}</div>
          <div class="small-muted" style="margin-top:4px;">
            Streak: <strong>${this.profile.streak.days} dias</strong> ${
              streakStatus.isAtRisk
                ? '<span class="badge danger">EM RISCO</span>'
                : this.profile.streak.freezesAvailable > 0
                  ? '<span class="badge green">Freeze grátis pronto</span>'
                  : ''
            }
          </div>
        </div>

        ${
          canRevive
            ? showAdRevive
              ? `<button id="btn-revive-ad" class="btn btn-ad">🎬 REVIVER GRÁTIS (ANÚNCIO)</button>`
              : `<button id="btn-revive-gems" class="btn btn-cyan">💎 REVIVER AGORA (${ECONOMY.reviveGemCost} GEMAS)</button>`
            : ''
        }

        ${
          reward.isJackpot && !this.jackpotDoubled
            ? `<button id="btn-double-jackpot" class="btn btn-ad" style="padding:10px;font-size:13px;">🎬 DOBRAR JACKPOT (+◆ ${reward.totalOre})</button>`
            : ''
        }

        ${
          upgrade
            ? `
          <div class="card ${upgrade.canAfford ? 'highlight' : ''}" style="padding:10px 12px;margin-bottom:4px;">
            <div class="progress-row">
              <span>⬆️ ${upgrade.name} (Nv.${upgrade.level})</span>
              <span>${upgrade.progressPct}%</span>
            </div>
            <div class="progress-track" style="margin-bottom:8px;">
              <div class="progress-fill gold" style="width:${upgrade.progressPct}%"></div>
            </div>
            <button id="btn-buy-upgrade" data-id="${upgrade.id}" class="btn ${upgrade.canAfford ? 'btn-primary' : 'btn-secondary'}" ${upgrade.canAfford ? '' : 'disabled'} style="padding:9px;font-size:13px;">
              ${upgrade.canAfford ? `MELHORAR POR ◆ ${upgrade.cost}` : `Faltam ◆ ${upgrade.cost - this.profile.ore} (${upgrade.progressPct}%)`}
            </button>
          </div>
        `
            : ''
        }

        ${
          starterOffer
            ? `
          <div class="card highlight" style="padding:10px 12px;margin-bottom:4px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span class="badge gold">${starterOffer.badge}</span>
              <strong>${starterOffer.priceDisplay}</strong>
            </div>
            <div style="font-weight:800;font-size:14px;margin-top:4px;">${starterOffer.title}</div>
            <div class="small-muted">${starterOffer.subtitle}</div>
            <button id="btn-starter-buy" class="btn btn-primary" style="margin-top:8px;padding:9px;font-size:13px;">ATIVAR PACK (${starterOffer.priceDisplay})</button>
          </div>
        `
            : ''
        }

        <div class="grid-2" style="margin-top:4px;">
          <button id="btn-retry" class="btn btn-primary" style="padding:11px;font-size:14px;">⛏️ DESCER DE NOVO</button>
          <button id="btn-hub" class="btn btn-secondary" style="padding:11px;font-size:14px;">🏠 HUB</button>
        </div>
        <button id="btn-share-wa" class="btn btn-secondary" style="margin-top:4px;padding:9px;font-size:12px;border-color:rgba(74,222,128,0.45);color:#4ade80;">
          📲 DESAFIAR AMIGO NO WHATSAPP
        </button>
      </div>
    `;
  }

  private renderModal(): string {
    if (this.modal === 'none') return '';

    if (this.modal === 'gacha') {
      const pity = this.profile.gacha.pityCounter;
      const pityPct = Math.round((pity / ECONOMY.gachaHardPity) * 100);
      const softActive = pity + 1 >= ECONOMY.gachaSoftPityStart;
      const legChance = Math.round(getLegendaryChance(pity) * 100);
      const owned = this.profile.gacha.ownedIds;
      const setBonus = Math.round((getSetBonusMultiplier(owned.length) - 1) * 100);

      return `
        <div class="ui-shell ui-backdrop" style="position:fixed;z-index:35;">
          <div>
            ${this.renderTopBar()}
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <h2 style="margin:0;font-size:20px;">🏺 Artefatos (${owned.length}/${ECONOMY.artifactSetSize})</h2>
              <button id="btn-close-modal" class="btn btn-secondary" style="width:auto;padding:6px 12px;">✕</button>
            </div>

            <div class="card">
              <div class="progress-row">
                <span>Pity Lendário: ${pity}/${ECONOMY.gachaHardPity} ${softActive ? '<span class="badge gold">SOFT PITY ATIVO</span>' : ''}</span>
                <span>Chance: ${legChance}%</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${softActive ? 'gold' : ''}" style="width:${pityPct}%"></div>
              </div>
              <div class="small-muted" style="margin-top:6px;">Bônus de conjunto atual: <strong>+${setBonus}% minério</strong> (Soft em 30, Garantido em 40)</div>
            </div>

            <div class="artifact-grid">
              ${ARTIFACT_SET.map((art) => {
                const has = owned.includes(art.id);
                return `
                  <div class="artifact-slot ${has ? 'owned' : 'locked'}">
                    <div style="font-size:24px;">${art.icon}</div>
                    <div style="font-weight:700;margin-top:2px;">${art.name.split(' ')[0]}</div>
                    <div class="small-muted" style="font-size:10px;">${art.rarity === 'legendary' ? '★' : art.rarity === 'rare' ? '◆' : '•'} ${art.bonusLabel}</div>
                  </div>
                `;
              }).join('')}
            </div>

            ${this.lastGachaFeedback ? `<div class="card highlight" style="text-align:center;font-weight:800;">${this.lastGachaFeedback}</div>` : ''}
          </div>

          <button id="btn-pull-gacha" class="btn btn-primary" ${this.profile.gems < ECONOMY.gachaSingleCostGems ? 'disabled' : ''}>
            💎 PUXAR ARTEFATO (${ECONOMY.gachaSingleCostGems} GEMAS)
          </button>
        </div>
      `;
    }

    if (this.modal === 'league') {
      const league = buildWeeklyLeague(this.profile.personalBestMeters, this.profile.leagueTierIndex, getWeeklyLeagueSeed(Date.now()));
      const daily = getDailyRunSeed(Date.now());
      const dailyBoard = buildDailyLeaderboard(this.profile.dailyBestMeters, daily.seed);
      const list = this.leagueTab === 'weekly' ? league.entries : dailyBoard.entries;

      return `
        <div class="ui-shell ui-backdrop" style="position:fixed;z-index:35;">
          <div>
            ${this.renderTopBar()}
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <h2 style="margin:0;font-size:20px;">🏆 ${this.leagueTab === 'weekly' ? `Liga ${league.tierName} (50)` : `Diária ${daily.dateKey}`}</h2>
              <button id="btn-close-modal" class="btn btn-secondary" style="width:auto;padding:6px 12px;">✕</button>
            </div>

            <div class="grid-2" style="margin-bottom:10px;">
              <button id="tab-weekly" class="btn ${this.leagueTab === 'weekly' ? 'btn-cyan' : 'btn-secondary'}" style="padding:8px;">Liga Semanal</button>
              <button id="tab-daily" class="btn ${this.leagueTab === 'daily' ? 'btn-cyan' : 'btn-secondary'}" style="padding:8px;">Run Diária</button>
            </div>

            <div class="card" style="padding:8px 10px;">
              <div class="small-muted">
                ${
                  this.leagueTab === 'weekly'
                    ? `Sua posição: <strong>#${league.playerEntry.rank}/50</strong> • Top 10 sobe de liga, últimos 10 caem.`
                    : `Semente fixa #${daily.seed} • Sua posição hoje: <strong>#${dailyBoard.playerEntry.rank}/20</strong>`
                }
              </div>
            </div>

            <div class="leaderboard-list">
              ${list
                .map(
                  (e) => `
                <div class="lb-row ${e.isPlayer ? 'player' : ''} ${e.zone === 'promotion' ? 'promo' : e.zone === 'demotion' ? 'demo' : ''}">
                  <span>#${e.rank} ${e.name} ${e.zone === 'promotion' ? '⬆️' : e.zone === 'demotion' ? '⬇️' : ''}</span>
                  <strong>${e.depthMeters.toFixed(1)} m</strong>
                </div>
              `,
                )
                .join('')}
            </div>
          </div>

          <button id="btn-league-play" class="btn btn-primary">
            ${this.leagueTab === 'weekly' ? '⛏️ SUBIR NA LIGA' : '🗓️ JOGAR RUN DIÁRIA'}
          </button>
        </div>
      `;
    }

    if (this.modal === 'shop') {
      const gemTiers = getGemTierOffers();
      const extraOffers = SHOP_OFFERS.filter(
        (o) => o.category !== 'gem_tier' && o.category !== 'starter_pack',
      );
      // Nenhum anúncio recompensado em menu (SPEC-psych #22)
      return `
        <div class="ui-shell ui-backdrop" style="position:fixed;z-index:35;">
          <div>
            ${this.renderTopBar()}
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <h2 style="margin:0;font-size:20px;">💎 Loja Subterrânea</h2>
              <button id="btn-close-modal" class="btn btn-secondary" style="width:auto;padding:6px 12px;">✕</button>
            </div>

            <div class="small-muted" style="margin-bottom:8px;">Pacotes de Gemas (aceleram coleção e revives, nunca substituem habilidade):</div>
            <div class="grid-3" style="margin-bottom:12px;">
              ${gemTiers
                .map(
                  (t) => `
                <div class="tier-card ${t.isBestValue ? 'best' : t.isDecoy ? 'decoy' : ''}">
                  <div>
                    ${t.badge ? `<span class="badge gold">${t.badge}</span>` : '<span style="height:16px;display:block;"></span>'}
                    <div style="font-weight:800;font-size:13px;margin-top:4px;">${t.title}</div>
                    <div class="small-muted" style="font-size:11px;">${t.subtitle}</div>
                  </div>
                  <button class="btn ${t.isBestValue ? 'btn-primary' : 'btn-secondary'} shop-buy-btn" data-offer="${t.id}" style="padding:8px 6px;font-size:12px;">${t.priceDisplay}</button>
                </div>
              `,
                )
                .join('')}
            </div>

            ${extraOffers
              .map(
                (o) => `
              <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <div>
                  ${o.badge ? `<span class="badge gold">${o.badge}</span>` : ''}
                  <div style="font-weight:800;font-size:14px;margin-top:2px;">${o.title}</div>
                  <div class="small-muted">${o.subtitle}</div>
                </div>
                <button class="btn btn-cyan shop-buy-btn" data-offer="${o.id}" style="width:auto;padding:9px 12px;font-size:13px;flex-shrink:0;">${o.priceDisplay}</button>
              </div>
            `,
              )
              .join('')}
          </div>
          ${this.toastMessage ? `<div class="card highlight" style="text-align:center;padding:8px;font-weight:700;">${this.toastMessage}</div>` : '<div></div>'}
        </div>
      `;
    }

    // Painel local de telemetria de funil e receita
    const m = this.profile.metrics;
    return `
      <div class="ui-shell ui-backdrop" style="position:fixed;z-index:35;">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h2 style="margin:0;font-size:20px;">📊 Telemetria de Funil</h2>
            <button id="btn-close-modal" class="btn btn-secondary" style="width:auto;padding:6px 12px;">✕</button>
          </div>
          <div class="card">
            <div>Runs iniciadas / finalizadas: <strong>${m.runsStarted} / ${m.runsFinished}</strong></div>
            <div>Quase-acertos (&lt;15m PB): <strong>${m.nearMisses}</strong></div>
            <div>Anúncios recompensados vistos: <strong>${m.rewardedAdsWatched}</strong></div>
            <div>Revives por gema: <strong>${m.gemRevives}</strong></div>
            <div>Ofertas exibidas / compradas: <strong>${m.offersShown} / ${m.offersPurchased}</strong></div>
            <hr style="border-color:rgba(148,163,184,0.2);margin:10px 0;" />
            <div>Receita Ads estimada: <strong style="color:var(--accent-green);">$${m.estimatedAdRevenueUsd.toFixed(3)}</strong></div>
            <div>Receita Pix (R$): <strong style="color:var(--accent-gold);">R$ ${m.estimatedIapRevenueUsd.toFixed(2)}</strong></div>
          </div>
        </div>
        <button id="btn-close-modal-bottom" class="btn btn-secondary">Fechar</button>
      </div>
    `;
  }

  private render(): void {
    if (this.screen === 'playing') {
      this.root.innerHTML = '';
      return;
    }

    const baseHtml = this.screen === 'hub' ? this.renderHub() : this.renderResult();
    const modalHtml = this.renderModal();
    this.root.innerHTML = `${baseHtml}${modalHtml}`;
    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.querySelector('#btn-play')?.addEventListener('click', () => this.startRunFlow(false));
    this.root.querySelector('#btn-daily-run')?.addEventListener('click', () => this.startRunFlow(true));
    this.root.querySelector('#btn-retry')?.addEventListener('click', () => this.startRunFlow(this.activeRunIsDaily));
    this.root.querySelector('#btn-share-wa')?.addEventListener('click', () => this.shareChallenge());
    this.root.querySelector('#btn-hub')?.addEventListener('click', () => {
      this.screen = 'hub';
      this.modal = 'none';
      this.render();
    });

    this.root.querySelector('#btn-replay')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.render();
      this.callbacks.onPlayReplay();
    });

    this.root.querySelector('#btn-revive-ad')?.addEventListener('click', () => {
      void this.handleReviveWithAd();
    });
    this.root.querySelector('#btn-revive-gems')?.addEventListener('click', () => {
      void this.handleReviveWithGems();
    });
    this.root.querySelector('#btn-double-jackpot')?.addEventListener('click', () => {
      void this.handleDoubleJackpotWithAd();
    });

    this.root.querySelector('#btn-buy-upgrade')?.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id as keyof PlayerProfile['upgrades'] | undefined;
      if (!id) return;
      const res = buyUpgrade(this.profile, id, Date.now());
      if (res.success) {
        this.profile = res.profile;
        void this.persist();
        this.showToast('Upgrade instalado!');
      }
    });

    this.root.querySelector('#btn-starter-buy')?.addEventListener('click', () => {
      void this.handleBuyOffer('starter_pack_72h');
    });

    const openGacha = () => {
      this.modal = 'gacha';
      this.lastGachaFeedback = '';
      this.render();
    };
    const openLeague = () => {
      this.modal = 'league';
      this.render();
    };
    const openShop = () => {
      this.modal = 'shop';
      this.render();
    };

    this.root.querySelector('#nav-gacha')?.addEventListener('click', openGacha);
    this.root.querySelector('#open-gacha-card')?.addEventListener('click', openGacha);
    this.root.querySelector('#nav-league')?.addEventListener('click', openLeague);
    this.root.querySelector('#nav-shop')?.addEventListener('click', openShop);
    this.root.querySelector('#open-pass-card')?.addEventListener('click', openShop);
    this.root.querySelector('#btn-telemetry')?.addEventListener('click', () => {
      this.modal = 'telemetry';
      this.render();
    });

    this.root.querySelector('#btn-close-modal')?.addEventListener('click', () => {
      this.modal = 'none';
      this.render();
    });
    this.root.querySelector('#btn-close-modal-bottom')?.addEventListener('click', () => {
      this.modal = 'none';
      this.render();
    });

    this.root.querySelector('#btn-pull-gacha')?.addEventListener('click', () => {
      const res = buyGachaPull(this.profile, Date.now());
      if (res.success && res.result) {
        this.profile = res.profile;
        this.lastGachaFeedback = res.result.isNew
          ? `✨ NOVO: ${res.result.artifact.icon} ${res.result.artifact.name}!`
          : `${res.result.artifact.icon} ${res.result.artifact.name} (repetido: +◆${res.result.oreRefund})`;
        void this.persist();
        this.render();
      }
    });

    this.root.querySelector('#tab-weekly')?.addEventListener('click', () => {
      this.leagueTab = 'weekly';
      this.render();
    });
    this.root.querySelector('#tab-daily')?.addEventListener('click', () => {
      this.leagueTab = 'daily';
      this.render();
    });
    this.root.querySelector('#btn-league-play')?.addEventListener('click', () => {
      this.startRunFlow(this.leagueTab === 'daily');
    });

    this.root.querySelectorAll('.shop-buy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const offerId = (btn as HTMLElement).dataset.offer;
        if (offerId) void this.handleBuyOffer(offerId);
      });
    });
  }
}
