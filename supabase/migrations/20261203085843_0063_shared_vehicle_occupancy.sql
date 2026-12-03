-- 0063 LOCAL PREPARATION ONLY. Quiescent REAL install; no historical rewrite/backfill.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
lock table public.services,public.service_assignments,public.driver_vehicle_assignments in share row exclusive mode;
do $$ begin
 if not elara_private.operation_scope_enabled() then raise exception '0063 requires the sealed REAL scope'; end if;
 if exists(select 1 from public.services s join elara_private.operation_origin o on o.table_name='services' and o.row_id=s.id and o.origin='real' where s.operational_status='in_progress') then
  raise exception '0063 blocked: REAL services in progress require a separately reviewed installation inventory' using errcode='23514';
 end if;
end $$;

create table elara_private.vehicle_service_occupancies(
 id uuid primary key default gen_random_uuid(),
 service_id uuid not null references public.services(id),
 assignment_id uuid not null references public.service_assignments(id),
 driver_id uuid not null references public.drivers(id),
 vehicle_id uuid not null references public.vehicles(id),
 operation_scope text not null check(operation_scope in('real','qa')),
 acquired_at timestamptz not null default clock_timestamp(),
 acquired_by uuid not null references public.app_users(id),
 released_at timestamptz,
 released_by uuid references public.app_users(id),
 release_reason text,
 check((released_at is null and released_by is null and release_reason is null) or
       (released_at>=acquired_at and released_by is not null and length(trim(release_reason))>0))
);
alter table elara_private.vehicle_service_occupancies enable row level security;
revoke all on elara_private.vehicle_service_occupancies from public,anon,authenticated,service_role;
create unique index vehicle_occupancy_one_active_vehicle on elara_private.vehicle_service_occupancies(operation_scope,vehicle_id) where released_at is null;
create unique index vehicle_occupancy_one_active_service on elara_private.vehicle_service_occupancies(service_id) where released_at is null;

-- Historical UUIDs and link references remain unchanged.
create unique index driver_vehicle_assignments_one_active_pair_idx on public.driver_vehicle_assignments(driver_id,vehicle_id) where status='active';
drop index public.driver_vehicle_assignments_one_active_per_driver_idx;
drop index public.driver_vehicle_assignments_one_active_per_vehicle_idx;

create function elara_private.vehicle_operation_gate() returns void
language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform public.require_current_app_user();
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Vehicle operations require READ COMMITTED' using errcode='0A000'; end if;
 perform pg_advisory_xact_lock(630063,1);
end $$;
revoke all on function elara_private.vehicle_operation_gate() from public,anon,authenticated,service_role;

create function elara_private.acquire_service_vehicle() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare a public.service_assignments%rowtype; actor uuid; scope text; occupancy uuid;
begin
 if new.operational_status<>'in_progress' or (tg_op='UPDATE' and old.operational_status='in_progress') then return new; end if;
 perform elara_private.vehicle_operation_gate();
 actor:=public.require_current_app_user();
 select origin into scope from elara_private.operation_origin where table_name='services' and row_id=new.id;
 if scope is distinct from 'real' then raise exception 'Only classified REAL services can acquire occupancy' using errcode='23514'; end if;
 select * into a from public.service_assignments where service_id=new.id and assignment_status='accepted' and ended_at is null;
 if a.id is null or not exists(select 1 from elara_scoped.driver_vehicle_assignments l where l.id=a.driver_vehicle_assignment_id and l.driver_id=a.driver_id and l.vehicle_id=a.vehicle_id and l.status='active')
  or not public.vehicle_is_assignable(a.vehicle_id) then raise exception 'Valid accepted assignment and authorized vehicle required' using errcode='23514'; end if;
 if exists(select 1 from elara_private.operation_origin o where ((o.table_name='service_assignments' and o.row_id=a.id) or (o.table_name='vehicles' and o.row_id=a.vehicle_id) or (o.table_name='drivers' and o.row_id=a.driver_id)) and o.origin<>'real') then raise exception 'Cross-scope occupancy forbidden' using errcode='23514'; end if;
 begin
  insert into elara_private.vehicle_service_occupancies(service_id,assignment_id,driver_id,vehicle_id,operation_scope,acquired_by)
  values(new.id,a.id,a.driver_id,a.vehicle_id,scope,actor) returning id into occupancy;
 exception when unique_violation then
  raise exception 'El vehículo ya está ocupado por otro servicio activo. Actualiza el estado antes de reintentar.' using errcode='23514';
 end;
 perform public.secure_audit('insert','vehicle_service_occupancies',occupancy,null,null,jsonb_build_object('service_id',new.id,'assignment_id',a.id,'driver_id',a.driver_id,'vehicle_id',a.vehicle_id),'Vehicle occupancy acquired','{}'::jsonb,actor,a.driver_id);
 return new;
end $$;
revoke all on function elara_private.acquire_service_vehicle() from public,anon,authenticated,service_role;
create trigger acquire_service_vehicle after insert or update of operational_status on public.services for each row execute function elara_private.acquire_service_vehicle();

