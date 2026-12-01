// Isolated PostgreSQL. No production accounts or Supabase API requests.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {PGlite} = require(process.env.PGLITE_PATH || '@electric-sql/pglite');

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [A, B, I, J, U, V, W] = [1,2,11,12,21,22,23].map(id);
const email = 'recovery-test@example.invalid';
const h = n => n.toString(16).padStart(64, '0');
const db = new PGlite();
const q = async (sql, parameters) => (await db.query(sql, parameters)).rows;
const issue = (org, issuer, target, code) => q('select issue_staff_password_recovery($1,$2,$3,$4) expires', [org, issuer, target, h(code)]);
const claim = async (code, emailAddress, nonce) => (await q('select claim_staff_password_recovery($1,$2,$3) target', [h(code), emailAddress, id(nonce)]))[0].target;
const finish = async (nonce, outcome) => (await q('select finish_staff_password_recovery($1,$2) done', [id(nonce),outcome]))[0].done;

(async () => {
  try {
    await db.exec(fs.readFileSync('tests/fixtures/facility_editor_schema.sql', 'utf8'));
    await db.exec("alter table auth.users add column deleted_at timestamptz, add column banned_until timestamptz, add column encrypted_password text default 'synthetic'");
    for (const u of [I,J,U,V,W]) await q('insert into auth.users(id,email) values($1,$2)', [u,u === U ? email : u + '@example.invalid']);
    for (const org of [A,B]) await q('insert into public.organizations(id,name,join_code,created_by) values($1,$2,$3,$4)', [org,org,org,I]);
    for (const [org,user,role] of [[A,I,'admin'],[A,U,'staff'],[B,J,'admin'],[B,V,'staff'],[A,W,'staff'],[B,W,'staff']]) {
      await q('insert into public.organization_members(organization_id,user_id,role,staff_name) values($1,$2,$3,$4)',[org,user,role,'合成職員']);
    }
    const permissionsBefore = await q('select * from public.organization_members order by organization_id,user_id');
    await db.exec(fs.readFileSync('supabase/migrations/20261201132500_staff_password_recovery.sql','utf8'));
    assert.deepEqual(await q('select * from public.organization_members order by organization_id,user_id'), permissionsBefore);
    for (const role of ['anon','authenticated']) {
      await db.exec('reset role; set role ' + role);
      await assert.rejects(() => issue(A,I,U,1), /permission denied/);
      await assert.rejects(() => claim(1,email,70), /permission denied/);
      await assert.rejects(() => finish(70,'used'), /permission denied/);
    }

    await db.exec('reset role; set role service_role');
    await assert.rejects(() => issue(A,U,U,1), /recovery_not_allowed/);
    await assert.rejects(() => issue(A,I,V,1), /recovery_not_allowed/);
    await assert.rejects(() => issue(A,I,I,1), /recovery_not_allowed/);
    await assert.rejects(() => issue(A,I,W,1), /recovery_not_allowed/);
    await assert.rejects(() => issue(A,W,U,1), /recovery_not_allowed/);
    await issue(A,I,U,1);
    assert.equal(await claim(1,'different@example.invalid',70),null);
    await issue(A,I,U,2);
    assert.equal(await claim(1,email,70),null);
    assert.equal(await claim(2,email,71),U);
    assert.equal(await claim(2,email,72),null);
    await assert.rejects(() => issue(A,I,U,3), /recovery_processing/);

    await db.exec('reset role');
    await assert.rejects(() => q("update public.organization_members set role='admin' where user_id=$1",[U]),/再設定の処理中/);
    await assert.rejects(() => q("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'staff')",[B,U]),/再設定の処理中/);
    await db.exec('set role service_role');
    assert.equal(await finish(72,'used'),false);
    assert.equal(await finish(71,'retry'),true);
    assert.equal(await claim(2,email,73),U);
    assert.equal(await finish(73,'used'),true);
    assert.equal(await claim(2,email,74),null);

    await issue(A,I,U,3);
    await db.exec('reset role');
    await q("update private.staff_password_recovery set expires_at=clock_timestamp()-interval '1 minute' where code_hash=$1",[h(3)]);
    await db.exec('set role service_role');
    assert.equal(await claim(3,email,75),null);
    await issue(A,I,U,4);
    await db.exec('reset role');
    await q('update auth.users set email=$2 where id=$1',[U,'updated@example.invalid']);
    await db.exec('set role service_role');
    assert.equal(await claim(4,email,76),null);
    assert.equal(await claim(4,'updated@example.invalid',76),null);
    await issue(A,I,U,5);
    await assert.rejects(() => issue(A,I,U,6),/recovery_rate_limited/);
    await db.exec('reset role');
    await q("update public.organization_members set role='staff' where user_id=$1",[I]);
    await db.exec('set role service_role');
    assert.equal(await claim(5,'updated@example.invalid',77),null);
    console.log('PASS staff password recovery database: existing roles, RPC grants, single facility scope, one use, expiry, email and role changes, rate limit');
  } finally {
    await db.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
