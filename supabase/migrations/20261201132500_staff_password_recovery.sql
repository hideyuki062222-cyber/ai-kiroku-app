-- Administrator-issued, single-use password codes for active, single-facility staff.
begin;
set local lock_timeout = '5s';

create table private.staff_password_recovery (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  target_id uuid not null,
  issuer_id uuid not null,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  email_hash text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  state text not null default 'issued' check (state in ('issued','processing','used','failed','replaced')),
  claim_id uuid unique,
  claimed_at timestamptz,
  finished_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 3)
);
alter table private.staff_password_recovery enable row level security;
revoke all on private.staff_password_recovery from public, anon, authenticated, service_role;
create index staff_recovery_issuer_date on private.staff_password_recovery (issuer_id, issued_at);
create index staff_recovery_target_date on private.staff_password_recovery (target_id, issued_at);

-- Keep membership or role changes ordered with the authorization check at redemption.
create function private.staff_recovery_lock(p_users uuid[]) returns void
language sql set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(users.id::text, 620261201))
  from (select distinct id from unnest(p_users) as u(id) where id is not null order by id) users
$$;
revoke all on function private.staff_recovery_lock(uuid[]) from public, anon, authenticated, service_role;

create function private.staff_recovery_scope(p_org uuid, p_issuer uuid, p_target uuid) returns boolean
language sql stable set search_path = '' as $$
  select p_issuer <> p_target
    and exists (select 1 from public.organizations where id = p_org and is_active)
    and exists (select 1 from public.organization_members where organization_id = p_org and user_id = p_issuer and role = 'admin')
    and exists (select 1 from public.organization_members where organization_id = p_org and user_id = p_target and role = 'staff')
    and not exists (select 1 from public.organization_members where organization_id <> p_org and user_id = p_target)
$$;
revoke all on function private.staff_recovery_scope(uuid,uuid,uuid) from public, anon, authenticated, service_role;

create function private.guard_staff_recovery_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_users uuid[];
begin
  if TG_OP = 'UPDATE' and (new.user_id, new.organization_id, new.role) is not distinct from (old.user_id, old.organization_id, old.role) then
    return new;
  end if;
  v_users := case TG_OP when 'INSERT' then array[new.user_id] when 'DELETE' then array[old.user_id]
    else array[old.user_id, new.user_id] end;
  perform private.staff_recovery_lock(v_users);
  if exists (
    select 1 from private.staff_password_recovery
    where state = 'processing' and claimed_at > clock_timestamp() - interval '2 minutes'
      and (target_id = any(v_users) or issuer_id = any(v_users))
  ) then
    raise exception 'パスワード再設定の処理中です。少し待ってから再度お試しください。';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function private.guard_staff_recovery_membership() from public, anon, authenticated, service_role;
create trigger guard_staff_recovery_membership
before insert or delete or update of user_id, organization_id, role on public.organization_members
for each row execute function private.guard_staff_recovery_membership();

-- The public RPCs are callable only from the Edge Function's service role. The
-- browser never obtains administrative credentials or a recovery login session.
create function public.issue_staff_password_recovery(p_org uuid, p_issuer uuid, p_target uuid, p_code_hash text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz;
  v_email text;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid_recovery_input'; end if;
  perform private.staff_recovery_lock(array[p_issuer, p_target]);
  v_now := clock_timestamp();
  if not coalesce(private.staff_recovery_scope(p_org, p_issuer, p_target), false) then
    raise exception 'recovery_not_allowed';
  end if;
  select lower(btrim(email)) into v_email from auth.users where id = p_target
    and nullif(encrypted_password, '') is not null and deleted_at is null
    and (banned_until is null or banned_until <= v_now);
  if nullif(v_email, '') is null then raise exception 'recovery_not_allowed'; end if;

  if exists (select 1 from private.staff_password_recovery where target_id = p_target
       and state = 'processing' and claimed_at > v_now - interval '2 minutes') then
    raise exception 'recovery_processing';
  end if;

  if (select count(*) from private.staff_password_recovery where issuer_id = p_issuer and issued_at > v_now - interval '15 minutes') >= 10
     or (select count(*) from private.staff_password_recovery where target_id = p_target and issued_at > v_now - interval '15 minutes') >= 5 then
    raise exception 'recovery_rate_limited';
  end if;

  update private.staff_password_recovery set state = 'replaced', finished_at = v_now
  where target_id = p_target and (state = 'issued' or state = 'processing');
  insert into private.staff_password_recovery(organization_id, target_id, issuer_id, code_hash, email_hash, issued_at, expires_at)
  values(p_org, p_target, p_issuer, p_code_hash, encode(sha256(convert_to(v_email, 'UTF8')), 'hex'), v_now, v_now + interval '15 minutes');
  return v_now + interval '15 minutes';
end
$$;

create function public.claim_staff_password_recovery(p_code_hash text, p_email text, p_claim uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_row private.staff_password_recovery%rowtype;
  v_now timestamptz;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_code_hash is null or p_email is null or p_claim is null then return null; end if;
  select * into v_row from private.staff_password_recovery where code_hash = p_code_hash;
  if not found or v_row.state <> 'issued' then return null; end if;
  perform private.staff_recovery_lock(array[v_row.issuer_id, v_row.target_id]);
  v_now := clock_timestamp();
  if not coalesce(private.staff_recovery_scope(v_row.organization_id, v_row.issuer_id, v_row.target_id), false) then return null; end if;
  if v_row.email_hash <> encode(sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex')
     or not exists (
       select 1 from auth.users u where u.id = v_row.target_id and u.deleted_at is null and nullif(u.encrypted_password, '') is not null
       and (u.banned_until is null or u.banned_until <= v_now)
       and v_row.email_hash = encode(sha256(convert_to(lower(btrim(u.email)), 'UTF8')), 'hex')
     ) then return null; end if;
  update private.staff_password_recovery set state = 'processing', claim_id = p_claim,
    claimed_at = v_now, attempts = attempts + 1
  where id = v_row.id and state = 'issued' and expires_at > v_now and attempts < 3
  returning target_id into v_row.target_id;
  return v_row.target_id;
end
$$;

create function public.finish_staff_password_recovery(p_claim uuid, p_result text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_result is null or p_result not in ('used','failed','retry') then raise exception 'invalid_recovery_result'; end if;
  update private.staff_password_recovery set
    state = case when p_result = 'retry' then case when attempts < 3 and expires_at > clock_timestamp() then 'issued' else 'failed' end else p_result end,
    finished_at = clock_timestamp(), claim_id = null
  where claim_id = p_claim and state = 'processing';
  return found;
end
$$;

revoke all on function public.issue_staff_password_recovery(uuid,uuid,uuid,text),
  public.claim_staff_password_recovery(text,text,uuid),
  public.finish_staff_password_recovery(uuid,text) from public, anon, authenticated;
grant execute on function public.issue_staff_password_recovery(uuid,uuid,uuid,text),
  public.claim_staff_password_recovery(text,text,uuid),
  public.finish_staff_password_recovery(uuid,text) to service_role;
commit;
