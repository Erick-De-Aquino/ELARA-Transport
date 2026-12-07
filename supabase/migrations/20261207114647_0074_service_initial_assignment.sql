-- 0074: additive atomic creation with optional initial internal assignment.
-- No historical DML, prior routine changes or schedule exclusion constraints.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';

create table elara_private.service_initial_assignment_requests (
 actor_id uuid not null references public.app_users(id), request_key uuid not null,
 payload jsonb not null, result jsonb not null, created_at timestamptz not null default clock_timestamp(),
 primary key(actor_id,request_key)
);
alter table elara_private.service_initial_assignment_requests enable row level security;
revoke all on elara_private.service_initial_assignment_requests from public,anon,authenticated,service_role;

create function public.get_initial_service_assignment_options() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('driver_id',d.id,'vehicle_id',v.id) order by d.id,v.id)
 from elara_scoped.drivers d join elara_scoped.persons p on p.id=d.person_id and p.status='active'
 join elara_scoped.driver_vehicle_assignments l on l.driver_id=d.id and l.status='active' and l.ended_at is null
 join elara_scoped.vehicles v on v.id=l.vehicle_id
 where d.driver_type='internal_driver' and d.administrative_status='active' and public.vehicle_is_assignable(v.id)
 and exists(select 1 from public.user_driver_links ul join public.app_users u on u.id=ul.user_id and u.status='active'
 join public.user_roles ur on ur.user_id=u.id and ur.role_key='conductor' and ur.status='active'
 and ur.starts_at<=now() and (ur.ends_at is null or ur.ends_at>now()) where ul.driver_id=d.id and ul.status='active')),'[]'::jsonb);
end $$;

create function public.get_service_assignment_warnings(p_driver_id uuid,p_scheduled_start_at timestamptz,p_excluded_service_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 if p_scheduled_start_at is null or not isfinite(p_scheduled_start_at) then raise exception 'Finite schedule required.' using errcode='22023';end if;
 if not exists(select 1 from elara_scoped.drivers where id=p_driver_id) or
 (p_excluded_service_id is not null and not exists(select 1 from elara_scoped.services where id=p_excluded_service_id)) then
  raise exception 'Operational reference not accessible.' using errcode='23503';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('service_id',s.id,'human_code',s.human_code,
 'scheduled_start_at',s.scheduled_start_at,'separation_minutes',abs(extract(epoch from s.scheduled_start_at-p_scheduled_start_at))/60)
 order by abs(extract(epoch from s.scheduled_start_at-p_scheduled_start_at)),s.scheduled_start_at,s.id)
 from elara_scoped.services s join elara_scoped.service_assignments a on a.service_id=s.id
 where a.driver_id=p_driver_id and a.ended_at is null and a.assignment_status in('pending_acceptance','accepted','reassignment_required')
 and s.deleted_at is null and s.operational_status in('pending','confirmed','in_progress')
 and (p_excluded_service_id is null or s.id<>p_excluded_service_id)
 and s.scheduled_start_at>p_scheduled_start_at-interval '30 minutes'
 and s.scheduled_start_at<p_scheduled_start_at+interval '30 minutes'),'[]'::jsonb);
end $$;

