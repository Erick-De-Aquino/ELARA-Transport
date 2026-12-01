-- 0062: local preparation only. Additive REAL creation; no backfill or route editing.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $preflight$ begin
 if not exists(select 1 from pg_proc where oid='public.create_service(uuid,text,timestamptz,text,text,text,text,text,text,text)'::regprocedure and md5(replace(prosrc,chr(13),''))='cabcf4b2dc7988e52d08a3e363f7cf38' and prosecdef and proowner='postgres'::regrole) then
  raise exception '0062 create_service dependency drift';
 end if;
 if not exists(select 1 from pg_trigger where tgrelid='public.service_locations'::regclass and tgname='zz_operation_scope_guard' and tgenabled='O') then
  raise exception '0062 requires operation scope guard';
 end if;
 if has_table_privilege('authenticated','public.service_locations','INSERT,UPDATE,DELETE') then
  raise exception '0062 requires no direct location writes';
 end if;
end $preflight$;

create table elara_private.service_itinerary_requests (
 actor_id uuid not null references public.app_users(id),
 request_key uuid not null,
 payload jsonb not null,
 service_id uuid references public.services(id),
 human_code text,
 created_at timestamptz not null default now(),
 primary key(actor_id,request_key)
);
alter table elara_private.service_itinerary_requests enable row level security;
revoke all on elara_private.service_itinerary_requests from public,anon,authenticated,service_role;

create function public.admin_create_service_with_itinerary(
 p_request_key uuid, p_customer_id uuid, p_service_type text,
 p_scheduled_start_at timestamptz, p_itinerary jsonb,
 p_passenger_display_name text default null, p_passenger_phone text default null,
 p_notes text default null
) returns table(service_id uuid,human_code text)
language plpgsql security definer set search_path=pg_catalog as $function$
declare
 a uuid; item jsonb; position integer; total integer; kind text; address text; label text;
 normalized jsonb:='[]'; seen text[]:='{}'; payload jsonb;
 receipt elara_private.service_itinerary_requests%rowtype;
 created record;
