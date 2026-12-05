// Kept so a Pages-style host can still call the same lookup.
// The live lumi24 Worker does not run this file. The shop page calls the
// Supabase function christmas-code-lookup instead.

import { handleChristmasLookup } from '../../supabase/functions/_shared/christmas-lookup.js';

export function onRequestOptions(context) {
  return handleChristmasLookup({
    request: new Request(context.request.url, { method: 'OPTIONS', headers: context.request.headers }),
    env: context.env,
  });
}

export function onRequestPost(context) {
  return handleChristmasLookup({
    request: context.request,
    env: context.env,
    fetchImpl: context.fetchImpl,
  });
}
