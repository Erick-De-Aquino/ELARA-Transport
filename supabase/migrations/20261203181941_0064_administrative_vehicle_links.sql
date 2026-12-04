-- 0064 LOCAL preparation: administrative authorization is not commercial eligibility.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(630063,1);
lock table public.services,public.service_assignments,public.driver_vehicle_assignments in share row exclusive mode;

do $$ begin
 if not elara_private.operation_scope_enabled() or to_regclass('elara_private.vehicle_service_occupancies') is null then raise exception '0064 requires REAL and installed 0063'; end if;
 if exists(select 1 from elara_scoped.services where operational_status='in_progress') then raise exception '0064 requires quiescent REAL operation'; end if;
end $$;
create function elara_private.vehicle_is_administratively_linkable(p_vehicle_id uuid)
returns boolean language sql stable security invoker set search_path='pg_catalog' as $$
 select exists(select 1 from elara_scoped.vehicles v
 join elara_private.operation_origin o on o.table_name='vehicles' and o.row_id=v.id and o.origin='real'
 where v.id=p_vehicle_id and v.inactive_at is null and v.ownership_type in ('owned','external'));
$$;
revoke all on function elara_private.vehicle_is_administratively_linkable(uuid) from public,anon,authenticated,service_role;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_assign_driver_vehicle(uuid,uuid,uuid,timestamp with time zone,text)'::regprocedure))<>'657b46a404b07e5ef8f6c5a6250dfc34' then raise exception '0064 dependency drift: admin_assign_driver_vehicle'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_assign_driver_vehicle(p_request_id uuid, p_driver_id uuid, p_vehicle_id uuid, p_started_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(assignment_id uuid, driver_id uuid, vehicle_id uuid, status text, started_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_args jsonb; v_result jsonb; v_driver public.drivers%rowtype; v_vehicle public.vehicles%rowtype;
 v_link public.driver_vehicle_assignments%rowtype; v_now timestamptz;
