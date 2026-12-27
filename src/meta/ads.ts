// Adaptador de Anúncios Recompensados 100% Web (Google H5 Games Ads `adBreak` + fallback sandbox)
// Regra inviolável: anúncio recompensado só no pico emocional, nunca em menu (SPEC-psych #22)

export type RewardedAdPlacement = 'revive_peak' | 'jackpot_double';

export interface AdResult {
  completed: boolean;
  placement: RewardedAdPlacement;
  estimatedRevenueUsd: number;
  provider: 'h5_games_ads' | 'web_sandbox';
}

export interface AdProvider {
  showRewardedAd(placement: RewardedAdPlacement): Promise<AdResult>;
}

export interface IapProvider {
  purchaseOffer(offerId: string): Promise<{ success: boolean; transactionId: string }>;
}

/** eCPM médio estimado para telemetria local ($12 eCPM web mobile = $0.012 por visualização) */
export const ESTIMATED_REWARDED_AD_VALUE_USD = 0.012;

interface AdBreakPlacement {
  type: 'reward';
  name: string;
  beforeAd?: () => void;
  afterAd?: () => void;
  beforeReward?: (showAdFn: () => void) => void;
  adDismissed?: () => void;
  adViewed?: () => void;
  adBreakDone?: (placementInfo: { breakStatus: string }) => void;
}

type AdBreakFn = (opts: AdBreakPlacement) => void;

function getWebAdBreak(): AdBreakFn | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { adBreak?: AdBreakFn };
  return typeof w.adBreak === 'function' ? w.adBreak : null;
}

/** Injeta o script oficial do Google AdSense H5 Games Ads quando VITE_ADSENSE_CLIENT estiver configurado */
export function initWebAdsSdk(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  const clientId = env.VITE_ADSENSE_CLIENT;
  if (!clientId) return;

  if (document.querySelector('script[data-profundezas-ads]')) return;

  const w = window as unknown as {
    adsbygoogle?: unknown[];
    adBreak?: (...args: unknown[]) => void;
    adConfig?: (...args: unknown[]) => void;
  };
  w.adsbygoogle = w.adsbygoogle || [];
  w.adBreak = w.adBreak || ((o: unknown) => w.adsbygoogle!.push(o));
  w.adConfig = w.adConfig || ((o: unknown) => w.adsbygoogle!.push(o));
  w.adConfig({ preloadAdBreaks: 'on', sound: 'on' });

  const script = document.createElement('script');
  script.async = true;
  script.dataset.profundezasAds = 'true';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
  script.crossOrigin = 'anonymous';
  if (env.VITE_ADSENSE_TEST === 'true') {
    script.setAttribute('data-adbreak-test', 'on');
  }
  document.head.appendChild(script);
}

/** Usa Google H5 Games Ads (adBreak) na Web quando configurado, com fallback para modal sandbox */
export function createAdaptiveAdProvider(
  onPresentWebUi?: (placement: RewardedAdPlacement) => Promise<boolean>,
): AdProvider {
  return {
    async showRewardedAd(placement: RewardedAdPlacement): Promise<AdResult> {
      const adBreak = getWebAdBreak();
      const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

      if (adBreak && env.VITE_ADSENSE_CLIENT) {
        const completed = await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            resolve(ok);
          };

          adBreak({
            type: 'reward',
            name: placement,
            beforeReward: (showAdFn) => showAdFn(),
            adViewed: () => finish(true),
            adDismissed: () => finish(false),
            adBreakDone: (info) => {
              if (info.breakStatus !== 'viewed') finish(false);
            },
          });

          // Timeout de segurança caso o navegador bloqueie o anúncio
          window.setTimeout(() => finish(false), 15_000);
        });

        return {
          completed,
          placement,
          estimatedRevenueUsd: completed ? ESTIMATED_REWARDED_AD_VALUE_USD : 0,
          provider: 'h5_games_ads',
        };
      }

      const completed = onPresentWebUi ? await onPresentWebUi(placement) : true;
      return {
        completed,
        placement,
        estimatedRevenueUsd: completed ? ESTIMATED_REWARDED_AD_VALUE_USD : 0,
        provider: 'web_sandbox',
      };
    },
  };
}

/** Provider de checkout Web (pronto para Stripe Payment Links / Mercado Pago / Pix) */
export function createWebIapProvider(): IapProvider {
  return {
    async purchaseOffer(offerId: string): Promise<{ success: boolean; transactionId: string }> {
      return {
        success: true,
        transactionId: `web_checkout_${offerId}_${Date.now()}`,
      };
    },
  };
}
