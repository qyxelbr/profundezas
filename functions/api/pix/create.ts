// Cloudflare Pages Function — cria pagamento Pix real na API do Mercado Pago (Qyxel)
// Nunca confia no preço enviado pelo cliente: valida sempre na tabela oficial abaixo.

interface Env {
  MP_ACCESS_TOKEN?: string;
}

const SERVER_OFFER_PRICES_BRL: Record<string, { title: string; amount: number }> = {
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const token = context.env.MP_ACCESS_TOKEN;
  if (!token) {
    return jsonResponse(
      {
        error: 'Mercado Pago não configurado no servidor.',
        code: 'MP_NOT_CONFIGURED',
      },
      503,
    );
  }

  let body: { offerId?: string; email?: string };
  try {
    body = (await context.request.json()) as { offerId?: string; email?: string };
  } catch {
    return jsonResponse({ error: 'JSON inválido' }, 400);
  }

  const offerId = body.offerId ?? '';
  const offer = SERVER_OFFER_PRICES_BRL[offerId];
  if (!offer) {
    return jsonResponse({ error: 'Oferta inválida' }, 400);
  }

  const payerEmail =
    body.email && body.email.includes('@') ? body.email.trim() : 'jogador@profundezas.qyxel.com.br';
  const idempotencyKey = `prof_${offerId}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const mpRes = await fetch('https://api.mercadopago.com/v1/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      transaction_amount: offer.amount,
      description: offer.title,
      payment_method_id: 'pix',
      external_reference: offerId,
      payer: {
        email: payerEmail,
      },
    }),
  });

  const data = (await mpRes.json()) as {
    id?: number;
    status?: string;
    message?: string;
    point_of_interaction?: {
      transaction_data?: {
        qr_code?: string;
        qr_code_base64?: string;
        ticket_url?: string;
      };
    };
  };

  if (!mpRes.ok || !data.id) {
    return jsonResponse(
      {
        error: data.message ?? 'Falha ao gerar cobrança Pix no Mercado Pago',
        code: 'MP_ERROR',
      },
      502,
    );
  }

  const txData = data.point_of_interaction?.transaction_data;
  return jsonResponse({
    paymentId: String(data.id),
    status: data.status ?? 'pending',
    offerId,
    amountBrl: offer.amount,
    qrCode: txData?.qr_code ?? '',
    qrCodeBase64: txData?.qr_code_base64 ?? '',
    ticketUrl: txData?.ticket_url ?? '',
  });
}
