// Gerenciador de UI moderno e clean — zero emojis, ícones SVG minimalistas e Pix instantâneo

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
  computeScheduledNotifications,
  getCompanionLine,
  getStreakStatus,
  syncEnergy,
  type CompanionContext,
} from '../meta/retention.ts';
import type { ProfileStore } from '../store/db.ts';
import { ICONS } from './icons.ts';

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

type ActiveModal = 'none' | 'gacha' | 'league' | 'shop';

const PENDING_PIX_KEY = 'profundezas_pending_pix';
// Permite que o Pix e Cartão funcionem mesmo quando o jogo rodar embutido no Itch.io ou GX.games
const API_BASE =
  typeof window !== 'undefined' && window.location.hostname.endsWith('.pages.dev')
    ? ''
    : 'https://profundezas-2hg.pages.dev';

interface PendingPixRecord {
  paymentId: string;
  offerId: string;
  createdAtMs: number;
}

/** Copia texto com fallback robusto para WebViews de Instagram/Facebook (Android e iOS) */
async function copyTextReliably(text: string): Promise<boolean> {
  if (!text) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Continua para fallback compatível com WebView
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0.01';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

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

  private activeRunSeed = 1;
  private activeRunIsDaily = false;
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
      this.toastMessage = `VIP: +${vipClaim.gemsGranted} gemas diárias creditadas`;
      await this.persist();
    }
    this.syncAndSchedule();
    this.render();

    // Recupera Pix pago caso o navegador do Instagram/Facebook tenha recarregado ao voltar do banco
    void this.recoverPendingPixIfApproved();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void this.recoverPendingPixIfApproved();
      }
    });
  }

  private savePendingPix(record: PendingPixRecord): void {
    try {
      localStorage.setItem(PENDING_PIX_KEY, JSON.stringify(record));
    } catch {
      // Ignora em modo privado sem storage
    }
  }

  private clearPendingPix(): void {
    try {
      localStorage.removeItem(PENDING_PIX_KEY);
    } catch {
      // Ignora
    }
  }

  private async recoverPendingPixIfApproved(): Promise<void> {
    // Verifica retorno do Mercado Pago Checkout Pro (Cartão / Saldo MP) validando na API oficial
    try {
      const params = new URLSearchParams(window.location.search);
      const mpPaymentId = params.get('payment_id') || params.get('collection_id');
      if (mpPaymentId && /^\d+$/.test(mpPaymentId)) {
        const r = await fetch(`${API_BASE}/api/pix/status?id=${encodeURIComponent(mpPaymentId)}`);
        if (r.ok) {
          const data = (await r.json()) as { status?: string; offerId?: string };
          if (data.status === 'approved' && data.offerId) {
            this.clearPendingPix();
            window.history.replaceState({}, '', window.location.pathname);
            const offer = getOfferById(data.offerId);
            const applied = applyPurchasedOffer(this.profile, data.offerId, Date.now());
            if (applied.success) {
              this.profile = applied.profile;
              this.showStarterOfferNow = false;
              await this.persist();
              this.showToast(`Pagamento aprovado: ${offer?.title ?? 'Pacote'} creditado!`);
            }
            return;
          }
        }
      }
    } catch {
      // Continua para verificação local
    }

    let raw: string | null = null;
    try {
      raw = localStorage.getItem(PENDING_PIX_KEY);
    } catch {
      return;
    }
    if (!raw) return;

    let pending: PendingPixRecord;
    try {
      pending = JSON.parse(raw) as PendingPixRecord;
    } catch {
      this.clearPendingPix();
      return;
    }

    // Expira pendência local após 35 minutos
    if (!pending.paymentId || Date.now() - pending.createdAtMs > 35 * 60_000) {
      this.clearPendingPix();
      return;
    }

    try {
      const r = await fetch(`${API_BASE}/api/pix/status?id=${encodeURIComponent(pending.paymentId)}`);
      if (!r.ok) return;
      const data = (await r.json()) as { status?: string };
      if (data.status === 'approved') {
        this.clearPendingPix();
        const offer = getOfferById(pending.offerId);
        const applied = applyPurchasedOffer(this.profile, pending.offerId, Date.now());
        if (applied.success) {
          this.profile = applied.profile;
          this.showStarterOfferNow = false;
          await this.persist();
          this.showToast(`Pix confirmado: ${offer?.title ?? 'Pacote'} creditado!`);
        }
      } else if (data.status === 'rejected' || data.status === 'cancelled') {
        this.clearPendingPix();
      }
    } catch {
      // Mantém para próxima verificação
    }
  }

  private syncAndSchedule(): void {
    const now = Date.now();
    const synced = syncEnergy(this.profile.energy, now, this.profile.isVip);
    this.profile = { ...this.profile, energy: synced.energy };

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
      this.showToast('Sem energia. Recarregue ou aguarde 18 min.');
      return;
    }

    this.activeRunSeed = res.seed;
    this.activeRunIsDaily = isDailyRun;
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
    const adRes = await this.adProvider.showRewardedAd('revive_peak');
    if (!adRes.completed) return;

    if (this.preSettleProfile) {
      this.profile = this.preSettleProfile;
      this.preSettleProfile = null;
    }

    this.adReviveUsedInRun = true;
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
      // Conversão no pico emocional: abre Pix R$ 2,90 (90 gemas) e revive automaticamente ao pagar!
      const paid = await this.handleBuyOffer('impulse_revive_pack');
      if (paid) {
        const refreshed = this.profile;
        if (refreshed.gems >= ECONOMY.reviveGemCost) {
          this.profile = { ...refreshed, gems: refreshed.gems - ECONOMY.reviveGemCost };
          this.preSettleProfile = null;
          await this.persist();
          this.screen = 'playing';
          this.render();
          this.callbacks.onReviveRun();
        }
      }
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
    this.showToast(`+${this.lastReward.totalOre} minério dobrado`);
  }

  private async handleBuyOffer(offerId: string): Promise<boolean> {
    const offer = getOfferById(offerId);
    if (!offer) return false;

    const loadingOverlay = document.createElement('div');
    loadingOverlay.className = 'ad-modal';
    loadingOverlay.innerHTML = `
      <div class="ad-box">
        <span class="badge green">Pix Instantâneo</span>
        <h3 style="margin:12px 0 4px;font-family:var(--font-display);">Gerando cobrança...</h3>
        <div style="font-size:22px;font-weight:800;color:var(--accent-gold);">${offer.priceDisplay}</div>
        <p class="small-muted" style="margin-top:8px;">Conectando ao Mercado Pago</p>
      </div>
    `;
    document.body.appendChild(loadingOverlay);

    try {
      const res = await fetch(`${API_BASE}/api/pix/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerId }),
      });

      loadingOverlay.remove();

      if (res.ok) {
        const pix = (await res.json()) as {
          paymentId: string;
          offerId: string;
          qrCode: string;
          qrCodeBase64: string;
          ticketUrl?: string;
          amountBrl: number;
        };
        // Salva no storage antes de abrir o modal: se o WebView recarregar ao voltar do banco, credita automaticamente
        this.savePendingPix({
          paymentId: pix.paymentId,
          offerId,
          createdAtMs: Date.now(),
        });
        const approved = await this.presentPixPaymentModal(offer.title, offer.priceDisplay, pix);
        if (!approved) return false;
        this.clearPendingPix();
        const applied = applyPurchasedOffer(this.profile, offerId, Date.now());
        if (applied.success) {
          this.profile = applied.profile;
          this.showStarterOfferNow = false;
          await this.persist();
          this.showToast(`Pix confirmado: ${offer.title} ativado`);
          return true;
        }
        return false;
      }

      const err = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
      if (err.code === 'MP_NOT_CONFIGURED') {
        this.showToast('Configure MP_ACCESS_TOKEN no Cloudflare Pages.');
        return false;
      }
      this.showToast(err.error ?? 'Erro ao gerar Pix.');
      return false;
    } catch {
      loadingOverlay.remove();
      const tx = await this.iapProvider.purchaseOffer(offerId);
      if (!tx.success) return false;
      const applied = applyPurchasedOffer(this.profile, offerId, Date.now());
      if (applied.success) {
        this.profile = applied.profile;
        this.showStarterOfferNow = false;
        await this.persist();
        this.showToast(`${offer.title} ativado (local)`);
        return true;
      }
      return false;
    }
  }

  private presentPixPaymentModal(
    title: string,
    priceDisplay: string,
    pix: { paymentId: string; offerId: string; qrCode: string; qrCodeBase64: string; ticketUrl?: string },
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'ad-modal';
      let settled = false;

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearInterval(pollTimer);
        window.removeEventListener('focus', onReturnFromBank);
        document.removeEventListener('visibilitychange', onVisibilityReturn);
        overlay.remove();
        resolve(ok);
      };

      const checkPaymentNow = async (manual = false) => {
        const statusEl = overlay.querySelector('#pix-status-msg');
        if (manual && statusEl) {
          statusEl.textContent = 'Verificando confirmação no Mercado Pago...';
        }
        try {
          const r = await fetch(`${API_BASE}/api/pix/status?id=${encodeURIComponent(pix.paymentId)}`);
          if (!r.ok) return;
          const data = (await r.json()) as { status?: string };
          if (data.status === 'approved') {
            finish(true);
          } else if (data.status === 'rejected' || data.status === 'cancelled') {
            this.clearPendingPix();
            if (statusEl) statusEl.textContent = 'Pagamento cancelado ou recusado.';
          } else if (manual && statusEl) {
            statusEl.textContent = 'Aguardando confirmação do banco (tente em 2s)...';
          }
        } catch {
          // Mantém verificação silenciosa
        }
      };

      const onReturnFromBank = () => {
        void checkPaymentNow(true);
      };
      const onVisibilityReturn = () => {
        if (document.visibilityState === 'visible') {
          void checkPaymentNow(true);
        }
      };
      window.addEventListener('focus', onReturnFromBank);
      document.addEventListener('visibilitychange', onVisibilityReturn);

      overlay.innerHTML = `
        <div class="ad-box" style="max-height:92vh;overflow-y:auto;">
          <span class="badge green">Pix Instantâneo · Mercado Pago</span>
          <h3 style="margin:8px 0 2px;font-family:var(--font-display);font-size:18px;">${title}</h3>
          <div style="font-size:24px;font-weight:800;color:var(--accent-gold);margin-bottom:8px;">${priceDisplay}</div>
          ${
            pix.qrCodeBase64
              ? `<img src="data:image/png;base64,${pix.qrCodeBase64}" alt="QR Code Pix" style="width:154px;height:154px;border-radius:12px;background:#fff;padding:6px;" />`
              : ''
          }
          <div style="text-align:left;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:10px;padding:8px 10px;margin:8px 0;font-size:11.5px;color:#cbd5e1;line-height:1.45;">
            <strong>1.</strong> Copie o código Pix abaixo<br/>
            <strong>2.</strong> Cole no Pix Copia e Cola do seu banco<br/>
            <strong>3.</strong> Volte aqui — libera na hora!
          </div>
          <input id="pix-code-input" type="text" readonly value="${pix.qrCode.replace(/"/g, '&quot;')}" style="width:100%;background:#070b14;color:#e2e8f0;border:1px solid rgba(56,189,248,0.4);border-radius:10px;padding:9px 10px;font-size:11px;font-family:monospace;margin-bottom:8px;user-select:all;-webkit-user-select:all;" />
          <p id="pix-status-msg" class="small-muted" style="margin:0 0 8px;">Aguardando pagamento Pix...</p>
          <button id="pix-copy-btn" class="btn btn-primary" style="margin-bottom:7px;padding:13px;font-size:14.5px;">${ICONS.copy()} Copiar código Pix</button>
          <button id="pix-verify-btn" class="btn btn-ad" style="margin-bottom:7px;padding:10px;font-size:13px;">${ICONS.check()} Já paguei — liberar agora</button>
          <button id="pix-card-btn" class="btn btn-secondary" style="margin-bottom:7px;padding:9px;font-size:12px;border-color:rgba(56,189,248,0.45);color:var(--accent-cyan);">${ICONS.external()} Pagar com Cartão / Saldo Mercado Pago</button>
          <button id="pix-close-btn" class="btn btn-secondary" style="padding:8px;font-size:12px;">Fechar</button>
        </div>
      `;

      document.body.appendChild(overlay);

      const codeInput = overlay.querySelector('#pix-code-input') as HTMLInputElement | null;
      codeInput?.addEventListener('click', () => {
        codeInput.focus();
        codeInput.select();
        codeInput.setSelectionRange(0, codeInput.value.length);
      });

      overlay.querySelector('#pix-copy-btn')?.addEventListener('click', async () => {
        const copied = await copyTextReliably(pix.qrCode);
        const btn = overlay.querySelector('#pix-copy-btn');
        if (copied && btn) {
          btn.innerHTML = `${ICONS.check()} Pix copiado! Abra seu banco`;
        } else if (codeInput && btn) {
          codeInput.focus();
          codeInput.select();
          codeInput.setSelectionRange(0, codeInput.value.length);
          btn.textContent = 'Toque e segure no código acima para copiar';
        }
      });

      overlay.querySelector('#pix-verify-btn')?.addEventListener('click', () => {
        void checkPaymentNow(true);
      });

      overlay.querySelector('#pix-card-btn')?.addEventListener('click', async () => {
        const btn = overlay.querySelector('#pix-card-btn');
        if (btn) btn.textContent = 'Abrindo Checkout Mercado Pago...';
        try {
          const r = await fetch(`${API_BASE}/api/checkout/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ offerId: pix.offerId }),
          });
          if (r.ok) {
            const d = (await r.json()) as { checkoutUrl?: string };
            if (d.checkoutUrl) {
              window.location.href = d.checkoutUrl;
              return;
            }
          }
          if (btn) btn.textContent = 'Erro ao abrir cartão — use o Pix acima';
        } catch {
          if (btn) btn.textContent = 'Erro de conexão — use o Pix acima';
        }
      });

      overlay.querySelector('#pix-close-btn')?.addEventListener('click', () => finish(false));

      const pollTimer = window.setInterval(() => {
        void checkPaymentNow(false);
      }, 1500);
    });
  }

  private shareChallenge(): void {
    if (!this.lastResult) return;
    const depth = this.lastResult.depthMeters.toFixed(1);
    const errPart =
      this.lastResult.errorPx !== null
        ? ` e perdi por ${Math.max(1, Math.abs(this.lastResult.errorPx))} px`
        : '';
    const url = window.location.origin;
    const text = `Cheguei a ${depth}m em PROFUNDEZAS${errPart}. Duvido você bater meu recorde: ${url}`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      void navigator.share({ title: 'PROFUNDEZAS', text, url }).catch(() => {});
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
          ? 'Reviver na profundidade atual'
          : 'Dobrar recompensa do Jackpot';

      const renderAd = () => {
        overlay.innerHTML = `
          <div class="ad-box">
            <span class="badge green">Recompensa</span>
            <h3 style="margin:12px 0 6px;font-family:var(--font-display);">${label}</h3>
            <p class="small-muted">Liberando em <strong style="color:var(--accent-green);font-size:18px;">${remaining}s</strong></p>
            <p class="small-muted" style="margin-top:6px;">eCPM estimado: $${(ESTIMATED_REWARDED_AD_VALUE_USD * 1000).toFixed(0)}</p>
            <div style="margin-top:14px;">
              <button id="ad-cancel-btn" class="btn btn-secondary">Cancelar</button>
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
    return `
      <div class="top-bar">
        <div class="pill-group">
          <span class="pill ore">${ICONS.ore()} ${this.profile.ore}</span>
          <span class="pill gems">${ICONS.gem()} ${this.profile.gems}</span>
        </div>
        <div class="pill-group">
          <span class="pill streak ${riskClass}">
            ${ICONS.flame()} ${this.profile.streak.days}d
            ${this.profile.streak.freezesAvailable > 0 ? ICONS.shield(13) : ''}
          </span>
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
    const league = buildWeeklyLeague(
      this.profile.personalBestMeters,
      this.profile.leagueTierIndex,
      getWeeklyLeagueSeed(now),
    );
    const nextMin = Math.ceil(msToNextUnit / 60_000);

    return `
      <div class="ui-shell ui-hub-backdrop">
        <div>
          ${this.renderTopBar()}

          <div class="hero-block">
            <div class="hero-emblem">${ICONS.ore(26)}</div>
            <div class="badge gold" style="margin-bottom:10px;">
              Recorde ${this.profile.personalBestMeters.toFixed(1)}m · Liga ${league.tierName} #${league.playerEntry.rank}
            </div>
            <h1 class="title-xl">PROFUNDEZAS</h1>
            <p class="hero-sub">Toque no instante exato em que o cristal ou a bomba cruzar a linha.</p>
          </div>
        </div>

        <div>
          <div class="card" style="padding:10px 12px;">
            <div class="companion-box">
              <div class="companion-avatar">${ICONS.lantern(17)}</div>
              <div class="companion-line">${companionLine}</div>
            </div>
          </div>

          <div class="card" style="padding:9px 12px;display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;">
            <span style="display:inline-flex;align-items:center;gap:6px;">
              ${ICONS.bolt(14)} Energia ${energy.current}/${energy.max}
            </span>
            <span>${
              freeLeft > 0
                ? `<span class="badge green">${freeLeft} grátis</span>`
                : msToNextUnit > 0
                  ? `+1 em ${nextMin}m`
                  : 'Cheia'
            }</span>
            <button id="btn-daily-run" class="btn btn-secondary" style="width:auto;padding:5px 10px;font-size:11.5px;">
              ${ICONS.calendar(13)} Diária
            </button>
          </div>

          ${this.toastMessage ? `<div class="card highlight" style="text-align:center;padding:8px;font-weight:600;font-size:12.5px;">${this.toastMessage}</div>` : ''}

          <button id="btn-play" class="btn btn-primary">${ICONS.play(17)} JOGAR AGORA</button>

          <div class="nav-bar">
            <button id="nav-gacha" class="btn btn-secondary">${ICONS.chest(15)} Baús ${artifactCount}/8</button>
            <button id="nav-league" class="btn btn-secondary">${ICONS.trophy(15)} Liga #${league.playerEntry.rank}</button>
            <button id="nav-shop" class="btn btn-secondary">${ICONS.shop(15)} Loja</button>
          </div>
          <a href="https://qyxelbr.itch.io/" target="_blank" rel="noopener noreferrer" class="small-muted" style="display:block;text-align:center;margin-top:6px;text-decoration:none;opacity:0.8;">Mais jogos grátis da Qyxel →</a>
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
                ? `<button id="btn-replay" class="btn btn-secondary" style="width:auto;padding:5px 10px;font-size:11px;">${ICONS.replay(13)} ${Math.max(1, Math.abs(r.errorPx))}px ${r.errorDir ?? ''}</button>`
                : ''
            }
          </div>

          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:10px;">
            <div style="font-family:var(--font-display);font-size:32px;font-weight:800;">${r.depthMeters.toFixed(1)}m</div>
            <div style="text-align:right;">
              <div style="color:var(--accent-gold);font-weight:800;font-size:19px;display:inline-flex;align-items:center;gap:5px;">
                +${ICONS.ore(15)} ${reward.totalOre} <span class="badge gold">x${reward.multiplier}</span>
              </div>
              ${reward.gemsBonus > 0 ? `<div class="small-muted" style="color:var(--accent-cyan);">+${reward.gemsBonus} gemas bônus</div>` : ''}
            </div>
          </div>

          ${
            this.lastWasNearMiss
              ? `<div style="margin-top:8px;color:var(--accent-danger);font-weight:700;font-size:12.5px;">Quase! Faltaram ${(this.profile.personalBestMeters - r.depthMeters).toFixed(1)}m para bater seu recorde (${this.profile.personalBestMeters.toFixed(1)}m).</div>`
              : this.lastIsNewPb
                ? `<div style="margin-top:8px;color:var(--accent-gold);font-weight:700;font-size:12.5px;display:inline-flex;align-items:center;gap:5px;">${ICONS.crown(14)} Novo recorde pessoal</div>`
                : ''
          }

          <div style="margin-top:12px;">
            <div class="progress-row">
              <span>Próximo marco · ${milestone.nextMeters}m</span>
              <span>${milestone.progressPct.toFixed(1)}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${this.lastWasNearMiss ? 'danger' : 'gold'}" style="width:${milestone.progressPct}%"></div>
            </div>
          </div>
        </div>

        <div class="card" style="padding:10px 12px;">
          <div class="companion-line" style="font-size:12px;">${getCompanionLine(companionCtx, r.depthMeters, this.profile.personalBestMeters)}</div>
          <div class="small-muted" style="margin-top:5px;display:flex;align-items:center;gap:6px;">
            <span>Sequência: <strong>${this.profile.streak.days}d</strong></span>
            ${
              streakStatus.isAtRisk
                ? '<span class="badge danger">Em risco</span>'
                : this.profile.streak.freezesAvailable > 0
                  ? '<span class="badge green">Freeze pronto</span>'
                  : ''
            }
          </div>
        </div>

        ${
          canRevive
            ? showAdRevive
              ? `<button id="btn-revive-ad" class="btn btn-ad">${ICONS.video(16)} Reviver grátis (anúncio)</button>`
              : this.profile.gems >= ECONOMY.reviveGemCost
                ? `<button id="btn-revive-gems" class="btn btn-cyan">${ICONS.gem(15)} Reviver agora (${ECONOMY.reviveGemCost} gemas)</button>`
                : `<button id="btn-revive-gems" class="btn btn-primary">${ICONS.bolt(16)} Reviver + 90 Gemas · Pix R$ 2,90</button>`
            : ''
        }

        ${
          canRevive && this.lastWasNearMiss && !starterOffer && showAdRevive
            ? `<button id="btn-impulse-pix" class="btn btn-secondary" style="border-color:rgba(245,185,56,0.5);color:var(--accent-gold);padding:10px;font-size:12.5px;">${ICONS.gem(14)} Resgate Relâmpago: 90 Gemas + 3 Energia · Pix R$ 2,90</button>`
            : ''
        }

        ${
          reward.isJackpot && !this.jackpotDoubled
            ? `<button id="btn-double-jackpot" class="btn btn-ad" style="padding:10px;font-size:13px;">${ICONS.video(15)} Dobrar Jackpot (+${reward.totalOre})</button>`
            : ''
        }

        ${
          upgrade
            ? `
          <div class="card ${upgrade.canAfford ? 'highlight' : ''}" style="padding:10px 12px;margin-bottom:4px;">
            <div class="progress-row">
              <span style="display:inline-flex;align-items:center;gap:5px;">${ICONS.upgrade(14)} ${upgrade.name} · Nv.${upgrade.level}</span>
              <span>${upgrade.progressPct}%</span>
            </div>
            <div class="progress-track" style="margin-bottom:8px;">
              <div class="progress-fill gold" style="width:${upgrade.progressPct}%"></div>
            </div>
            <button id="btn-buy-upgrade" data-id="${upgrade.id}" class="btn ${upgrade.canAfford ? 'btn-primary' : 'btn-secondary'}" ${upgrade.canAfford ? '' : 'disabled'} style="padding:10px;font-size:13px;">
              ${upgrade.canAfford ? `Melhorar por ${upgrade.cost} minério` : `Faltam ${upgrade.cost - this.profile.ore} minério`}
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
            <div style="font-weight:700;font-size:14px;margin-top:4px;">${starterOffer.title}</div>
            <div class="small-muted">${starterOffer.subtitle}</div>
            <button id="btn-starter-buy" class="btn btn-primary" style="margin-top:8px;padding:10px;font-size:13px;">Ativar via Pix (${starterOffer.priceDisplay})</button>
          </div>
        `
            : ''
        }

        <div class="grid-2" style="margin-top:4px;">
          <button id="btn-retry" class="btn btn-primary" style="padding:12px;font-size:14px;">${ICONS.play(15)} Jogar de novo</button>
          <button id="btn-hub" class="btn btn-secondary" style="padding:12px;font-size:14px;">${ICONS.home(15)} Início</button>
        </div>
        <button id="btn-share-wa" class="btn btn-secondary" style="margin-top:2px;padding:10px;font-size:12.5px;border-color:rgba(34,197,94,0.35);color:var(--accent-green);">
          ${ICONS.share(14)} Desafiar amigo no WhatsApp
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
            <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 10px;">
              <h2 style="margin:0;font-family:var(--font-display);font-size:20px;">Artefatos · ${owned.length}/${ECONOMY.artifactSetSize}</h2>
              <button id="btn-close-modal" class="btn btn-secondary" style="width:auto;padding:7px 10px;">${ICONS.close(15)}</button>
            </div>

            <div class="card">
              <div class="progress-row">
                <span>Garantido em ${ECONOMY.gachaHardPity} · ${pity}/${ECONOMY.gachaHardPity} ${softActive ? '<span class="badge gold">Chance aumentada</span>' : ''}</span>
                <span>Lendário: ${legChance}%</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${softActive ? 'gold' : ''}" style="width:${pityPct}%"></div>
              </div>
              <div class="small-muted" style="margin-top:6px;">Bônus de coleção ativo: <strong>+${setBonus}% minério</strong></div>
            </div>

            <div class="artifact-grid">
              ${ARTIFACT_SET.map((art) => {
                const has = owned.includes(art.id);
                return `
                  <div class="artifact-slot ${has ? 'owned' : 'locked'}">
                    ${ICONS.artifact(art.id, 22)}
                    <div style="font-weight:700;">${art.name.split(' ')[0]}</div>
                    <div class="small-muted" style="font-size:10px;">${art.bonusLabel}</div>
                  </div>
                `;
              }).join('')}
            </div>

            ${this.lastGachaFeedback ? `<div class="card highlight" style="text-align:center;font-weight:700;font-size:13px;">${this.lastGachaFeedback}</div>` : ''}
          </div>

          <button id="btn-pull-gacha" class="btn btn-primary">
            ${
              this.profile.gems >= ECONOMY.gachaSingleCostGems
                ? `${ICONS.gem(16)} Abrir baú (${ECONOMY.gachaSingleCostGems} gemas)`
                : `${ICONS.bolt(16)} Pegar 90 Gemas via Pix · R$ 2,90`
            }
          </button>
        </div>
      `;
    }

    if (this.modal === 'league') {
      const league = buildWeeklyLeague(
        this.profile.personalBestMeters,
        this.profile.leagueTierIndex,
        getWeeklyLeagueSeed(Date.now()),
      );
      const daily = getDailyRunSeed(Date.now());
      const dailyBoard = buildDailyLeaderboard(this.profile.dailyBestMeters, daily.seed);
      const list = this.leagueTab === 'weekly' ? league.entries : dailyBoard.entries;

      return `
        <div class="ui-shell ui-backdrop" style="position:fixed;z-index:35;">
          <div>
            ${this.renderTopBar()}
            <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 10px;">
              <h2 style="margin:0;font-family:var(--font-display);font-size:20px;">${this.leagueTab === 'weekly' ? `Liga ${league.tierName}` : 'Desafio Diário'}</h2>
              <button id="btn-close-modal" class="btn btn-secondary" style="width:auto;padding:7px 10px;">${ICONS.close(15)}</button>
            </div>

            <div class="grid-2" style="margin-bottom:10px;">
              <button id="tab-weekly" class="btn ${this.leagueTab === 'weekly' ? 'btn-cyan' : 'btn-secondary'}" style="padding:9px;">Semanal (50)</button>
              <button id="tab-daily" class="btn ${this.leagueTab === 'daily' ? 'btn-cyan' : 'btn-secondary'}" style="padding:9px;">Diária</button>
            </div>

            <div class="card" style="padding:9px 11px;">
              <div class="small-muted">
                ${
                  this.leagueTab === 'weekly'
                    ? `Posição: <strong>#${league.playerEntry.rank}/50</strong> · Top 10 sobe de divisão.`
                    : `Mapa do dia ${daily.dateKey} · Sua posição: <strong>#${dailyBoard.playerEntry.rank}/20</strong>`
                }
              </div>
            </div>

            <div class="leaderboard-list">
              ${list
                .map(
                  (e) => `
                <div class="lb-row ${e.isPlayer ? 'player' : ''} ${e.zone === 'promotion' ? 'promo' : e.zone === 'demotion' ? 'demo' : ''}">
                  <span>#${e.rank} ${e.name}</span>
                  <strong>${e.depthMeters.toFixed(1)}m</strong>
                </div>
              `,
                )
                .join('')}
            </div>
          </div>

          <button id="btn-league-play" class="btn btn-primary">
            ${ICONS.play(16)} ${this.leagueTab === 'weekly' ? 'Subir na liga' : 'Jogar diária'}
          </button>
        </div>
      `;
    }

    // Loja em R$ com Pix instantâneo (zero anúncio recompensado em menu — SPEC-psych #22)
    const gemTiers = getGemTierOffers();
    const extraOffers = SHOP_OFFERS.filter(
      (o) => o.category !== 'gem_tier' && o.category !== 'starter_pack',
    );
    return `
      <div class="ui-shell ui-backdrop" style="position:fixed;z-index:35;">
        <div>
          ${this.renderTopBar()}
          <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 8px;">
            <h2 style="margin:0;font-family:var(--font-display);font-size:20px;">Loja · Pix Instantâneo</h2>
            <button id="btn-close-modal" class="btn btn-secondary" style="width:auto;padding:7px 10px;">${ICONS.close(15)}</button>
          </div>

          <div class="grid-3" style="margin-bottom:12px;">
            ${gemTiers
              .map(
                (t) => `
              <div class="tier-card ${t.isBestValue ? 'best' : t.isDecoy ? 'decoy' : ''}">
                <div>
                  ${t.badge ? `<span class="badge gold">${t.badge}</span>` : '<span style="height:18px;display:block;"></span>'}
                  <div style="font-weight:700;font-size:12.5px;margin-top:5px;">${t.title}</div>
                  <div class="small-muted" style="font-size:11px;margin-top:2px;">${t.subtitle}</div>
                </div>
                <button class="btn ${t.isBestValue ? 'btn-primary' : 'btn-secondary'} shop-buy-btn" data-offer="${t.id}" style="padding:9px 6px;font-size:12px;">${t.priceDisplay}</button>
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
                <div style="font-weight:700;font-size:13.5px;margin-top:3px;">${o.title}</div>
                <div class="small-muted">${o.subtitle}</div>
              </div>
              <button class="btn btn-cyan shop-buy-btn" data-offer="${o.id}" style="width:auto;padding:9px 12px;font-size:12.5px;flex-shrink:0;">${o.priceDisplay}</button>
            </div>
          `,
            )
            .join('')}
        </div>
        ${this.toastMessage ? `<div class="card highlight" style="text-align:center;padding:8px;font-weight:600;font-size:12.5px;">${this.toastMessage}</div>` : '<div></div>'}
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
        this.showToast('Upgrade instalado');
      }
    });

    this.root.querySelector('#btn-starter-buy')?.addEventListener('click', () => {
      void this.handleBuyOffer('starter_pack_72h');
    });
    this.root.querySelector('#btn-impulse-pix')?.addEventListener('click', () => {
      void this.handleBuyOffer('impulse_revive_pack');
    });

    this.root.querySelector('#nav-gacha')?.addEventListener('click', () => {
      this.modal = 'gacha';
      this.lastGachaFeedback = '';
      this.render();
    });
    this.root.querySelector('#nav-league')?.addEventListener('click', () => {
      this.modal = 'league';
      this.render();
    });
    this.root.querySelector('#nav-shop')?.addEventListener('click', () => {
      this.modal = 'shop';
      this.render();
    });

    this.root.querySelector('#btn-close-modal')?.addEventListener('click', () => {
      this.modal = 'none';
      this.render();
    });

    this.root.querySelector('#btn-pull-gacha')?.addEventListener('click', () => {
      if (this.profile.gems < ECONOMY.gachaSingleCostGems) {
        void this.handleBuyOffer('impulse_revive_pack');
        return;
      }
      const res = buyGachaPull(this.profile, Date.now());
      if (res.success && res.result) {
        this.profile = res.profile;
        this.lastGachaFeedback = res.result.isNew
          ? `Novo artefato: ${res.result.artifact.name}`
          : `${res.result.artifact.name} (repetido: +${res.result.oreRefund} minério)`;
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
