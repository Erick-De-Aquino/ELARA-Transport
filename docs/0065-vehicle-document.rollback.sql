-- Authorized recovery only; preserves rows/history, reinstates the pre-0065 document guard.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(630063,1);
lock table public.services,public.service_assignments,public.vehicle_documents in share row exclusive mode;
do $recovery$ begin
 if exists(select 1 from elara_private.vehicle_service_occupancies where released_at is null) or md5((select prosrc from pg_proc where oid='public.admin_register_vehicle_document(uuid,uuid,text,text,date,date,text,text,uuid,text)'::regprocedure))<>'4ab7b2939176e5627d0582419c925581' then raise exception '0065 recovery requires quiescence and exact installed source'; end if;
end $recovery$;
CREATE OR REPLACE FUNCTION public.admin_register_vehicle_document(p_request_id uuid, p_vehicle_id uuid, p_document_type text, p_status text, p_issued_at date DEFAULT NULL::date, p_expires_at date DEFAULT NULL::date, p_reference_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_replaces_document_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS TABLE(document_id uuid, vehicle_id uuid, document_type_key text, status text, replaced_document_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_args jsonb; v_result jsonb; v_vehicle public.vehicles%rowtype; v_type public.vehicle_document_types%rowtype;
 v_old public.vehicle_documents%rowtype; v_new public.vehicle_documents%rowtype; v_superseded public.vehicle_documents%rowtype;
begin
 v_actor:=public.require_admin_user();
 v_args:=jsonb_build_object('vehicle',p_vehicle_id,'type',lower(trim(p_document_type)),'status',lower(trim(p_status)),
  'issued',p_issued_at,'expires',p_expires_at,'reference',nullif(trim(p_reference_number),''),'notes',nullif(trim(p_notes),''),
  'replaces',p_replaces_document_id,'reason',nullif(trim(p_reason),''));
 v_result:=elara_private.catalog_request('admin_vehicle_document_registered',p_request_id,v_args);
 if v_result is null then
  lock table public.service_assignments in share mode;
  select * into v_vehicle from elara_scoped.vehicles where id=p_vehicle_id for update;
  if not found then raise exception 'Vehicle not found.' using errcode='23503'; end if;
  if v_vehicle.inactive_at is not null then raise exception 'Vehicle is inactive.' using errcode='23514'; end if;
  select * into v_type from public.vehicle_document_types t where t.key=v_args->>'type' for share;
  if not found then raise exception 'Document type not found.' using errcode='23503'; end if;
  if not v_type.is_active or not(case when v_vehicle.ownership_type='owned' then v_type.required_for_owned else v_type.required_for_external end)
   or v_args->>'status' is null or v_args->>'status' not in ('pending','valid','expiring_soon') then
   raise exception 'Invalid document type applicability/status.' using errcode='23514';
  end if;
  if p_issued_at is not null and p_expires_at is not null and p_issued_at>p_expires_at then raise exception 'Inverted document dates.' using errcode='23514'; end if;
  if v_args->>'status' in ('valid','expiring_soon') and ((v_type.expires_required and p_expires_at is null) or p_expires_at<current_date) then
   raise exception 'Valid document requires a nonexpired expiry where applicable.' using errcode='23514';
  end if;
  if exists(select 1 from elara_scoped.driver_vehicle_assignments a where a.vehicle_id=p_vehicle_id and a.status='active')
   or exists(select 1 from elara_scoped.service_assignments a where a.vehicle_id=p_vehicle_id and a.assignment_status in ('pending_acceptance','accepted','reassignment_required') and a.ended_at is null) then
   raise exception 'Close live links and services before changing documents.' using errcode='23514';
  end if;
  select * into v_old from elara_scoped.vehicle_documents d where d.vehicle_id=p_vehicle_id and d.document_type_key=v_type.key
   and d.replaced_at is null and d.status not in ('replaced','annulled') for update;
  if (v_old.id is null and p_replaces_document_id is not null) or
   (v_old.id is not null and (p_replaces_document_id is distinct from v_old.id or v_args->>'reason' is null)) then
   raise exception 'Explicit current document and reason required for replacement.' using errcode='23514';
  end if;
  if v_old.id is not null then
   -- 0005 currentness requires replaced_at IS NULL. Preserve a pending document's
   -- genuinely unknown expiry/status; marking it replaced would require an invented expiry.
   update public.vehicle_documents d set
    status=case when v_old.status='pending' and v_old.expires_at is null then v_old.status else 'replaced' end,
    replaced_at=clock_timestamp(),updated_by=v_actor where d.id=v_old.id;
  end if;
  insert into public.vehicle_documents(vehicle_id,document_type_key,status,issued_at,expires_at,reference_number,notes,validated_at,validated_by,created_by,updated_by)
  values(p_vehicle_id,v_type.key,v_args->>'status',p_issued_at,p_expires_at,v_args->>'reference',v_args->>'notes',
   case when v_args->>'status'<>'pending' then clock_timestamp() end,case when v_args->>'status'<>'pending' then v_actor end,v_actor,v_actor) returning * into v_new;
  if v_old.id is not null then
   update public.vehicle_documents d set replaced_by_document_id=v_new.id where d.id=v_old.id returning * into v_superseded;
   perform elara_private.catalog_audit('admin_vehicle_document_replaced','status_change','vehicle_documents',v_old.id,null,
    jsonb_build_object('status',v_old.status,'expires_at',v_old.expires_at,'replaced_at',v_old.replaced_at,'replaced_by_document_id',v_old.replaced_by_document_id),
    jsonb_build_object('status',v_superseded.status,'expires_at',v_superseded.expires_at,'replaced_at',v_superseded.replaced_at,'replaced_by_document_id',v_superseded.replaced_by_document_id),v_args->>'reason');
  end if;
  v_result:=jsonb_build_object('document_id',v_new.id,'vehicle_id',p_vehicle_id,'document_type_key',v_type.key,'status',v_new.status,'replaced_document_id',v_old.id);
  perform elara_private.catalog_audit('admin_vehicle_document_registered','insert','vehicle_documents',v_new.id,null,null,
   jsonb_build_object('vehicle_id',p_vehicle_id,'document_type_key',v_type.key,'status',v_new.status,'expires_at',v_new.expires_at),v_args->>'reason',p_request_id,v_args,v_result);
 end if;
 return query select (v_result->>'document_id')::uuid,(v_result->>'vehicle_id')::uuid,v_result->>'document_type_key',v_result->>'status',(v_result->>'replaced_document_id')::uuid;
end $function$
;
commit;