create function public.get_initial_service_creation_receipt(p_request_key uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid; result jsonb;
begin
 actor:=public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 select r.result into result from elara_private.service_initial_assignment_requests r where r.actor_id=actor and r.request_key=p_request_key;
 return result;
end $$;

create function public.admin_create_service_with_optional_assignment(
 p_request_key uuid,p_customer_id uuid,p_service_type text,p_scheduled_start_at timestamptz,p_itinerary jsonb,
 p_passenger_display_name text default null,p_passenger_phone text default null,p_notes text default null,
 p_agreed_total numeric default null,p_driver_id uuid default null,p_vehicle_id uuid default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; payload jsonb; prior elara_private.service_initial_assignment_requests%rowtype;
 created record; assigned jsonb; result jsonb; child_key uuid;
begin
 perform elara_private.vehicle_operation_gate();
 actor:=public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 if p_request_key is null or (p_driver_id is null)<>(p_vehicle_id is null) or
 p_scheduled_start_at is null or not isfinite(p_scheduled_start_at) then raise exception 'Invalid initial assignment fields.' using errcode='22023';end if;
 payload:=jsonb_build_array(p_customer_id,p_service_type,p_scheduled_start_at,p_itinerary,p_passenger_display_name,p_passenger_phone,p_notes,p_agreed_total,p_driver_id,p_vehicle_id);
 perform pg_advisory_xact_lock(hashtextextended('0074/'||actor::text||'/'||p_request_key::text,0));
 select * into prior from elara_private.service_initial_assignment_requests r where r.actor_id=actor and r.request_key=p_request_key;
 if found then
  if prior.payload<>payload then raise exception 'Request key payload mismatch.' using errcode='23505';end if;
  return prior.result;
 end if;
 -- Never append an assignment to an already committed legacy creation.
 perform pg_advisory_xact_lock(hashtextextended('0066/'||actor::text||'/'||p_request_key::text,0));
 perform pg_advisory_xact_lock(hashtextextended('0062/'||actor::text||'/'||p_request_key::text,0));
 if exists(select 1 from elara_private.service_itinerary_requests where actor_id=actor and request_key=p_request_key)
 or exists(select 1 from elara_private.service_pricing_requests where actor_id=actor and request_key=p_request_key) then
  raise exception 'Legacy creation key already used.' using errcode='23505';end if;
 if p_driver_id is not null and not exists(select 1 from jsonb_array_elements(public.get_initial_service_assignment_options()) o
  where o->>'driver_id'=p_driver_id::text and o->>'vehicle_id'=p_vehicle_id::text) then
  raise exception 'Eligible internal driver and vehicle required.' using errcode='23514';end if;
 if p_agreed_total is null then
  select * into strict created from public.admin_create_service_with_itinerary(p_request_key,p_customer_id,p_service_type,p_scheduled_start_at,p_itinerary,p_passenger_display_name,p_passenger_phone,p_notes);
 else
  select * into strict created from public.admin_create_service_with_agreed_price(p_request_key,p_customer_id,p_service_type,p_scheduled_start_at,p_itinerary,p_passenger_display_name,p_passenger_phone,p_notes,p_agreed_total);
 end if;
 if p_driver_id is not null then
  child_key:=md5('0074/assignment/'||actor::text||'/'||p_request_key::text)::uuid;
  assigned:=public.admin_change_service_assignment(child_key,created.service_id,public.get_service_edit_context(created.service_id)->>'version','assign',p_driver_id,p_vehicle_id,null,false);
 end if;
 result:=jsonb_build_object('service_id',created.service_id,'human_code',created.human_code,
  'assignment_id',assigned->>'assignment_id','assignment_status',case when p_driver_id is null then null else 'pending_acceptance' end,'operational_status','pending');
 perform public.secure_audit('update','services',created.service_id,created.human_code,null,result,'Service creation with optional initial assignment.',jsonb_build_object('operation','service_initial_assignment_create','request_key',p_request_key,'assignment_request_key',child_key),actor,null);
 insert into elara_private.service_initial_assignment_requests(actor_id,request_key,payload,result) values(actor,p_request_key,payload,result);
 return result;
end $$;

revoke all on function public.get_initial_service_assignment_options(),public.get_service_assignment_warnings(uuid,timestamptz,uuid),public.get_initial_service_creation_receipt(uuid),public.admin_create_service_with_optional_assignment(uuid,uuid,text,timestamptz,jsonb,text,text,text,numeric,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_initial_service_assignment_options(),public.get_service_assignment_warnings(uuid,timestamptz,uuid),public.get_initial_service_creation_receipt(uuid),public.admin_create_service_with_optional_assignment(uuid,uuid,text,timestamptz,jsonb,text,text,text,numeric,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
