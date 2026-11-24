-- LOCAL ONLY. Additive, dormant transition. No deletion, financial backfill or Auth calls.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create schema elara_scoped;
revoke all on schema elara_scoped from public,anon;
grant usage on schema elara_scoped to authenticated;
create table elara_private.operation_scope_state(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 activated_at timestamptz,
 evidence text
);
insert into elara_private.operation_scope_state(singleton) values(true);
create table elara_private.operation_origin(
 table_name text not null,
 row_id uuid not null,
 origin text not null default 'pending' check(origin in('pending','qa','real')),
 reviewed_digest text,
 reviewed_by uuid references public.app_users(id),
 reason text,
 primary key(table_name,row_id)
);
create table elara_private.operation_openings(
 request_id uuid primary key,
 arguments jsonb not null,
 account_id uuid not null references public.cash_accounts(id),
 actor uuid not null references public.app_users(id),
 evidence text not null
);
alter table elara_private.operation_scope_state enable row level security;
alter table elara_private.operation_origin enable row level security;
alter table elara_private.operation_openings enable row level security;
revoke all on elara_private.operation_scope_state,elara_private.operation_origin,elara_private.operation_openings from public,anon,authenticated,service_role;

create function elara_private.operation_scope_enabled() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select enabled from elara_private.operation_scope_state where singleton
$$;
create function elara_private.operation_row_visible(p_table text,p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select not elara_private.operation_scope_enabled() or exists(
 select 1 from elara_private.operation_origin where table_name=p_table and row_id=p_id and origin='real')
$$;
grant execute on function elara_private.operation_row_visible(text,uuid) to authenticated;

create function elara_private.operation_owner() returns uuid
language plpgsql stable security definer set search_path=pg_catalog as $$
declare a uuid; begin
 a:=public.require_superadmin_user();
 if not exists(select 1 from public.app_users where id=a and auth_user_id in(
 'f76fbd6c-f77d-49a5-8a4e-b2f02671a690'::uuid,'08fe9ff9-4f09-4d35-820f-5568f8414b99'::uuid)) then
 raise exception 'Protected owner approval required.' using errcode='42501'; end if;
 return a;
end $$;

-- A single global transition lock coordinates every operational write/review/activation.
create function elara_private.operation_write_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare j jsonb; r record; parent_id uuid; a uuid; v_enabled boolean; begin
 perform pg_advisory_xact_lock_shared(580058,1);
 -- Re-read after waiting. FOR SHARE rejects stale repeatable-read snapshots.
 select enabled into v_enabled from elara_private.operation_scope_state where singleton for share;
 j:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 if v_enabled then
  if tg_op='DELETE' then raise exception 'Operational records retain history.' using errcode='23514'; end if;
  if tg_op='UPDATE' and not exists(select 1 from elara_private.operation_origin where table_name=tg_table_name and row_id=(j->>'id')::uuid and origin='real') then
   raise exception 'QA or unreviewed record is immutable in real operation.' using errcode='23514';
  end if;
  if tg_op='UPDATE' and new.id<>old.id then raise exception 'Identity cannot change.' using errcode='23514'; end if;
  a:=public.rls_current_app_user_id();
  if a is null then raise exception 'Current authorized session required.' using errcode='42501'; end if;
  -- All domain FKs to classified entities must point to real rows. Actor/role/catalog FKs remain intact.
  for r in select pa.attname field,c.relname parent from pg_constraint k
   join pg_class c on c.oid=k.confrelid join pg_namespace n on n.oid=c.relnamespace
   join pg_attribute pa on pa.attrelid=k.conrelid and pa.attnum=k.conkey[1]
   where k.contype='f' and k.conrelid=tg_relid and n.nspname='public'
    and cardinality(k.conkey)=1 and exists(select 1 from elara_private.operation_origin o where o.table_name=c.relname)
  loop
   parent_id:=nullif(j->>r.field,'')::uuid;
   if parent_id is not null and not exists(select 1 from elara_private.operation_origin where table_name=r.parent and row_id=parent_id and origin='real') then
    raise exception 'Cross-origin or unreviewed dependency: %.',r.parent using errcode='23514';
   end if;
  end loop;
  -- Polymorphic source references do not escape the same-origin check.
  if j->>'source_id' is not null and exists(select 1 from elara_private.operation_origin where row_id=(j->>'source_id')::uuid and origin<>'real') then
   raise exception 'Source is not real.' using errcode='23514'; end if;
  insert into elara_private.operation_origin(table_name,row_id,origin)
   values(tg_table_name,(j->>'id')::uuid,'real') on conflict do nothing;
 else
  if tg_op<>'DELETE' then
   insert into elara_private.operation_origin(table_name,row_id) values(tg_table_name,(j->>'id')::uuid)
    on conflict(table_name,row_id) do update set origin='pending',reviewed_digest=null,reviewed_by=null,reason=null;
  end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;

create function public.admin_review_operation_origin(p_table text,p_id uuid,p_origin text,p_digest text,p_reason text) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; actual text; begin
 perform pg_advisory_xact_lock(580058,1);
 a:=elara_private.operation_owner();
 if elara_private.operation_scope_enabled() then raise exception 'Transition is sealed.' using errcode='23514'; end if;
 if p_origin not in('qa','real') or nullif(btrim(p_reason),'') is null or length(p_reason)>1000 then raise exception 'Explicit reviewed origin and reason required.' using errcode='22023'; end if;
 if not exists(select 1 from elara_private.operation_origin where table_name=p_table and row_id=p_id) then raise exception 'Unknown classified row.' using errcode='23503'; end if;
 perform set_config('TimeZone','UTC',true);
 execute format('select md5(to_jsonb(t)::text) from public.%I t where id=$1 for update nowait',p_table) into actual using p_id;
 if actual is null or actual is distinct from p_digest then raise exception 'Reviewed snapshot changed.' using errcode='40001'; end if;
 update elara_private.operation_origin set origin=p_origin,reviewed_digest=actual,reviewed_by=a,reason=p_reason where table_name=p_table and row_id=p_id;
 perform public.write_audit_log('administration','update',p_table,p_id,null,null,jsonb_build_object('origin',p_origin),p_reason,'{"contract":"0058","operation":"classification"}'::jsonb,a,null);
end $$;

create function public.get_operation_scope_context() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if public.rls_current_app_user_id() is null then raise exception 'Session required.' using errcode='42501'; end if;
 return jsonb_build_object('contract','0058','enabled',elara_private.operation_scope_enabled(),'cutoff','2026-11-30T23:00:00Z','time_zone','Europe/Madrid');
end $$;

-- An explicit new cash account opening, not a compensating entry or a new financial ledger.
-- Administrative staging only; all amounts and evidence must be owner-confirmed.
create function public.admin_prepare_operation_opening(p_request uuid,p_old_central uuid,p_old_digest text,p_name text,p_currency text,p_amount numeric,p_effective_at timestamptz,p_evidence text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; args jsonb; receipt elara_private.operation_openings%rowtype; old_account public.cash_accounts%rowtype; v_account_id uuid; begin
 perform set_config('TimeZone','UTC',true);
 perform pg_advisory_xact_lock(580058,1);
 a:=elara_private.operation_owner();
 args:=jsonb_build_array(p_old_central,p_old_digest,p_name,p_currency,p_amount,p_effective_at,p_evidence);
 select * into receipt from elara_private.operation_openings where request_id=p_request;
 if found then
  if receipt.arguments<>args or receipt.actor<>a then raise exception 'Different request replay.' using errcode='23505'; end if;
  return receipt.account_id;
 end if;
 if elara_private.operation_scope_enabled() then raise exception 'Opening preparation is sealed.' using errcode='23514'; end if;
 if p_request is null or p_currency !~ '^[A-Z]{3}$' or p_currency is null or p_amount is null or p_amount<0 or p_amount<>round(p_amount,2)
  or p_effective_at is null or p_effective_at>now() or nullif(btrim(p_name),'') is null or nullif(btrim(p_evidence),'') is null then
  raise exception 'Confirmed opening amount, date, currency and evidence required.' using errcode='22023'; end if;
 lock table public.cash_accounts in share row exclusive mode nowait;
 if p_old_central is not null then
  select * into old_account from public.cash_accounts where public.cash_accounts.id=p_old_central for update;
  if not found or old_account.account_type<>'central' or old_account.status<>'active' or old_account.currency_code<>p_currency
   or not exists(select 1 from elara_private.operation_origin where table_name='cash_accounts' and row_id=p_old_central and origin='qa')
   or md5(to_jsonb(old_account)::text) is distinct from p_old_digest then raise exception 'Reviewed QA central required.' using errcode='40001'; end if;
  update public.cash_accounts set status='suspended',updated_by=a where public.cash_accounts.id=p_old_central;
  -- The status update invalidates the old review: require review again before sealing.
 end if;
 insert into public.cash_accounts(name,account_type,currency_code,opening_balance,opened_at,created_by,updated_by,notes)
 values(p_name,'central',p_currency,p_amount,p_effective_at,a,a,'Owner-confirmed real opening; 0058') returning public.cash_accounts.id into v_account_id;
 insert into elara_private.operation_openings values(p_request,args,v_account_id,a,p_evidence);
 -- This new row has an explicit authoritative origin; no economic history is reclassified.
 update elara_private.operation_origin set origin='real',reviewed_digest=md5((select to_jsonb(c)::text from public.cash_accounts c where c.id=v_account_id)),reviewed_by=a,reason=p_evidence
 where table_name='cash_accounts' and row_id=v_account_id;
 return v_account_id;
end $$;

-- Deliberately private and not granted to application roles: deployment approval is separate.
create function elara_private.activate_operation_scope(p_evidence text) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare r record; k record; digest text; bad boolean; begin
 perform pg_advisory_xact_lock(580058,1);
 if elara_private.operation_scope_enabled() then raise exception 'Already sealed.' using errcode='23514'; end if;
 lock table public.app_users,public.user_roles,public.user_driver_links in share row exclusive mode nowait;
 if nullif(btrim(p_evidence),'') is null then raise exception 'Backup, restore and owner acceptance evidence required.'; end if;
 for r in select distinct table_name from elara_private.operation_origin order by table_name loop
  execute format('lock table public.%I in share row exclusive mode nowait',r.table_name);
 end loop;
 if exists(select 1 from elara_private.operation_origin where origin='pending' or reviewed_digest is null) then raise exception 'Unreviewed records remain.' using errcode='23514'; end if;
 perform set_config('TimeZone','UTC',true);
 for r in select * from elara_private.operation_origin loop
  execute format('select md5(to_jsonb(t)::text) from public.%I t where id=$1',r.table_name) into digest using r.row_id;
  if digest is distinct from r.reviewed_digest then raise exception 'Classification snapshot drift.' using errcode='40001'; end if;
 end loop;
 -- Reject classified real rows whose existing domain dependencies are not real.
 for k in select child.relname child,parent.relname parent,att.attname field
  from pg_constraint c join pg_class child on child.oid=c.conrelid join pg_class parent on parent.oid=c.confrelid
  join pg_namespace n on n.oid=child.relnamespace join pg_attribute att on att.attrelid=child.oid and att.attnum=c.conkey[1]
  where c.contype='f' and n.nspname='public' and cardinality(c.conkey)=1
   and exists(select 1 from elara_private.operation_origin where table_name=child.relname)
   and exists(select 1 from elara_private.operation_origin where table_name=parent.relname)
 loop
  execute format('select exists(select 1 from public.%I t join elara_private.operation_origin o on o.table_name=$1 and o.row_id=t.id where t.%I is not null and (o.origin=''real'' or $2=any(array[''services'',''service_financials'',''service_payments'',''receivables'',''cash_accounts'',''cash_movements'',''cash_remittances'',''cash_counts'',''expenses'',''settlements'',''incidents''])) and not exists(select 1 from elara_private.operation_origin p where p.table_name=$2 and p.row_id=t.%I and p.origin=o.origin))',k.child,k.field,k.field) into bad using k.child,k.parent;
  if bad then raise exception 'Real graph has QA or pending dependency.' using errcode='23514'; end if;
 end loop;
 if exists(select 1 from public.app_users u where u.status='active' and u.auth_user_id not in(
 'f76fbd6c-f77d-49a5-8a4e-b2f02671a690'::uuid,'08fe9ff9-4f09-4d35-820f-5568f8414b99'::uuid)) then
 raise exception 'QA application access must be withdrawn first.' using errcode='23514'; end if;
 if exists(select 1 from public.app_users u where u.auth_user_id in(
 'f76fbd6c-f77d-49a5-8a4e-b2f02671a690'::uuid,'08fe9ff9-4f09-4d35-820f-5568f8414b99'::uuid) and
  (u.status<>'active' or not exists(select 1 from elara_private.operation_origin o where o.table_name='persons' and o.row_id=u.person_id and o.origin='real'))) then
 raise exception 'Protected identity must remain active and real.' using errcode='23514'; end if;
 if (select count(*) from public.app_users where auth_user_id in('f76fbd6c-f77d-49a5-8a4e-b2f02671a690'::uuid,'08fe9ff9-4f09-4d35-820f-5568f8414b99'::uuid))<>2 then raise exception 'Both protected identities required.' using errcode='23514'; end if;
 if exists(select 1 from (values('f76fbd6c-f77d-49a5-8a4e-b2f02671a690'::uuid,'superadmin'),('f76fbd6c-f77d-49a5-8a4e-b2f02671a690'::uuid,'administrativo'),('08fe9ff9-4f09-4d35-820f-5568f8414b99'::uuid,'superadmin')) expected(auth_id,role_key)
  where not exists(select 1 from public.app_users u join public.user_roles ur on ur.user_id=u.id join public.roles role_catalog on role_catalog.key=ur.role_key and role_catalog.is_active
   where u.auth_user_id=expected.auth_id and ur.role_key=expected.role_key and ur.status='active' and ur.starts_at<=now() and (ur.ends_at is null or ur.ends_at>now()))) then
 raise exception 'Protected roles must remain current.' using errcode='23514'; end if;
 if not exists(select 1 from public.cash_accounts c join elara_private.operation_openings o on o.account_id=c.id where c.status='active' and c.account_type='central') then raise exception 'Owner-confirmed real opening required.' using errcode='23514'; end if;
 update elara_private.operation_scope_state set enabled=true,activated_at=clock_timestamp(),evidence=p_evidence where singleton;
end $$;

create function public.get_operation_period(p_year integer,p_basis text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform public.require_admin_user();
 if p_year not between 2026 and 2100 or p_basis not in('scheduled_service','performed_service','cash_receipt','expense','cash_payment') then raise exception 'Unsupported reporting period or basis; fiscal recognition is not configured.' using errcode='22023'; end if;
 return jsonb_build_object('year',p_year,'basis',p_basis,'time_zone','Europe/Madrid','from',make_date(p_year,1,1)::timestamp at time zone 'Europe/Madrid','until',make_date(p_year+1,1,1)::timestamp at time zone 'Europe/Madrid','resets_balances',false,'fiscal_report',false);
end $$;

revoke all on function elara_private.operation_scope_enabled(),elara_private.operation_row_visible(text,uuid),elara_private.operation_owner(),elara_private.operation_write_guard(),elara_private.activate_operation_scope(text) from public,anon,authenticated,service_role;
grant execute on function elara_private.operation_row_visible(text,uuid) to authenticated;
revoke all on function public.admin_review_operation_origin(text,uuid,text,text,text),public.admin_prepare_operation_opening(uuid,uuid,text,text,text,numeric,timestamptz,text),public.get_operation_scope_context(),public.get_operation_period(integer,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_review_operation_origin(text,uuid,text,text,text),public.admin_prepare_operation_opening(uuid,uuid,text,text,text,numeric,timestamptz,text),public.get_operation_scope_context(),public.get_operation_period(integer,text) to authenticated;
-- Generated read overlays, policies and scope triggers follow. COMMIT only at end.
