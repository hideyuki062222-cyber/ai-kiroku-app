// The Edge Function handler with an isolated Auth / PostgREST substitute.
const assert = require('node:assert/strict');
const A = '10000000-0000-4000-8000-000000000001';
const U = '20000000-0000-4000-8000-000000000001';
const I = '30000000-0000-4000-8000-000000000001';
const origin = 'https://nexia.example.invalid';
const email = 'staff@example.invalid';
const password = 'synthetic-password';
const calls = [];
let digest;
let state = 'none';
let denyIssue = false;
let rejectPassword = false;
const admin = {
  auth: {
    getUser: async token => token === 'test-admin-session' ? {data: {user: {id: I}}} : {error: {}},
    admin: {updateUserById: async (id, attrs) => {
      assert.equal(id, U);
      assert.deepEqual(attrs, {password});
      calls.push('change-password');
      return rejectPassword ? {error: {code: 'weak_password'}} : {data: {user: {id: U}}};
    }}
  },
  async rpc(name, p) {
    calls.push(name);
    if (name === 'issue_staff_password_recovery') {
      assert.equal(p.p_issuer, I);
      assert.equal(p.p_org, A);
      assert.equal(p.p_target, U);
      assert.match(p.p_code_hash, /^[0-9a-f]{64}$/);
      if (denyIssue) return {error: {message: 'recovery_not_allowed'}};
      digest = p.p_code_hash;
      state = 'issued';
      return {data: '2026-12-01T00:15:00Z'};
    }
    if (name === 'claim_staff_password_recovery') {
      assert.match(p.p_claim, /^[0-9a-f-]{36}$/);
      if (state !== 'issued' || p.p_code_hash !== digest || p.p_email !== email) return {data: null};
      state = 'processing';
      return {data: U};
    }
    if (name === 'finish_staff_password_recovery') {
      state = p.p_result === 'retry' ? 'issued' : p.p_result;
      return {data: true};
    }
    assert.fail('unexpected RPC');
  }
};

(async () => {
  const {createRecoveryHandler} = await import('../supabase/functions/nexia-staff-recovery/handler.mjs');
  const handler = createRecoveryHandler({admin, origin});
  async function request(payload, overrides = {}) {
    const route = 'https://edge.example.invalid/functions/v1/nexia-staff-recovery';
    return handler(new Request(route, {method: 'POST', body: JSON.stringify(payload),
      headers: {'Content-Type':'application/json', Origin: origin, ...overrides}}));
  }
  const issue = {action: 'issue', organizationId: A, targetId: U, issuerId: U};
  assert.equal((await request(issue)).status, 401);
  assert.equal((await request(issue, {Origin: 'https://other.example.invalid'})).status, 403);
  assert.equal((await request({oversize: 'a'.repeat(5000)})).status, 400);
  assert.deepEqual(calls, []);

  const signed = {Authorization: 'Bearer test-admin-session'};
  denyIssue = true;
  assert.equal((await request(issue, signed)).status, 403);
  denyIssue = false;

  const issued = await request(issue, signed);
  assert.equal(issued.status, 200);
  assert.equal(issued.headers.get('cache-control'), 'no-store');
  const payload = await issued.json();
  assert.deepEqual(Object.keys(payload), ['code', 'expiresAt']);
  assert.match(payload.code, /^(?:[0-9A-HJKMNP-TV-Z]{4}-){4}[0-9A-HJKMNP-TV-Z]{4}$/);

  const redeem = {action: 'redeem', email: email.toUpperCase(), code: payload.code.toLowerCase(), password};
  const short = await request({...redeem, password: 'short'});
  assert.deepEqual(await short.json(), {error: 'password_requirements'});
  const incorrect = await request({...redeem, email: 'other@example.invalid'});
  assert.deepEqual(await incorrect.json(), {error: 'invalid_code'});
  assert(!calls.includes('change-password'));

  rejectPassword = true;
  const weak = await request(redeem);
  assert.equal(weak.status, 422);
  assert.deepEqual(await weak.json(), {error: 'weak_password'});
  assert.equal(state, 'issued');
  rejectPassword = false;

  const results = await Promise.all([request(redeem), request(redeem)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  assert.deepEqual(await results.find(r => r.status === 200).json(), {changed: true});
  assert.equal(calls.filter(x => x === 'change-password').length, 2);
  assert.equal((await request(redeem)).status, 400);
  console.log('PASS staff password recovery handler: issue authorization, bounded input, private code, validation, safe retry and one redemption');
})().catch(error => { console.error(error); process.exitCode = 1; });