-- Release at the transaction boundary, after both current and compatibility closure paths.
-- A stage='finished' alone is NOT sufficient, nor is cancellation or a disconnection.
create function elara_private.release_service_vehicle() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare o elara_private.vehicle_service_occupancies%rowtype; actor uuid;
begin
 if old.operational_status<>'in_progress' or new.operational_status='in_progress' then return new; end if;
 perform elara_private.vehicle_operation_gate();
 if new.operational_status not in('completed','no_show','not_performed') or not exists(select 1 from public.service_closures c where c.service_id=new.id and c.closure_type=new.operational_status) then
  raise exception 'Vehicle occupancy requires a legitimate operational closure' using errcode='23514';
 end if;
 actor:=public.require_current_app_user();
 update elara_private.vehicle_service_occupancies set released_at=clock_timestamp(),released_by=actor,release_reason=new.operational_status
 where service_id=new.id and released_at is null returning * into o;
 if o.id is null then raise exception 'Active REAL vehicle occupancy is missing' using errcode='23514'; end if;
 perform public.secure_audit('status_change','vehicle_service_occupancies',o.id,null,null,to_jsonb(o),'Vehicle occupancy released','{}'::jsonb,actor,null);
 return new;
end $$;
revoke all on function elara_private.release_service_vehicle() from public,anon,authenticated,service_role;
create constraint trigger release_service_vehicle after update on public.services deferrable initially deferred for each row execute function elara_private.release_service_vehicle();

create function public.get_vehicle_occupancy(p_vehicle_ids uuid[]) returns table(vehicle_id uuid,occupied boolean,service_id uuid)
language plpgsql stable security definer set search_path=pg_catalog as $$
declare admin boolean; driver uuid;
begin
 perform public.require_current_app_user();admin:=public.rls_is_admin();driver:=public.rls_current_driver_id();
 if not exists(select 1 from pg_trigger where tgrelid='public.services'::regclass and tgname='acquire_service_vehicle') then raise exception 'Vehicle occupancy contract is not active' using errcode='0A000'; end if;
 if not admin and driver is null then raise exception 'Authorized context required' using errcode='42501'; end if;
 if p_vehicle_ids is null or cardinality(p_vehicle_ids)>200 then raise exception 'Provide at most 200 vehicle IDs' using errcode='23514'; end if;
 return query select v.id,o.id is not null,case when admin or o.driver_id=driver then o.service_id else null::uuid end
 from elara_scoped.vehicles v left join elara_private.vehicle_service_occupancies o on o.vehicle_id=v.id and o.operation_scope='real' and o.released_at is null
 where v.id=any(p_vehicle_ids) and (admin or public.rls_driver_can_access_vehicle(v.id));
