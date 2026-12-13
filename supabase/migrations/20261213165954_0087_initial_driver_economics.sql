-- 0087: atomic NEW profile + initial dated economics. No activation/backfill.
begin;
set local lock_timeout='5s';
set local statement_timeout='90s';
do $dependency$ begin
 if to_regprocedure('elara_private.dated_service_percentage(uuid,uuid,date,text)') is null or
  (select count(*) from pg_attribute where attrelid in('elara_private.internal_settlement_agreements'::regclass,
   'elara_private.external_settlement_agreements'::regclass) and attname='selection_version' and not attisdropped)<>2 then
  raise exception '0087 requires the complete 0086 dated-selection contract';end if;
end $dependency$;

create table elara_private.driver_initial_economic_tickets(
 driver_id uuid primary key references public.drivers(id),actor_id uuid not null references public.app_users(id),
 transaction_id bigint not null,allowed_terms jsonb not null);
alter table elara_private.driver_initial_economic_tickets enable row level security;
revoke all on elara_private.driver_initial_economic_tickets from public,anon,authenticated,service_role;

-- Narrow delegation for the default terms of a profile just created by this
-- transaction. No generic agreement/override permission is granted to Admin.
create function elara_private.authorize_initial_driver_agreement(terms jsonb) returns uuid
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare actor uuid;
begin
 actor:=public.require_admin_user();
 if exists(select 1 from elara_private.driver_initial_economic_tickets t
  join elara_scoped.drivers d on d.id=t.driver_id and d.created_by=actor
  where t.driver_id=(terms->>'driver_id')::uuid and t.actor_id=actor and t.transaction_id=txid_current()
   and terms @> t.allowed_terms) then return actor;end if;
 return public.require_superadmin_user();
end $$;
revoke all on function elara_private.authorize_initial_driver_agreement(jsonb) from public,anon,authenticated,service_role;

create function public.get_driver_initial_economic_configuration() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid;today date:=(statement_timestamp() at time zone 'Europe/Madrid')::date;
 rate numeric;rules jsonb;kind text;r public.settlement_rules%rowtype;c jsonb;
begin
 actor:=public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL operation required.' using errcode='42501';end if;
 select p.rate into rate from elara_private.service_tax_policies p where p.effective_from<=statement_timestamp() order by p.effective_from desc limit 1;
 if rate is null then raise exception 'Current service tax policy unavailable.' using errcode='23514';end if;
 rules:='[]';
 foreach kind in array array['internal_driver','external_collaborator'] loop
  if (select count(*) from public.settlement_rules s where s.driver_type=kind and s.currency_code='EUR'
   and s.is_active and s.effective_from<=today and (s.effective_until is null or s.effective_until>=today))<>1 then
   raise exception 'Unique current economic rule required.' using errcode='23514';end if;
  select * into r from public.settlement_rules s where s.driver_type=kind and s.currency_code='EUR'
   and s.is_active and s.effective_from<=today and (s.effective_until is null or s.effective_until>=today);
  c:=jsonb_build_object('rule_id',r.id,'driver_type',kind,'currency','EUR','driver_percentage',r.driver_percentage,
   'calculation_version',case when kind='internal_driver' then 4 else 3 end,'effective_from',today,
   'output_vat_percentage',rate,'input_vat_percentage',case when kind='external_collaborator' then 10 else 0 end,
   'minimum_margin_percentage',case when kind='external_collaborator' then 10 else 0 end);
  rules:=rules||jsonb_build_array(c||jsonb_build_object('rule_version',md5(to_jsonb(r)::text||c::text)));
 end loop;
 return jsonb_build_object('contract',87,'today',today,'can_override',public.rls_has_active_context('superadmin'),'rules',rules);
end $$;
revoke all on function public.get_driver_initial_economic_configuration() from public,anon,authenticated,service_role;
grant execute on function public.get_driver_initial_economic_configuration() to authenticated;

