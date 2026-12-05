import { handleChristmasLookup } from '../_shared/christmas-lookup.js';

// The shop page calls this without a login. The email and order reference
// are the proof. Supabase injects SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.

Deno.serve((request) => handleChristmasLookup({
  request,
  env: {
    SUPABASE_URL: Deno.env.get('SUPABASE_URL') || '',
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  },
}));
