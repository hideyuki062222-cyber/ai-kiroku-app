begin;
set local lock_timeout = '5s';

-- Keep saved entry tags and quick input keys stable when a category is renamed.
create table public.handoff_categories (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  category_key text not null default gen_random_uuid()::text,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  sort_order integer not null default 1000,
  primary key (organization_id, category_key),
  unique (organization_id, name)
);

alter table public.handoff_categories enable row level security;
revoke all on public.handoff_categories from public, anon, authenticated;
grant select on public.handoff_categories to authenticated;
grant insert (organization_id, name), update (name) on public.handoff_categories to authenticated;

create policy handoff_categories_read on public.handoff_categories for select to authenticated using (
  private.is_org_member(organization_id)
  and exists (select 1 from public.organizations o where o.id=organization_id and o.is_active)
);
create policy handoff_categories_add on public.handoff_categories for insert to authenticated
  with check (private.can_edit_facility(organization_id,'handoff_settings'));
create policy handoff_categories_rename on public.handoff_categories for update to authenticated
  using (private.can_edit_facility(organization_id,'handoff_settings'))
  with check (private.can_edit_facility(organization_id,'handoff_settings'));

create function private.handoff_initial_categories() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['食事','入浴','排泄','服薬','体調','睡眠','受診','予定','コール','物品','家族連絡','その他']::text[];
$$;
revoke all on function private.handoff_initial_categories() from public,anon,authenticated;

insert into public.handoff_categories(organization_id,category_key,name,sort_order)
select organization.id, item.key, item.key, item.ord::integer
from public.organizations organization
cross join unnest(private.handoff_initial_categories()) with ordinality as item(key,ord);

-- Preserve categories found only in old templates or past posts, without rewriting either.
insert into public.handoff_categories(organization_id,category_key,name)
select legacy.organization_id, legacy.key, legacy.key
from (
  select organization_id,category as key from public.handoff_quick_inputs
  union
  select e.organization_id, unnest(e.categories) from public.handoff_entries e
) legacy
where legacy.key=btrim(legacy.key) and char_length(legacy.key) between 1 and 40
on conflict (organization_id,category_key) do nothing;

create function private.seed_handoff_categories() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.handoff_categories(organization_id,category_key,name,sort_order)
  select new.id,item.key,item.key,item.ord::integer
  from unnest(private.handoff_initial_categories()) with ordinality as item(key,ord);
  return new;
end $$;
revoke all on function private.seed_handoff_categories() from public,anon,authenticated;
create trigger seed_handoff_categories after insert on public.organizations
  for each row execute function private.seed_handoff_categories();

alter table public.handoff_quick_inputs add constraint handoff_quick_inputs_catalog_fk
  foreign key (organization_id,category)
  references public.handoff_categories(organization_id,category_key);

-- Preserve the current delegated editor guard; the catalog FK replaces its fixed category list.
CREATE OR REPLACE FUNCTION private.guard_facility_edit()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_org uuid;v_feature text;v_allowed text[];
begin
 -- Preserve trusted maintenance roles; anonymous/authenticated API callers never take this path.
 if private.is_trusted_facility_maintenance() then if TG_OP='DELETE' then return old;end if;return new;end if;
 v_org:=case when TG_OP in ('UPDATE','DELETE') then old.organization_id else new.organization_id end;
 if TG_OP='UPDATE' and new.organization_id is distinct from old.organization_id and not(private.is_org_admin(old.organization_id) and private.is_org_admin(new.organization_id)) then raise exception 'immutable_facility_fields' using errcode='42501';end if;
 if TG_TABLE_NAME='client_service_slots' then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_org::text||'/'||new.client_id::text,913));
 end if;
 if private.is_org_admin(v_org) then if TG_OP='DELETE' then return old;end if;return new;end if;
 v_feature:=case TG_TABLE_NAME when 'clients' then 'resident_info' when 'handoff_quick_inputs' then 'handoff_settings' when 'meal_profiles' then 'meal_settings' when 'client_service_slots' then 'assignment_settings' end;
 perform private.lock_facility_editor(v_org,v_feature);
 if TG_OP='DELETE' then
  if TG_TABLE_NAME<>'handoff_quick_inputs' then raise exception 'editor_delete_not_allowed' using errcode='42501'; end if;
  return old;
 end if;
 if TG_TABLE_NAME='clients' then
  v_allowed:=array['display_name','room_number','updated_at'];
  if private.has_facility_permission(v_org,'resident_info',true) then v_allowed:=v_allowed||array['usual','trait','caution','communication','support_method'];end if;
  if not new.is_active or length(trim(new.display_name)) not between 1 and 80 or length(trim(new.room_number)) not between 1 and 40 then raise exception 'invalid_resident_edit';end if;
  if TG_OP='INSERT' and (coalesce(new.usual,'')<>'' or coalesce(new.trait,'')<>'' or coalesce(new.caution,'')<>'' or coalesce(new.communication,'')<>'' or coalesce(new.support_method,'')<>'' or new.care_intro_text is distinct from '指示内容確認しました。前回のサービス記録確認しました。') then raise exception 'resident_basic_fields_only' using errcode='42501';end if;
 elsif TG_TABLE_NAME='handoff_quick_inputs' then
  v_allowed:=array['label','category','sort_order'];
 elsif TG_TABLE_NAME='client_service_slots' then
  v_allowed:=array['label','note','days_of_week','sort_order','is_active','service_contents','updated_at'];
  if TG_OP='INSERT' and (new.service_time>=time '24:00' or extract(second from new.service_time)<>0) then raise exception 'invalid_service_settings';end if;
  if not new.days_of_week <@ array[0,1,2,3,4,5,6]::smallint[] or length(new.label)>200 or length(new.note)>1000 then raise exception 'invalid_service_settings';end if;
 elsif TG_TABLE_NAME='meal_profiles' then
  v_allowed:=array['start_date','end_date','food_form','rice_morning','rice_lunch','rice_evening','morning','lunch','evening','weekdays','note','revision','updated_at','updated_by','morning_kind','lunch_kind','evening_kind','morning_quantity','lunch_quantity','evening_quantity'];
 end if;
 if TG_OP='UPDATE' and (to_jsonb(new)-v_allowed) is distinct from (to_jsonb(old)-v_allowed) then raise exception 'immutable_facility_fields' using errcode='42501';end if;
 if TG_OP='INSERT' and TG_TABLE_NAME in ('clients','handoff_quick_inputs','client_service_slots') then new.created_at:=clock_timestamp();end if;
 return new;
end $function$;

commit;
