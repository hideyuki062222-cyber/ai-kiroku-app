create table public.attendance_shift_patterns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 30),
  start_minute smallint not null check (start_minute between 0 and 1439),
  end_minute smallint not null check (end_minute > start_minute and end_minute <= 2880),
  break_minutes smallint not null check (break_minutes between 0 and least(1440, end_minute - start_minute)),
  is_active boolean not null default true
);

create unique index attendance_shift_patterns_active_name
  on public.attendance_shift_patterns (organization_id, lower(name)) where is_active;
create index attendance_shift_patterns_by_org on public.attendance_shift_patterns (organization_id, id);

alter table public.attendance_shift_patterns enable row level security;
revoke all on public.attendance_shift_patterns from public, anon, authenticated;
grant select on public.attendance_shift_patterns to authenticated;
grant insert (organization_id, name, start_minute, end_minute, break_minutes)
  on public.attendance_shift_patterns to authenticated;
grant update (is_active) on public.attendance_shift_patterns to authenticated;

create policy attendance_shift_patterns_read on public.attendance_shift_patterns
  for select to authenticated using (
    private.is_org_member(organization_id)
    and exists (select 1 from public.organizations o where o.id = organization_id and o.is_active)
  );

create policy attendance_shift_patterns_add on public.attendance_shift_patterns
  for insert to authenticated with check (
    is_active and private.is_org_admin(organization_id)
    and exists (select 1 from public.organizations o where o.id = organization_id and o.is_active)
  );

-- Keep original pattern IDs and names available for historical attendance rows.
create policy attendance_shift_patterns_retire on public.attendance_shift_patterns
  for update to authenticated using (
    is_active and private.is_org_admin(organization_id)
  ) with check (
    not is_active and private.is_org_admin(organization_id)
    and exists (select 1 from public.organizations o where o.id = organization_id and o.is_active)
  );
