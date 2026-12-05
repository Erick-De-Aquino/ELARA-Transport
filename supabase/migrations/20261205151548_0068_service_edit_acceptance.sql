-- LOCAL ONLY: explicit renewal of assignment acceptance after administrative changes.
-- Prior migrations/functions (0050,0063,0066,0067) are not rewritten.
create table elara_private.service_edit_revisions (
 service_id uuid primary key references public.services(id), revision uuid not null default gen_random_uuid()
);
create table elara_private.service_edit_receipts (
 request_id uuid primary key, actor uuid not null, payload jsonb not null, result jsonb not null
);
create table elara_private.service_accept_tickets (
 transaction_id bigint not null, assignment_id uuid not null, primary key(transaction_id,assignment_id)
);
alter table elara_private.service_edit_revisions enable row level security;
alter table elara_private.service_edit_receipts enable row level security;
alter table elara_private.service_accept_tickets enable row level security;
revoke all on elara_private.service_edit_revisions,elara_private.service_edit_receipts,elara_private.service_accept_tickets from public,anon,authenticated,service_role;

create function public.get_service_edit_context(p_service_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare s public.services%rowtype; a public.service_assignments%rowtype; data jsonb;
begin
 perform elara_private.authorize_service_price_lifecycle(p_service_id);
 select * into strict s from elara_scoped.services where id=p_service_id;
 select * into a from elara_scoped.service_assignments where service_id=p_service_id and ended_at is null
  and assignment_status in('pending_acceptance','accepted','reassignment_required');
 data:=jsonb_build_object('service',to_jsonb(s),'assignment',to_jsonb(a),
  'revision',(select revision from elara_private.service_edit_revisions where service_id=p_service_id),
  'locations',(select jsonb_agg(to_jsonb(l) order by l.id) from elara_scoped.service_locations l where l.service_id=p_service_id),
  'passengers',(select jsonb_agg(to_jsonb(p) order by p.id) from elara_scoped.service_passengers p where p.service_id=p_service_id),
  'quote',(select agreed_total_amount from public.service_financials where service_id=p_service_id));
 return jsonb_build_object('version',md5(data::text),'assignment_id',a.id,'assignment_status',a.assignment_status,
  'scheduled_start_at',s.scheduled_start_at,'notes',s.notes,
  'internal_notes',case when public.rls_is_admin() then s.internal_notes else null end);
end $$;

create function elara_private.service_edit_revision_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not exists(select 1 from elara_private.operation_origin where table_name='services' and row_id=new.id and origin='real') then return new;end if;
 if (new.scheduled_start_at,new.notes) is distinct from (old.scheduled_start_at,old.notes) then
  if exists(select 1 from elara_scoped.service_assignments where service_id=new.id and ended_at is null and assignment_status='accepted') then
   raise exception 'Accepted conditions require explicit renewal.' using errcode='23514';
  end if;
  insert into elara_private.service_edit_revisions(service_id) values(new.id)
   on conflict(service_id) do update set revision=gen_random_uuid();
 end if;
 return new;
end $$;
create trigger service_edit_revision_guard before update on public.services for each row execute function elara_private.service_edit_revision_guard();

create function elara_private.service_accept_revision_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.assignment_status='accepted' and old.assignment_status is distinct from 'accepted'
  and exists(select 1 from elara_private.operation_origin where table_name='services' and row_id=new.service_id and origin='real')
  and exists(select 1 from elara_private.service_edit_revisions where service_id=new.service_id)
  and not exists(select 1 from elara_private.service_accept_tickets where transaction_id=txid_current() and assignment_id=new.id) then
  raise exception 'Refresh conditions and accept the current version.' using errcode='40001';
 end if;
 return new;
end $$;
create trigger service_accept_revision_guard before update on public.service_assignments for each row execute function elara_private.service_accept_revision_guard();

create function public.admin_edit_service_versioned(p_request_id uuid,p_service_id uuid,p_expected_version text,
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
  -- Existing assignment validates relationships, priority, vehicle status, history and audit.
  next_assignment:=public.reassign_service(p_service_id,a.driver_id,a.vehicle_id,p_reason,a.internal_priority_exception);
 end if;
 perform public.update_service(p_service_id,p_scheduled_start_at,p_notes,p_internal_notes);
 result:=jsonb_build_object('service_id',p_service_id,'assignment_id',coalesce(next_assignment,a.id),'renewed',next_assignment is not null);
 perform public.secure_audit('update','services',p_service_id,s.human_code,to_jsonb(s),
  jsonb_build_object('operation','service_conditions_edited','reason',p_reason,'previous_assignment',a.id,'new_assignment',next_assignment),
  'Service conditions edited; current assignment requires acceptance.', jsonb_build_object('operation','service_conditions_edited','renewed',next_assignment is not null),actor,null);
 insert into elara_private.service_edit_receipts values(p_request_id,actor,payload,result);
 return result;
end $$;

create function public.accept_driver_service_versioned(p_service_id uuid,p_assignment_id uuid,p_expected_version text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare s public.services%rowtype; a public.service_assignments%rowtype; driver uuid;
begin
 perform elara_private.vehicle_operation_gate();
 driver:=public.rls_current_driver_id();
 if driver is null then raise exception 'Conductor context required.' using errcode='42501';end if;
 select * into s from elara_scoped.services where id=p_service_id for update;
 if not found then raise exception 'Service not available.' using errcode='23503';end if;
 select * into a from elara_scoped.service_assignments where id=p_assignment_id and service_id=p_service_id and driver_id=driver and ended_at is null for update;
 if not found then raise exception 'Own current assignment required.' using errcode='42501';end if;
 if p_expected_version is distinct from (public.get_service_edit_context(p_service_id)->>'version') then raise exception 'Conditions changed; refresh and review.' using errcode='40001';end if;
 insert into elara_private.service_accept_tickets values(txid_current(),a.id);
 perform public.accept_driver_service(p_service_id);
 delete from elara_private.service_accept_tickets where transaction_id=txid_current() and assignment_id=a.id;
 return a.id;
end $$;
revoke all on function elara_private.service_edit_revision_guard(),elara_private.service_accept_revision_guard() from public,anon,authenticated,service_role;
revoke all on function public.get_service_edit_context(uuid),public.admin_edit_service_versioned(uuid,uuid,text,timestamptz,text,text,text),public.accept_driver_service_versioned(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.get_service_edit_context(uuid),public.admin_edit_service_versioned(uuid,uuid,text,timestamptz,text,text,text),public.accept_driver_service_versioned(uuid,uuid,text) to authenticated;
