const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const codePattern = /^[0-9A-HJKMNP-TV-Z]{20}$/;
const encoder = new TextEncoder();

async function readPayload(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let data = '';
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return JSON.parse(data + decoder.decode());
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return null;
      }
      data += decoder.decode(value, {stream: true});
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function hashCode(code) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(code));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export function createRecoveryHandler({admin, origin}) {
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'OPTIONS, POST',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Origin'
  };
  const reply = (status, payload) => new Response(JSON.stringify(payload), {status, headers});
  const fail = (status, error) => reply(status, {error});

  async function issue(request, payload) {
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return fail(401, 'login_required');
    const {data, error} = await admin.auth.getUser(token);
    if (error || !data?.user?.id || data.user.is_anonymous) return fail(401, 'login_required');
    if (typeof payload.organizationId !== 'string' || !uuid.test(payload.organizationId)
        || typeof payload.targetId !== 'string' || !uuid.test(payload.targetId)) return fail(400, 'invalid_input');

    const code = Array.from(crypto.getRandomValues(new Uint8Array(20)), value => alphabet[value & 31]).join('');
    const {data: expiresAt, error: rpcError} = await admin.rpc('issue_staff_password_recovery', {
      p_org: payload.organizationId,
      p_issuer: data.user.id,
      p_target: payload.targetId,
      p_code_hash: await hashCode(code)
    });
    if (rpcError?.message === 'recovery_not_allowed') return fail(403, 'recovery_not_allowed');
    if (rpcError?.message === 'recovery_rate_limited') return fail(429, 'recovery_rate_limited');
    if (rpcError?.message === 'recovery_processing') return fail(409, 'recovery_processing');
    if (rpcError || typeof expiresAt !== 'string') return fail(503, 'temporarily_unavailable');
    return reply(200, {code: code.match(/.{4}/g).join('-'), expiresAt});
  }

  async function redeem(payload) {
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const code = typeof payload.code === 'string' ? payload.code.normalize('NFKC').replace(/[\s-]+/g, '').toUpperCase() : '';
    const password = typeof payload.password === 'string' ? payload.password : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email) || !codePattern.test(code)) {
      return fail(400, 'invalid_code');
    }
    if (Array.from(password).length < 12 || encoder.encode(password).byteLength > 72 || !password.trim()) {
      return fail(400, 'password_requirements');
    }

    const claim = crypto.randomUUID();
    const {data: targetId, error} = await admin.rpc('claim_staff_password_recovery', {
      p_code_hash: await hashCode(code), p_email: email, p_claim: claim
    });
    if (error) return fail(503, 'temporarily_unavailable');
    if (typeof targetId !== 'string' || !uuid.test(targetId)) return fail(400, 'invalid_code');

    let result = 'failed';
    let detail = 'issue_new_code';
    try {
      const updated = await admin.auth.admin.updateUserById(targetId, {password});
      if (!updated.error && updated.data?.user?.id === targetId) {
        result = 'used';
      } else if (['weak_password', 'same_password'].includes(updated.error?.code)) {
        result = 'retry';
        detail = updated.error.code;
      }
    } catch {
      // The auth service may have accepted the update. The current code stays consumed.
    }
    try {
      await admin.rpc('finish_staff_password_recovery', {p_claim: claim, p_result: result});
    } catch {
      // A processing code is never accepted by claim, even if completion cannot be recorded.
    }
    return result === 'used' ? reply(200, {changed: true}) : fail(result === 'retry' ? 422 : 503, detail);
  }

  return async request => {
    if (request.headers.get('origin') !== origin) return fail(403, 'origin_not_allowed');
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
    if (request.method !== 'POST') return fail(405, 'method_not_allowed');
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      return fail(415, 'invalid_input');
    }
    const payload = await readPayload(request);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail(400, 'invalid_input');
    try {
      if (payload.action === 'issue') return await issue(request, payload);
      if (payload.action === 'redeem') return await redeem(payload);
      return fail(400, 'invalid_input');
    } catch {
      return fail(503, 'temporarily_unavailable');
    }
  };
}
