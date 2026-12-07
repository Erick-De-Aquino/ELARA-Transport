-- 0075: five-field individual customer profile editing. No historical DML.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';

create table elara_private.customer_profile_edit_requests (
 actor_id uuid not null references public.app_users(id), request_id uuid not null,
 payload jsonb not null, result jsonb not null, created_at timestamptz not null default clock_timestamp(),
 primary key(actor_id,request_id)
);
alter table elara_private.customer_profile_edit_requests enable row level security;
revoke all on elara_private.customer_profile_edit_requests from public,anon,authenticated,service_role;

create function elara_private.customer_profile_shared(p_customer uuid,p_person uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from public.app_users where person_id=p_person)
 or exists(select 1 from public.drivers where person_id=p_person)
 or exists(select 1 from public.company_contacts where person_id=p_person)
 or exists(select 1 from public.suppliers where person_id=p_person)
 or exists(select 1 from public.vehicle_external_owners where person_id=p_person)
 or exists(select 1 from public.customers where person_id=p_person and id<>p_customer)
 or exists(select 1 from public.service_passengers where person_id=p_person)
$$;
revoke all on function elara_private.customer_profile_shared(uuid,uuid) from public,anon,authenticated,service_role;

create function public.get_customer_profile_edit_context(p_customer_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare c public.customers%rowtype; p public.persons%rowtype; editable boolean;
begin
 perform public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 select * into c from elara_scoped.customers where id=p_customer_id;
 if not found then raise exception 'Customer not accessible.' using errcode='23503';end if;
 if c.customer_type<>'individual' then return jsonb_build_object('customer_id',c.id,'editable',false,'restriction','company','observations',c.internal_notes);end if;
 select * into p from elara_scoped.persons where id=c.person_id;
 if not found then raise exception 'Person not accessible.' using errcode='23503';end if;
 editable:=not elara_private.customer_profile_shared(c.id,p.id);
 return jsonb_build_object('customer_id',c.id,'editable',editable,'restriction',case when editable then null else 'shared_identity' end,
 'version',md5(jsonb_build_array(to_jsonb(c),to_jsonb(p))::text),
 'values',jsonb_build_object('first_name',p.first_name,'last_name',p.last_name,'phone',p.phone,'email',p.contact_email,'observations',c.internal_notes));
end $$;

create function public.get_customer_profile_edit_receipt(p_request_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid; result jsonb;
begin
 actor:=public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 select r.result into result from elara_private.customer_profile_edit_requests r where r.actor_id=actor and r.request_id=p_request_id;
 return result;
end $$;

create function public.admin_update_customer_profile(p_request_id uuid,p_customer_id uuid,p_expected_version text,p_patch jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; c public.customers%rowtype; p public.persons%rowtype; prior elara_private.customer_profile_edit_requests%rowtype;
 payload jsonb; patch jsonb:='{}'; k text; v jsonb; value text; old_values jsonb; new_values jsonb; result jsonb; changed text[]; lock_value text; person_id uuid;
begin
 actor:=public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required.' using errcode='0A000';end if;
 if p_request_id is null or p_expected_version is null or jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'Invalid edit request.' using errcode='22023';end if;
 for k,v in select j.key,j.value from jsonb_each(p_patch) j loop
  if k not in('first_name','last_name','phone','email','observations') or jsonb_typeof(v) not in('string','null') then raise exception 'Unsupported profile field.' using errcode='22023';end if;
  value:=nullif(btrim(v#>>'{}'),'');
  if k in('first_name','last_name') and (value is null or length(value)>200) then raise exception 'Invalid customer name.' using errcode='22023';end if;
  if k='email' then value:=lower(value);if value is not null and (length(value)>254 or value!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then raise exception 'Invalid email.' using errcode='22023';end if;end if;
  if k='phone' and value is not null and (length(value)>50 or value!~'^\+?[0-9 ()/.-]+$' or length(regexp_replace(value,'[^0-9]','','g'))<3) then raise exception 'Invalid phone.' using errcode='22023';end if;
  if k='observations' and length(value)>10000 then raise exception 'Observations too long.' using errcode='22023';end if;
  patch:=patch||jsonb_build_object(k,value);
 end loop;
 payload:=jsonb_build_array(p_customer_id,p_expected_version,patch);
 perform pg_advisory_xact_lock(hashtextextended('0075/'||actor::text||'/'||p_request_id::text,0));
 select * into prior from elara_private.customer_profile_edit_requests r where r.actor_id=actor and r.request_id=p_request_id;
 if found then if prior.payload<>payload then raise exception 'Request payload mismatch.' using errcode='23505';end if;return prior.result;end if;
 select x.person_id into person_id from elara_scoped.customers x where x.id=p_customer_id and x.customer_type='individual';
 if not found then raise exception 'Only accessible individual profiles can be edited.' using errcode='23514';end if;
 -- Same identity duplicate domains/order as 0048 creators. No new UNIQUE constraint.
 for lock_value in select distinct x from (select lower(btrim(contact_email)) x from public.persons where id=person_id union select patch->>'email') q where x is not null order by x loop
  perform pg_advisory_xact_lock(hashtextextended('0048/email/'||lock_value,0));end loop;
 for lock_value in select distinct x from (select btrim(phone) x from public.persons where id=person_id union select patch->>'phone') q where x is not null order by x loop
  perform pg_advisory_xact_lock(hashtextextended('0048/phone/'||lock_value,0));end loop;
 select * into p from public.persons x where x.id=person_id for update;
 if not found then raise exception 'Person not accessible.' using errcode='23503';end if;
 select * into c from public.customers x where x.id=p_customer_id for update;
 if not found then raise exception 'Customer not accessible.' using errcode='23503';end if;
 if c.person_id is distinct from p.id or c.customer_type<>'individual' or not elara_private.operation_row_visible('customers',c.id) or not elara_private.operation_row_visible('persons',p.id) then raise exception 'Profile changed.' using errcode='40001';end if;
 if elara_private.customer_profile_shared(c.id,p.id) then raise exception 'Shared identity requires separate review.' using errcode='23514';end if;
 if p_expected_version<>md5(jsonb_build_array(to_jsonb(c),to_jsonb(p))::text) then raise exception 'Profile version changed.' using errcode='40001';end if;
 old_values:=jsonb_build_object('first_name',p.first_name,'last_name',p.last_name,'phone',p.phone,'email',p.contact_email,'observations',c.internal_notes);
 new_values:=old_values||patch;
 select array_agg(j.key order by j.key) into changed from jsonb_each(patch) j where j.value is distinct from old_values->j.key;
 if changed is not null then
  if changed && array['first_name','last_name','phone','email'] and exists(select 1 from public.persons x where x.id<>p.id and ((new_values->>'email' is not null and lower(btrim(x.contact_email))=new_values->>'email') or (new_values->>'phone' is not null and btrim(x.phone)=new_values->>'phone' and lower(btrim(x.first_name))=lower(new_values->>'first_name') and lower(btrim(x.last_name))=lower(new_values->>'last_name')))) then raise exception 'Evident duplicate requires review.' using errcode='23505';end if;
  if changed && array['first_name','last_name','phone','email'] then
   update public.persons set first_name=new_values->>'first_name',last_name=new_values->>'last_name',phone=new_values->>'phone',contact_email=new_values->>'email',updated_by=actor where id=p.id;
  end if;
  if 'observations'=any(changed) then update public.customers set internal_notes=new_values->>'observations',updated_by=actor where id=c.id;end if;
 end if;
 result:=jsonb_build_object('customer_id',c.id,'changed_fields',coalesce(to_jsonb(changed),'[]'),'version',(public.get_customer_profile_edit_context(c.id)->>'version'));
 if changed is not null then perform public.secure_audit('update','customers',c.id,c.human_code,old_values,new_values,'Administrative five-field customer profile correction.',jsonb_build_object('operation','customer_profile_edited','request_id',p_request_id,'changed_fields',changed),actor,null);end if;
 insert into elara_private.customer_profile_edit_requests(actor_id,request_id,payload,result) values(actor,p_request_id,payload,result);
 return result;
end $$;

create function public.read_customer_profile_observations(p_customer_id uuid) returns text
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if not public.rls_is_admin() or not elara_private.operation_scope_enabled() then return null;end if;
 return (select c.internal_notes from public.customers c where c.id=p_customer_id and elara_private.operation_row_visible('customers',c.id));
end $$;
revoke all on function public.read_customer_profile_observations(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_customer_profile_observations(uuid) to authenticated;
do $$declare columns text;begin
 select string_agg('c.'||quote_ident(attname),',' order by attnum) into columns from pg_attribute where attrelid='public.customers'::regclass and attnum>0 and not attisdropped and attname<>'internal_notes';
 execute 'create view public.v_customer_profiles with(security_invoker=true) as select '||columns||',public.read_customer_profile_observations(c.id) as internal_notes from public.customers c';
end $$;
revoke all on public.v_customer_profiles from public,anon,service_role;
grant select on public.v_customer_profiles to authenticated;

-- Only customer-specific internal observations are protected here. Other notes
-- retain their distinct existing meanings; no migration/copy of business data.
revoke select on public.customers from authenticated;
revoke select(internal_notes) on public.customers from authenticated;
do $$declare columns text;begin
 select string_agg(quote_ident(attname),',' order by attnum) into columns from pg_attribute where attrelid='public.customers'::regclass and attnum>0 and not attisdropped and attname<>'internal_notes';
 execute 'grant select('||columns||') on public.customers to authenticated';
end $$;

revoke all on function public.get_customer_profile_edit_context(uuid),public.get_customer_profile_edit_receipt(uuid),public.admin_update_customer_profile(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_customer_profile_edit_context(uuid),public.get_customer_profile_edit_receipt(uuid),public.admin_update_customer_profile(uuid,uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
