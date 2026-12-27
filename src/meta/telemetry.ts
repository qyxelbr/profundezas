// Telemetria local de funil e receita (ARPDAU, conversão, eCPM de anúncios recompensados)

export type TelemetryEventType =
  | 'run_started'
  | 'run_finished'
  | 'near_miss'
  | 'revive_ad_completed'
  | 'revive_gem_purchased'
  | 'upgrade_bought'
  | 'gacha_pull'
  | 'offer_shown'
  | 'offer_purchased';

export interface TelemetryEvent {
  type: TelemetryEventType;
  timestampMs: number;
  payload?: Record<string, string | number | boolean>;
}

export interface FunnelMetrics {
  runsStarted: number;
  runsFinished: number;
  nearMisses: number;
  rewardedAdsWatched: number;
  gemRevives: number;
  offersShown: number;
  offersPurchased: number;
  estimatedAdRevenueUsd: number;
  estimatedIapRevenueUsd: number;
}

export function createEmptyMetrics(): FunnelMetrics {
  return {
    runsStarted: 0,
    runsFinished: 0,
    nearMisses: 0,
    rewardedAdsWatched: 0,
    gemRevives: 0,
    offersShown: 0,
    offersPurchased: 0,
    estimatedAdRevenueUsd: 0,
    estimatedIapRevenueUsd: 0,
  };
}

export function applyTelemetryEvent(metrics: FunnelMetrics, event: TelemetryEvent): FunnelMetrics {
  const next = { ...metrics };
  switch (event.type) {
    case 'run_started':
      next.runsStarted += 1;
      break;
    case 'run_finished':
      next.runsFinished += 1;
      break;
    case 'near_miss':
      next.nearMisses += 1;
      break;
    case 'revive_ad_completed':
      next.rewardedAdsWatched += 1;
      next.estimatedAdRevenueUsd += Number(event.payload?.revenueUsd ?? 0);
      break;
    case 'revive_gem_purchased':
      next.gemRevives += 1;
      break;
    case 'offer_shown':
      next.offersShown += 1;
      break;
    case 'offer_purchased':
      next.offersPurchased += 1;
      next.estimatedIapRevenueUsd += Number(event.payload?.priceBrl ?? event.payload?.priceUsd ?? 0);
      break;
    default:
      break;
  }
  return next;
}
