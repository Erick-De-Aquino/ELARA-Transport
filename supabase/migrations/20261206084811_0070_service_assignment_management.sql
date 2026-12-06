-- LOCAL package. No business rows are changed by installation.
create table elara_private.service_assignment_receipts (
 request_id uuid primary key, actor uuid not null, payload jsonb not null, result jsonb not null
);
alter table elara_private.service_assignment_receipts enable row level security;
revoke all on elara_private.service_assignment_receipts from public,anon,authenticated,service_role;

-- Eligibility is not a reservation: the existing 0063 checks remain authoritative.
create function public.get_service_assignment_options(p_service_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform public.require_admin_user();
 if not exists(select 1 from elara_scoped.services where id=p_service_id and deleted_at is null) then
  raise exception 'Service not available.' using errcode='23503';
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('driver_id',l.driver_id,'vehicle_id',l.vehicle_id) order by l.id)
  from elara_scoped.driver_vehicle_assignments l join elara_scoped.drivers d on d.id=l.driver_id
  join elara_scoped.vehicles v on v.id=l.vehicle_id
  where l.status='active' and l.ended_at is null and d.administrative_status='active'
  and public.vehicle_is_assignable(v.id)), '[]'::jsonb);
end $$;

create function public.admin_change_service_assignment(p_request_id uuid,p_service_id uuid,p_expected_version text,
 p_action text,p_driver_id uuid,p_vehicle_id uuid,p_reason text,p_internal_priority_exception boolean default false) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; s public.services%rowtype; a public.service_assignments%rowtype;
 receipt elara_private.service_assignment_receipts%rowtype; payload jsonb; result jsonb; next_id uuid; n integer;
begin
 perform elara_private.vehicle_operation_gate();
 actor:=public.require_admin_user();
 if p_request_id is null or p_expected_version is null or p_action not in('assign','reassign','unassign') or p_action is null then
  raise exception 'Valid request, version and action required.' using errcode='22023';
 end if;
 payload:=jsonb_build_object('service',p_service_id,'expected',p_expected_version,'action',p_action,
  'driver',p_driver_id,'vehicle',p_vehicle_id,'reason',p_reason,'exception',p_internal_priority_exception);
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,70));
 select * into receipt from elara_private.service_assignment_receipts where request_id=p_request_id;
 if found then
  if receipt.actor<>actor or receipt.payload<>payload then raise exception 'Request key payload mismatch.' using errcode='23505';end if;
  return receipt.result;
 end if;
 select * into s from elara_scoped.services where id=p_service_id and deleted_at is null for update;
 if not found then raise exception 'Service not available.' using errcode='23503';end if;
 if s.operational_status not in('pending','confirmed') then raise exception 'Service cannot change assignment.' using errcode='23514';end if;
 if p_expected_version is distinct from (public.get_service_edit_context(p_service_id)->>'version') then
  raise exception 'Service changed; refresh before saving.' using errcode='40001';
 end if;
 select count(*) into n from elara_scoped.service_assignments where service_id=p_service_id and ended_at is null
  and assignment_status in('pending_acceptance','accepted','reassignment_required');
 if n>1 then raise exception 'Ambiguous current assignment.' using errcode='23514';end if;
 select * into a from elara_scoped.service_assignments where service_id=p_service_id and ended_at is null
  and assignment_status in('pending_acceptance','accepted','reassignment_required') for update;
 if (p_action='assign' and a.id is not null) or (p_action in('reassign','unassign') and a.id is null) then
  raise exception 'Current assignment changed.' using errcode='40001';
 end if;
 if p_action in('reassign','unassign') and length(trim(coalesce(p_reason,'')))=0 then
  raise exception 'Reason required.' using errcode='22023';
 end if;
 if p_action='unassign' and (p_driver_id is not null or p_vehicle_id is not null or p_internal_priority_exception) then
  raise exception 'Unassignment cannot supply another driver or vehicle.' using errcode='22023';
 end if;
 -- Explicit transition before ending acceptance; preserve the confirmation trigger.
 if s.operational_status='confirmed' then
  update public.services set operational_status='pending',updated_by=actor where id=p_service_id;
  perform public.secure_audit('status_change','services',p_service_id,s.human_code,to_jsonb(s),
   jsonb_build_object('operational_status','pending'),'Assignment change requires new acceptance.',
   jsonb_build_object('operation','assignment_confirmation_reset','request_id',p_request_id,'reason',p_reason),actor,null);
 end if;
 if p_action='unassign' then
  update public.service_assignments set assignment_status='ended',ended_at=clock_timestamp(),ended_by=actor,
   reassignment_reason=trim(p_reason) where id=a.id;
 else
  if p_action='reassign' then
   next_id:=public.reassign_service(p_service_id,p_driver_id,p_vehicle_id,p_reason,p_internal_priority_exception);
  else
   next_id:=public.assign_service(p_service_id,p_driver_id,p_vehicle_id,p_internal_priority_exception,p_reason);
  end if;
 end if;
 result:=jsonb_build_object('service_id',p_service_id,'assignment_id',next_id,'previous_assignment_id',a.id,'action',p_action);
 perform public.secure_audit('update','services',p_service_id,s.human_code,to_jsonb(a),result,
  'Administrative assignment change.',jsonb_build_object('operation','service_assignment_change','request_id',p_request_id,'reason',p_reason),actor,null);
 insert into elara_private.service_assignment_receipts values(p_request_id,actor,payload,result);
 return result;
end $$;
revoke all on function public.get_service_assignment_options(uuid) from public,anon,authenticated,service_role;
revoke all on function public.admin_change_service_assignment(uuid,uuid,text,text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.get_service_assignment_options(uuid) to authenticated;
grant execute on function public.admin_change_service_assignment(uuid,uuid,text,text,uuid,uuid,text,boolean) to authenticated;