create function public.admin_create_driver_with_economics(p_request_id uuid,p_profile jsonb,p_economics jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare actor uuid;args jsonb;receipt jsonb;conf jsonb;c jsonb;kind text;mode text;result jsonb;
 driver uuid;agreement uuid;exception_id uuid;ex jsonb;percentage numeric;first_day date;last_day date;reason text;
 today date:=(clock_timestamp() at time zone 'Europe/Madrid')::date;allowed jsonb;inner_request uuid:=extensions.gen_random_uuid();
begin
 actor:=public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL operation required.' using errcode='42501';end if;
 if jsonb_typeof(p_profile) is distinct from 'object' or jsonb_typeof(p_economics) is distinct from 'object' then
  raise exception 'Profile and economic configuration required.' using errcode='22023';end if;
 kind:=p_profile->>'p_driver_type';mode:=p_profile->>'mode';
 if kind is null or kind not in('internal_driver','external_collaborator') or mode is null or mode not in('new','existing') then
  raise exception 'Explicit professional type and creation mode required.' using errcode='22023';end if;
 if p_economics-array['rule_id','rule_version','exception']<>'{}'::jsonb or
  (mode='new' and p_profile-array['mode','p_first_name','p_last_name','p_driver_type','p_phone','p_email','p_license_expiration','p_observations','p_administrative_status']<>'{}'::jsonb) or
  (mode='existing' and p_profile-array['mode','p_person_id','p_reason','p_driver_type','p_license_expiration','p_observations']<>'{}'::jsonb) or
  (p_profile ? 'p_administrative_status' and p_profile->>'p_administrative_status'<>'active') then
  raise exception 'Unsupported initial economic/profile fields.' using errcode='22023';end if;
 if mode='existing' then perform elara_private.user_admin_lock();end if;
 args:=jsonb_build_object('profile',p_profile,'economics',p_economics);
 receipt:=elara_private.catalog_request('admin_driver_economic_created',p_request_id,args);
 if receipt is not null then return receipt;end if;
 -- Lock the existing sources before verifying the version shown to the operator.
 perform 1 from public.settlement_rules s where s.driver_type=kind order by s.id for share;
 conf:=public.get_driver_initial_economic_configuration();
 select v into c from jsonb_array_elements(conf->'rules') v where v->>'driver_type'=kind;
 if c->>'rule_id' is distinct from p_economics->>'rule_id' or c->>'rule_version' is distinct from p_economics->>'rule_version' then
  raise exception 'Economic configuration changed; reload before creating.' using errcode='40001';end if;
 ex:=nullif(p_economics->'exception','null'::jsonb);
 if ex is not null then
  perform public.require_superadmin_user();
  if jsonb_typeof(ex)<>'object' or coalesce(ex->>'percentage','')!~'^\d{1,3}(\.\d{1,4})?$' then
   raise exception 'Valid exception percentage required.' using errcode='22023';end if;
  percentage:=(ex->>'percentage')::numeric;first_day:=(ex->>'from')::date;last_day:=(ex->>'to')::date;reason:=nullif(btrim(ex->>'reason'),'');
  if percentage not between 0 and 100 or first_day is null or last_day is null or first_day<today or last_day<first_day
   or reason is null or length(reason)>1000 or (kind='external_collaborator' and percentage+(c->>'minimum_margin_percentage')::numeric>100) then
   raise exception 'Exception requires valid prospective dates, reason and margin.' using errcode='23514';end if;
 end if;
 if mode='new' then
  select to_jsonb(d) into result from public.admin_create_driver(inner_request,p_profile->>'p_first_name',p_profile->>'p_last_name',kind,
   p_profile->>'p_phone',p_profile->>'p_email',(p_profile->>'p_license_expiration')::date,p_profile->>'p_observations','active') d;
 else
  result:=public.admin_create_driver_for_existing_person(inner_request,(p_profile->>'p_person_id')::uuid,p_profile->>'p_reason',kind,
   (p_profile->>'p_license_expiration')::date,p_profile->>'p_observations');
 end if;
 driver:=(result->>'driver_id')::uuid;
 if ex is not null then
  -- BEFORE the new agreement opts in; the existing override contract owns this
  -- dated exception, author, reason and its exclusion constraint.
  insert into public.driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,notes,created_by)
  values(driver,c->>'currency',percentage,100-percentage,first_day,last_day,reason,'Initial individual economic exception',actor) returning id into exception_id;
  if not exists(select 1 from elara_scoped.driver_settlement_overrides o where o.id=exception_id and o.driver_id=driver) then
   raise exception 'REAL individual configuration required.' using errcode='23514';end if;
 end if;
 allowed:=jsonb_build_object('driver_id',driver,'rule_id',c->'rule_id','override_id',null,'selection_version',2,
  'effective_from',today,'effective_to',null,'output_vat_percentage',c->'output_vat_percentage');
 if kind='internal_driver' then allowed:=allowed||jsonb_build_object('driver_percentage',c->'driver_percentage');
 else allowed:=allowed||jsonb_build_object('collaborator_percentage',c->'driver_percentage','input_vat_percentage',c->'input_vat_percentage',
  'minimum_margin_percentage',c->'minimum_margin_percentage','input_vat_deductible',true);end if;
 if not public.rls_has_active_context('superadmin') then
  insert into elara_private.driver_initial_economic_tickets values(driver,actor,txid_current(),allowed);
 end if;
 if kind='internal_driver' then
  insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,driver_percentage,output_vat_percentage,created_by,reason,selection_version)
  values(driver,(c->>'rule_id')::uuid,today,(c->>'driver_percentage')::numeric,(c->>'output_vat_percentage')::numeric,actor,'Initial general agreement at profile creation',2) returning id into agreement;
 else
  insert into elara_private.external_settlement_agreements(driver_id,rule_id,effective_from,collaborator_percentage,output_vat_percentage,input_vat_percentage,minimum_margin_percentage,created_by,reason,selection_version)
  values(driver,(c->>'rule_id')::uuid,today,(c->>'driver_percentage')::numeric,(c->>'output_vat_percentage')::numeric,(c->>'input_vat_percentage')::numeric,
   (c->>'minimum_margin_percentage')::numeric,actor,'Initial general agreement at profile creation',2) returning id into agreement;
 end if;
 delete from elara_private.driver_initial_economic_tickets where driver_id=driver;
 result:=result||jsonb_build_object('economics',c||jsonb_build_object('agreement_id',agreement,'selection_version',2,'exception_id',exception_id,
  'exception',ex,'source','settlement_rule'));
 perform elara_private.catalog_audit('admin_driver_economic_created','insert','drivers',driver,result->>'driver_human_code',null,
  jsonb_build_object('driver_type',kind,'economics',result->'economics'),'Initial professional economic configuration',p_request_id,args,result);
 perform public.require_admin_user();
 return result;