begin
  perform elara_private.vehicle_operation_gate();
 v_actor:=public.require_admin_user();
 v_args:=jsonb_build_object('driver',p_driver_id,'vehicle',p_vehicle_id,'started',extract(epoch from p_started_at),'notes',nullif(trim(p_notes),''));
 v_result:=elara_private.catalog_request('admin_driver_vehicle_assigned',p_request_id,v_args);
 if v_result is null then
  select * into v_driver from elara_scoped.drivers where id=p_driver_id for update;
  if not found then raise exception 'Driver not found.' using errcode='23503'; end if;
  select * into v_vehicle from elara_scoped.vehicles where id=p_vehicle_id for update;
  if not found then raise exception 'Vehicle not found.' using errcode='23503'; end if;
  if v_driver.administrative_status<>'active' or v_driver.inactive_at is not null or not exists(select 1 from elara_scoped.persons p where p.id=v_driver.person_id and p.status='active') then
   raise exception 'An active driver/person is required.' using errcode='23514'; end if;
  if not elara_private.vehicle_is_administratively_linkable(p_vehicle_id) then raise exception 'Vehicle is not assignable.' using errcode='23514'; end if;
  if exists(select 1 from elara_scoped.driver_vehicle_assignments a where a.status='active' and (a.driver_id=p_driver_id and a.vehicle_id=p_vehicle_id)) then
   raise exception 'Driver or vehicle already has an active link.' using errcode='23505'; end if;
  v_now:=clock_timestamp();
  if p_started_at is not null and (p_started_at>v_now or p_started_at<transaction_timestamp()) then
   raise exception 'Historical/future link creation is unsupported.' using errcode='23514'; end if;
  insert into public.driver_vehicle_assignments(driver_id,vehicle_id,status,started_at,notes,created_by)
  values(p_driver_id,p_vehicle_id,'active',coalesce(p_started_at,v_now),v_args->>'notes',v_actor) returning * into v_link;
  v_result:=jsonb_build_object('assignment_id',v_link.id,'driver_id',p_driver_id,'vehicle_id',p_vehicle_id,'status','active','started_at',v_link.started_at);
  perform elara_private.catalog_audit('admin_driver_vehicle_assigned','insert','driver_vehicle_assignments',v_link.id,null,null,
   jsonb_build_object('driver_id',p_driver_id,'vehicle_id',p_vehicle_id,'status','active'),null,p_request_id,v_args,v_result);
 end if;
 return query select (v_result->>'assignment_id')::uuid,(v_result->>'driver_id')::uuid,(v_result->>'vehicle_id')::uuid,v_result->>'status',(v_result->>'started_at')::timestamptz;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_driver_vehicle_assignment()'::regprocedure))<>'2d9bb59df202cbf3b36421217dfb203e' then raise exception '0064 dependency drift: validate_driver_vehicle_assignment'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_driver_vehicle_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status <> 'active' then
    return new;
  end if;

  if not exists (
    select 1
    from elara_scoped.drivers driver
    where driver.id = new.driver_id
      and driver.administrative_status = 'active'
      and driver.inactive_at is null
      and exists(select 1 from elara_scoped.persons p where p.id=driver.person_id and p.status='active')
      and exists(select 1 from elara_private.operation_origin o where o.table_name='drivers' and o.row_id=driver.id and o.origin='real')
  ) then
    raise exception 'Active driver-vehicle assignments require an active driver.'
      using errcode = '23514';
  end if;

  if not elara_private.vehicle_is_administratively_linkable(new.vehicle_id) then
    raise exception 'Vehicle "%" is not assignable.', new.vehicle_id
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='vehicle_is_assignable(uuid)'::regprocedure))<>'68fa2482a2bae2be1929333ea5756813' then raise exception '0064 dependency drift: vehicle_is_assignable'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.vehicle_is_assignable(p_vehicle_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
begin
  if p_vehicle_id is null then
    return false;
  end if;

  if not exists (
    select 1
    from elara_scoped.vehicles vehicle
    where vehicle.id = p_vehicle_id
      and vehicle.inactive_at is null
      and vehicle.manual_operational_status = 'available'
      and (
        (vehicle.ownership_type = 'owned' and vehicle.elara_approval_status = 'not_required')
        or
        (vehicle.ownership_type = 'external' and vehicle.elara_approval_status = 'approved')
      )
  ) then
    return false;
  end if;

  if exists (
    select 1
    from elara_scoped.vehicle_technical_incidents incident
    join public.vehicle_status_reasons reason
      on reason.key = incident.reason_key
    where incident.vehicle_id = p_vehicle_id
      and incident.status = 'open'
      and reason.blocks_operation = true
      and reason.is_active = true
  ) then
    return false;
  end if;

  if exists (
    select 1
    from elara_scoped.vehicle_maintenance_records maintenance
    where maintenance.vehicle_id = p_vehicle_id
      and maintenance.status = 'in_progress'
  ) then
    return false;
  end if;

  if exists (
    select 1
    from elara_scoped.vehicles vehicle
    join public.vehicle_document_types document_type
      on document_type.is_active = true
      and (
        (vehicle.ownership_type = 'owned' and document_type.required_for_owned = true)
        or
        (vehicle.ownership_type = 'external' and document_type.required_for_external = true)
      )
    where vehicle.id = p_vehicle_id
      and not exists (
        select 1
        from elara_scoped.vehicle_documents document
        where document.vehicle_id = vehicle.id
          and document.document_type_key = document_type.key
          and document.replaced_at is null
          and document.status in ('valid', 'expiring_soon')
          -- UTC calendar day, inclusive expiry; timeless types may omit expiry.
          and (not document_type.expires_required or document.expires_at is not null)
          and (document.expires_at is null or document.expires_at >= (statement_timestamp() at time zone 'UTC')::date)
      )
  ) then
    return false;
  end if;

  return true;
end;
$function$
;

notify pgrst,'reload schema';
commit;
