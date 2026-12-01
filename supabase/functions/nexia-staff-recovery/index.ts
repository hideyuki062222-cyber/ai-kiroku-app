import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { createRecoveryHandler } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL');
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !key) throw new Error('Auth service is not configured');

const admin = createClient(url, key, {
  auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
  global: {fetch: (input, options) => fetch(input, {...options, signal: AbortSignal.timeout(12_000)})}
});

Deno.serve(createRecoveryHandler({admin, origin: 'https://hideyuki062222-cyber.github.io'}));