end $$;
revoke all on function public.admin_create_driver_with_economics(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.admin_create_driver_with_economics(uuid,jsonb,jsonb) to authenticated;

-- Keep the original guards; authorize only the exact new-profile default ticket.
do $patch$
declare f text;begin
 if md5((select prosrc from pg_proc where oid='elara_private.guard_external_settlement_agreement()'::regprocedure))<>'3ce0b600ec32aa8cade50d4d626cc904' then raise exception '0087 guard dependency drift';end if;
 select pg_get_functiondef('elara_private.guard_external_settlement_agreement()'::regprocedure) into f;
 f:=replace(f,'perform public.require_superadmin_user();','perform elara_private.authorize_initial_driver_agreement(to_jsonb(new));');
 f:=replace(f,'new.created_by:=public.require_superadmin_user();','new.created_by:=elara_private.authorize_initial_driver_agreement(to_jsonb(new));');
 execute f;
end $patch$;
do $patch$
declare f text;begin
 if md5((select prosrc from pg_proc where oid='elara_private.guard_internal_settlement_agreement()'::regprocedure))<>'2e04ff111ba598a5fc39479ca5aa8e46' then raise exception '0087 guard dependency drift';end if;
 select pg_get_functiondef('elara_private.guard_internal_settlement_agreement()'::regprocedure) into f;
 f:=replace(f,'perform public.require_superadmin_user();','perform elara_private.authorize_initial_driver_agreement(to_jsonb(new));');
 f:=replace(f,'new.created_by:=public.require_superadmin_user();','new.created_by:=elara_private.authorize_initial_driver_agreement(to_jsonb(new));');
 execute f;
end $patch$;

commit;
