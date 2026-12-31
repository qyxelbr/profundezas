// Cloudflare Pages Function — cria sessão Checkout Pro (Cartão + Saldo MP + Pix) para PROFUNDEZAS

interface Env {
  MP_ACCESS_TOKEN?: string;
}

const PRICES: Record<string, { title: string; amount: number }> = {
  gems_small: { title: 'PROFUNDEZAS - Bolsa de Gemas (120)', amount: 9.9 },
  gems_medium_decoy: { title: 'PROFUNDEZAS - Baú de Gemas (520)', amount: 39.9 },
  gems_large_value: { title: 'PROFUNDEZAS - Cofre Abissal (1350)', amount: 49.9 },
  starter_pack_72h: { title: 'PROFUNDEZAS - Pack do Perfurador 72h', amount: 12.9 },
  season_pass_s1: { title: 'PROFUNDEZAS - Passe de Temporada S1', amount: 29.9 },
  vip_monthly: { title: 'PROFUNDEZAS - Clube Subterrâneo VIP', amount: 19.9 },
  energy_refill_small: { title: 'PROFUNDEZAS - Carga Térmica (+5 Energia)', amount: 4.9 },
  impulse_revive_pack: { title: 'PROFUNDEZAS - Resgate Relâmpago (90 Gemas + 3 Energia)', amount: 2.9 },
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS_HEADERS },
  });
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const token = context.env.MP_ACCESS_TOKEN;
  if (!token) return json({ error: 'Mercado Pago não configurado' }, 503);

  let body: { offerId?: string };
  try {
    body = (await context.request.json()) as { offerId?: string };
  } catch {
    return json({ error: 'JSON inválido' }, 400);
  }

  const offerId = body.offerId ?? '';
  const offer = PRICES[offerId];
  if (!offer) return json({ error: 'Oferta inválida' }, 400);

  const origin = new URL(context.request.url).origin;
  const mpRes = await fetch('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      items: [
        {
          id: offerId,
          title: offer.title,
          quantity: 1,
          currency_id: 'BRL',
          unit_price: offer.amount,
        },
      ],
      external_reference: offerId,
      back_urls: {
        success: `${origin}/?mp_status=approved&offer=${encodeURIComponent(offerId)}`,
        pending: `${origin}/?mp_status=pending&offer=${encodeURIComponent(offerId)}`,
        failure: `${origin}/?mp_status=failure`,
      },
      auto_return: 'approved',
    }),
  });

  const data = (await mpRes.json()) as { init_point?: string; message?: string };
  if (!mpRes.ok || !data.init_point) {
    return json({ error: data.message ?? 'Erro ao criar Checkout Pro' }, 502);
  }

  return json({ checkoutUrl: data.init_point });
}
