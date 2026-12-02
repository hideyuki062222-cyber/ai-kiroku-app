begin;
set local lock_timeout = '5s';

alter table public.handoff_entries add column categorized_items jsonb;
alter table public.handoff_activity
  add column previous_items jsonb,
  add column revised_items jsonb;

-- body remains the plain-text representation used by older clients and exports.
create function private.validate_handoff_categorized_items() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  item jsonb;
  flat_items text;
  item_tags text[];
begin
  if new.categorized_items is null then return new; end if;
  if jsonb_typeof(new.categorized_items) is distinct from 'array'
    or jsonb_array_length(new.categorized_items) not between 1 and 250 then
    raise exception 'invalid_categorized_items';
  end if;

  for item in select value from jsonb_array_elements(new.categorized_items) loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'category') is distinct from 'string'
      or jsonb_typeof(item->'text') is distinct from 'string'
      or item - 'category' - 'text' <> '{}'::jsonb
      or char_length(btrim(item->>'text', E' \t\r\n')) not between 1 and 500
      or not exists (
        select 1 from public.handoff_categories c
        where c.organization_id=new.organization_id and c.category_key=item->>'category'
      ) then
      raise exception 'invalid_categorized_items';
    end if;
  end loop;

  select string_agg(value->>'text', E'\n' order by ord), array_agg(distinct value->>'category')
    into flat_items,item_tags
  from jsonb_array_elements(new.categorized_items) with ordinality as items(value,ord);
  if not (new.categories @> item_tags and new.categories <@ item_tags)
    or (new.body<>flat_items and right(new.body,char_length(flat_items)+1)<>E'\n'||flat_items) then
    raise exception 'invalid_categorized_items';
  end if;
  return new;
end $$;
revoke all on function private.validate_handoff_categorized_items() from public,anon,authenticated;
create trigger handoff_validate_categorized_items
before insert or update of body,categories,categorized_items on public.handoff_entries
for each row execute function private.validate_handoff_categorized_items();

create function private.handoff_change_content(
  p_org uuid, p_entry uuid, p_action text, p_expected_revision bigint, p_request_id uuid, p_text text, p_items jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_actor_staff uuid;
  v_entry public.handoff_entries%rowtype;
  v_event public.handoff_activity%rowtype;
  v_text text := btrim(coalesce(p_text, ''), E' \t\r\n');
  v_at timestamptz;
  v_items jsonb;
  v_categories text[];
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select m.staff_name, s.id into v_name, v_actor_staff
  from public.organization_members m
  left join public.organization_staff s on s.organization_id=m.organization_id and s.linked_user_id=m.user_id
  where m.organization_id=p_org and m.user_id=v_uid;
  if not found then raise exception 'organization_membership_required'; end if;
  if not exists(select 1 from public.organizations o where o.id=p_org and o.is_active) then
    raise exception 'organization_inactive';
  end if;
  if p_request_id is null or p_expected_revision is null or p_expected_revision<0
     or p_action is null or p_action not in ('corrected','supplemented')
     or char_length(v_text) not between 1 and (case when p_action='corrected' then 500 else 300 end) then
    raise exception 'invalid_request';
  end if;
  if p_items is not null then
    if p_action<>'corrected' or jsonb_typeof(p_items) is distinct from 'array' then
      raise exception 'invalid_categorized_items';
    end if;
    if jsonb_array_length(p_items)>250 then raise exception 'invalid_categorized_items'; end if;
    v_items:=nullif(p_items,'[]'::jsonb);
    select coalesce(array_agg(distinct value->>'category'),'{}'::text[]) into v_categories
    from jsonb_array_elements(p_items);
  end if;

  select e.* into v_entry from public.handoff_entries e where e.id=p_entry and e.organization_id=p_org for update;
  if not found then raise exception 'entry_not_found'; end if;
  if p_action='corrected' and v_entry.created_by is distinct from v_uid and not private.is_org_admin(p_org) then
    raise exception 'content_edit_forbidden';
  end if;

  select a.* into v_event from public.handoff_activity a
  where a.organization_id=p_org and a.request_id=p_request_id;
  if found then
    if v_event.entry_id<>p_entry or v_event.actor_user_id<>v_uid or v_event.action<>p_action
      or (case when p_action='corrected' then v_event.revised_body else v_event.note end) is distinct from v_text
      or v_event.revised_items is distinct from v_items then
      raise exception 'request_conflict';
    end if;
    return jsonb_build_object('entry',to_jsonb(v_entry),'event_id',v_event.id,'already_applied',true);
  end if;
  if v_entry.archived then raise exception 'entry_archived'; end if;
  if v_entry.workflow_revision<>p_expected_revision then raise exception 'workflow_conflict'; end if;
  if p_action='corrected' and v_entry.categorized_items is not null and p_items is null then
    raise exception 'structured_correction_required';
  end if;
  if p_action='corrected' and v_entry.body=v_text and v_entry.categorized_items is not distinct from v_items then
    raise exception 'body_unchanged';
  end if;

  v_at:=clock_timestamp();
  insert into public.handoff_activity(
    organization_id,entry_id,action,actor_user_id,actor_staff_id,actor_name,
    occurred_at,note,previous_body,revised_body,previous_items,revised_items,workflow_revision,request_id
  ) values (
    p_org,p_entry,p_action,v_uid,v_actor_staff,v_name,v_at,
    case when p_action='supplemented' then v_text else '' end,
    case when p_action='corrected' then v_entry.body end,
    case when p_action='corrected' then v_text end,
    case when p_action='corrected' then v_entry.categorized_items end,v_items,
    v_entry.workflow_revision+1,p_request_id
  ) returning * into v_event;

  update public.handoff_entries
  set body=case when p_action='corrected' then v_text else v_entry.body end,
      categorized_items=case when p_action='corrected' then v_items else v_entry.categorized_items end,
      categories=case when p_items is not null then v_categories else v_entry.categories end,
      updated_at=v_at,workflow_revision=v_entry.workflow_revision+1
  where id=p_entry and organization_id=p_org returning * into v_entry;

  -- The previous confirmations remain in the history. Readers can confirm the new content.
  update public.handoff_confirmations
  set revoked_at=v_at,confirmation_revision=confirmation_revision+1
  where entry_id=p_entry and revoked_at is null;
  return jsonb_build_object('entry',to_jsonb(v_entry),'event_id',v_event.id,'already_applied',false);
end $$;

revoke all on function private.handoff_change_content(uuid,uuid,text,bigint,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function private.handoff_change_content(uuid,uuid,text,bigint,uuid,text,jsonb) to authenticated;

-- Preserve the six-argument client path for supplements and older text-only entries.
create or replace function private.handoff_change_content(
  p_org uuid,p_entry uuid,p_action text,p_expected_revision bigint,p_request_id uuid,p_text text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.handoff_change_content(p_org,p_entry,p_action,p_expected_revision,p_request_id,p_text,null::jsonb);
$$;
create function public.handoff_change_content(
  p_org uuid,p_entry uuid,p_action text,p_expected_revision bigint,p_request_id uuid,p_text text,p_items jsonb
) returns jsonb language sql security invoker set search_path='' as $$
  select private.handoff_change_content(p_org,p_entry,p_action,p_expected_revision,p_request_id,p_text,p_items);
$$;
revoke all on function public.handoff_change_content(uuid,uuid,text,bigint,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.handoff_change_content(uuid,uuid,text,bigint,uuid,text,jsonb) to authenticated;

commit;
