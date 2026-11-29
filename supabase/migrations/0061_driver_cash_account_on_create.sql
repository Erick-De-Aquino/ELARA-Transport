-- Local preparation only. No grants, backfill, Auth operations or financial entries.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $preflight$ begin
 if not exists(select 1 from pg_proc where oid='public.admin_create_driver(uuid,text,text,text,text,text,date,text,text)'::regprocedure and md5(replace(prosrc,chr(13),''))='b41e57381ce726dd84e03f92ef608287' and prosecdef and proowner='postgres'::regrole) then
  raise exception '0061 dependency drift: public.admin_create_driver(uuid,text,text,text,text,text,date,text,text)';
 end if;
 if not exists(select 1 from pg_proc where oid='public.admin_create_driver_for_existing_person(uuid,uuid,text,text,date,text)'::regprocedure and md5(replace(prosrc,chr(13),''))='300d42736c8fe3268f974e2bc834162d' and prosecdef and proowner='postgres'::regrole) then
  raise exception '0061 dependency drift: public.admin_create_driver_for_existing_person(uuid,uuid,text,text,date,text)';
 end if;
 if not exists(select 1 from pg_proc where oid='public.provision_driver_cash_account(uuid)'::regprocedure and md5(replace(prosrc,chr(13),''))='34d43e4c18870f1aba27f64f5167bc70' and prosecdef and proowner='postgres'::regrole) then
  raise exception '0061 dependency drift: public.provision_driver_cash_account(uuid)';
 end if;
 if to_regclass('public.cash_accounts_one_active_driver_account_idx') is null or not exists(select 1 from pg_index where indexrelid='public.cash_accounts_one_active_driver_account_idx'::regclass and indisunique and indisvalid) then
  raise exception '0061 requires existing active driver account uniqueness';
 end if;
 if not exists(select 1 from pg_class where oid='public.cash_accounts'::regclass and relrowsecurity) or not exists(select 1 from pg_class where oid='public.drivers'::regclass and relrowsecurity) then
  raise exception '0061 requires existing RLS';
 end if;
end $preflight$;

create or replace function public.admin_create_driver(
 p_request_id uuid,p_first_name text,p_last_name text,p_driver_type text,p_phone text default null,p_email text default null,
 p_license_expiration date default null,p_observations text default null,p_administrative_status text default 'active')
returns table(person_id uuid,driver_id uuid,driver_human_code text,administrative_status text,availability_preference text)
language plpgsql volatile security definer set search_path=public,extensions as $$
declare v_actor uuid; v_args jsonb; v_result jsonb; v_person uuid; v_driver public.drivers%rowtype;
begin
 v_actor:=public.require_admin_user();
 v_args:=jsonb_build_object('first',nullif(trim(p_first_name),''),'last',nullif(trim(p_last_name),''),
  'phone',nullif(trim(p_phone),''),'email',nullif(lower(trim(p_email)),''),'type',lower(trim(p_driver_type)),
  'license',p_license_expiration,'observations',nullif(trim(p_observations),''),'status',lower(trim(p_administrative_status)));
 v_result:=elara_private.catalog_request('admin_driver_created',p_request_id,v_args);
 if v_result is null then
  if v_args->>'type' is null or v_args->>'type' not in ('internal_driver','external_collaborator')
   or v_args->>'status' is distinct from 'active' then raise exception 'Invalid initial driver type/status.' using errcode='23514'; end if;
  if p_license_expiration<current_date then raise exception 'License has expired.' using errcode='23514'; end if;
  v_person:=elara_private.catalog_person(v_args->>'first',v_args->>'last',v_args->>'phone',v_args->>'email',v_args->>'observations');
  insert into public.drivers(person_id,driver_type,administrative_status,availability_preference,license_expiration,observations,created_by,updated_by,status_changed_by)
  values(v_person,v_args->>'type','active','unavailable',p_license_expiration,v_args->>'observations',v_actor,v_actor,v_actor) returning * into v_driver;
  -- 0061: only the NEW REAL profile branch provisions; receipt replay never does.
  if elara_private.operation_scope_enabled() then
   if not exists(select 1 from elara_private.operation_origin where table_name='drivers' and row_id=v_driver.id and origin='real') then
    raise exception 'REAL driver classification required for automatic cash account.' using errcode='23514';
   end if;
   perform public.provision_driver_cash_account(v_driver.id);
   if not exists(select 1 from elara_scoped.cash_accounts c where c.driver_id=v_driver.id and c.account_type='driver' and c.status='active' and c.currency_code='EUR' and c.opening_balance=0) then
    raise exception 'Automatic driver cash account requires active EUR zero opening.' using errcode='23514';
   end if;
  end if;
  v_result:=jsonb_build_object('person_id',v_person,'driver_id',v_driver.id,'driver_human_code',v_driver.human_code,
   'administrative_status',v_driver.administrative_status,'availability_preference',v_driver.availability_preference);
  perform elara_private.catalog_audit('admin_driver_created','insert','drivers',v_driver.id,v_driver.human_code,null,
   jsonb_build_object('person_id',v_person,'driver_type',v_driver.driver_type,'administrative_status',v_driver.administrative_status),null,p_request_id,v_args,v_result);
 end if;
 return query select (v_result->>'person_id')::uuid,(v_result->>'driver_id')::uuid,v_result->>'driver_human_code',v_result->>'administrative_status',v_result->>'availability_preference';
