begin;
set local lock_timeout = '5s';

-- service_date holds the start date of the duty window on new posts.
-- Keep existing dates intact and distinguish posts made by older clients.
alter table public.handoff_entries
  add column duty_date_explicit boolean not null default false;

alter table public.handoff_activity
  add column previous_body text,
  add column revised_body text,
  drop constraint handoff_activity_action_check,
  add constraint handoff_activity_action_check check (
    action in ('confirmed','confirmation_cancelled','completed','reopened','carry',
      'archived','restored','legacy_completed','corrected','supplemented')
  ),
  add constraint handoff_activity_content_check check (
    (action = 'corrected' and previous_body is not null and revised_body is not null)
    or (action <> 'corrected' and previous_body is null and revised_body is null)
  );

create function private.handoff_change_content(
  p_org uuid, p_entry uuid, p_action text, p_expected_revision bigint, p_request_id uuid, p_text text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_actor_staff uuid;
  v_entry public.handoff_entries%rowtype;
  v_event public.handoff_activity%rowtype;
  v_text text := btrim(coalesce(p_text, ''), E' \t\r\n');
  v_at timestamptz;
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

  select e.* into v_entry from public.handoff_entries e where e.id=p_entry and e.organization_id=p_org for update;
  if not found then raise exception 'entry_not_found'; end if;
  if p_action='corrected' and v_entry.created_by is distinct from v_uid and not private.is_org_admin(p_org) then
    raise exception 'content_edit_forbidden';
  end if;

  select a.* into v_event from public.handoff_activity a
  where a.organization_id=p_org and a.request_id=p_request_id;
  if found then
    if v_event.entry_id<>p_entry or v_event.actor_user_id<>v_uid or v_event.action<>p_action
      or (case when p_action='corrected' then v_event.revised_body else v_event.note end) is distinct from v_text then
      raise exception 'request_conflict';
    end if;
    return jsonb_build_object('entry',to_jsonb(v_entry),'event_id',v_event.id,'already_applied',true);
  end if;
  if v_entry.archived then raise exception 'entry_archived'; end if;
  if v_entry.workflow_revision<>p_expected_revision then raise exception 'workflow_conflict'; end if;
  if p_action='corrected' and v_entry.body=v_text then raise exception 'body_unchanged'; end if;

  v_at:=clock_timestamp();
  insert into public.handoff_activity(
    organization_id,entry_id,action,actor_user_id,actor_staff_id,actor_name,
    occurred_at,note,previous_body,revised_body,workflow_revision,request_id
  ) values (
    p_org,p_entry,p_action,v_uid,v_actor_staff,v_name,v_at,
    case when p_action='supplemented' then v_text else '' end,
    case when p_action='corrected' then v_entry.body end,
    case when p_action='corrected' then v_text end,
    v_entry.workflow_revision+1,p_request_id
  ) returning * into v_event;

  update public.handoff_entries
  set body=case when p_action='corrected' then v_text else v_entry.body end,
      updated_at=v_at,workflow_revision=v_entry.workflow_revision+1
  where id=p_entry and organization_id=p_org returning * into v_entry;

  -- The previous confirmations remain in the history. Readers can confirm the new content.
  update public.handoff_confirmations
  set revoked_at=v_at,confirmation_revision=confirmation_revision+1
  where entry_id=p_entry and revoked_at is null;
  return jsonb_build_object('entry',to_jsonb(v_entry),'event_id',v_event.id,'already_applied',false);
end $$;

revoke all on function private.handoff_change_content(uuid,uuid,text,bigint,uuid,text) from public,anon,authenticated;
grant execute on function private.handoff_change_content(uuid,uuid,text,bigint,uuid,text) to authenticated;
create function public.handoff_change_content(
  p_org uuid,p_entry uuid,p_action text,p_expected_revision bigint,p_request_id uuid,p_text text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.handoff_change_content(p_org,p_entry,p_action,p_expected_revision,p_request_id,p_text);
$$;
revoke all on function public.handoff_change_content(uuid,uuid,text,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.handoff_change_content(uuid,uuid,text,bigint,uuid,text) to authenticated;

-- Reject a first confirmation of an older version, even when there is no prior receipt to revoke.
create function private.handoff_confirm_current(
  p_org uuid,p_entry uuid,p_confirmed boolean,p_expected_revision bigint,p_request_id uuid,p_entry_revision bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_revision bigint;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not private.is_org_member(p_org) then raise exception 'organization_membership_required'; end if;
  if not exists(select 1 from public.organizations o where o.id=p_org and o.is_active) then
    raise exception 'organization_inactive';
  end if;
  select e.workflow_revision into v_revision from public.handoff_entries e
  where e.organization_id=p_org and e.id=p_entry for update;
  if not found then raise exception 'entry_not_found'; end if;
  if p_entry_revision is null or (v_revision<>p_entry_revision and not exists (
    select 1 from public.handoff_activity a where a.organization_id=p_org and a.request_id=p_request_id
      and a.entry_id=p_entry and a.actor_user_id=auth.uid()
      and a.action in ('confirmed','confirmation_cancelled')
  )) then raise exception 'confirmation_conflict'; end if;
  return private.handoff_set_confirmation(p_org,p_entry,p_confirmed,p_expected_revision,p_request_id);
end $$;
revoke all on function private.handoff_confirm_current(uuid,uuid,boolean,bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function private.handoff_confirm_current(uuid,uuid,boolean,bigint,uuid,bigint) to authenticated;
create function public.handoff_confirm_current(
  p_org uuid,p_entry uuid,p_confirmed boolean,p_expected_revision bigint,p_request_id uuid,p_entry_revision bigint
) returns jsonb language sql security invoker set search_path='' as $$
  select private.handoff_confirm_current(p_org,p_entry,p_confirmed,p_expected_revision,p_request_id,p_entry_revision);
$$;
revoke all on function public.handoff_confirm_current(uuid,uuid,boolean,bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function public.handoff_confirm_current(uuid,uuid,boolean,bigint,uuid,bigint) to authenticated;

commit;
