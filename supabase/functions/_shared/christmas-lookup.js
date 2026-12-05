// Shows a Christmas code that already belongs to a paid order.
// It never creates a code, and it does not say which detail was wrong.
// The live shop calls this from a Supabase edge function, which already has
// the service role key. The static Worker cannot hold that key.

const ALLOWED_ORIGINS = new Set([
  'https://www.lumi24.org',
  'https://lumi24.org',
]);

export function allowedChristmasOrigin(origin) {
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
      ...(origin ? {
        'access-control-allow-origin': origin,
        vary: 'origin',
      } : {}),
    },
  });
}

export function christmasLookupCors(origin) {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'content-type, apikey, authorization',
    'access-control-allow-methods': 'POST, OPTIONS',
    vary: 'origin',
  };
}

function clientBucket(request) {
  const ip = request.headers.get('cf-connecting-ip')
    || request.headers.get('x-real-ip')
    || request.headers.get('x-forwarded-for')
    || 'unknown';
  return String(ip).split(',')[0].trim().slice(0, 80);
}

export async function handleChristmasLookup({ request, env, fetchImpl = globalThis.fetch }) {
  const origin = allowedChristmasOrigin(request.headers.get('origin') || '');
  if (request.method === 'OPTIONS') {
    if (!origin) return json({ found: false }, 403, '');
    return new Response(null, { status: 204, headers: christmasLookupCors(origin) });
  }
  if (request.method !== 'POST') return json({ found: false }, 405, origin);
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
        p_bucket: clientBucket(request),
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
