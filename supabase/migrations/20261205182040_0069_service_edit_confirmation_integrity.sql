-- 0069: additive correction of the versioned administrative edit transaction.
-- No business-data backfill, trigger weakening, policy, owner or ACL changes.
-- 0068 and the financial/vehicle contracts remain installed and unchanged.
do $pin$ begin
 if md5((select prosrc from pg_proc where oid='public.admin_edit_service_versioned(uuid,uuid,text,timestamptz,text,text,text)'::regprocedure))<>'96a7212413b61f8d9e32c87d7400f791' then raise exception '0069 dependency drift: admin_edit_service_versioned';end if;
 if md5((select prosrc from pg_proc where oid='public.validate_service_integrity()'::regprocedure))<>'1a6e03b875951b8441cc8e07a1b576ac' then raise exception '0069 dependency drift: validate_service_integrity';end if;
 if md5((select prosrc from pg_proc where oid='public.update_service(uuid,timestamptz,text,text)'::regprocedure))<>'ab341ad78acfab2c34b51edf68471c27' then raise exception '0069 dependency drift: update_service';end if;
end $pin$;

create or replace function public.admin_edit_service_versioned(p_request_id uuid,p_service_id uuid,p_expected_version text,
 p_scheduled_start_at timestamptz,p_notes text,p_internal_notes text,p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; s public.services%rowtype; a public.service_assignments%rowtype; payload jsonb;
 receipt elara_private.service_edit_receipts%rowtype; result jsonb; relevant boolean; next_assignment uuid;
begin
 perform elara_private.vehicle_operation_gate();
 actor:=public.require_admin_user();
 if p_request_id is null then raise exception 'Request key required.' using errcode='22023';end if;
 payload:=jsonb_build_object('service',p_service_id,'expected',p_expected_version,'schedule',p_scheduled_start_at,'notes',p_notes,'internal',p_internal_notes,'reason',p_reason);
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,68));
 select * into receipt from elara_private.service_edit_receipts where request_id=p_request_id;
 if found then
  if receipt.actor<>actor or receipt.payload<>payload then raise exception 'Request key payload mismatch.' using errcode='23505';end if;
  return receipt.result;
 end if;
 select * into s from elara_scoped.services where id=p_service_id and deleted_at is null for update;
 if not found then raise exception 'Service not available.' using errcode='23503';end if;
 if s.operational_status not in('pending','confirmed') then raise exception 'Service cannot be edited.' using errcode='23514';end if;
 if p_expected_version is distinct from (public.get_service_edit_context(p_service_id)->>'version') then raise exception 'Service changed; refresh before saving.' using errcode='40001';end if;
 if p_scheduled_start_at is not null and not isfinite(p_scheduled_start_at) then raise exception 'Finite schedule required.' using errcode='22023';end if;
 relevant:=(coalesce(p_scheduled_start_at,s.scheduled_start_at),coalesce(p_notes,s.notes)) is distinct from (s.scheduled_start_at,s.notes);
 select * into a from elara_scoped.service_assignments where service_id=p_service_id and ended_at is null
  and assignment_status in('pending_acceptance','accepted','reassignment_required') for update;
 if relevant and a.id is not null then
  if length(trim(coalesce(p_reason,'')))<10 then raise exception 'Relevant assigned changes require a reason (10 characters).' using errcode='22023';end if;
 end if;
 -- Confirmation is valid only with acceptance. Reset explicitly before ending it.
 -- Never weaken validate_service_integrity or change unrelated existing services.
 if s.operational_status='confirmed' and (relevant or a.id is null or a.assignment_status<>'accepted') then
  update public.services set operational_status='pending',updated_by=actor where id=p_service_id;
  perform public.secure_audit('status_change','services',p_service_id,s.human_code,to_jsonb(s),
   jsonb_build_object('operational_status','pending','assignment_id',a.id,'reason',p_reason),
   'Confirmation reset explicitly: current conditions await assignment acceptance.',
   jsonb_build_object('operation','service_acceptance_reset_for_edit','request_id',p_request_id,
    'previous_status',s.operational_status,'next_status','pending','reason',p_reason,'relevant',relevant),actor,null);
 end if;
 if relevant and a.id is not null then
  -- Existing assignment validates relationships, priority, vehicle status, history and audit.
  next_assignment:=public.reassign_service(p_service_id,a.driver_id,a.vehicle_id,p_reason,a.internal_priority_exception);
 end if;
 perform public.update_service(p_service_id,case when p_scheduled_start_at is distinct from s.scheduled_start_at then p_scheduled_start_at else null end,p_notes,p_internal_notes);
 result:=jsonb_build_object('service_id',p_service_id,'assignment_id',coalesce(next_assignment,a.id),'renewed',next_assignment is not null);
 perform public.secure_audit('update','services',p_service_id,s.human_code,to_jsonb(s),
  jsonb_build_object('operation','service_conditions_edited','reason',p_reason,'previous_assignment',a.id,'new_assignment',next_assignment),
  'Service conditions edited; current assignment requires acceptance.', jsonb_build_object('operation','service_conditions_edited','renewed',next_assignment is not null),actor,null);
 insert into elara_private.service_edit_receipts values(p_request_id,actor,payload,result);
 return result;
end $$;
