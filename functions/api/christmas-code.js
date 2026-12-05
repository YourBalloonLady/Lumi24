// Shows a Christmas code that already belongs to a paid order.
// It never creates a code, and it does not say which detail was wrong.

const ALLOWED_ORIGINS = new Set([
  'https://www.lumi24.org',
  'https://lumi24.org',
]);

function allowedOrigin(origin) {
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return '';
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...(origin ? { 'access-control-allow-origin': origin } : {}),
    },
  });
}

export async function onRequestOptions(context) {
  const origin = allowedOrigin(context.request.headers.get('origin') || '');
  if (!origin) return json({ found: false }, 403, '');
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetchImpl = context.fetchImpl || globalThis.fetch;
  const origin = allowedOrigin(request.headers.get('origin') || '');
  if (!origin) return json({ found: false }, 403, '');

  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ found: false }, 400, origin);
  }

  if (String(body?.company || '').trim()) {
    return json({ found: false }, 200, origin);
  }

  const supabaseUrl = String(env?.SUPABASE_URL || '').replace(/\/$/, '');
  const serviceRoleKey = env?.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ found: false }, 503, origin);
  }

  const ip = request.headers.get('cf-connecting-ip')
    || request.headers.get('x-forwarded-for')
    || 'unknown';
  const bucket = String(ip).split(',')[0].trim().slice(0, 80);

  let payload;
  try {
    const response = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/christmas_lookup_proof`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        p_email: String(body?.email || '').slice(0, 200),
        p_reference: String(body?.reference || '').slice(0, 40),
        p_bucket: bucket,
      }),
    });
    if (!response.ok) return json({ found: false }, 503, origin);
    payload = await response.json();
  } catch {
    return json({ found: false }, 503, origin);
  }

  if (!payload?.found || !payload.code) {
    return json({ found: false, limited: payload?.limited === true }, 200, origin);
  }

  return json({
    found: true,
    code: payload.code,
    share_url: payload.share_url,
  }, 200, origin);
}