begin
 -- Explicit authorization before validation, locking or replay: no borrowed identity.
 a:=public.require_admin_user();
 if not elara_private.operation_scope_enabled() then
  raise exception 'REAL operation required.' using errcode='42501';
 end if;
 if p_request_key is null or p_customer_id is null or p_scheduled_start_at is null or
    length(trim(coalesce(p_service_type,''))) not between 1 and 80 or
    length(coalesce(p_notes,''))>10000 or length(coalesce(p_passenger_display_name,''))>300 or
    length(coalesce(p_passenger_phone,''))>100 then
  raise exception 'Invalid creation fields.' using errcode='22023';
 end if;
 if not exists(select 1 from elara_scoped.customers c join elara_private.operation_origin o
    on o.table_name='customers' and o.row_id=c.id and o.origin='real'
    where c.id=p_customer_id and c.status in ('new','active')) then
  raise exception 'Active REAL customer required.' using errcode='23514';
 end if;
 if jsonb_typeof(p_itinerary) is distinct from 'array' then
  raise exception 'Itinerary must be an array.' using errcode='22023';
 end if;
 total:=jsonb_array_length(p_itinerary);
 if total not between 2 and 22 then raise exception 'Maximum 20 intermediate stops.' using errcode='22023'; end if;
 for item,position in select value,ordinality::integer-1 from jsonb_array_elements(p_itinerary) with ordinality loop
  if jsonb_typeof(item) is distinct from 'object' then raise exception 'Invalid location.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(item) k where k not in ('location_type','sort_order','address','label')) or
     jsonb_typeof(item->'address') is distinct from 'string' or
     jsonb_typeof(item->'location_type') is distinct from 'string' or
     jsonb_typeof(item->'sort_order') is distinct from 'number' or
     item->>'sort_order'<>position::text or
     (item ? 'label' and jsonb_typeof(item->'label') not in ('string','null')) then
   raise exception 'Invalid location fields or order.' using errcode='22023';
  end if;
  kind:=case when position=0 then 'origin' when position=total-1 then 'destination' else 'stop' end;
  if item->>'location_type'<>kind then raise exception 'Invalid itinerary structure.' using errcode='22023'; end if;
  address:=trim(item->>'address'); label:=coalesce(nullif(trim(item->>'label'),''),address);
  if length(address) not between 1 and 2000 or length(label) not between 1 and 3000 or
     (address||' '||label) ~* '(qa_run|qa_case|qa_fixture|entity_alias)\s*=' then
   raise exception 'Invalid location text.' using errcode='22023';
  end if;
  -- Repeated endpoints are valid for return trips; identical intermediate stops are not.
  if kind='stop' then
   if lower(regexp_replace(address,'\s+',' ','g'))=any(seen) then raise exception 'Duplicate intermediate stop.' using errcode='22023'; end if;
   seen:=array_append(seen,lower(regexp_replace(address,'\s+',' ','g')));
  end if;
  normalized:=normalized||jsonb_build_array(jsonb_build_object('location_type',kind,'sort_order',position,'address',address,'label',label));
 end loop;
 payload:=jsonb_build_object('customer',p_customer_id,'type',trim(p_service_type),'schedule',p_scheduled_start_at,
  'itinerary',normalized,'passenger',p_passenger_display_name,'phone',p_passenger_phone,'notes',p_notes);
 perform pg_advisory_xact_lock(hashtextextended('0062/'||a::text||'/'||p_request_key::text,0));
 select * into receipt from elara_private.service_itinerary_requests r where r.actor_id=a and r.request_key=p_request_key for update;
 if found then
  if receipt.payload<>payload then raise exception 'Request key reused with changed payload.' using errcode='23505'; end if;
  return query select receipt.service_id,receipt.human_code; return;
 end if;
 insert into elara_private.service_itinerary_requests(actor_id,request_key,payload) values(a,p_request_key,payload);
 select * into strict created from public.create_service(p_customer_id,trim(p_service_type),p_scheduled_start_at,
  normalized->0->>'label',normalized->0->>'address',normalized->(total-1)->>'label',normalized->(total-1)->>'address',
  p_passenger_display_name,p_passenger_phone,p_notes);
 -- Move only the newly created destination BEFORE inserting stops (immediate unique index).
 update public.service_locations l set sort_order=total-1,updated_by=a
  where l.service_id=created.service_id and l.location_type='destination' and total>2;
 insert into public.service_locations(service_id,location_type,label,address,sort_order,created_by,updated_by)
 select created.service_id,'stop',v->>'label',v->>'address',(v->>'sort_order')::integer,a,a
 from jsonb_array_elements(normalized) v where v->>'location_type'='stop';
 if (select count(*) from elara_scoped.service_locations l where l.service_id=created.service_id)<>total or
    exists(select 1 from public.service_locations l left join elara_private.operation_origin o on o.table_name='service_locations' and o.row_id=l.id
      where l.service_id=created.service_id and o.origin is distinct from 'real') then
  raise exception 'Incomplete REAL itinerary.' using errcode='23514';
 end if;
 perform public.secure_audit('update','services',created.service_id,created.human_code,null,
  jsonb_build_object('itinerary',normalized),'Service itinerary created.',jsonb_build_object('operation','service_itinerary_create','request_key',p_request_key),a,null);
 update elara_private.service_itinerary_requests r set service_id=created.service_id,human_code=created.human_code
  where r.actor_id=a and r.request_key=p_request_key;
 return query select created.service_id,created.human_code;
end $function$;
alter function public.admin_create_service_with_itinerary(uuid,uuid,text,timestamptz,jsonb,text,text,text) owner to postgres;
revoke all on function public.admin_create_service_with_itinerary(uuid,uuid,text,timestamptz,jsonb,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_create_service_with_itinerary(uuid,uuid,text,timestamptz,jsonb,text,text,text) to authenticated;
commit;