end $$;
revoke all on function public.get_vehicle_occupancy(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.get_vehicle_occupancy(uuid[]) to authenticated;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_assign_driver_vehicle(uuid,uuid,uuid,timestamp with time zone,text)'::regprocedure))<>'dda874b6d145bbb4797a3dffd83ca27e' then raise exception '0063 dependency drift: admin_assign_driver_vehicle'; end if; end $pin$;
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
  if not public.vehicle_is_assignable(p_vehicle_id) then raise exception 'Vehicle is not assignable.' using errcode='23514'; end if;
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

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_close_driver_vehicle_assignment(uuid,text,timestamp with time zone)'::regprocedure))<>'59b97963fc317e2106a9e1e73650c6f1' then raise exception '0063 dependency drift: admin_close_driver_vehicle_assignment'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_close_driver_vehicle_assignment(p_assignment_id uuid, p_reason text, p_ended_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(assignment_id uuid, status text, started_at timestamp with time zone, ended_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_old public.driver_vehicle_assignments%rowtype; v_new public.driver_vehicle_assignments%rowtype; v_end timestamptz;
begin
  perform elara_private.vehicle_operation_gate();
 v_actor:=public.require_admin_user();
 if current_setting('transaction_isolation') <> 'read committed' then
  raise exception 'This operation requires READ COMMITTED transaction isolation.' using errcode='0A000';
 end if;
 lock table public.service_assignments in share mode;
 -- Discover immutable parents, then lock in the same driver/vehicle/link order as creation.
 select * into v_old from elara_scoped.driver_vehicle_assignments where id=p_assignment_id;
 if not found then raise exception 'Driver-vehicle link not found.' using errcode='23503'; end if;
 perform 1 from elara_scoped.drivers where id=v_old.driver_id for update;
 perform 1 from elara_scoped.vehicles where id=v_old.vehicle_id for update;
 select * into v_old from elara_scoped.driver_vehicle_assignments where id=p_assignment_id for update;
 if v_old.status<>'active' then return query select v_old.id,v_old.status,v_old.started_at,v_old.ended_at; return; end if;
 if nullif(trim(p_reason),'') is null then raise exception 'A reason is required.' using errcode='23514'; end if;
 if exists(select 1 from elara_scoped.service_assignments a where a.driver_vehicle_assignment_id=p_assignment_id
  and a.assignment_status in ('pending_acceptance','accepted','reassignment_required') and a.ended_at is null) then
  raise exception 'Link has a live service assignment.' using errcode='23514'; end if;
 v_end:=coalesce(p_ended_at,clock_timestamp());
 if v_end<v_old.started_at or v_end>clock_timestamp() then raise exception 'Invalid link end time.' using errcode='23514'; end if;
 update public.driver_vehicle_assignments a set status='ended',ended_at=v_end,end_reason=trim(p_reason),ended_by=v_actor
 where a.id=p_assignment_id returning * into v_new;
 perform elara_private.catalog_audit('admin_driver_vehicle_closed','status_change','driver_vehicle_assignments',v_new.id,null,
  jsonb_build_object('status',v_old.status),jsonb_build_object('status','ended','ended_at',v_end),trim(p_reason));
 return query select v_new.id,v_new.status,v_new.started_at,v_new.ended_at;
end $function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='assign_service(uuid,uuid,uuid,boolean,text)'::regprocedure))<>'060915c455c889deab83f9fc4012a867' then raise exception '0063 dependency drift: assign_service'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.assign_service(p_service_id uuid, p_driver_id uuid, p_vehicle_id uuid, p_internal_priority_exception boolean DEFAULT false, p_priority_exception_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_service public.services%rowtype;
  v_assignment_id uuid;
  v_dva_id uuid;
begin
  perform elara_private.vehicle_operation_gate();
  v_actor := public.require_admin_user();
  select * into v_service from elara_scoped.services where id = p_service_id for update;
  if not found then raise exception 'Service was not found.' using errcode = '23503'; end if;
  if v_service.operational_status not in ('pending', 'confirmed') then
    raise exception 'Service status % does not allow assignment.', v_service.operational_status using errcode = '23514';
  end if;
  if not exists (select 1 from elara_scoped.drivers where id = p_driver_id and administrative_status = 'active') then
    raise exception 'Driver must exist and be active.' using errcode = '23514';
  end if;
  if not public.vehicle_is_assignable(p_vehicle_id) then
    raise exception 'Vehicle is not assignable.' using errcode = '23514';
  end if;

  select id into v_dva_id
  from elara_scoped.driver_vehicle_assignments
  where driver_id = p_driver_id and vehicle_id = p_vehicle_id and status = 'active'
  limit 1;
  if v_dva_id is null then
    raise exception 'Driver and vehicle do not have an active assignment link.' using errcode = '23514';
  end if;

  update public.service_assignments
     set assignment_status = 'ended', ended_at = now(), ended_by = v_actor, reassignment_reason = 'Superseded by secure assignment.'
   where service_id = p_service_id
     and assignment_status in ('pending_acceptance', 'accepted', 'reassignment_required');

  -- The 0006 integrity trigger is authoritative for internal-driver priority in the MVP.
  -- The stored operations.internal_driver_priority_enabled setting cannot weaken that rule.
  insert into public.service_assignments (
    service_id, driver_id, vehicle_id, driver_vehicle_assignment_id, assignment_status,
    internal_priority_exception, priority_exception_reason, created_by
  ) values (
    p_service_id, p_driver_id, p_vehicle_id, v_dva_id, 'pending_acceptance',
    p_internal_priority_exception,
    p_priority_exception_reason, v_actor
  ) returning id into v_assignment_id;

  perform public.secure_audit('update', 'service_assignments', v_assignment_id, null, null, jsonb_build_object('service_id', p_service_id, 'driver_id', p_driver_id, 'vehicle_id', p_vehicle_id), 'Service assigned.', '{}'::jsonb, v_actor, null);
  return v_assignment_id;
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='reassign_service(uuid,uuid,uuid,text,boolean)'::regprocedure))<>'a33416556ff3a19a4759ce8e79b565a4' then raise exception '0063 dependency drift: reassign_service'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.reassign_service(p_service_id uuid, p_driver_id uuid, p_vehicle_id uuid, p_reason text, p_internal_priority_exception boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform elara_private.vehicle_operation_gate();
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Reassignment requires a reason.' using errcode = '23514'; end if;
  return public.assign_service(p_service_id, p_driver_id, p_vehicle_id, p_internal_priority_exception, p_reason);
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='accept_driver_service(uuid)'::regprocedure))<>'701f0395fae28be188a4f844b876aa81' then raise exception '0063 dependency drift: accept_driver_service'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.accept_driver_service(p_service_id uuid)
 RETURNS TABLE(service_id uuid, assignment_id uuid, assignment_status text, accepted_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_actor uuid;
  v_service public.services%rowtype;
  v_assignment public.service_assignments%rowtype;
  v_existing_assignment_status text;
begin
  perform elara_private.vehicle_operation_gate();
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to accept a service.'
      using errcode = '42501';
  end if;

  v_actor := public.require_current_app_user();

  -- Match start/assign lock order; serialize acceptance before inspecting assignments.
  select service.*
    into v_service
  from elara_scoped.services service
  where service.id = p_service_id
    and service.deleted_at is null
  for update;

  if not found then
    raise exception 'Service was not found or is not available.'
      using errcode = '23503';
  end if;

  if v_service.operational_status in ('completed', 'cancelled', 'no_show', 'not_performed') then
    raise exception 'Service status does not allow acceptance.'
      using errcode = '23514';
  end if;

  select assignment.*
    into v_assignment
  from elara_scoped.service_assignments assignment
  where assignment.service_id = p_service_id
    and assignment.driver_id = v_driver_id
    and assignment.assignment_status = 'pending_acceptance'
  for update;

  if not found then
    select assignment.assignment_status
      into v_existing_assignment_status
    from elara_scoped.service_assignments assignment
    where assignment.service_id = p_service_id
      and assignment.driver_id = v_driver_id
    order by assignment.assigned_at desc, assignment.created_at desc
    limit 1;

    if v_existing_assignment_status = 'accepted' then
      raise exception 'Service assignment has already been accepted.'
        using errcode = '23514';
    end if;

    if v_existing_assignment_status is not null then
      raise exception 'Service assignment is not pending acceptance.'
        using errcode = '23514';
    end if;

    raise exception 'Service is not assigned to the current conductor.'
      using errcode = '42501';
  end if;

  return query
    update public.service_assignments assignment
       set assignment_status = 'accepted',
           accepted_at = now(),
           accepted_by_driver_id = v_driver_id
     where assignment.id = v_assignment.id
    returning
      assignment.service_id,
      assignment.id,
      assignment.assignment_status,
      assignment.accepted_at;

  -- RETURN QUERY appends the result; failures below still roll back acceptance.
  -- The existing integrity/history triggers remain authoritative.
  update public.services service
     set operational_status = 'confirmed', updated_by = v_actor
   where service.id = p_service_id
     and service.operational_status = 'pending';
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='accept_service_assignment(uuid)'::regprocedure))<>'766fd199ed13c7a07b3e607a2abd0a7c' then raise exception '0063 dependency drift: accept_service_assignment'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.accept_service_assignment(p_assignment_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_actor uuid;
  v_assignment public.service_assignments%rowtype;
begin
  perform elara_private.vehicle_operation_gate();
  v_driver_id := public.current_driver_id();
  v_actor := public.require_current_app_user();
  select * into v_assignment from elara_scoped.service_assignments where id = p_assignment_id for update;
  if not found then raise exception 'Service assignment was not found.' using errcode = '23503'; end if;
  if v_assignment.driver_id <> v_driver_id then raise exception 'Cannot accept another driver assignment.' using errcode = '42501'; end if;
  if v_assignment.assignment_status <> 'pending_acceptance' then raise exception 'Only pending assignments can be accepted.' using errcode = '23514'; end if;

  update public.service_assignments
     set assignment_status = 'accepted', accepted_at = now(), accepted_by_driver_id = v_driver_id
   where id = p_assignment_id;

  update public.services
     set operational_status = 'confirmed', updated_by = v_actor
   where id = v_assignment.service_id and operational_status = 'pending';

  perform public.secure_audit('status_change', 'service_assignments', p_assignment_id, null, to_jsonb(v_assignment), jsonb_build_object('operation','assignment_accepted','status','accepted','service_id',v_assignment.service_id), 'Service assignment accepted.', '{}'::jsonb, v_actor, v_driver_id);
  return p_assignment_id;
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='reject_service_assignment(uuid,text)'::regprocedure))<>'23e4ae8316b518f115bc68b24bb8c68f' then raise exception '0063 dependency drift: reject_service_assignment'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.reject_service_assignment(p_assignment_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_actor uuid;
  v_assignment public.service_assignments%rowtype;
begin
  perform elara_private.vehicle_operation_gate();
  v_driver_id := public.current_driver_id();
  v_actor := public.require_current_app_user();
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Assignment rejection requires a reason.' using errcode = '23514'; end if;
  select * into v_assignment from elara_scoped.service_assignments where id = p_assignment_id for update;
  if not found then raise exception 'Service assignment was not found.' using errcode = '23503'; end if;
  if v_assignment.driver_id <> v_driver_id then raise exception 'Cannot reject another driver assignment.' using errcode = '42501'; end if;
  if v_assignment.assignment_status <> 'pending_acceptance' then raise exception 'Only pending assignments can be rejected.' using errcode = '23514'; end if;

  update public.service_assignments
     set assignment_status = 'rejected', rejected_at = now(), rejected_by_driver_id = v_driver_id, rejection_reason = p_reason
   where id = p_assignment_id;
  perform public.secure_audit('status_change', 'service_assignments', p_assignment_id, null, to_jsonb(v_assignment), jsonb_build_object('operation','assignment_rejected','status','rejected','service_id',v_assignment.service_id), p_reason, '{}'::jsonb, v_actor, v_driver_id);
  return p_assignment_id;
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='start_driver_service(uuid)'::regprocedure))<>'36da28368570bbe8bae305589549f04b' then raise exception '0063 dependency drift: start_driver_service'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.start_driver_service(p_service_id uuid)
 RETURNS TABLE(service_id uuid, assignment_id uuid, operational_status text, driver_stage text, started_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_started_at timestamptz;
  v_service public.services%rowtype;
  v_assignment public.service_assignments%rowtype;
  v_progress public.service_driver_progress%rowtype;
begin
  perform elara_private.vehicle_operation_gate();
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to start a service.'
      using errcode = '42501';
  end if;

  v_app_user_id := public.rls_current_app_user_id();
  v_started_at := now();

  select service.*
    into v_service
  from elara_scoped.services service
  where service.id = p_service_id
    and service.deleted_at is null
  for update;

  if not found then
    raise exception 'Service was not found or is not available.'
      using errcode = '23503';
  end if;

  select assignment.*
    into v_assignment
  from elara_scoped.service_assignments assignment
  where assignment.service_id = p_service_id
    and assignment.driver_id = v_driver_id
  order by assignment.assigned_at desc, assignment.created_at desc
  limit 1
  for update;

  if not found then
    raise exception 'Service is not assigned to the current conductor.'
      using errcode = '42501';
  end if;

  if v_assignment.assignment_status = 'pending_acceptance' then
    raise exception 'Service assignment must be accepted before starting.'
      using errcode = '23514';
  end if;

  if v_assignment.assignment_status = 'rejected' then
    raise exception 'Rejected service assignments cannot be started.'
      using errcode = '23514';
  end if;

  if v_assignment.assignment_status in ('ended', 'cancelled') then
    raise exception 'Closed service assignments cannot be started.'
      using errcode = '23514';
  end if;

  if v_assignment.assignment_status <> 'accepted'
    or v_assignment.accepted_at is null
    or v_assignment.accepted_by_driver_id is distinct from v_driver_id
  then
    raise exception 'Service assignment is not valid for starting.'
      using errcode = '23514';
  end if;

  if v_service.operational_status = 'in_progress' then
    raise exception 'Service has already been started.'
      using errcode = '23514';
  end if;

  if v_service.operational_status in ('completed', 'cancelled', 'no_show', 'not_performed') then
    raise exception 'Final service status does not allow starting.'
      using errcode = '23514';
  end if;

  if v_service.operational_status <> 'confirmed' then
    raise exception 'Service must be confirmed before it can be started.'
      using errcode = '23514';
  end if;

  update public.services service
     set operational_status = 'in_progress'
   where service.id = p_service_id
  returning service.* into v_service;

  select progress.*
    into v_progress
  from elara_scoped.service_driver_progress progress
  where progress.service_id = p_service_id
    and progress.assignment_id = v_assignment.id
  for update;

  if found then
    if v_progress.stage <> 'not_started' then
      raise exception 'Service driver progress has already started.'
        using errcode = '23514';
    end if;

    update public.service_driver_progress progress
       set stage = 'on_way',
           started_at = coalesce(progress.started_at, v_started_at),
           last_update_at = v_started_at,
           updated_by = v_app_user_id
     where progress.id = v_progress.id
    returning progress.* into v_progress;
  else
    insert into public.service_driver_progress (
      service_id,
      assignment_id,
      driver_id,
      stage,
      started_at,
      last_update_at,
      updated_by
    )
    values (
      p_service_id,
      v_assignment.id,
      v_driver_id,
      'on_way',
      v_started_at,
      v_started_at,
      v_app_user_id
    )
    returning * into v_progress;
  end if;


  insert into public.service_events (
    service_id,
    event_type,
    occurred_at,
    actor_driver_id,
    assignment_id,
    vehicle_id,
    title,
    description,
    metadata
  )
  values (
    p_service_id,
    'service_started',
    v_started_at,
    v_driver_id,
    v_assignment.id,
    v_assignment.vehicle_id,
    'Service started',
    'Driver started service.',
    jsonb_build_object('driver_stage', 'on_way')
  );

  service_id := v_service.id;
  assignment_id := v_assignment.id;
  operational_status := v_service.operational_status;
  driver_stage := v_progress.stage;
  started_at := v_progress.started_at;
  return next;
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='advance_driver_service_progress(uuid,text)'::regprocedure))<>'52a9a50d9f89395b1a69ef88c71cf605' then raise exception '0063 dependency drift: advance_driver_service_progress'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.advance_driver_service_progress(p_service_id uuid, p_target_stage text)
 RETURNS TABLE(service_id uuid, assignment_id uuid, operational_status text, driver_stage text, driver_stage_updated_at timestamp with time zone, completed_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_target_stage text;
  v_expected_stage text;
  v_changed_at timestamptz;
  v_previous_stage text;
  v_service public.services%rowtype;
  v_assignment public.service_assignments%rowtype;
  v_progress public.service_driver_progress%rowtype;
begin
  perform elara_private.vehicle_operation_gate();
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to update service progress.'
      using errcode = '42501';
  end if;

  v_app_user_id := public.rls_current_app_user_id();
  v_target_stage := lower(trim(coalesce(p_target_stage, '')));
  v_changed_at := now();

  if v_target_stage not in ('waiting_passenger', 'passenger_on_board', 'finishing', 'finished') then
    raise exception 'Invalid service progress target stage.'
      using errcode = '23514';
  end if;

  select service.*
    into v_service
  from elara_scoped.services service
  where service.id = p_service_id
    and service.deleted_at is null
  for update;

  if not found then
    raise exception 'Service was not found or is not available.'
      using errcode = '23503';
  end if;

  select assignment.*
    into v_assignment
  from elara_scoped.service_assignments assignment
  where assignment.service_id = p_service_id
    and assignment.driver_id = v_driver_id
  order by assignment.assigned_at desc, assignment.created_at desc
  limit 1
  for update;

  if not found then
    raise exception 'Service is not assigned to the current conductor.'
      using errcode = '42501';
  end if;

  if v_service.operational_status in ('completed', 'cancelled', 'no_show', 'not_performed') then
    raise exception 'Final service status does not allow progress updates.'
      using errcode = '23514';
  end if;

  if v_assignment.assignment_status <> 'accepted'
    or v_assignment.accepted_at is null
    or v_assignment.ended_at is not null
  then
    raise exception 'Service assignment is not valid for progress updates.'
      using errcode = '23514';
  end if;

  if v_service.operational_status <> 'in_progress' then
    raise exception 'Service must be started before progress can be updated.'
      using errcode = '23514';
  end if;

  select progress.*
    into v_progress
  from elara_scoped.service_driver_progress progress
  where progress.service_id = p_service_id
    and progress.assignment_id = v_assignment.id
    and progress.driver_id = v_driver_id
  for update;

  if not found then
    raise exception 'Service progress has not been started.'
      using errcode = '23514';
  end if;

  if v_progress.stage = 'finished' then
    raise exception 'Service progress has already been finished.'
      using errcode = '23514';
  end if;

  if v_progress.stage = v_target_stage then
    raise exception 'Service progress is already at target stage.'
      using errcode = '23514';
  end if;

  v_expected_stage := case v_progress.stage
    when 'on_way' then 'waiting_passenger'
    when 'waiting_passenger' then 'passenger_on_board'
    when 'passenger_on_board' then 'finishing'
    when 'finishing' then 'finished'
    else null
  end;

  if v_expected_stage is null then
    raise exception 'Service has not reached a stage that can be advanced by this action.'
      using errcode = '23514';
  end if;

  if v_target_stage <> v_expected_stage then
    raise exception 'Invalid progress transition from % to %.', v_progress.stage, v_target_stage
      using errcode = '23514';
  end if;

  v_previous_stage := v_progress.stage;

  update public.service_driver_progress progress
     set stage = v_target_stage,
         started_at = coalesce(progress.started_at, v_changed_at),
         arrived_at = case
           when v_target_stage in ('waiting_passenger', 'passenger_on_board', 'finishing', 'finished')
             then coalesce(progress.arrived_at, v_changed_at)
           else progress.arrived_at
         end,
         passenger_on_board_at = case
           when v_target_stage in ('passenger_on_board', 'finishing', 'finished')
             then coalesce(progress.passenger_on_board_at, v_changed_at)
           else progress.passenger_on_board_at
         end,
         finished_at = case
           when v_target_stage = 'finished' then coalesce(progress.finished_at, v_changed_at)
           else progress.finished_at
         end,
         last_update_at = v_changed_at,
         updated_by = v_app_user_id
   where progress.id = v_progress.id
  returning progress.* into v_progress;

  if v_target_stage = 'finished' then
    set constraints validate_service_driver_progress_integrity immediate;
    set constraints validate_service_driver_progress_integrity deferred;

    insert into public.service_closures (
      service_id,
      assignment_id,
      closure_type,
      closed_at,
      closed_by_driver_id,
      reason_details,
      created_by
    )
    values (
      p_service_id,
      v_assignment.id,
      'completed',
      v_progress.finished_at,
      v_driver_id,
      'Driver completed service progress.',
      v_app_user_id
    );

    update public.services service
       set operational_status = 'completed',
           updated_by = v_app_user_id
     where service.id = p_service_id
       and service.operational_status = 'in_progress'
    returning service.* into v_service;

    if not found then
      raise exception 'Service must be in progress to complete.'
        using errcode = '23514';
    end if;

    update public.service_assignments assignment
       set assignment_status = 'ended',
           ended_at = v_progress.finished_at,
           ended_by = v_app_user_id
     where assignment.id = v_assignment.id
       and assignment.assignment_status = 'accepted'
       and assignment.ended_at is null
    returning assignment.* into v_assignment;

    if not found then
      raise exception 'Service assignment was already closed.'
        using errcode = '23514';
    end if;


    insert into public.service_events (
      service_id,
      event_type,
      occurred_at,
      actor_driver_id,
      assignment_id,
      vehicle_id,
      title,
      description,
      metadata
    )
    values (
      p_service_id,
      'service_completed',
      v_progress.finished_at,
      v_driver_id,
      v_assignment.id,
      v_assignment.vehicle_id,
      'Service completed',
      'Driver completed service.',
      jsonb_build_object('driver_stage', v_target_stage)
    );
  else
    insert into public.service_events (
      service_id,
      event_type,
      occurred_at,
      actor_driver_id,
      assignment_id,
      vehicle_id,
      title,
      description,
      metadata
    )
    values (
      p_service_id,
      'driver_stage_updated',
      v_changed_at,
      v_driver_id,
      v_assignment.id,
      v_assignment.vehicle_id,
      'Driver stage updated',
      'Driver advanced service progress.',
      jsonb_build_object('from_stage', v_previous_stage, 'to_stage', v_target_stage)
    );
  end if;

  service_id := v_service.id;
  assignment_id := v_assignment.id;
  operational_status := v_service.operational_status;
  driver_stage := v_progress.stage;
  driver_stage_updated_at := v_progress.last_update_at;
  completed_at := v_progress.finished_at;
  return next;
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='advance_service_progress(uuid,text,text)'::regprocedure))<>'0147cc9a2c4682bc5b0997aa416c7abb' then raise exception '0063 dependency drift: advance_service_progress'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.advance_service_progress(p_service_id uuid, p_stage text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_actor uuid;
  v_assignment public.service_assignments%rowtype;
  v_progress public.service_driver_progress%rowtype;
  v_stage text;
  v_progress_id uuid;
begin
  perform elara_private.vehicle_operation_gate();
  v_driver_id := public.current_driver_id();
  v_actor := public.require_current_app_user();
  v_stage := lower(trim(coalesce(p_stage, '')));

  if v_stage not in ('on_way', 'waiting_passenger', 'passenger_on_board', 'finishing', 'finished') then
    raise exception 'Invalid service progress stage %.', p_stage using errcode = '23514';
  end if;

  select * into v_assignment
  from elara_scoped.service_assignments
  where service_id = p_service_id and driver_id = v_driver_id and assignment_status = 'accepted' and ended_at is null
  for update;
  if not found then raise exception 'Active accepted assignment was not found for this driver.' using errcode = '42501'; end if;

  update public.services set operational_status = 'in_progress', updated_by = v_actor
  where id = p_service_id and operational_status = 'confirmed';

  select * into v_progress
  from elara_scoped.service_driver_progress
  where service_id = p_service_id and assignment_id = v_assignment.id
  for update;

  if not found then
    insert into public.service_driver_progress (service_id, assignment_id, driver_id, stage, last_update_at, notes, updated_by)
    values (p_service_id, v_assignment.id, v_driver_id, 'not_started', now(), p_notes, v_actor)
    returning * into v_progress;
  end if;

  if (v_progress.stage = 'not_started' and v_stage <> 'on_way')
    or (v_progress.stage = 'on_way' and v_stage <> 'waiting_passenger')
    or (v_progress.stage = 'waiting_passenger' and v_stage <> 'passenger_on_board')
    or (v_progress.stage = 'passenger_on_board' and v_stage <> 'finishing')
    or (v_progress.stage = 'finishing' and v_stage <> 'finished')
    or v_progress.stage = 'finished'
  then
    raise exception 'Invalid progress transition from % to %.', v_progress.stage, v_stage using errcode = '23514';
  end if;

  update public.service_driver_progress
     set stage = v_stage,
         started_at = case when v_stage in ('on_way','waiting_passenger','passenger_on_board','finishing','finished') then coalesce(started_at, now()) else started_at end,
         arrived_at = case when v_stage in ('waiting_passenger','passenger_on_board','finishing','finished') then coalesce(arrived_at, now()) else arrived_at end,
         passenger_on_board_at = case when v_stage in ('passenger_on_board','finishing','finished') then coalesce(passenger_on_board_at, now()) else passenger_on_board_at end,
         finished_at = case when v_stage = 'finished' then coalesce(finished_at, now()) else finished_at end,
         last_update_at = now(), notes = coalesce(p_notes, notes), updated_by = v_actor
   where id = v_progress.id
  returning id into v_progress_id;

  perform public.secure_audit('status_change', 'service_driver_progress', v_progress_id, null, to_jsonb(v_progress), jsonb_build_object('operation','service_progress_changed','service_id', p_service_id, 'stage', v_stage), 'Service progress advanced.', '{}'::jsonb, v_actor, v_driver_id);
  return v_progress_id;
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='complete_service(uuid,text)'::regprocedure))<>'d12a1a16ee9635fa6c700ba1fb5df03f' then raise exception '0063 dependency drift: complete_service'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.complete_service(p_service_id uuid, p_reason_details text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_actor uuid;
  v_assignment_id uuid;
begin
  perform elara_private.vehicle_operation_gate();
  v_driver_id := public.current_driver_id();
  v_actor := public.require_current_app_user();
  perform public.advance_service_progress(p_service_id, 'finished', p_reason_details);

  select id into v_assignment_id
  from elara_scoped.service_assignments
  where service_id = p_service_id
    and driver_id = v_driver_id
    and assignment_status = 'accepted'
    and ended_at is null
  for update;

  if v_assignment_id is null then
    raise exception 'An active accepted assignment for the current driver is required to complete the service.'
      using errcode = '23514';
  end if;

  update public.services set operational_status = 'completed', updated_by = v_actor
  where id = p_service_id and operational_status = 'in_progress';
  if not found then raise exception 'Service must be in progress to complete.' using errcode = '23514'; end if;

  update public.service_assignments
     set assignment_status = 'ended', ended_at = now(), ended_by = v_actor
   where id = v_assignment_id
     and assignment_status = 'accepted'
     and ended_at is null;
  if not found then raise exception 'Service assignment was already closed.' using errcode = '23514'; end if;

  insert into public.service_closures (service_id, assignment_id, closure_type, closed_at, closed_by_driver_id, reason_details, created_by)
  values (p_service_id, v_assignment_id, 'completed', now(), v_driver_id, p_reason_details, v_actor);

  perform public.secure_audit('status_change', 'services', p_service_id, null, null, jsonb_build_object('status','completed', 'assignment_id', v_assignment_id), 'Service completed.', '{}'::jsonb, v_actor, v_driver_id);
  return p_service_id;
end;
$function$
;

-- Preserve signature/OID/ACL; fail on dependency drift.
do $pin$ begin if md5((select prosrc from pg_proc where oid='cancel_service(uuid,text,text)'::regprocedure))<>'1f42fc43556526c1a65d2496854d0187' then raise exception '0063 dependency drift: cancel_service'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.cancel_service(p_service_id uuid, p_reason_code text, p_reason_details text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_service public.services%rowtype;
begin
  perform elara_private.vehicle_operation_gate();
  v_actor := public.require_admin_user();
  if length(trim(coalesce(p_reason_code, ''))) = 0 then raise exception 'Service cancellation requires a reason code.' using errcode = '23514'; end if;
  select * into v_service from elara_scoped.services where id = p_service_id for update;
  if not found then raise exception 'Service was not found.' using errcode = '23503'; end if;
  if v_service.operational_status in ('completed', 'cancelled', 'no_show', 'not_performed') then
    raise exception 'Service status % cannot be cancelled.', v_service.operational_status using errcode = '23514';
  end if;

  update public.services set operational_status = 'cancelled', cancelled_at = now(), cancelled_by = v_actor, updated_by = v_actor where id = p_service_id;
  insert into public.service_cancellations (service_id, cancelled_at, reason_code, reason_details, source, cancelled_by_user_id, created_by)
  values (p_service_id, now(), trim(p_reason_code), p_reason_details, 'administration', v_actor, v_actor);
  update public.service_assignments set assignment_status = 'cancelled', ended_at = now(), ended_by = v_actor where service_id = p_service_id and assignment_status in ('pending_acceptance','accepted','reassignment_required');

  perform public.secure_audit('cancellation', 'services', p_service_id, v_service.human_code, to_jsonb(v_service), jsonb_build_object('status','cancelled'), p_reason_code, '{}'::jsonb, v_actor, null);
  return p_service_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='has_available_internal_driver(timestamp with time zone,uuid)'::regprocedure))<>'e3cd26bab30b9cd20493316dbf15a4c4' then raise exception '0063 priority dependency drift'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.has_available_internal_driver(p_scheduled_start_at timestamp with time zone, p_excluded_driver_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if p_scheduled_start_at is null then
    return false;
  end if;

  return exists (
    select 1
    from elara_scoped.drivers driver
    join elara_scoped.persons person
      on person.id = driver.person_id
      and person.status = 'active'
    join elara_scoped.driver_vehicle_assignments driver_vehicle_assignment
      on driver_vehicle_assignment.driver_id = driver.id
      and driver_vehicle_assignment.status = 'active'
    join elara_scoped.vehicles vehicle
      on vehicle.id = driver_vehicle_assignment.vehicle_id
      and vehicle.inactive_at is null
    where driver.driver_type = 'internal_driver'
      and driver.administrative_status = 'active'
      and driver.availability_preference = 'available'
      and (p_excluded_driver_id is null or driver.id <> p_excluded_driver_id)
      and public.vehicle_is_assignable(driver_vehicle_assignment.vehicle_id)
      and not exists(select 1 from elara_private.vehicle_service_occupancies o where o.vehicle_id=driver_vehicle_assignment.vehicle_id and o.operation_scope='real' and o.released_at is null)
      and exists (
        select 1
        from public.user_driver_links driver_link
        join public.app_users app_user
          on app_user.id = driver_link.user_id
          and app_user.status = 'active'
        where driver_link.driver_id = driver.id
          and driver_link.status = 'active'
          and exists (
            select 1
            from public.user_roles user_role
            where user_role.user_id = app_user.id
              and user_role.role_key = 'conductor'
              and user_role.status = 'active'
              and user_role.starts_at <= now()
              and (user_role.ends_at is null or user_role.ends_at > now())
          )
      )
      and not exists (
        select 1
        from elara_scoped.services active_service
        join elara_scoped.service_assignments active_assignment
          on active_assignment.service_id = active_service.id
          and active_assignment.driver_id = driver.id
          and active_assignment.assignment_status = 'accepted'
        where active_service.operational_status = 'in_progress'
      )
      and not exists (
        select 1
        from elara_scoped.services scheduled_service
        join elara_scoped.service_assignments scheduled_assignment
          on scheduled_assignment.service_id = scheduled_service.id
          and scheduled_assignment.driver_id = driver.id
          and scheduled_assignment.assignment_status = 'accepted'
        where scheduled_service.operational_status = 'confirmed'
          and scheduled_service.scheduled_start_at >= p_scheduled_start_at - interval '2 hours'
          and scheduled_service.scheduled_start_at <= p_scheduled_start_at + interval '2 hours'
      )
  );
end;
$function$
;

notify pgrst, 'reload schema';
commit;
