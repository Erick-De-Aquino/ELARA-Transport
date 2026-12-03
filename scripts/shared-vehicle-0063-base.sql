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