end $$;

create or replace function public.admin_create_driver_for_existing_person(
 p_request_id uuid,p_person_id uuid,p_reason text,
 p_driver_type text default 'internal_driver',p_license_expiration date default null,
 p_observations text default null)
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog as $$
declare a uuid; u public.app_users%rowtype; p public.persons%rowtype; d public.drivers%rowtype;
 args jsonb; receipt jsonb; result jsonb; reason text:=nullif(btrim(p_reason),'');
 kind text:=lower(btrim(p_driver_type)); notes text:=nullif(btrim(p_observations),'');
begin
 -- Same control-plane order as 0057/0051; a real Auth session is mandatory.
 a:=elara_private.user_admin_lock();
 if not elara_private.operation_scope_enabled() then
  raise exception 'REAL operation must be active.' using errcode='23514'; end if;
 if p_person_id is null or reason is null or length(reason)>1000
  or kind is null or kind not in('internal_driver','external_collaborator')
  or length(notes)>4000 or p_license_expiration<current_date then
  raise exception 'Valid person, reason, driver type and license required.' using errcode='22023'; end if;
 args:=jsonb_build_object('person_id',p_person_id,'reason',reason,'driver_type',kind,
  'license_expiration',p_license_expiration,'observations',notes);
 receipt:=elara_private.catalog_request('admin_driver_existing_person_created',p_request_id,args);
 -- Lock identity dependencies even on replay; never revive a revoked identity.
 select * into u from public.app_users where person_id=p_person_id for update;
 if not found or u.status<>'active' then
  raise exception 'Active existing application identity required.' using errcode='23514'; end if;
 perform 1 from auth.users au where au.id=u.auth_user_id
  and to_jsonb(au)->>'deleted_at' is null
  and not coalesce((to_jsonb(au)->>'is_anonymous')::boolean,false)
  and coalesce((to_jsonb(au)->>'banned_until')::timestamptz,'-infinity'::timestamptz)<=now() for share;
 if not found then raise exception 'Unavailable Auth identity.' using errcode='23514'; end if;
 select * into p from public.persons where id=p_person_id for share;
 if not found or p.status<>'active' or not exists(select 1 from elara_private.operation_origin
  where table_name='persons' and row_id=p_person_id and origin='real') then
  raise exception 'Active REAL person required.' using errcode='23514'; end if;
 if not public.user_has_active_role(u.id,u.default_context)
  or exists(select 1 from public.user_roles where user_id=u.id and role_key='conductor'
   and (status<>'active' or starts_at>now() or (ends_at is not null and ends_at<=now())))
  or exists(select 1 from public.user_driver_links where user_id=u.id
   and (status<>'active' or started_at>now() or ended_at is not null)) then
  raise exception 'Revoked or inconsistent driver access requires separate review.' using errcode='23514'; end if;
 select * into d from public.drivers where person_id=p_person_id for update;
 if receipt is not null then
  if not found or d.id is distinct from (receipt->>'driver_id')::uuid
   or d.administrative_status<>'active' or d.inactive_at is not null
   or not elara_private.operation_row_visible('drivers',d.id) then
   raise exception 'Previously created driver is no longer eligible.' using errcode='23514'; end if;
  return receipt;
 end if;
 if found or exists(select 1 from public.user_driver_links where user_id=u.id) then
  raise exception 'Existing driver/profile requires review; no adoption or replacement.' using errcode='23505'; end if;
 insert into public.drivers(person_id,driver_type,administrative_status,availability_preference,
  license_expiration,observations,created_by,updated_by,status_changed_by)
 values(p.id,kind,'active','unavailable',p_license_expiration,notes,a,a,a) returning * into d;
 if not exists(select 1 from elara_private.operation_origin where table_name='drivers' and row_id=d.id and origin='real') then
  raise exception 'REAL driver classification failed.' using errcode='23514'; end if;
 -- 0061: only the NEW REAL profile branch provisions; receipt replay never does.
 if elara_private.operation_scope_enabled() then
  if not exists(select 1 from elara_private.operation_origin where table_name='drivers' and row_id=d.id and origin='real') then
   raise exception 'REAL driver classification required for automatic cash account.' using errcode='23514';
  end if;
  perform public.provision_driver_cash_account(d.id);
  if not exists(select 1 from elara_scoped.cash_accounts c where c.driver_id=d.id and c.account_type='driver' and c.status='active' and c.currency_code='EUR' and c.opening_balance=0) then
   raise exception 'Automatic driver cash account requires active EUR zero opening.' using errcode='23514';
  end if;
 end if;
 result:=jsonb_build_object('person_id',p.id,'driver_id',d.id,'driver_human_code',d.human_code,
  'administrative_status',d.administrative_status,'availability_preference',d.availability_preference);
 perform elara_private.catalog_audit('admin_driver_existing_person_created','insert','drivers',d.id,d.human_code,
  null,jsonb_build_object('person_id',p.id,'driver_type',kind,'administrative_status',d.administrative_status),
  reason,p_request_id,args,result);
 perform elara_private.user_admin_actor();
 return result;
end $$;

-- CREATE OR REPLACE retains signatures, results, owner and ACLs.
commit;
