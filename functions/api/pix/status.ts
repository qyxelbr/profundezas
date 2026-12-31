// Cloudflare Pages Function — consulta status real do pagamento Pix no Mercado Pago

interface Env {
  MP_ACCESS_TOKEN?: string;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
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

export async function onRequestGet(context: { request: Request; env: Env }): Promise<Response> {
  const token = context.env.MP_ACCESS_TOKEN;
  if (!token) {
    return jsonResponse({ error: 'Mercado Pago não configurado', code: 'MP_NOT_CONFIGURED' }, 503);
  }

  const url = new URL(context.request.url);
  const paymentId = url.searchParams.get('id')?.trim();
  if (!paymentId || !/^\d+$/.test(paymentId)) {
    return jsonResponse({ error: 'ID de pagamento inválido' }, 400);
  }

  const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = (await mpRes.json()) as {
    id?: number;
    status?: string;
    external_reference?: string;
  };

  if (!mpRes.ok) {
    return jsonResponse({ error: 'Erro ao consultar pagamento' }, 502);
  }

  return jsonResponse({
    paymentId: String(data.id ?? paymentId),
    status: data.status ?? 'pending',
    offerId: data.external_reference ?? '',
  });
}
