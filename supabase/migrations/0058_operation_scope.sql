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

insert into elara_private.operation_origin(table_name,row_id) select 'cash_accounts',id from public.cash_accounts;
create view elara_scoped.cash_accounts with(security_invoker=true) as select * from public.cash_accounts where elara_private.operation_row_visible('cash_accounts',id);
grant select on elara_scoped.cash_accounts to authenticated;
create policy operation_scope_real_only on public.cash_accounts as restrictive for select to authenticated using(elara_private.operation_row_visible('cash_accounts',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.cash_accounts for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'cash_count_items',id from public.cash_count_items;
create view elara_scoped.cash_count_items with(security_invoker=true) as select * from public.cash_count_items where elara_private.operation_row_visible('cash_count_items',id);
grant select on elara_scoped.cash_count_items to authenticated;
create policy operation_scope_real_only on public.cash_count_items as restrictive for select to authenticated using(elara_private.operation_row_visible('cash_count_items',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.cash_count_items for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'cash_counts',id from public.cash_counts;
create view elara_scoped.cash_counts with(security_invoker=true) as select * from public.cash_counts where elara_private.operation_row_visible('cash_counts',id);
grant select on elara_scoped.cash_counts to authenticated;
create policy operation_scope_real_only on public.cash_counts as restrictive for select to authenticated using(elara_private.operation_row_visible('cash_counts',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.cash_counts for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'cash_discrepancies',id from public.cash_discrepancies;
create view elara_scoped.cash_discrepancies with(security_invoker=true) as select * from public.cash_discrepancies where elara_private.operation_row_visible('cash_discrepancies',id);
grant select on elara_scoped.cash_discrepancies to authenticated;
create policy operation_scope_real_only on public.cash_discrepancies as restrictive for select to authenticated using(elara_private.operation_row_visible('cash_discrepancies',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.cash_discrepancies for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'cash_movements',id from public.cash_movements;
create view elara_scoped.cash_movements with(security_invoker=true) as select * from public.cash_movements where elara_private.operation_row_visible('cash_movements',id);
grant select on elara_scoped.cash_movements to authenticated;
create policy operation_scope_real_only on public.cash_movements as restrictive for select to authenticated using(elara_private.operation_row_visible('cash_movements',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.cash_movements for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'cash_remittance_items',id from public.cash_remittance_items;
create view elara_scoped.cash_remittance_items with(security_invoker=true) as select * from public.cash_remittance_items where elara_private.operation_row_visible('cash_remittance_items',id);
grant select on elara_scoped.cash_remittance_items to authenticated;
create policy operation_scope_real_only on public.cash_remittance_items as restrictive for select to authenticated using(elara_private.operation_row_visible('cash_remittance_items',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.cash_remittance_items for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'cash_remittances',id from public.cash_remittances;
create view elara_scoped.cash_remittances with(security_invoker=true) as select * from public.cash_remittances where elara_private.operation_row_visible('cash_remittances',id);
grant select on elara_scoped.cash_remittances to authenticated;
create policy operation_scope_real_only on public.cash_remittances as restrictive for select to authenticated using(elara_private.operation_row_visible('cash_remittances',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.cash_remittances for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'companies',id from public.companies;
create view elara_scoped.companies with(security_invoker=true) as select * from public.companies where elara_private.operation_row_visible('companies',id);
grant select on elara_scoped.companies to authenticated;
create policy operation_scope_real_only on public.companies as restrictive for select to authenticated using(elara_private.operation_row_visible('companies',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.companies for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'company_contacts',id from public.company_contacts;
create view elara_scoped.company_contacts with(security_invoker=true) as select * from public.company_contacts where elara_private.operation_row_visible('company_contacts',id);
grant select on elara_scoped.company_contacts to authenticated;
create policy operation_scope_real_only on public.company_contacts as restrictive for select to authenticated using(elara_private.operation_row_visible('company_contacts',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.company_contacts for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'customers',id from public.customers;
create view elara_scoped.customers with(security_invoker=true) as select * from public.customers where elara_private.operation_row_visible('customers',id);
grant select on elara_scoped.customers to authenticated;
create policy operation_scope_real_only on public.customers as restrictive for select to authenticated using(elara_private.operation_row_visible('customers',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.customers for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'driver_cash_source_allocations',id from public.driver_cash_source_allocations;
create view elara_scoped.driver_cash_source_allocations with(security_invoker=true) as select * from public.driver_cash_source_allocations where elara_private.operation_row_visible('driver_cash_source_allocations',id);
grant select on elara_scoped.driver_cash_source_allocations to authenticated;
create policy operation_scope_real_only on public.driver_cash_source_allocations as restrictive for select to authenticated using(elara_private.operation_row_visible('driver_cash_source_allocations',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.driver_cash_source_allocations for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'driver_settlement_overrides',id from public.driver_settlement_overrides;
create view elara_scoped.driver_settlement_overrides with(security_invoker=true) as select * from public.driver_settlement_overrides where elara_private.operation_row_visible('driver_settlement_overrides',id);
grant select on elara_scoped.driver_settlement_overrides to authenticated;
create policy operation_scope_real_only on public.driver_settlement_overrides as restrictive for select to authenticated using(elara_private.operation_row_visible('driver_settlement_overrides',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.driver_settlement_overrides for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'driver_vehicle_assignments',id from public.driver_vehicle_assignments;
create view elara_scoped.driver_vehicle_assignments with(security_invoker=true) as select * from public.driver_vehicle_assignments where elara_private.operation_row_visible('driver_vehicle_assignments',id);
grant select on elara_scoped.driver_vehicle_assignments to authenticated;
create policy operation_scope_real_only on public.driver_vehicle_assignments as restrictive for select to authenticated using(elara_private.operation_row_visible('driver_vehicle_assignments',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.driver_vehicle_assignments for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'drivers',id from public.drivers;
create view elara_scoped.drivers with(security_invoker=true) as select * from public.drivers where elara_private.operation_row_visible('drivers',id);
grant select on elara_scoped.drivers to authenticated;
create policy operation_scope_real_only on public.drivers as restrictive for select to authenticated using(elara_private.operation_row_visible('drivers',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.drivers for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'expense_allocations',id from public.expense_allocations;
create view elara_scoped.expense_allocations with(security_invoker=true) as select * from public.expense_allocations where elara_private.operation_row_visible('expense_allocations',id);
grant select on elara_scoped.expense_allocations to authenticated;
create policy operation_scope_real_only on public.expense_allocations as restrictive for select to authenticated using(elara_private.operation_row_visible('expense_allocations',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.expense_allocations for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'expense_documents',id from public.expense_documents;
create view elara_scoped.expense_documents with(security_invoker=true) as select * from public.expense_documents where elara_private.operation_row_visible('expense_documents',id);
grant select on elara_scoped.expense_documents to authenticated;
create policy operation_scope_real_only on public.expense_documents as restrictive for select to authenticated using(elara_private.operation_row_visible('expense_documents',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.expense_documents for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'expense_payments',id from public.expense_payments;
create view elara_scoped.expense_payments with(security_invoker=true) as select * from public.expense_payments where elara_private.operation_row_visible('expense_payments',id);
grant select on elara_scoped.expense_payments to authenticated;
create policy operation_scope_real_only on public.expense_payments as restrictive for select to authenticated using(elara_private.operation_row_visible('expense_payments',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.expense_payments for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'expense_reimbursements',id from public.expense_reimbursements;
create view elara_scoped.expense_reimbursements with(security_invoker=true) as select * from public.expense_reimbursements where elara_private.operation_row_visible('expense_reimbursements',id);
grant select on elara_scoped.expense_reimbursements to authenticated;
create policy operation_scope_real_only on public.expense_reimbursements as restrictive for select to authenticated using(elara_private.operation_row_visible('expense_reimbursements',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.expense_reimbursements for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'expense_status_history',id from public.expense_status_history;
create view elara_scoped.expense_status_history with(security_invoker=true) as select * from public.expense_status_history where elara_private.operation_row_visible('expense_status_history',id);
grant select on elara_scoped.expense_status_history to authenticated;
create policy operation_scope_real_only on public.expense_status_history as restrictive for select to authenticated using(elara_private.operation_row_visible('expense_status_history',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.expense_status_history for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'expenses',id from public.expenses;
create view elara_scoped.expenses with(security_invoker=true) as select * from public.expenses where elara_private.operation_row_visible('expenses',id);
grant select on elara_scoped.expenses to authenticated;
create policy operation_scope_real_only on public.expenses as restrictive for select to authenticated using(elara_private.operation_row_visible('expenses',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.expenses for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'incident_comments',id from public.incident_comments;
create view elara_scoped.incident_comments with(security_invoker=true) as select * from public.incident_comments where elara_private.operation_row_visible('incident_comments',id);
grant select on elara_scoped.incident_comments to authenticated;
create policy operation_scope_real_only on public.incident_comments as restrictive for select to authenticated using(elara_private.operation_row_visible('incident_comments',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.incident_comments for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'incident_events',id from public.incident_events;
create view elara_scoped.incident_events with(security_invoker=true) as select * from public.incident_events where elara_private.operation_row_visible('incident_events',id);
grant select on elara_scoped.incident_events to authenticated;
create policy operation_scope_real_only on public.incident_events as restrictive for select to authenticated using(elara_private.operation_row_visible('incident_events',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.incident_events for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'incidents',id from public.incidents;
create view elara_scoped.incidents with(security_invoker=true) as select * from public.incidents where elara_private.operation_row_visible('incidents',id);
grant select on elara_scoped.incidents to authenticated;
create policy operation_scope_real_only on public.incidents as restrictive for select to authenticated using(elara_private.operation_row_visible('incidents',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.incidents for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'persons',id from public.persons;
create view elara_scoped.persons with(security_invoker=true) as select * from public.persons where elara_private.operation_row_visible('persons',id);
grant select on elara_scoped.persons to authenticated;
create policy operation_scope_real_only on public.persons as restrictive for select to authenticated using(elara_private.operation_row_visible('persons',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.persons for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'receivable_allocations',id from public.receivable_allocations;
create view elara_scoped.receivable_allocations with(security_invoker=true) as select * from public.receivable_allocations where elara_private.operation_row_visible('receivable_allocations',id);
grant select on elara_scoped.receivable_allocations to authenticated;
create policy operation_scope_real_only on public.receivable_allocations as restrictive for select to authenticated using(elara_private.operation_row_visible('receivable_allocations',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.receivable_allocations for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'receivable_collection_attempts',id from public.receivable_collection_attempts;
create view elara_scoped.receivable_collection_attempts with(security_invoker=true) as select * from public.receivable_collection_attempts where elara_private.operation_row_visible('receivable_collection_attempts',id);
grant select on elara_scoped.receivable_collection_attempts to authenticated;
create policy operation_scope_real_only on public.receivable_collection_attempts as restrictive for select to authenticated using(elara_private.operation_row_visible('receivable_collection_attempts',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.receivable_collection_attempts for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'receivable_notes',id from public.receivable_notes;
create view elara_scoped.receivable_notes with(security_invoker=true) as select * from public.receivable_notes where elara_private.operation_row_visible('receivable_notes',id);
grant select on elara_scoped.receivable_notes to authenticated;
create policy operation_scope_real_only on public.receivable_notes as restrictive for select to authenticated using(elara_private.operation_row_visible('receivable_notes',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.receivable_notes for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'receivable_status_history',id from public.receivable_status_history;
create view elara_scoped.receivable_status_history with(security_invoker=true) as select * from public.receivable_status_history where elara_private.operation_row_visible('receivable_status_history',id);
grant select on elara_scoped.receivable_status_history to authenticated;
create policy operation_scope_real_only on public.receivable_status_history as restrictive for select to authenticated using(elara_private.operation_row_visible('receivable_status_history',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.receivable_status_history for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'receivables',id from public.receivables;
create view elara_scoped.receivables with(security_invoker=true) as select * from public.receivables where elara_private.operation_row_visible('receivables',id);
grant select on elara_scoped.receivables to authenticated;
create policy operation_scope_real_only on public.receivables as restrictive for select to authenticated using(elara_private.operation_row_visible('receivables',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.receivables for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_assignments',id from public.service_assignments;
create view elara_scoped.service_assignments with(security_invoker=true) as select * from public.service_assignments where elara_private.operation_row_visible('service_assignments',id);
grant select on elara_scoped.service_assignments to authenticated;
create policy operation_scope_real_only on public.service_assignments as restrictive for select to authenticated using(elara_private.operation_row_visible('service_assignments',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_assignments for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_cancellations',id from public.service_cancellations;
create view elara_scoped.service_cancellations with(security_invoker=true) as select * from public.service_cancellations where elara_private.operation_row_visible('service_cancellations',id);
grant select on elara_scoped.service_cancellations to authenticated;
create policy operation_scope_real_only on public.service_cancellations as restrictive for select to authenticated using(elara_private.operation_row_visible('service_cancellations',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_cancellations for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_closures',id from public.service_closures;
create view elara_scoped.service_closures with(security_invoker=true) as select * from public.service_closures where elara_private.operation_row_visible('service_closures',id);
grant select on elara_scoped.service_closures to authenticated;
create policy operation_scope_real_only on public.service_closures as restrictive for select to authenticated using(elara_private.operation_row_visible('service_closures',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_closures for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_driver_progress',id from public.service_driver_progress;
create view elara_scoped.service_driver_progress with(security_invoker=true) as select * from public.service_driver_progress where elara_private.operation_row_visible('service_driver_progress',id);
grant select on elara_scoped.service_driver_progress to authenticated;
create policy operation_scope_real_only on public.service_driver_progress as restrictive for select to authenticated using(elara_private.operation_row_visible('service_driver_progress',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_driver_progress for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_events',id from public.service_events;
create view elara_scoped.service_events with(security_invoker=true) as select * from public.service_events where elara_private.operation_row_visible('service_events',id);
grant select on elara_scoped.service_events to authenticated;
create policy operation_scope_real_only on public.service_events as restrictive for select to authenticated using(elara_private.operation_row_visible('service_events',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_events for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_financial_status_history',id from public.service_financial_status_history;
create view elara_scoped.service_financial_status_history with(security_invoker=true) as select * from public.service_financial_status_history where elara_private.operation_row_visible('service_financial_status_history',id);
grant select on elara_scoped.service_financial_status_history to authenticated;
create policy operation_scope_real_only on public.service_financial_status_history as restrictive for select to authenticated using(elara_private.operation_row_visible('service_financial_status_history',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_financial_status_history for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_financials',id from public.service_financials;
create view elara_scoped.service_financials with(security_invoker=true) as select * from public.service_financials where elara_private.operation_row_visible('service_financials',id);
grant select on elara_scoped.service_financials to authenticated;
create policy operation_scope_real_only on public.service_financials as restrictive for select to authenticated using(elara_private.operation_row_visible('service_financials',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_financials for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_locations',id from public.service_locations;
create view elara_scoped.service_locations with(security_invoker=true) as select * from public.service_locations where elara_private.operation_row_visible('service_locations',id);
grant select on elara_scoped.service_locations to authenticated;
create policy operation_scope_real_only on public.service_locations as restrictive for select to authenticated using(elara_private.operation_row_visible('service_locations',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_locations for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_passengers',id from public.service_passengers;
create view elara_scoped.service_passengers with(security_invoker=true) as select * from public.service_passengers where elara_private.operation_row_visible('service_passengers',id);
grant select on elara_scoped.service_passengers to authenticated;
create policy operation_scope_real_only on public.service_passengers as restrictive for select to authenticated using(elara_private.operation_row_visible('service_passengers',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_passengers for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_payment_allocations',id from public.service_payment_allocations;
create view elara_scoped.service_payment_allocations with(security_invoker=true) as select * from public.service_payment_allocations where elara_private.operation_row_visible('service_payment_allocations',id);
grant select on elara_scoped.service_payment_allocations to authenticated;
create policy operation_scope_real_only on public.service_payment_allocations as restrictive for select to authenticated using(elara_private.operation_row_visible('service_payment_allocations',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_payment_allocations for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_payments',id from public.service_payments;
create view elara_scoped.service_payments with(security_invoker=true) as select * from public.service_payments where elara_private.operation_row_visible('service_payments',id);
grant select on elara_scoped.service_payments to authenticated;
create policy operation_scope_real_only on public.service_payments as restrictive for select to authenticated using(elara_private.operation_row_visible('service_payments',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_payments for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_price_components',id from public.service_price_components;
create view elara_scoped.service_price_components with(security_invoker=true) as select * from public.service_price_components where elara_private.operation_row_visible('service_price_components',id);
grant select on elara_scoped.service_price_components to authenticated;
create policy operation_scope_real_only on public.service_price_components as restrictive for select to authenticated using(elara_private.operation_row_visible('service_price_components',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_price_components for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_snapshots',id from public.service_snapshots;
create view elara_scoped.service_snapshots with(security_invoker=true) as select * from public.service_snapshots where elara_private.operation_row_visible('service_snapshots',id);
grant select on elara_scoped.service_snapshots to authenticated;
create policy operation_scope_real_only on public.service_snapshots as restrictive for select to authenticated using(elara_private.operation_row_visible('service_snapshots',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_snapshots for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'service_status_history',id from public.service_status_history;
create view elara_scoped.service_status_history with(security_invoker=true) as select * from public.service_status_history where elara_private.operation_row_visible('service_status_history',id);
grant select on elara_scoped.service_status_history to authenticated;
create policy operation_scope_real_only on public.service_status_history as restrictive for select to authenticated using(elara_private.operation_row_visible('service_status_history',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.service_status_history for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'services',id from public.services;
create view elara_scoped.services with(security_invoker=true) as select * from public.services where elara_private.operation_row_visible('services',id);
grant select on elara_scoped.services to authenticated;
create policy operation_scope_real_only on public.services as restrictive for select to authenticated using(elara_private.operation_row_visible('services',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.services for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'settlement_items',id from public.settlement_items;
create view elara_scoped.settlement_items with(security_invoker=true) as select * from public.settlement_items where elara_private.operation_row_visible('settlement_items',id);
grant select on elara_scoped.settlement_items to authenticated;
create policy operation_scope_real_only on public.settlement_items as restrictive for select to authenticated using(elara_private.operation_row_visible('settlement_items',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.settlement_items for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'settlement_payments',id from public.settlement_payments;
create view elara_scoped.settlement_payments with(security_invoker=true) as select * from public.settlement_payments where elara_private.operation_row_visible('settlement_payments',id);
grant select on elara_scoped.settlement_payments to authenticated;
create policy operation_scope_real_only on public.settlement_payments as restrictive for select to authenticated using(elara_private.operation_row_visible('settlement_payments',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.settlement_payments for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'settlement_status_history',id from public.settlement_status_history;
create view elara_scoped.settlement_status_history with(security_invoker=true) as select * from public.settlement_status_history where elara_private.operation_row_visible('settlement_status_history',id);
grant select on elara_scoped.settlement_status_history to authenticated;
create policy operation_scope_real_only on public.settlement_status_history as restrictive for select to authenticated using(elara_private.operation_row_visible('settlement_status_history',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.settlement_status_history for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'settlements',id from public.settlements;
create view elara_scoped.settlements with(security_invoker=true) as select * from public.settlements where elara_private.operation_row_visible('settlements',id);
grant select on elara_scoped.settlements to authenticated;
create policy operation_scope_real_only on public.settlements as restrictive for select to authenticated using(elara_private.operation_row_visible('settlements',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.settlements for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'suppliers',id from public.suppliers;
create view elara_scoped.suppliers with(security_invoker=true) as select * from public.suppliers where elara_private.operation_row_visible('suppliers',id);
grant select on elara_scoped.suppliers to authenticated;
create policy operation_scope_real_only on public.suppliers as restrictive for select to authenticated using(elara_private.operation_row_visible('suppliers',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.suppliers for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'vehicle_documents',id from public.vehicle_documents;
create view elara_scoped.vehicle_documents with(security_invoker=true) as select * from public.vehicle_documents where elara_private.operation_row_visible('vehicle_documents',id);
grant select on elara_scoped.vehicle_documents to authenticated;
create policy operation_scope_real_only on public.vehicle_documents as restrictive for select to authenticated using(elara_private.operation_row_visible('vehicle_documents',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.vehicle_documents for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'vehicle_external_owners',id from public.vehicle_external_owners;
create view elara_scoped.vehicle_external_owners with(security_invoker=true) as select * from public.vehicle_external_owners where elara_private.operation_row_visible('vehicle_external_owners',id);
grant select on elara_scoped.vehicle_external_owners to authenticated;
create policy operation_scope_real_only on public.vehicle_external_owners as restrictive for select to authenticated using(elara_private.operation_row_visible('vehicle_external_owners',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.vehicle_external_owners for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'vehicle_maintenance_records',id from public.vehicle_maintenance_records;
create view elara_scoped.vehicle_maintenance_records with(security_invoker=true) as select * from public.vehicle_maintenance_records where elara_private.operation_row_visible('vehicle_maintenance_records',id);
grant select on elara_scoped.vehicle_maintenance_records to authenticated;
create policy operation_scope_real_only on public.vehicle_maintenance_records as restrictive for select to authenticated using(elara_private.operation_row_visible('vehicle_maintenance_records',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.vehicle_maintenance_records for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'vehicle_odometer_readings',id from public.vehicle_odometer_readings;
create view elara_scoped.vehicle_odometer_readings with(security_invoker=true) as select * from public.vehicle_odometer_readings where elara_private.operation_row_visible('vehicle_odometer_readings',id);
grant select on elara_scoped.vehicle_odometer_readings to authenticated;
create policy operation_scope_real_only on public.vehicle_odometer_readings as restrictive for select to authenticated using(elara_private.operation_row_visible('vehicle_odometer_readings',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.vehicle_odometer_readings for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'vehicle_technical_incidents',id from public.vehicle_technical_incidents;
create view elara_scoped.vehicle_technical_incidents with(security_invoker=true) as select * from public.vehicle_technical_incidents where elara_private.operation_row_visible('vehicle_technical_incidents',id);
grant select on elara_scoped.vehicle_technical_incidents to authenticated;
create policy operation_scope_real_only on public.vehicle_technical_incidents as restrictive for select to authenticated using(elara_private.operation_row_visible('vehicle_technical_incidents',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.vehicle_technical_incidents for each row execute function elara_private.operation_write_guard();

insert into elara_private.operation_origin(table_name,row_id) select 'vehicles',id from public.vehicles;
create view elara_scoped.vehicles with(security_invoker=true) as select * from public.vehicles where elara_private.operation_row_visible('vehicles',id);
grant select on elara_scoped.vehicles to authenticated;
create policy operation_scope_real_only on public.vehicles as restrictive for select to authenticated using(elara_private.operation_row_visible('vehicles',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.vehicles for each row execute function elara_private.operation_write_guard();

do $pin$ begin if md5((select prosrc from pg_proc where oid='accept_driver_service(uuid)'::regprocedure))<>'f0a9923c2a3c04cad18d54084ada305e' then raise exception '0058 function dependency drift: %','accept_driver_service(uuid)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='accept_service_assignment(uuid)'::regprocedure))<>'b7d89dd7ee48741ddb9901f1ce92538a' then raise exception '0058 function dependency drift: %','accept_service_assignment(uuid)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='acknowledge_incident(uuid)'::regprocedure))<>'4785222c1b6f27fe8d7d143dea4ac4c3' then raise exception '0058 function dependency drift: %','acknowledge_incident(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.acknowledge_incident(p_incident_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_inc public.incidents%rowtype;
begin v_actor:=public.require_admin_user(); select * into v_inc from elara_scoped.incidents where id=p_incident_id for update; if not found then raise exception 'Incident was not found.' using errcode='23503'; end if; update public.incidents set status='acknowledged', acknowledged_at=now(), acknowledged_by=v_actor, updated_by=v_actor where id=p_incident_id; return p_incident_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='add_incident_comment(uuid,text,text,boolean)'::regprocedure))<>'e9d96a126ed8c7b4ee3333feeec77be6' then raise exception '0058 function dependency drift: %','add_incident_comment(uuid,text,text,boolean)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.add_incident_comment(p_incident_id uuid, p_content text, p_comment_type text DEFAULT 'internal'::text, p_is_private boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_driver uuid; v_context text; v_id uuid;
begin
  v_actor := public.require_current_app_user();
  v_context := public.current_active_context();
  if v_context = 'conductor' then
    v_driver := public.current_driver_id();
    if not exists (
      select 1 from elara_scoped.incidents incident
      where incident.id = p_incident_id
        and (
          incident.driver_id = v_driver
          or exists (
            select 1 from elara_scoped.service_assignments assignment
            where assignment.service_id = incident.service_id and assignment.driver_id = v_driver
          )
        )
    ) then
      raise exception 'Driver comments can only be added to own incidents.' using errcode='42501';
    end if;
  end if;
  insert into public.incident_comments (incident_id,comment_type,content,author_user_id,author_driver_id,is_private)
  values (p_incident_id,coalesce(p_comment_type,'internal'),p_content,case when v_context <> 'conductor' then v_actor else null end,case when v_context='conductor' then v_driver else null end,coalesce(p_is_private,true))
  returning id into v_id;
  return v_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_add_company_contact(uuid,uuid,jsonb,boolean,text)'::regprocedure))<>'19ca5a50854ba2df9890d795af99e0e0' then raise exception '0058 function dependency drift: %','admin_add_company_contact(uuid,uuid,jsonb,boolean,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_add_company_contact(p_request_id uuid, p_customer_id uuid, p_contact jsonb, p_is_primary boolean DEFAULT false, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_actor uuid; v_company uuid; v_person uuid; v_status text; v_mode text;
  v_contact jsonb; v_args jsonb; v_result jsonb; v_key text; v_value jsonb;
  v_row public.company_contacts%rowtype;
begin
  v_actor := public.require_admin_user();
  if p_customer_id is null or p_is_primary is null or p_contact is null
    or jsonb_typeof(p_contact) <> 'object' then
    raise exception 'Customer, contact object and primary choice are required.' using errcode='22023';
  end if;
  v_mode := lower(btrim(p_contact->>'mode'));
  if v_mode is null or v_mode not in ('new','existing') then
    raise exception 'Invalid contact mode.' using errcode='22023';
  end if;
  for v_key,v_value in select key,value from jsonb_each(p_contact) loop
    if not (v_key = any(case when v_mode='new'
      then array['mode','first_name','last_name','phone','email','role_label']
      else array['mode','person_id','role_label'] end))
      or jsonb_typeof(v_value) not in ('string','null') then
      raise exception 'Unknown contact field or invalid type.' using errcode='22023';
    end if;
  end loop;
  if v_mode='new' then
    v_contact := jsonb_build_object('mode','new',
      'first_name',nullif(btrim(p_contact->>'first_name'),''),
      'last_name',nullif(btrim(p_contact->>'last_name'),''),
      'phone',nullif(btrim(p_contact->>'phone'),''),
      'email',nullif(lower(btrim(p_contact->>'email')),''),
      'role_label',nullif(btrim(p_contact->>'role_label'),''));
    if v_contact->>'first_name' is null or v_contact->>'last_name' is null
      or (v_contact->>'phone' is null and v_contact->>'email' is null) then
      raise exception 'New contact requires names and phone or email.' using errcode='22023';
    end if;
    if v_contact->>'email' is not null and (v_contact->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise exception 'Invalid contact email.' using errcode='22023';
    end if;
  else
    if coalesce(p_contact->>'person_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Valid person UUID is required.' using errcode='22023';
    end if;
    v_contact := jsonb_build_object('mode','existing','person_id',(p_contact->>'person_id')::uuid,
      'role_label',nullif(btrim(p_contact->>'role_label'),''));
  end if;
  v_args := jsonb_build_object('customer_id',p_customer_id,'contact',v_contact,
    'is_primary',p_is_primary,'notes',nullif(btrim(p_notes),''));
  v_result := elara_private.catalog_request('admin_company_contact_added',p_request_id,v_args);
  if v_result is not null then return v_result; end if;
  v_company := elara_private.company_contact_company(p_customer_id);
  if p_is_primary and exists(select 1 from elara_scoped.company_contacts where company_id=v_company and status='active' and is_primary) then
    raise exception 'An active primary already exists; explicit replacement is required.' using errcode='23514';
  end if;
  if v_mode='new' then
    v_person := elara_private.catalog_person(v_contact->>'first_name',v_contact->>'last_name',v_contact->>'phone',v_contact->>'email',null);
  else
    v_person := (v_contact->>'person_id')::uuid;
    select status into v_status from elara_scoped.persons where id=v_person for update;
    if not found then raise exception 'Contact person is not available.' using errcode='23503'; end if;
    if v_status <> 'active' then raise exception 'Contact person must be active.' using errcode='23514'; end if;
  end if;
  if exists(select 1 from elara_scoped.company_contacts where company_id=v_company and person_id=v_person and status='active') then
    raise exception 'An active contact link already exists.' using errcode='23505';
  end if;
  insert into public.company_contacts(company_id,person_id,role_label,notes,is_primary,status,started_at,created_by,updated_by)
  values(v_company,v_person,v_contact->>'role_label',v_args->>'notes',p_is_primary,'active',clock_timestamp(),v_actor,v_actor)
  returning * into v_row;
  v_result := jsonb_build_object('customer_id',p_customer_id,'company_id',v_company,
    'company_contact_id',v_row.id,'person_id',v_person,'status',v_row.status,
    'is_primary',v_row.is_primary,'version',v_row.version);
  perform elara_private.catalog_audit('admin_company_contact_added','insert','company_contacts',v_row.id,null,
    null,jsonb_build_object('company_id',v_company,'person_id',v_person,'status',v_row.status,
    'is_primary',v_row.is_primary,'version',v_row.version),null,p_request_id,v_args,v_result);
  return v_result;
exception when unique_violation then
  raise exception 'Administrative duplicate conflict; review is required.' using errcode='23505';
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_assign_driver_vehicle(uuid,uuid,uuid,timestamp with time zone,text)'::regprocedure))<>'32957ea3c5ce4dd55e74489255747c4b' then raise exception '0058 function dependency drift: %','admin_assign_driver_vehicle(uuid,uuid,uuid,timestamp with time zone,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_assign_driver_vehicle(p_request_id uuid, p_driver_id uuid, p_vehicle_id uuid, p_started_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(assignment_id uuid, driver_id uuid, vehicle_id uuid, status text, started_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_args jsonb; v_result jsonb; v_driver public.drivers%rowtype; v_vehicle public.vehicles%rowtype;
 v_link public.driver_vehicle_assignments%rowtype; v_now timestamptz;
begin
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
  if exists(select 1 from elara_scoped.driver_vehicle_assignments a where a.status='active' and (a.driver_id=p_driver_id or a.vehicle_id=p_vehicle_id)) then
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_close_driver_vehicle_assignment(uuid,text,timestamp with time zone)'::regprocedure))<>'873874970a30bd2160a70bd8cad2256a' then raise exception '0058 function dependency drift: %','admin_close_driver_vehicle_assignment(uuid,text,timestamp with time zone)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_close_driver_vehicle_assignment(p_assignment_id uuid, p_reason text, p_ended_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(assignment_id uuid, status text, started_at timestamp with time zone, ended_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_old public.driver_vehicle_assignments%rowtype; v_new public.driver_vehicle_assignments%rowtype; v_end timestamptz;
begin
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_create_company_customer(uuid,text,text,text,text,text,text,text,text,text,jsonb)'::regprocedure))<>'d54650e2ac737bd41df7a21eaf580bb4' then raise exception '0058 function dependency drift: %','admin_create_company_customer(uuid,text,text,text,text,text,text,text,text,text,jsonb)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_create_company_customer(p_request_id uuid, p_legal_name text, p_tax_id text, p_trade_name text DEFAULT NULL::text, p_billing_phone text DEFAULT NULL::text, p_billing_email text DEFAULT NULL::text, p_billing_address text DEFAULT NULL::text, p_company_notes text DEFAULT NULL::text, p_customer_internal_notes text DEFAULT NULL::text, p_customer_billing_notes text DEFAULT NULL::text, p_contact jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(company_id uuid, customer_id uuid, customer_human_code text, company_status text, customer_status text, contact_person_id uuid, company_contact_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_actor uuid;
  v_args jsonb;
  v_result jsonb;
  v_contact jsonb;
  v_mode text;
  v_key text;
  v_value jsonb;
  v_person uuid;
  v_person_status text;
  v_contact_id uuid;
  v_company public.companies%rowtype;
  v_customer public.customers%rowtype;
begin
  -- Admin authority comes from the real user/session/context, never caller metadata.
  v_actor := public.require_admin_user();
  v_args := jsonb_build_object(
    'legal_name',nullif(btrim(p_legal_name),''),
    'tax_id',nullif(upper(btrim(p_tax_id)),''),
    'trade_name',nullif(btrim(p_trade_name),''),
    'billing_phone',nullif(btrim(p_billing_phone),''),
    'billing_email',nullif(lower(btrim(p_billing_email)),''),
    'billing_address',nullif(btrim(p_billing_address),''),
    'company_notes',nullif(btrim(p_company_notes),''),
    'customer_internal_notes',nullif(btrim(p_customer_internal_notes),''),
    'customer_billing_notes',nullif(btrim(p_customer_billing_notes),'')
  );
  if v_args->>'legal_name' is null or v_args->>'tax_id' is null then
    raise exception 'Legal name and tax identifier are required.' using errcode='22023';
  end if;
  if v_args->>'billing_email' is not null
    and (v_args->>'billing_email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Invalid billing email.' using errcode='22023';
  end if;

  if p_contact is not null and p_contact <> 'null'::jsonb then
    if jsonb_typeof(p_contact) <> 'object' then
      raise exception 'Contact must be an object or null.' using errcode='22023';
    end if;
    v_mode := lower(btrim(p_contact->>'mode'));
    if v_mode is null or v_mode not in ('new','existing') then
      raise exception 'Invalid contact mode.' using errcode='22023';
    end if;
    for v_key,v_value in select key,value from jsonb_each(p_contact) loop
      if not (v_key = any(case when v_mode='new'
        then array['mode','first_name','last_name','phone','email','role_label']
        else array['mode','person_id','role_label'] end))
        or jsonb_typeof(v_value) not in ('string','null') then
        raise exception 'Unknown contact field or invalid field type.' using errcode='22023';
      end if;
    end loop;
    if v_mode='new' then
      v_contact := jsonb_build_object(
        'mode','new',
        'first_name',nullif(btrim(p_contact->>'first_name'),''),
        'last_name',nullif(btrim(p_contact->>'last_name'),''),
        'phone',nullif(btrim(p_contact->>'phone'),''),
        'email',nullif(lower(btrim(p_contact->>'email')),''),
        'role_label',nullif(btrim(p_contact->>'role_label'),'')
      );
      if v_contact->>'first_name' is null or v_contact->>'last_name' is null
        or (v_contact->>'phone' is null and v_contact->>'email' is null) then
        raise exception 'New contact requires first name, last name and phone or email.' using errcode='22023';
      end if;
      if v_contact->>'email' is not null
        and (v_contact->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
        raise exception 'Invalid contact email.' using errcode='22023';
      end if;
    else
      if coalesce(p_contact->>'person_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Existing contact requires a valid person UUID.' using errcode='22023';
      end if;
      v_contact := jsonb_build_object('mode','existing',
        'person_id',(p_contact->>'person_id')::uuid,
        'role_label',nullif(btrim(p_contact->>'role_label'),'')
      );
    end if;
  end if;
  v_args := v_args || jsonb_build_object('contact',v_contact);
  -- This helper enforces READ COMMITTED and serializes actor/request across 0048.
  -- Lookup precedes mutable identity/tax checks: a lost committed reply is replayable.
  v_result := elara_private.catalog_request('admin_company_customer_created',p_request_id,v_args);
  if v_result is null then
    perform pg_advisory_xact_lock(hashtextextended('0055/company-tax/'||(v_args->>'tax_id'),0));
    if exists(select 1 from elara_scoped.companies c
      where upper(nullif(btrim(c.tax_id),''))=v_args->>'tax_id') then
      raise exception 'Company already exists; administrative review is required.'
        using errcode='23505',detail='{"reason":"company_exists"}';
    end if;
    insert into public.companies(
      legal_name,trade_name,tax_id,billing_phone,billing_email,billing_address,notes,
      status,created_by,updated_by
    ) values(
      v_args->>'legal_name',v_args->>'trade_name',v_args->>'tax_id',
      v_args->>'billing_phone',v_args->>'billing_email',v_args->>'billing_address',
      v_args->>'company_notes','active',v_actor,v_actor
    ) returning * into v_company;
    insert into public.customers(
      customer_type,company_id,status,internal_notes,billing_notes,created_by,updated_by
    ) values(
      'company',v_company.id,'new',v_args->>'customer_internal_notes',
      v_args->>'customer_billing_notes',v_actor,v_actor
    ) returning * into v_customer;

    if v_contact is not null then
      if v_mode='new' then
        -- Same email/phone locks and duplicate rules as individual/driver creation.
        v_person := elara_private.catalog_person(v_contact->>'first_name',v_contact->>'last_name',
          v_contact->>'phone',v_contact->>'email',null);
      else
        v_person := (v_contact->>'person_id')::uuid;
        -- Admin context grants access to persons under current RLS. Lock the actual
        -- row against deletion/inactivation; never edit shared personal information.
        select p.status into v_person_status from elara_scoped.persons p where p.id=v_person for update;
        if not found then
          raise exception 'Contact person is not available.' using errcode='23503';
        end if;
        if v_person_status <> 'active' then
          raise exception 'Contact person must be active.' using errcode='23514';
        end if;
      end if;
      insert into public.company_contacts(
        company_id,person_id,role_label,is_primary,status,started_at,created_by,updated_by
      ) values(v_company.id,v_person,v_contact->>'role_label',true,'active',clock_timestamp(),v_actor,v_actor)
      returning id into v_contact_id;
      perform elara_private.catalog_audit('admin_company_contact_created','insert','company_contacts',
        v_contact_id,null,null,jsonb_build_object('company_id',v_company.id,'person_id',v_person,
        'is_primary',true,'status','active'),null);
    end if;
    perform elara_private.catalog_audit('admin_company_created','insert','companies',v_company.id,
      null,null,jsonb_build_object('id',v_company.id,'status','active'),null);
    v_result := jsonb_build_object(
      'company_id',v_company.id,'customer_id',v_customer.id,
      'customer_human_code',v_customer.human_code,'company_status',v_company.status,
      'customer_status',v_customer.status,'contact_person_id',v_person,'company_contact_id',v_contact_id
    );
    perform elara_private.catalog_audit('admin_company_customer_created','insert','customers',
      v_customer.id,v_customer.human_code,null,
      jsonb_build_object('company_id',v_company.id,'status','new'),null,p_request_id,v_args,v_result);
  end if;
  return query select (v_result->>'company_id')::uuid,(v_result->>'customer_id')::uuid,
    v_result->>'customer_human_code',v_result->>'company_status',v_result->>'customer_status',
    (v_result->>'contact_person_id')::uuid,(v_result->>'company_contact_id')::uuid;
exception when unique_violation then
  -- Includes conflicts from the legacy helper and external writers hitting indexes.
  -- Do not propagate index DETAIL containing tax identifiers or personal data.
  raise exception 'Administrative duplicate conflict; explicit review is required.'
    using errcode='23505';
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_inactivate_vehicle(uuid,text)'::regprocedure))<>'8bda1cc4cb2063e306cb8b15ff5f385f' then raise exception '0058 function dependency drift: %','admin_inactivate_vehicle(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_inactivate_vehicle(p_vehicle_id uuid, p_reason text)
 RETURNS TABLE(vehicle_id uuid, inactive_at timestamp with time zone, manual_operational_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_old public.vehicles%rowtype; v_new public.vehicles%rowtype;
begin
 v_actor:=public.require_admin_user();
 if current_setting('transaction_isolation') <> 'read committed' then
  raise exception 'This operation requires READ COMMITTED transaction isolation.' using errcode='0A000';
 end if;
 lock table public.service_assignments in share mode;
 select * into v_old from elara_scoped.vehicles where id=p_vehicle_id for update;
 if not found then raise exception 'Vehicle not found.' using errcode='23503'; end if;
 if v_old.inactive_at is not null then return query select v_old.id,v_old.inactive_at,v_old.manual_operational_status; return; end if;
 if nullif(trim(p_reason),'') is null then raise exception 'A reason is required.' using errcode='23514'; end if;
 if exists(select 1 from elara_scoped.driver_vehicle_assignments a where a.vehicle_id=p_vehicle_id and a.status='active')
  or exists(select 1 from elara_scoped.service_assignments a where a.vehicle_id=p_vehicle_id and a.assignment_status in ('pending_acceptance','accepted','reassignment_required') and a.ended_at is null)
  or exists(select 1 from elara_scoped.vehicle_maintenance_records m where m.vehicle_id=p_vehicle_id and m.status='in_progress')
  or exists(select 1 from elara_scoped.vehicle_technical_incidents i where i.vehicle_id=p_vehicle_id and i.status='open') then
  raise exception 'Vehicle has a live link, service, maintenance or incident.' using errcode='23514';
 end if;
 update public.vehicles v set inactive_at=clock_timestamp(),inactive_by=v_actor,manual_operational_status='unavailable',updated_by=v_actor
 where v.id=p_vehicle_id returning * into v_new;
 perform elara_private.catalog_audit('admin_vehicle_inactivated','status_change','vehicles',v_new.id,v_new.human_code,
  jsonb_build_object('manual_operational_status',v_old.manual_operational_status),jsonb_build_object('inactive_at',v_new.inactive_at,'manual_operational_status','unavailable'),trim(p_reason));
 return query select v_new.id,v_new.inactive_at,v_new.manual_operational_status;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_initialize_operational_central(uuid,uuid,jsonb,text,text,boolean,text)'::regprocedure))<>'421c4c3deb4335c1ec6a46d0a05f0b83' then raise exception '0058 function dependency drift: %','admin_initialize_operational_central(uuid,uuid,jsonb,text,text,boolean,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_initialize_operational_central(p_request_id uuid, p_expected_old_id uuid, p_expected_snapshot jsonb, p_new_name text, p_reason text, p_acknowledge_frozen_qa boolean, p_currency_code text DEFAULT 'EUR'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare args jsonb; result jsonb; s jsonb; a uuid; new_id uuid; r jsonb;
begin
 args:=jsonb_build_object('old',p_expected_old_id,'snapshot',p_expected_snapshot,'name',nullif(btrim(p_new_name),''),'reason',nullif(btrim(p_reason),''),'acknowledge',p_acknowledge_frozen_qa,'currency',p_currency_code);
 result:=elara_private.control_0051_request(p_request_id,'central','central',args);
 if result is not null then return result; end if;
 a:=public.require_superadmin_user();
 if p_expected_old_id is distinct from '60000000-0000-4000-8000-000000000100'::uuid or p_currency_code is distinct from 'EUR'
  or p_acknowledge_frozen_qa is distinct from true or nullif(btrim(p_new_name),'') is null or length(p_new_name)>150
  or nullif(btrim(p_reason),'') is null or length(p_reason)>1000 then raise exception 'Explicit reviewed QA central transition required.' using errcode='23514'; end if;
 -- NOWAIT throughout: reject busy control state instead of forming lock cycles
 -- with existing financial/remittance transactions. These locks last one RPC.
 perform 1 from elara_scoped.cash_accounts where id=p_expected_old_id for update nowait;
 lock table public.cash_accounts,public.cash_movements,public.cash_remittances,public.cash_remittance_items,public.cash_counts,public.cash_discrepancies,
  public.expense_payments,public.expense_reimbursements,public.settlement_payments,public.driver_cash_source_allocations in share row exclusive mode nowait;
 s:=elara_private.central_0051_snapshot(p_expected_old_id);
 if s is distinct from p_expected_snapshot then raise exception 'Central snapshot drift; review again.' using errcode='40001'; end if;
 if s->'account'->>'status' is distinct from 'active' or s->'account'->>'account_type' is distinct from 'central'
  or s->'account'->>'currency_code' is distinct from 'EUR' or (s->'account'->>'opening_balance')::numeric is distinct from 0::numeric then
  raise exception 'Unexpected central identity or opening.' using errcode='23514'; end if;
 if exists(select 1 from jsonb_each(s) x where jsonb_array_length(case when x.key in ('account','remittances','remittance_items','remittance_sources') then '[]'::jsonb else x.value end)<>0)
  or jsonb_array_length(s->'remittances')<>2 then raise exception 'Unexpected central activity/references.' using errcode='23514'; end if;
 for r in select value from jsonb_array_elements(s->'remittances') loop
  if r->>'status' is distinct from 'submitted' or r->>'destination_cash_account_id' is distinct from p_expected_old_id::text
   or r->>'source_cash_account_id' is distinct from '60000000-0000-4000-8000-000000000001'
   or r->>'currency_code' is distinct from 'EUR' or r->>'verified_amount' is not null
   or not ((r->>'id'='77000000-0000-4000-8000-000000000001' and (r->>'declared_amount')::numeric=0)
    or (r->>'id'='98026310-1aae-4318-9a26-4921729c4005' and (r->>'declared_amount')::numeric=75)) then
   raise exception 'Pending remittances differ from approved frozen QA baseline.' using errcode='23514'; end if;
 end loop;
 -- Reviewed children stay attached to the 75-EUR legacy remittance. They are
 -- snapshotted/locked too; a fresh snapshot cannot bless a new transfer or debt.
 if exists(select 1 from jsonb_array_elements(s->'remittance_items') x where x->>'remittance_id' is distinct from '98026310-1aae-4318-9a26-4921729c4005')
  or coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(s->'remittance_items') x),0)>75
  or exists(select 1 from jsonb_array_elements(s->'remittance_sources') x where x->>'remittance_id' is distinct from '98026310-1aae-4318-9a26-4921729c4005'
   or x->>'cash_account_id' is distinct from '60000000-0000-4000-8000-000000000001' or x->>'allocation_type' is distinct from 'remittance'
   or x->>'status' is distinct from 'reserved' or x->>'currency_code' is distinct from 'EUR')
  or coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(s->'remittance_sources') x),0)>75 then
  raise exception 'Unexpected historical remittance children.' using errcode='23514'; end if;
 update public.cash_accounts set status='suspended',updated_by=a where id=p_expected_old_id;
 insert into public.cash_accounts(name,account_type,currency_code,opening_balance,created_by,updated_by,notes)
  values(btrim(p_new_name),'central','EUR',0,a,a,'Operational central initialized through explicit 0051 control action.') returning id into new_id;
 result:=jsonb_build_object('request_id',p_request_id,'old_id',p_expected_old_id,'old_status','suspended','new_id',new_id,'new_status','active','opening_balance',0,'currency_code','EUR','state','initialized');
 return elara_private.control_0051_receipt(p_request_id,'central','central',args,p_expected_old_id,result,btrim(p_reason));
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_register_vehicle_document(uuid,uuid,text,text,date,date,text,text,uuid,text)'::regprocedure))<>'d033cdd400c4d449e0943de13b98e2b1' then raise exception '0058 function dependency drift: %','admin_register_vehicle_document(uuid,uuid,text,text,date,date,text,text,uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_register_vehicle_document(p_request_id uuid, p_vehicle_id uuid, p_document_type text, p_status text, p_issued_at date DEFAULT NULL::date, p_expires_at date DEFAULT NULL::date, p_reference_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_replaces_document_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS TABLE(document_id uuid, vehicle_id uuid, document_type_key text, status text, replaced_document_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_args jsonb; v_result jsonb; v_vehicle public.vehicles%rowtype; v_type public.vehicle_document_types%rowtype;
 v_old public.vehicle_documents%rowtype; v_new public.vehicle_documents%rowtype; v_superseded public.vehicle_documents%rowtype;
begin
 v_actor:=public.require_admin_user();
 v_args:=jsonb_build_object('vehicle',p_vehicle_id,'type',lower(trim(p_document_type)),'status',lower(trim(p_status)),
  'issued',p_issued_at,'expires',p_expires_at,'reference',nullif(trim(p_reference_number),''),'notes',nullif(trim(p_notes),''),
  'replaces',p_replaces_document_id,'reason',nullif(trim(p_reason),''));
 v_result:=elara_private.catalog_request('admin_vehicle_document_registered',p_request_id,v_args);
 if v_result is null then
  lock table public.service_assignments in share mode;
  select * into v_vehicle from elara_scoped.vehicles where id=p_vehicle_id for update;
  if not found then raise exception 'Vehicle not found.' using errcode='23503'; end if;
  if v_vehicle.inactive_at is not null then raise exception 'Vehicle is inactive.' using errcode='23514'; end if;
  select * into v_type from public.vehicle_document_types t where t.key=v_args->>'type' for share;
  if not found then raise exception 'Document type not found.' using errcode='23503'; end if;
  if not v_type.is_active or not(case when v_vehicle.ownership_type='owned' then v_type.required_for_owned else v_type.required_for_external end)
   or v_args->>'status' is null or v_args->>'status' not in ('pending','valid','expiring_soon') then
   raise exception 'Invalid document type applicability/status.' using errcode='23514';
  end if;
  if p_issued_at is not null and p_expires_at is not null and p_issued_at>p_expires_at then raise exception 'Inverted document dates.' using errcode='23514'; end if;
  if v_args->>'status' in ('valid','expiring_soon') and ((v_type.expires_required and p_expires_at is null) or p_expires_at<current_date) then
   raise exception 'Valid document requires a nonexpired expiry where applicable.' using errcode='23514';
  end if;
  if exists(select 1 from elara_scoped.driver_vehicle_assignments a where a.vehicle_id=p_vehicle_id and a.status='active')
   or exists(select 1 from elara_scoped.service_assignments a where a.vehicle_id=p_vehicle_id and a.assignment_status in ('pending_acceptance','accepted','reassignment_required') and a.ended_at is null) then
   raise exception 'Close live links and services before changing documents.' using errcode='23514';
  end if;
  select * into v_old from elara_scoped.vehicle_documents d where d.vehicle_id=p_vehicle_id and d.document_type_key=v_type.key
   and d.replaced_at is null and d.status not in ('replaced','annulled') for update;
  if (v_old.id is null and p_replaces_document_id is not null) or
   (v_old.id is not null and (p_replaces_document_id is distinct from v_old.id or v_args->>'reason' is null)) then
   raise exception 'Explicit current document and reason required for replacement.' using errcode='23514';
  end if;
  if v_old.id is not null then
   -- 0005 currentness requires replaced_at IS NULL. Preserve a pending document's
   -- genuinely unknown expiry/status; marking it replaced would require an invented expiry.
   update public.vehicle_documents d set
    status=case when v_old.status='pending' and v_old.expires_at is null then v_old.status else 'replaced' end,
    replaced_at=clock_timestamp(),updated_by=v_actor where d.id=v_old.id;
  end if;
  insert into public.vehicle_documents(vehicle_id,document_type_key,status,issued_at,expires_at,reference_number,notes,validated_at,validated_by,created_by,updated_by)
  values(p_vehicle_id,v_type.key,v_args->>'status',p_issued_at,p_expires_at,v_args->>'reference',v_args->>'notes',
   case when v_args->>'status'<>'pending' then clock_timestamp() end,case when v_args->>'status'<>'pending' then v_actor end,v_actor,v_actor) returning * into v_new;
  if v_old.id is not null then
   update public.vehicle_documents d set replaced_by_document_id=v_new.id where d.id=v_old.id returning * into v_superseded;
   perform elara_private.catalog_audit('admin_vehicle_document_replaced','status_change','vehicle_documents',v_old.id,null,
    jsonb_build_object('status',v_old.status,'expires_at',v_old.expires_at,'replaced_at',v_old.replaced_at,'replaced_by_document_id',v_old.replaced_by_document_id),
    jsonb_build_object('status',v_superseded.status,'expires_at',v_superseded.expires_at,'replaced_at',v_superseded.replaced_at,'replaced_by_document_id',v_superseded.replaced_by_document_id),v_args->>'reason');
  end if;
  v_result:=jsonb_build_object('document_id',v_new.id,'vehicle_id',p_vehicle_id,'document_type_key',v_type.key,'status',v_new.status,'replaced_document_id',v_old.id);
  perform elara_private.catalog_audit('admin_vehicle_document_registered','insert','vehicle_documents',v_new.id,null,null,
   jsonb_build_object('vehicle_id',p_vehicle_id,'document_type_key',v_type.key,'status',v_new.status,'expires_at',v_new.expires_at),v_args->>'reason',p_request_id,v_args,v_result);
 end if;
 return query select (v_result->>'document_id')::uuid,(v_result->>'vehicle_id')::uuid,v_result->>'document_type_key',v_result->>'status',(v_result->>'replaced_document_id')::uuid;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_revoke_driver_portal_access(uuid,uuid,text)'::regprocedure))<>'ddf06c745cc47469aa2a09171d936041' then raise exception '0058 function dependency drift: %','admin_revoke_driver_portal_access(uuid,uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_revoke_driver_portal_access(p_request_id uuid, p_driver_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare args jsonb:=jsonb_build_object('driver',p_driver_id,'reason',nullif(btrim(p_reason),'')); result jsonb;
 l public.user_driver_links%rowtype; u public.app_users%rowtype; alternative text; a uuid; t timestamptz:=clock_timestamp();
begin
 result:=elara_private.control_0051_request(p_request_id,'revoke','revoke',args);
 if result is not null then return result; end if;
 a:=public.require_superadmin_user();
 if nullif(btrim(p_reason),'') is null or length(p_reason)>1000 then raise exception 'Bounded reason required.' using errcode='22023'; end if;
 perform 1 from elara_scoped.drivers where id=p_driver_id for update;
 if not found then raise exception 'Driver not found.' using errcode='23503'; end if;
 select * into l from public.user_driver_links where driver_id=p_driver_id and status='active' for update;
 if found then
  select * into u from public.app_users where id=l.user_id for update;
  update public.user_driver_links set status='inactive',ended_at=t,end_reason=btrim(p_reason),ended_by=a where id=l.id;
  select r.role_key into alternative from public.user_roles r join public.roles k on k.key=r.role_key and k.is_active
   where r.user_id=u.id and r.role_key<>'conductor' and r.status='active' and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()) order by r.role_key limit 1;
  update public.user_roles set status='revoked',revoked_at=t,ends_at=t,revoked_by=a,reason=btrim(p_reason) where user_id=u.id and role_key='conductor' and status='active';
  if alternative is null then
   update public.app_users set status='inactive',inactive_at=t,inactive_by=a,updated_by=a where id=u.id;
  elsif not public.user_has_active_role(u.id,u.default_context) then
   update public.app_users set default_context=alternative,updated_by=a where id=u.id;
  end if;
  update public.app_sessions set ended_at=t,ended_reason=btrim(p_reason) where app_user_id=u.id and active_context='conductor' and ended_at is null;
 end if;
 -- Also invalidates pending, not-yet-linked invitations through this receipt.
 result:=jsonb_build_object('request_id',p_request_id,'driver_id',p_driver_id,'app_user_id',u.id,'state','revoked');
 return elara_private.control_0051_receipt(p_request_id,'revoke','revoke',args,p_driver_id,result,btrim(p_reason));
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_set_company_primary_contact(uuid,uuid,uuid,bigint,uuid,bigint,text)'::regprocedure))<>'67d6a580d2532f2177713179f32db70d' then raise exception '0058 function dependency drift: %','admin_set_company_primary_contact(uuid,uuid,uuid,bigint,uuid,bigint,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_set_company_primary_contact(p_request_id uuid, p_customer_id uuid, p_company_contact_id uuid, p_expected_version bigint, p_expected_primary_contact_id uuid, p_expected_primary_version bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_actor uuid; v_company uuid; v_args jsonb; v_result jsonb;
  v_target public.company_contacts%rowtype; v_primary public.company_contacts%rowtype;
begin
  v_actor := public.require_admin_user();
  if p_customer_id is null or p_company_contact_id is null or coalesce(p_expected_version,0)<1
    or (p_expected_primary_contact_id is null) <> (p_expected_primary_version is null)
    or (p_expected_primary_version is not null and p_expected_primary_version<1)
    or nullif(btrim(p_reason),'') is null then
    raise exception 'Target, expected versions and reason are required.' using errcode='22023';
  end if;
  v_args := jsonb_build_object('customer_id',p_customer_id,'contact_id',p_company_contact_id,
    'expected_version',p_expected_version,'expected_primary_id',p_expected_primary_contact_id,
    'expected_primary_version',p_expected_primary_version,'reason',btrim(p_reason));
  v_result := elara_private.catalog_request('admin_company_primary_contact_set',p_request_id,v_args);
  if v_result is not null then return v_result; end if;
  v_company := elara_private.company_contact_company(p_customer_id);
  -- Lock shared identities in UUID order before touching their links.
  perform p.id from elara_scoped.persons p where p.id in
    (select person_id from elara_scoped.company_contacts where company_id=v_company and status='active'
      and (id=p_company_contact_id or is_primary)) order by p.id for update;
  perform id from elara_scoped.company_contacts where company_id=v_company and status='active'
    and (id=p_company_contact_id or is_primary) order by id for update;
  select * into v_target from elara_scoped.company_contacts where id=p_company_contact_id and company_id=v_company and status='active';
  if not found then raise exception 'Active contact link is not available.' using errcode='23503'; end if;
  select * into v_primary from elara_scoped.company_contacts where company_id=v_company and status='active' and is_primary;
  if v_target.version <> p_expected_version or v_primary.id is distinct from p_expected_primary_contact_id
    or v_primary.version is distinct from p_expected_primary_version then
    raise exception 'Contact state changed; reload before retrying.' using errcode='40001';
  end if;
  if not exists(select 1 from elara_scoped.persons where id=v_target.person_id and status='active') then
    raise exception 'Contact person must be active.' using errcode='23514';
  end if;
  if v_primary.id is distinct from v_target.id then
    if v_primary.id is not null then
      update public.company_contacts set is_primary=false,updated_by=v_actor where id=v_primary.id;
      perform elara_private.catalog_audit('admin_company_primary_contact_removed','update','company_contacts',v_primary.id,null,
        jsonb_build_object('is_primary',true,'version',v_primary.version),
        jsonb_build_object('is_primary',false,'version',v_primary.version+1),btrim(p_reason));
    end if;
    update public.company_contacts set is_primary=true,updated_by=v_actor where id=v_target.id returning * into v_target;
  end if;
  v_result := jsonb_build_object('customer_id',p_customer_id,'company_id',v_company,
    'company_contact_id',v_target.id,'person_id',v_target.person_id,'status',v_target.status,
    'is_primary',v_target.is_primary,'version',v_target.version,'previous_primary_contact_id',v_primary.id);
  perform elara_private.catalog_audit('admin_company_primary_contact_set','update','company_contacts',v_target.id,null,
    jsonb_build_object('primary_contact_id',v_primary.id,'version',p_expected_version),
    jsonb_build_object('primary_contact_id',v_target.id,'version',v_target.version),btrim(p_reason),p_request_id,v_args,v_result);
  return v_result;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_set_customer_status(uuid,text,text)'::regprocedure))<>'2392198fb539a226da711a8b14890a3f' then raise exception '0058 function dependency drift: %','admin_set_customer_status(uuid,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_set_customer_status(p_customer_id uuid, p_status text, p_reason text)
 RETURNS TABLE(customer_id uuid, status text, inactive_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_old public.customers%rowtype; v_new public.customers%rowtype; v_status text:=lower(trim(p_status));
begin
 v_actor:=public.require_admin_user();
 if current_setting('transaction_isolation') <> 'read committed' then
  raise exception 'This operation requires READ COMMITTED transaction isolation.' using errcode='0A000';
 end if;
 -- Existing create_service does not participate in catalog advisory locks.
 -- A short SHARE table lock fences all service writers, including old RPCs.
 -- Acquire before parent row locks; never cancel/update a service here.
 lock table public.services in share mode;
 select * into v_old from elara_scoped.customers where id=p_customer_id for update;
 if not found then raise exception 'Customer not found.' using errcode='23503'; end if;
 if v_old.customer_type<>'individual' then raise exception 'Only individual customer lifecycle is supported.' using errcode='0A000'; end if;
 if v_status is null or v_status not in ('new','active','inactive') or v_old.status='blocked' then raise exception 'Unsupported customer status transition.' using errcode='23514'; end if;
 if v_old.status=v_status then return query select v_old.id,v_old.status,v_old.inactive_at; return; end if;
 if v_status='new' then raise exception 'Cannot return an existing customer to new.' using errcode='23514'; end if;
 if nullif(trim(p_reason),'') is null then raise exception 'A reason is required.' using errcode='23514'; end if;
 if v_status='inactive' and exists(select 1 from elara_scoped.services s where s.customer_id=p_customer_id
  and s.operational_status not in ('completed','cancelled','no_show','not_performed')) then
  raise exception 'Customer has nonterminal services.' using errcode='23514';
 end if;
 if v_old.person_id is not null and not exists(select 1 from elara_scoped.persons p where p.id=v_old.person_id and p.status='active') then
  raise exception 'Customer requires an active person.' using errcode='23514';
 end if;
 update public.customers c set status=v_status,inactive_at=case when v_status='inactive' then clock_timestamp() end,
  inactive_by=case when v_status='inactive' then v_actor end,updated_by=v_actor where c.id=p_customer_id returning * into v_new;
 perform elara_private.catalog_audit('admin_customer_status_changed','status_change','customers',v_new.id,v_new.human_code,
  jsonb_build_object('status',v_old.status),jsonb_build_object('status',v_new.status,'inactive_at',v_new.inactive_at),trim(p_reason));
 return query select v_new.id,v_new.status,v_new.inactive_at;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_update_company_contact(uuid,uuid,uuid,bigint,jsonb,text)'::regprocedure))<>'f00873eb492b02012b73606e6498afea' then raise exception '0058 function dependency drift: %','admin_update_company_contact(uuid,uuid,uuid,bigint,jsonb,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_update_company_contact(p_request_id uuid, p_customer_id uuid, p_company_contact_id uuid, p_expected_version bigint, p_patch jsonb, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_actor uuid; v_company uuid; v_person uuid; v_args jsonb; v_result jsonb;
  v_patch jsonb := '{}'::jsonb; v_key text; v_value jsonb;
  v_old public.company_contacts%rowtype; v_new public.company_contacts%rowtype;
begin
  v_actor := public.require_admin_user();
  if p_customer_id is null or p_company_contact_id is null or coalesce(p_expected_version,0)<1
    or p_patch is null or jsonb_typeof(p_patch)<>'object' or p_patch='{}'::jsonb
    or nullif(btrim(p_reason),'') is null then
    raise exception 'Target, expected version, patch and reason are required.' using errcode='22023';
  end if;
  for v_key,v_value in select key,value from jsonb_each(p_patch) loop
    if v_key not in ('role_label','notes','status') or jsonb_typeof(v_value) not in ('string','null') then
      raise exception 'Unsupported contact change.' using errcode='22023';
    end if;
    if v_key='status' and (v_value #>> '{}') is distinct from 'inactive' then
      raise exception 'Only contact deactivation is supported.' using errcode='22023';
    end if;
    v_patch := v_patch || jsonb_build_object(v_key,nullif(btrim(v_value #>> '{}'),''));
  end loop;
  v_args := jsonb_build_object('customer_id',p_customer_id,'contact_id',p_company_contact_id,
    'expected_version',p_expected_version,'patch',v_patch,'reason',btrim(p_reason));
  v_result := elara_private.catalog_request('admin_company_contact_updated',p_request_id,v_args);
  if v_result is not null then return v_result; end if;
  v_company := elara_private.company_contact_company(p_customer_id);
  select person_id into v_person from elara_scoped.company_contacts where id=p_company_contact_id and company_id=v_company;
  if not found then raise exception 'Contact link is not available.' using errcode='23503'; end if;
  perform id from elara_scoped.persons where id=v_person for update;
  select * into v_old from elara_scoped.company_contacts where id=p_company_contact_id and company_id=v_company for update;
  if v_old.version <> p_expected_version then raise exception 'Contact state changed; reload before retrying.' using errcode='40001'; end if;
  if v_old.status <> 'active' then raise exception 'Inactive links cannot be edited or reactivated.' using errcode='23514'; end if;
  if not (v_patch ? 'status') and not exists(select 1 from elara_scoped.persons where id=v_old.person_id and status='active') then
    raise exception 'Contact person must be active.' using errcode='23514';
  end if;
  update public.company_contacts set
    role_label=case when v_patch ? 'role_label' then v_patch->>'role_label' else v_old.role_label end,
    notes=case when v_patch ? 'notes' then v_patch->>'notes' else v_old.notes end,
    status=case when v_patch ? 'status' then 'inactive' else v_old.status end,
    is_primary=case when v_patch ? 'status' then false else v_old.is_primary end,
    ended_at=case when v_patch ? 'status' then clock_timestamp() else v_old.ended_at end,
    inactive_by=case when v_patch ? 'status' then v_actor else v_old.inactive_by end,
    updated_by=v_actor where id=v_old.id returning * into v_new;
  v_result := jsonb_build_object('customer_id',p_customer_id,'company_id',v_company,
    'company_contact_id',v_new.id,'person_id',v_new.person_id,'status',v_new.status,
    'is_primary',v_new.is_primary,'version',v_new.version,'ended_at',v_new.ended_at);
  perform elara_private.catalog_audit('admin_company_contact_updated',case when v_new.status='inactive' then 'status_change' else 'update' end,
    'company_contacts',v_new.id,null,jsonb_build_object('status',v_old.status,'is_primary',v_old.is_primary,'version',v_old.version),
    jsonb_build_object('status',v_new.status,'is_primary',v_new.is_primary,'version',v_new.version,
      'role_label_changed',v_new.role_label is distinct from v_old.role_label,'notes_changed',v_new.notes is distinct from v_old.notes),
    btrim(p_reason),p_request_id,v_args,v_result);
  return v_result;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='admin_update_driver(uuid,text,text,date,text)'::regprocedure))<>'3e92be2a6aed0cfb2bd61c144ae1d882' then raise exception '0058 function dependency drift: %','admin_update_driver(uuid,text,text,date,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.admin_update_driver(p_driver_id uuid, p_reason text, p_administrative_status text DEFAULT NULL::text, p_license_expiration date DEFAULT NULL::date, p_observations text DEFAULT NULL::text)
 RETURNS TABLE(driver_id uuid, administrative_status text, inactive_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid; v_old public.drivers%rowtype; v_new public.drivers%rowtype; v_status text; v_license date; v_notes text;
begin
 v_actor:=public.require_admin_user();
 if current_setting('transaction_isolation') <> 'read committed' then
  raise exception 'This operation requires READ COMMITTED transaction isolation.' using errcode='0A000';
 end if;
 lock table public.service_assignments in share mode;
 select * into v_old from elara_scoped.drivers where id=p_driver_id for update;
 if not found then raise exception 'Driver not found.' using errcode='23503'; end if;
 v_status:=coalesce(lower(trim(p_administrative_status)),v_old.administrative_status);
 v_license:=coalesce(p_license_expiration,v_old.license_expiration); v_notes:=coalesce(trim(p_observations),v_old.observations);
 if v_old.administrative_status='suspended' or v_status not in ('active','pending_documents','inactive') then raise exception 'Unsupported driver status.' using errcode='23514'; end if;
 if v_status='active' and v_license<current_date then raise exception 'License has expired.' using errcode='23514'; end if;
 if not exists(select 1 from elara_scoped.persons p where p.id=v_old.person_id and p.status='active') then raise exception 'Driver requires an active person.' using errcode='23514'; end if;
 if v_status=v_old.administrative_status and v_license is not distinct from v_old.license_expiration and v_notes is not distinct from v_old.observations then
  return query select v_old.id,v_old.administrative_status,v_old.inactive_at; return;
 end if;
 if nullif(trim(p_reason),'') is null then raise exception 'A reason is required.' using errcode='23514'; end if;
 if v_status<>'active' and (
  exists(select 1 from elara_scoped.driver_vehicle_assignments a where a.driver_id=p_driver_id and a.status='active') or
  exists(select 1 from public.user_driver_links a where a.driver_id=p_driver_id and a.status='active') or
  exists(select 1 from elara_scoped.service_assignments a where a.driver_id=p_driver_id and a.assignment_status in ('pending_acceptance','accepted','reassignment_required') and a.ended_at is null)) then
  raise exception 'Driver has an active link or service assignment.' using errcode='23514';
 end if;
 update public.drivers d set administrative_status=v_status,license_expiration=v_license,observations=v_notes,
  inactive_at=case when v_status='inactive' then coalesce(d.inactive_at,clock_timestamp()) end,
  availability_preference=case when v_status<>'active' then 'unavailable' else d.availability_preference end,
  updated_by=v_actor,status_changed_by=case when v_status<>v_old.administrative_status then v_actor else d.status_changed_by end
 where d.id=p_driver_id returning * into v_new;
 perform elara_private.catalog_audit('admin_driver_updated',case when v_status<>v_old.administrative_status then 'status_change' else 'update' end,
  'drivers',v_new.id,v_new.human_code,jsonb_build_object('administrative_status',v_old.administrative_status,'license_expiration',v_old.license_expiration),
  jsonb_build_object('administrative_status',v_new.administrative_status,'license_expiration',v_new.license_expiration,'observations_changed',v_notes is distinct from v_old.observations),trim(p_reason));
 return query select v_new.id,v_new.administrative_status,v_new.inactive_at;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='advance_driver_service_progress(uuid,text)'::regprocedure))<>'8cf74db31c28ec978c64b8dadddf638d' then raise exception '0058 function dependency drift: %','advance_driver_service_progress(uuid,text)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='advance_service_progress(uuid,text,text)'::regprocedure))<>'4d1d6dcc5f5cddb80d26cd96d044a622' then raise exception '0058 function dependency drift: %','advance_service_progress(uuid,text,text)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='approve_expense(uuid,text)'::regprocedure))<>'6f673a82658f5af3ca11aeccc334f8ce' then raise exception '0058 function dependency drift: %','approve_expense(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.approve_expense(p_expense_id uuid, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(expense_id uuid, human_code text, status text, approved_at timestamp with time zone, approved_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_notes text;
  v_before public.expenses%rowtype;
  v_after public.expenses%rowtype;
begin
  v_actor_id := public.require_admin_user();

  if p_expense_id is null then
    raise exception 'Expense id is required.'
      using errcode = '23502';
  end if;

  v_notes := nullif(trim(coalesce(p_notes, '')), '');

  if v_notes is not null and length(v_notes) > 1000 then
    raise exception 'Expense approval notes are too long.'
      using errcode = '23514';
  end if;

  select *
    into v_before
  from elara_scoped.expenses expense
  where expense.id = p_expense_id
  for update;

  if not found then
    raise exception 'Expense was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.status = 'approved' then
    raise exception 'Expense % is already approved.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.status = 'rejected' then
    raise exception 'Expense % is already rejected and cannot be approved.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.status = 'cancelled' then
    raise exception 'Expense % is cancelled and cannot be approved.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.status <> 'submitted' then
    raise exception 'Expense % cannot be approved from status %. Submit it before approval.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  update public.expenses expense
     set status = 'approved',
         approved_at = now(),
         approved_by = v_actor_id,
         internal_notes = coalesce(v_notes, expense.internal_notes),
         updated_by = v_actor_id
   where expense.id = v_before.id
     and expense.status = 'submitted'
  returning * into v_after;

  if not found then
    raise exception 'Expense % could not be approved because its status changed concurrently.', v_before.human_code
      using errcode = '40001';
  end if;

  perform public.secure_audit(
    'status_change',
    'expenses',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    'Admin expense approved.',
    jsonb_build_object(
      'operation', 'admin_expense_approved',
      'expense_id', v_after.id,
      'human_code', v_after.human_code,
      'previous_status', v_before.status,
      'amount', v_after.total_amount,
      'currency_code', v_after.currency_code,
      'payment_responsibility', v_after.payment_responsibility,
      'driver_id', v_after.driver_id,
      'advanced_by_driver_id', v_after.advanced_by_driver_id,
      'service_id', v_after.service_id,
      'notes_provided', v_notes is not null
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_after.status,
      v_after.approved_at,
      v_after.approved_by;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='approve_settlement(uuid)'::regprocedure))<>'c513bacc1c5decfd106e9bd620fd2f05' then raise exception '0058 function dependency drift: %','approve_settlement(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.approve_settlement(p_settlement_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_set public.settlements%rowtype;
begin v_actor:=public.require_admin_user(); select * into v_set from elara_scoped.settlements where id=p_settlement_id for update; if not found then raise exception 'Settlement was not found.' using errcode='23503'; end if; if v_set.status not in ('submitted','generated') then raise exception 'Settlement cannot be approved from status %.', v_set.status using errcode='23514'; end if; update public.settlements set status='approved', approved_at=now(), approved_by=v_actor, updated_by=v_actor where id=p_settlement_id; perform public.secure_audit('status_change','settlements',p_settlement_id,v_set.human_code,to_jsonb(v_set),jsonb_build_object('operation','settlement_approved','status','approved'),'Settlement approved.','{}'::jsonb,v_actor,null); return p_settlement_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='assign_service(uuid,uuid,uuid,boolean,text)'::regprocedure))<>'05dd14bb3b82f8d9f23e7e9dee8c39d2' then raise exception '0058 function dependency drift: %','assign_service(uuid,uuid,uuid,boolean,text)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='calculate_cash_account_balance(uuid,timestamp with time zone)'::regprocedure))<>'f0bb656a01b41ae609ad82e4d3978a3b' then raise exception '0058 function dependency drift: %','calculate_cash_account_balance(uuid,timestamp with time zone)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.calculate_cash_account_balance(p_cash_account_id uuid, p_until_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_opening_balance numeric(14, 2);
  v_movements_total numeric(14, 2);
begin
  select account.opening_balance
  into v_opening_balance
  from elara_scoped.cash_accounts account
  where account.id = p_cash_account_id;

  if not found then
    raise exception 'Cash account "%" does not exist.', p_cash_account_id
      using errcode = '23503';
  end if;

  select coalesce(round(sum(
    case movement.movement_type
      when 'inflow' then movement.amount
      when 'outflow' then -movement.amount
      else 0
    end
  ), 2), 0)
  into v_movements_total
  from elara_scoped.cash_movements movement
  where movement.cash_account_id = p_cash_account_id
    and (p_until_at is null or movement.occurred_at <= p_until_at);

  return round(v_opening_balance + v_movements_total, 2);
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='calculate_cash_remittance_items_total(uuid)'::regprocedure))<>'02167f2ebceb2be12f63af6a5716a54d' then raise exception '0058 function dependency drift: %','calculate_cash_remittance_items_total(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.calculate_cash_remittance_items_total(p_remittance_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_total numeric(14, 2);
begin
  select coalesce(round(sum(item.amount), 2), 0)
  into v_total
  from elara_scoped.cash_remittance_items item
  where item.remittance_id = p_remittance_id;

  return v_total;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='cancel_approved_settlement(uuid,text)'::regprocedure))<>'22b2014f9502bd167a958e6e85696188' then raise exception '0058 function dependency drift: %','cancel_approved_settlement(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.cancel_approved_settlement(p_settlement_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_set public.settlements%rowtype;
begin v_actor:=public.require_superadmin_user(); if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Approved settlement cancellation requires a reason.' using errcode='23514'; end if; select * into v_set from elara_scoped.settlements where id=p_settlement_id for update; if not found then raise exception 'Settlement was not found.' using errcode='23503'; end if; if v_set.status <> 'approved' then raise exception 'Only approved settlements can be cancelled through this function.' using errcode='23514'; end if; perform 1 from elara_scoped.settlement_payments where settlement_id=p_settlement_id and payment_status='completed' for update; if found then raise exception 'No se puede cancelar una liquidación aprobada con pagos completados mientras la reversión de pagos no esté implementada.' using errcode='23514'; end if; perform set_config('elara.settlement_superadmin_cancel', p_settlement_id::text, true); update public.settlements set status='cancelled', cancelled_at=now(), cancelled_by=v_actor, cancellation_reason=p_reason, updated_by=v_actor where id=p_settlement_id and status='approved'; perform public.secure_audit('cancellation','settlements',p_settlement_id,v_set.human_code,to_jsonb(v_set),jsonb_build_object('status','cancelled'),p_reason,'{}'::jsonb,v_actor,null); return p_settlement_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='cancel_cash_discrepancy(uuid,text)'::regprocedure))<>'6cec0cf2295539f11dd5c4c3f506cf9e' then raise exception '0058 function dependency drift: %','cancel_cash_discrepancy(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.cancel_cash_discrepancy(p_discrepancy_id uuid, p_reason text)
 RETURNS TABLE(discrepancy_id uuid, human_code text, status text, difference_amount numeric, currency_code text, cancelled_at timestamp with time zone, cancelled_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_reason text;
  v_before public.cash_discrepancies%rowtype;
  v_after public.cash_discrepancies%rowtype;
begin
  v_actor_id := public.require_superadmin_user();

  if p_discrepancy_id is null then
    raise exception 'Cash discrepancy id is required.'
      using errcode = '23502';
  end if;

  v_reason := trim(coalesce(p_reason, ''));

  if length(v_reason) = 0 then
    raise exception 'Cash discrepancy cancellation reason is required.'
      using errcode = '23514';
  end if;

  if length(v_reason) > 1000 then
    raise exception 'Cash discrepancy cancellation reason is too long.'
      using errcode = '23514';
  end if;

  select *
    into v_before
  from elara_scoped.cash_discrepancies discrepancy
  where discrepancy.id = p_discrepancy_id
  for update;

  if not found then
    raise exception 'Cash discrepancy was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.status not in ('open', 'under_review') then
    raise exception 'Cash discrepancy % cannot be cancelled from status %.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  update public.cash_discrepancies discrepancy
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = v_actor_id,
         resolution_notes = v_reason,
         updated_by = v_actor_id
   where discrepancy.id = v_before.id
     and discrepancy.status in ('open', 'under_review')
  returning * into v_after;

  if not found then
    raise exception 'Cash discrepancy % could not be cancelled because its status changed concurrently.', v_before.human_code
      using errcode = '40001';
  end if;

  perform public.secure_audit(
    'status_change',
    'cash_discrepancies',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    'Admin cash discrepancy cancelled.',
    jsonb_build_object(
      'operation', 'admin_cash_discrepancy_cancelled',
      'previous_status', v_before.status,
      'cancellation_reason', v_reason,
      'difference_amount', v_after.difference_amount,
      'currency_code', v_after.currency_code,
      'remittance_id', v_after.remittance_id,
      'cash_count_id', v_after.cash_count_id
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_after.status,
      v_after.difference_amount,
      v_after.currency_code,
      v_after.cancelled_at,
      v_after.cancelled_by;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='cancel_expense(uuid,text)'::regprocedure))<>'21fcdfeb911434d596c0e1b631fae831' then raise exception '0058 function dependency drift: %','cancel_expense(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.cancel_expense(p_expense_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_reason text;
  v_before public.expenses%rowtype;
  v_after public.expenses%rowtype;
begin
  if p_expense_id is null then
    raise exception 'Expense id is required.' using errcode = '23502';
  end if;

  v_reason := trim(coalesce(p_reason, ''));

  if length(v_reason) = 0 then
    raise exception 'Expense cancellation requires a reason.' using errcode = '23514';
  end if;

  v_actor_id := public.require_superadmin_user();

  select *
    into v_before
    from elara_scoped.expenses expense
   where expense.id = p_expense_id
   for update;

  if not found then
    raise exception 'Expense was not found.' using errcode = 'P0002';
  end if;

  if v_before.status not in ('draft', 'submitted', 'approved') then
    raise exception 'Expense cannot be cancelled from status %.', v_before.status using errcode = '23514';
  end if;

  if public.expense_is_locked_by_settlement(v_before.id) then
    raise exception 'Expense is locked by an active settlement.' using errcode = '23514';
  end if;

  perform 1
    from elara_scoped.expense_payments payment
   where payment.expense_id = v_before.id
     and payment.payment_status = 'completed'
   for update;

  if found then
    raise exception 'Expense has a completed payment and cannot be cancelled without an explicit payment reversal.' using errcode = '23514';
  end if;

  perform 1
    from elara_scoped.expense_reimbursements reimbursement
   where reimbursement.expense_id = v_before.id
     and reimbursement.status = 'completed'
   for update;

  if found then
    raise exception 'Expense has a completed reimbursement and cannot be cancelled without an explicit reimbursement reversal.' using errcode = '23514';
  end if;

  if v_before.status = 'approved' then
    perform set_config('elara.expense_superadmin_cancel', v_before.id::text, true);
  end if;

  update public.expenses expense
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = v_actor_id,
         cancellation_reason = v_reason,
         updated_by = v_actor_id
   where expense.id = v_before.id
  returning * into v_after;

  if v_before.status = 'approved' then
    perform set_config('elara.expense_superadmin_cancel', '', true);
  end if;

  select *
    into v_after
    from elara_scoped.expenses expense
   where expense.id = v_before.id;

  perform public.secure_audit(
    'cancellation',
    'expenses',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    v_reason,
    jsonb_build_object(
      'operation', 'admin_expense_cancelled',
      'expense_id', v_after.id,
      'human_code', v_after.human_code,
      'previous_status', v_before.status,
      'new_status', v_after.status,
      'cancellation_reason', v_reason,
      'settlement_conflict_checked', true,
      'completed_payment_checked', true,
      'completed_reimbursement_checked', true
    ),
    v_actor_id,
    null
  );

  return v_after.id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='cancel_incident(uuid,text)'::regprocedure))<>'247dca7cd944002f9ec7dbe0195d8185' then raise exception '0058 function dependency drift: %','cancel_incident(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.cancel_incident(p_incident_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_inc public.incidents%rowtype;
begin v_actor:=public.require_admin_user(); if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Incident cancellation requires a reason.' using errcode='23514'; end if; select * into v_inc from elara_scoped.incidents where id=p_incident_id for update; if not found then raise exception 'Incident was not found.' using errcode='23503'; end if; update public.incidents set status='cancelled', cancelled_at=now(), cancelled_by=v_actor, resolution_summary=coalesce(v_inc.resolution_summary,p_reason), updated_by=v_actor where id=p_incident_id; perform public.secure_audit('cancellation','incidents',p_incident_id,null,to_jsonb(v_inc),jsonb_build_object('status','cancelled'),p_reason,'{}'::jsonb,v_actor,null); return p_incident_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='cancel_service(uuid,text,text)'::regprocedure))<>'c406edd4232ebe3e18c502b7cb270c03' then raise exception '0058 function dependency drift: %','cancel_service(uuid,text,text)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='cancel_settlement(uuid,text)'::regprocedure))<>'54b1124eeef28c605bc152f0b0f9df9c' then raise exception '0058 function dependency drift: %','cancel_settlement(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.cancel_settlement(p_settlement_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_set public.settlements%rowtype;
begin v_actor:=public.require_admin_user(); if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Settlement cancellation requires a reason.' using errcode='23514'; end if; select * into v_set from elara_scoped.settlements where id=p_settlement_id for update; if not found then raise exception 'Settlement was not found.' using errcode='23503'; end if; if v_set.status not in ('draft','generated','submitted') then raise exception 'Settlement cannot be cancelled by this function from status %.', v_set.status using errcode='23514'; end if; update public.settlements set status='cancelled', cancelled_at=now(), cancelled_by=v_actor, cancellation_reason=p_reason, updated_by=v_actor where id=p_settlement_id; perform public.secure_audit('cancellation','settlements',p_settlement_id,v_set.human_code,to_jsonb(v_set),jsonb_build_object('status','cancelled'),p_reason,'{}'::jsonb,v_actor,null); return p_settlement_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='collect_receivable(uuid,uuid,timestamp with time zone,text,text)'::regprocedure))<>'dbc8986c39ad74d4512f58f02a117fb3' then raise exception '0058 function dependency drift: %','collect_receivable(uuid,uuid,timestamp with time zone,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.collect_receivable(p_receivable_id uuid, p_cash_account_id uuid, p_paid_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_idempotency_key text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(payment_id uuid, receivable_allocation_id uuid, cash_movement_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare r jsonb; v_service uuid;
begin
 perform public.require_admin_user();
 select service_id into v_service from elara_scoped.receivables where id=p_receivable_id;
 if not found then raise exception 'Receivable not found.' using errcode='23503'; end if;
 r:=elara_private.cash_service_close(v_service,'full',null,p_idempotency_key,null,p_notes,p_cash_account_id,false,p_paid_at,null,p_receivable_id);
 return query select (r->>'payment_id')::uuid,(r->>'receivable_allocation_id')::uuid,(r->>'cash_movement_id')::uuid;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='collect_receivable_cash(uuid,text,numeric,uuid,text,text,text)'::regprocedure))<>'c085414cfb9bcd14b9de665d0f5620ba' then raise exception '0058 function dependency drift: %','collect_receivable_cash(uuid,text,numeric,uuid,text,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.collect_receivable_cash(p_receivable_id uuid, p_payment_result text, p_amount_received numeric, p_cash_account_id uuid, p_request_key text, p_reason_code text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare v_service uuid;
begin
 perform public.require_admin_user();
 select service_id into v_service from elara_scoped.receivables where id=p_receivable_id;
 if not found then raise exception 'Receivable not found.' using errcode='23503'; end if;
 return elara_private.cash_service_close(v_service,p_payment_result,p_amount_received,p_request_key,p_reason_code,p_notes,p_cash_account_id,false,null,null,p_receivable_id);
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='complete_service(uuid,text)'::regprocedure))<>'47f1e4f01eb39a35af4ce274745e08a2' then raise exception '0058 function dependency drift: %','complete_service(uuid,text)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_cash_count(uuid,numeric,timestamp with time zone,text)'::regprocedure))<>'22666051ac46afb31091aa187265f590' then raise exception '0058 function dependency drift: %','create_cash_count(uuid,numeric,timestamp with time zone,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_cash_count(p_cash_account_id uuid, p_counted_amount numeric, p_counted_at timestamp with time zone DEFAULT now(), p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_account public.cash_accounts%rowtype; v_id uuid; v_expected numeric;
begin
  v_actor := public.require_admin_user();
  select * into v_account from elara_scoped.cash_accounts where id=p_cash_account_id and status='active' for update;
  if not found then raise exception 'Active cash account was not found.' using errcode='23503'; end if;
  v_expected := public.calculate_cash_account_balance(p_cash_account_id, coalesce(p_counted_at, now()));
  insert into public.cash_counts (cash_account_id,status,counted_at,period_end_at,expected_amount,counted_amount,difference_amount,currency_code,notes,created_by,updated_by,counted_by_user_id)
  values (p_cash_account_id,'draft',coalesce(p_counted_at,now()),coalesce(p_counted_at,now()),v_expected,round(p_counted_amount,2),round(p_counted_amount,2)-v_expected,v_account.currency_code,p_notes,v_actor,v_actor,v_actor)
  returning id into v_id;
  update public.cash_counts set status='counted', updated_by=v_actor where id=v_id;
  perform public.secure_audit('insert', 'cash_counts', v_id, null, null, jsonb_build_object('operation','cash_count_created','cash_account_id', p_cash_account_id, 'expected_amount', v_expected, 'counted_amount', round(p_counted_amount,2)), 'Cash count created.', '{}'::jsonb, v_actor, null);
  return v_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_cash_movement(uuid,text,numeric,text,timestamp with time zone,text,jsonb)'::regprocedure))<>'5c058785e99215a900b18ecbb68eb9e5' then raise exception '0058 function dependency drift: %','create_cash_movement(uuid,text,numeric,text,timestamp with time zone,text,jsonb)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_cash_movement(p_cash_account_id uuid, p_movement_type text, p_amount numeric, p_description text, p_occurred_at timestamp with time zone DEFAULT now(), p_idempotency_key text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_account public.cash_accounts%rowtype;
  v_id uuid;
  v_type text;
begin
  v_actor := public.require_admin_user();
  v_type := lower(trim(coalesce(p_movement_type, '')));
  if v_type not in ('inflow','outflow') then raise exception 'Invalid cash movement type.' using errcode = '23514'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Cash movement amount must be positive.' using errcode = '23514'; end if;
  if length(trim(coalesce(p_description,''))) = 0 then raise exception 'Manual cash movement requires a description.' using errcode = '23514'; end if;

  select * into v_account from elara_scoped.cash_accounts where id = p_cash_account_id and status = 'active' for update;
  if not found then raise exception 'Active cash account was not found.' using errcode = '23503'; end if;

  insert into public.cash_movements (cash_account_id, movement_type, movement_category, amount, currency_code, occurred_at, source_type, idempotency_key, description, metadata, created_by)
  values (p_cash_account_id, v_type, 'manual_adjustment', round(p_amount,2), v_account.currency_code, coalesce(p_occurred_at, now()), 'manual_adjustment', nullif(trim(coalesce(p_idempotency_key,'')),''), trim(p_description), coalesce(p_metadata,'{}'::jsonb), v_actor)
  returning id into v_id;
  perform public.secure_audit('insert', 'cash_movements', v_id, null, null, jsonb_build_object('operation','manual_cash_movement','cash_account_id', p_cash_account_id, 'movement_type', v_type, 'amount', round(p_amount,2)), trim(p_description), '{}'::jsonb, v_actor, null);
  return v_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_cash_remittance(uuid,uuid,numeric,text)'::regprocedure))<>'f270e994746d751de2d48ee775635174' then raise exception '0058 function dependency drift: %','create_cash_remittance(uuid,uuid,numeric,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_cash_remittance(p_source_cash_account_id uuid, p_destination_cash_account_id uuid, p_declared_amount numeric, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_id uuid; v_source public.cash_accounts%rowtype; v_destination public.cash_accounts%rowtype;
begin
  v_actor := public.require_admin_user();
  select * into v_source from elara_scoped.cash_accounts where id=p_source_cash_account_id and status='active' for update;
  if not found then raise exception 'Source cash account must be active.' using errcode='23514'; end if;
  select * into v_destination from elara_scoped.cash_accounts where id=p_destination_cash_account_id and status='active' for update;
  if not found then raise exception 'Destination cash account must be active.' using errcode='23514'; end if;
  insert into public.cash_remittances (source_cash_account_id,destination_cash_account_id,driver_id,status,declared_amount,currency_code,notes,created_by,updated_by)
  values (p_source_cash_account_id,p_destination_cash_account_id,v_source.driver_id,'draft',round(coalesce(p_declared_amount,0),2),v_source.currency_code,p_notes,v_actor,v_actor)
  returning id into v_id;
  perform public.secure_audit('insert', 'cash_remittances', v_id, null, null, jsonb_build_object('source_cash_account_id', p_source_cash_account_id, 'destination_cash_account_id', p_destination_cash_account_id, 'declared_amount', round(coalesce(p_declared_amount,0),2)), 'Cash remittance created.', '{}'::jsonb, v_actor, null);
  return v_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_driver_cash_discrepancy(uuid,text)'::regprocedure))<>'fe5db89c9256d6060e59d8c6c21bffa3' then raise exception '0058 function dependency drift: %','create_driver_cash_discrepancy(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_driver_cash_discrepancy(p_remittance_id uuid, p_description text)
 RETURNS TABLE(discrepancy_id uuid, human_code text, remittance_id uuid, status text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_description text;
  v_remittance public.cash_remittances%rowtype;
  v_discrepancy public.cash_discrepancies%rowtype;
begin
  v_driver_id := public.rls_current_driver_id();
  v_app_user_id := public.rls_current_app_user_id();

  if v_driver_id is null or v_app_user_id is null then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  v_description := trim(coalesce(p_description, ''));

  if length(v_description) = 0 then
    raise exception 'Discrepancy description is required.'
      using errcode = '23514';
  end if;

  if v_description ~ '<[[:alpha:]/][^>]*>' then
    raise exception 'Discrepancy description cannot contain HTML.'
      using errcode = '23514';
  end if;

  select *
    into v_remittance
  from elara_scoped.cash_remittances remittance
  where remittance.id = p_remittance_id
  for update;

  if v_remittance.id is null or v_remittance.driver_id is distinct from v_driver_id then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  if v_remittance.status not in ('submitted', 'received', 'verified') then
    raise exception 'This remittance status does not allow reporting discrepancies.'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from elara_scoped.cash_discrepancies discrepancy
    where discrepancy.discrepancy_type = 'remittance'
      and discrepancy.remittance_id = v_remittance.id
      and discrepancy.status in ('open', 'under_review')
  ) then
    raise exception 'An open discrepancy already exists for this remittance.'
      using errcode = '23505';
  end if;

  insert into public.cash_discrepancies (
    discrepancy_type,
    cash_account_id,
    remittance_id,
    expected_amount,
    actual_amount,
    difference_amount,
    currency_code,
    status,
    reason_code,
    reason_details,
    created_by,
    updated_by
  )
  values (
    'remittance',
    v_remittance.source_cash_account_id,
    v_remittance.id,
    v_remittance.declared_amount,
    coalesce(v_remittance.verified_amount, v_remittance.declared_amount),
    round(coalesce(v_remittance.verified_amount, v_remittance.declared_amount) - v_remittance.declared_amount, 2),
    v_remittance.currency_code,
    'open',
    'driver_reported',
    v_description,
    v_app_user_id,
    v_app_user_id
  )
  returning * into v_discrepancy;

  perform public.secure_audit(
    'insert',
    'cash_discrepancies',
    v_discrepancy.id,
    v_discrepancy.human_code,
    null,
    to_jsonb(v_discrepancy),
    'Driver reported cash remittance discrepancy.',
    jsonb_build_object(
      'operation', 'driver_cash_discrepancy_created',
      'remittance_id', v_remittance.id,
      'remittance_human_code', v_remittance.human_code,
      'remittance_status', v_remittance.status
    ),
    v_app_user_id,
    v_driver_id
  );

  return query
    select
      v_discrepancy.id,
      v_discrepancy.human_code,
      v_discrepancy.remittance_id,
      v_discrepancy.status,
      v_discrepancy.created_at;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_driver_cash_remittance(text)'::regprocedure))<>'9df42b5beeea7fe67a462e903d2ba16e' then raise exception '0058 function dependency drift: %','create_driver_cash_remittance(text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_driver_cash_remittance(p_notes text DEFAULT NULL::text)
 RETURNS TABLE(remittance_id uuid, human_code text, status text, declared_amount numeric, currency_code text, item_count integer, submitted_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_source_account public.cash_accounts%rowtype;
  v_destination_account public.cash_accounts%rowtype;
  v_remittance public.cash_remittances%rowtype;
  v_notes text;
  v_pending_movement_ids uuid[];
  v_declared_amount numeric(14, 2);
  v_item_count integer;
  v_inserted_count integer;
begin
  v_driver_id := public.rls_current_driver_id();
  v_app_user_id := public.rls_current_app_user_id();

  if v_driver_id is null or v_app_user_id is null then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  v_notes := nullif(trim(coalesce(p_notes, '')), '');

  if v_notes is not null and v_notes ~ '<[[:alpha:]/][^>]*>' then
    raise exception 'Remittance notes cannot contain HTML.'
      using errcode = '23514';
  end if;

  select *
    into v_source_account
  from elara_scoped.cash_accounts account
  where account.driver_id = v_driver_id
    and account.account_type = 'driver'
    and account.status = 'active'
  for no key update;

  if v_source_account.id is null then
    raise exception 'An active driver cash account is required to submit a cash remittance.'
      using errcode = '23503';
  end if;

  select *
    into v_destination_account
  from elara_scoped.cash_accounts account
  where account.account_type = 'central'
    and account.status = 'active'
    and account.currency_code = v_source_account.currency_code
  for no key update;

  if v_destination_account.id is null then
    raise exception 'An active central cash account is required to submit a cash remittance.'
      using errcode = '23503';
  end if;

  select
      array_agg(pending.id order by pending.occurred_at, pending.id),
      count(*)::integer,
      coalesce(round(sum(pending.amount), 2), 0)
    into
      v_pending_movement_ids,
      v_item_count,
      v_declared_amount
  from (
    select movement.cash_movement_id id,movement.available_amount amount,movement.occurred_at
    from elara_private.driver_cash_available movement
    where movement.cash_account_id=v_source_account.id and movement.available_amount>0
    order by movement.occurred_at,movement.cash_movement_id
  ) pending;

  if coalesce(v_item_count, 0) = 0 or coalesce(v_declared_amount, 0) <= 0 then
    raise exception 'No cash is pending to be remitted.'
      using errcode = '23514';
  end if;

  insert into public.cash_remittances (
    source_cash_account_id,
    destination_cash_account_id,
    driver_id,
    status,
    declared_amount,
    currency_code,
    notes,
    created_by,
    updated_by
  )
  values (
    v_source_account.id,
    v_destination_account.id,
    v_driver_id,
    'draft',
    v_declared_amount,
    v_source_account.currency_code,
    v_notes,
    v_app_user_id,
    v_app_user_id
  )
  returning * into v_remittance;

  insert into public.cash_remittance_items (
    remittance_id,
    cash_movement_id,
    service_payment_id,
    service_id,
    amount,
    description,
    created_by
  )
  select
    v_remittance.id,
    movement.id,
    movement.service_payment_id,
    movement.service_id,
    available.available_amount,
    'Driver cash remittance item',
    v_app_user_id
  from elara_scoped.cash_movements movement
  join elara_private.driver_cash_available available on available.cash_movement_id=movement.id
  where movement.id = any(v_pending_movement_ids)
  order by movement.occurred_at, movement.id;

  get diagnostics v_inserted_count = row_count;

  if v_inserted_count <> v_item_count then
    raise exception 'Cash remittance items changed during submission. Please try again.'
      using errcode = '40001';
  end if;

  update public.cash_remittances
     set status = 'prepared',
         prepared_at = now(),
         prepared_by_user_id = v_app_user_id,
         updated_by = v_app_user_id
   where id = v_remittance.id
  returning * into v_remittance;

  update public.cash_remittances
     set status = 'submitted',
         submitted_at = now(),
         submitted_by_driver_id = v_driver_id,
         updated_by = v_app_user_id
   where id = v_remittance.id
  returning * into v_remittance;

  perform public.secure_audit(
    'insert',
    'cash_remittances',
    v_remittance.id,
    v_remittance.human_code,
    null,
    to_jsonb(v_remittance),
    'Driver submitted cash remittance.',
    jsonb_build_object(
      'operation', 'driver_cash_remittance_submitted',
      'driver_id', v_driver_id,
      'source_cash_account_id', v_source_account.id,
      'destination_cash_account_id', v_destination_account.id,
      'declared_amount', v_remittance.declared_amount,
      'currency_code', v_remittance.currency_code,
      'item_count', v_item_count,
      'cash_movement_ids', v_pending_movement_ids
    ),
    v_app_user_id,
    v_driver_id
  );

  return query
    select
      v_remittance.id,
      v_remittance.human_code,
      v_remittance.status,
      v_remittance.declared_amount,
      v_remittance.currency_code,
      v_item_count,
      v_remittance.submitted_at;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_driver_expense(text,numeric,date,text,uuid)'::regprocedure))<>'76d332135c07145f5ec416008231e033' then raise exception '0058 function dependency drift: %','create_driver_expense(text,numeric,date,text,uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_driver_expense(p_category_key text, p_amount numeric, p_expense_date date, p_description text, p_service_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(expense_id uuid, human_code text, expense_date date, description text, category_id uuid, category_key text, category_name text, currency_code text, amount numeric, status text, payment_status text, reimbursable boolean, reimbursement_status text, service_id uuid, service_human_code text, vehicle_id uuid, vehicle_human_code text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_category public.expense_categories%rowtype;
  v_amount numeric(14, 2);
  v_description text;
  v_service public.services%rowtype;
  v_assignment public.service_assignments%rowtype;
  v_vehicle public.vehicles%rowtype;
  v_expense public.expenses%rowtype;
begin
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to create an expense.'
      using errcode = '42501';
  end if;

  v_app_user_id := public.rls_current_app_user_id();

  if v_app_user_id is null then
    raise exception 'A valid conductor active context is required to create an expense.'
      using errcode = '42501';
  end if;

  v_description := trim(coalesce(p_description, ''));

  if length(v_description) = 0 then
    raise exception 'Expense description cannot be empty.'
      using errcode = '23514';
  end if;

  if length(v_description) > 2000 then
    raise exception 'Expense description cannot exceed 2000 characters.'
      using errcode = '23514';
  end if;

  v_amount := round(coalesce(p_amount, 0), 2);

  if v_amount <= 0 then
    raise exception 'Expense amount must be greater than zero.'
      using errcode = '23514';
  end if;

  if p_expense_date is null then
    raise exception 'Expense date is required.'
      using errcode = '23514';
  end if;

  select *
    into v_category
  from public.expense_categories category
  where category.key = lower(trim(coalesce(p_category_key, '')))
    and category.is_active = true
  limit 1;

  if not found then
    raise exception 'Expense category is not valid.'
      using errcode = '23514';
  end if;

  if p_service_id is not null then
    select *
      into v_service
    from elara_scoped.services service
    where service.id = p_service_id
      and service.deleted_at is null;

    if not found then
      raise exception 'Service was not found or is not available.'
        using errcode = '42501';
    end if;

    select *
      into v_assignment
    from elara_scoped.service_assignments assignment
    where assignment.service_id = v_service.id
      and assignment.driver_id = v_driver_id
      and assignment.assignment_status in ('accepted', 'ended')
      and assignment.accepted_at is not null
    order by assignment.assigned_at desc, assignment.created_at desc
    limit 1;

    if not found then
      raise exception 'The selected service is not available for this driver.'
        using errcode = '42501';
    end if;

    if v_assignment.vehicle_id is not null then
      select *
        into v_vehicle
      from elara_scoped.vehicles vehicle
      where vehicle.id = v_assignment.vehicle_id
        and vehicle.inactive_at is null;
    end if;
  else
    -- If the expense is not tied to a service, attach the latest active vehicle
    -- assignment when one exists; expenses.vehicle_id remains nullable.
    select vehicle.*
      into v_vehicle
    from elara_scoped.driver_vehicle_assignments assignment
    join elara_scoped.vehicles vehicle on vehicle.id = assignment.vehicle_id
    where assignment.driver_id = v_driver_id
      and assignment.status = 'active'
      and assignment.ended_at is null
      and vehicle.inactive_at is null
    order by assignment.started_at desc, assignment.created_at desc
    limit 1;
  end if;

  insert into public.expenses (
    category_id,
    service_id,
    vehicle_id,
    driver_id,
    expense_date,
    description,
    currency_code,
    subtotal_amount,
    tax_rate,
    status,
    payment_responsibility,
    advanced_by_driver_id,
    reimbursable,
    reimbursement_status,
    created_by,
    updated_by
  ) values (
    v_category.id,
    p_service_id,
    case when v_vehicle.id is not null then v_vehicle.id else null end,
    v_driver_id,
    p_expense_date,
    v_description,
    'EUR',
    v_amount,
    0,
    'draft',
    'driver_advance',
    v_driver_id,
    true,
    'pending',
    v_app_user_id,
    v_app_user_id
  )
  returning * into v_expense;

  perform public.recalculate_expense(v_expense.id);

  select *
    into v_expense
  from elara_scoped.expenses expense
  where expense.id = v_expense.id;

  perform public.secure_audit(
    'insert',
    'expenses',
    v_expense.id,
    v_expense.human_code,
    null,
    to_jsonb(v_expense),
    'Driver created expense request.',
    jsonb_build_object(
      'operation', 'driver_expense_created',
      'category_key', v_category.key,
      'service_id', v_expense.service_id,
      'vehicle_id', v_expense.vehicle_id,
      'amount', v_expense.total_amount
    ),
    v_app_user_id,
    v_driver_id
  );

  return query
    select
      v_expense.id,
      v_expense.human_code,
      v_expense.expense_date,
      v_expense.description,
      v_category.id,
      v_category.key,
      v_category.name_es,
      v_expense.currency_code,
      v_expense.total_amount,
      v_expense.status,
      v_expense.payment_status,
      v_expense.reimbursable,
      v_expense.reimbursement_status,
      v_expense.service_id,
      v_service.human_code,
      v_expense.vehicle_id,
      v_vehicle.human_code,
      v_expense.created_at;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_driver_service_incident(uuid,text,text)'::regprocedure))<>'771d3ebb0ca08f94255a49ddc85c0af4' then raise exception '0058 function dependency drift: %','create_driver_service_incident(uuid,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_driver_service_incident(p_service_id uuid, p_incident_type text, p_description text)
 RETURNS TABLE(incident_id uuid, human_code text, service_id uuid, category_key text, category_name text, status text, severity text, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_category public.incident_categories%rowtype;
  v_service public.services%rowtype;
  v_assignment public.service_assignments%rowtype;
  v_description text;
  v_incident public.incidents%rowtype;
begin
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to report an incident.'
      using errcode = '42501';
  end if;

  v_app_user_id := public.rls_current_app_user_id();

  if v_app_user_id is null then
    raise exception 'A valid conductor active context is required to report an incident.'
      using errcode = '42501';
  end if;

  v_description := trim(coalesce(p_description, ''));

  if p_service_id is null then
    raise exception 'A valid service_id is required to report an incident.'
      using errcode = '23514';
  end if;

  if length(v_description) = 0 then
    raise exception 'Incident description cannot be empty.'
      using errcode = '23514';
  end if;

  if length(v_description) > 2000 then
    raise exception 'Incident description cannot exceed 2000 characters.'
      using errcode = '23514';
  end if;

  select *
    into v_category
  from public.incident_categories category
  where category.key = lower(trim(coalesce(p_incident_type, '')))
    and category.is_active = true
    and 'service' = any(category.applies_to)
  limit 1;

  if not found then
    raise exception 'Incident category is not valid for service incidents.'
      using errcode = '23514';
  end if;

  select *
    into v_service
  from elara_scoped.services service
  where service.id = p_service_id
    and service.deleted_at is null;

  if not found then
    raise exception 'Service was not found or is not available.'
      using errcode = '42501';
  end if;

  select *
    into v_assignment
  from elara_scoped.service_assignments assignment
  where assignment.service_id = v_service.id
    and assignment.driver_id = v_driver_id
    and (
      (
        v_service.operational_status in ('confirmed', 'in_progress')
        and assignment.assignment_status = 'accepted'
      )
      or (
        v_service.operational_status = 'completed'
        and assignment.assignment_status = 'ended'
        and assignment.accepted_at is not null
        and assignment.ended_at is not null
      )
    )
  order by assignment.assigned_at desc, assignment.created_at desc
  limit 1;

  if not found then
    raise exception 'The selected service cannot receive driver incidents.'
      using errcode = '42501';
  end if;

  insert into public.incidents (
    category_id,
    title,
    description,
    severity,
    status,
    source,
    service_id,
    driver_id,
    vehicle_id,
    customer_id,
    reported_by_driver_id,
    created_by
  ) values (
    v_category.id,
    v_category.name_es,
    v_description,
    v_category.default_severity,
    'open',
    'driver_portal',
    v_service.id,
    v_driver_id,
    v_assignment.vehicle_id,
    v_service.customer_id,
    v_driver_id,
    v_app_user_id
  )
  returning * into v_incident;

  perform public.secure_audit(
    'insert',
    'incidents',
    v_incident.id,
    v_incident.human_code,
    null,
    to_jsonb(v_incident),
    'Driver reported service incident.',
    jsonb_build_object(
      'operation', 'driver_service_incident_created',
      'service_id', v_service.id,
      'service_human_code', v_service.human_code,
      'category_key', v_category.key
    ),
    v_app_user_id,
    v_driver_id
  );

  return query
    select
      v_incident.id,
      v_incident.human_code,
      v_incident.service_id,
      v_category.key,
      v_category.name_es,
      v_incident.status,
      v_incident.severity,
      v_incident.description,
      v_incident.created_at;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_incident(uuid,text,text,text,uuid,uuid,uuid,uuid,uuid,text)'::regprocedure))<>'9f142a4ce755392f3907cdf81dbbefaf' then raise exception '0058 function dependency drift: %','create_incident(uuid,text,text,text,uuid,uuid,uuid,uuid,uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_incident(p_category_id uuid, p_title text, p_description text DEFAULT NULL::text, p_severity text DEFAULT 'medium'::text, p_service_id uuid DEFAULT NULL::uuid, p_driver_id uuid DEFAULT NULL::uuid, p_vehicle_id uuid DEFAULT NULL::uuid, p_customer_id uuid DEFAULT NULL::uuid, p_app_user_id uuid DEFAULT NULL::uuid, p_internal_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_driver uuid; v_context text; v_id uuid; v_source text;
begin
  v_actor := public.require_current_app_user();
  v_context := public.current_active_context();
  if v_context = 'conductor' then
    v_driver := public.current_driver_id();
    if p_driver_id is not null and p_driver_id <> v_driver then raise exception 'Driver incidents can only reference the current driver.' using errcode='42501'; end if;
    if p_app_user_id is not null or p_customer_id is not null then raise exception 'Driver incidents cannot reference arbitrary users or customers.' using errcode='42501'; end if;
    if p_service_id is not null and not exists (select 1 from elara_scoped.service_assignments assignment where assignment.service_id = p_service_id and assignment.driver_id = v_driver) then raise exception 'Driver incidents can only reference assigned services.' using errcode='42501'; end if;
    if p_vehicle_id is not null and not exists (select 1 from elara_scoped.driver_vehicle_assignments assignment where assignment.driver_id = v_driver and assignment.vehicle_id = p_vehicle_id and assignment.status = 'active') then raise exception 'Driver incidents can only reference their active vehicle.' using errcode='42501'; end if;
    v_source := 'driver_portal';
  elsif v_context in ('superadmin','administrativo') then
    v_source := 'administration';
  else
    raise exception 'Active context is not authorized for incidents.' using errcode='42501';
  end if;
  insert into public.incidents (category_id,title,description,severity,source,service_id,driver_id,vehicle_id,customer_id,app_user_id,reported_by_user_id,reported_by_driver_id,internal_notes,created_by,updated_by)
  values (p_category_id,p_title,p_description,coalesce(p_severity,''),v_source,p_service_id,coalesce(p_driver_id,v_driver),p_vehicle_id,p_customer_id,p_app_user_id,case when v_context <> 'conductor' then v_actor else null end,case when v_context='conductor' then v_driver else null end,p_internal_notes,v_actor,v_actor)
  returning id into v_id;
  perform public.secure_audit('insert','incidents',v_id,null,null,jsonb_build_object('category_id',p_category_id,'source',v_source),'Incident created.','{}'::jsonb,v_actor,v_driver);
  return v_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_receivable_from_service(uuid,timestamp with time zone,text)'::regprocedure))<>'2bdbfdcbad84651ef6d5b6b395a79cf5' then raise exception '0058 function dependency drift: %','create_receivable_from_service(uuid,timestamp with time zone,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_receivable_from_service(p_service_id uuid, p_due_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_service public.services%rowtype; v_fin public.service_financials%rowtype; v_id uuid;
begin
  v_actor := public.require_admin_user();
  select * into v_service from elara_scoped.services where id=p_service_id for update;
  if not found then raise exception 'Service was not found.' using errcode='23503'; end if;
  if v_service.operational_status <> 'completed' then raise exception 'Only completed services can create receivables.' using errcode='23514'; end if;
  select * into v_fin from elara_scoped.service_financials where service_id=p_service_id for update;
  if not found then raise exception 'Service financial row was not found.' using errcode='23503'; end if;
  if v_fin.pending_amount <= 0 or v_fin.financial_status = 'paid' then raise exception 'Service has no pending amount.' using errcode='23514'; end if;
  select id into v_id from elara_scoped.receivables where service_id=p_service_id and status in ('open','overdue','partial') limit 1;
  if v_id is not null then return v_id; end if;
  insert into public.receivables (service_id,service_financial_id,customer_id,status,currency_code,original_amount,pending_amount,due_at,notes,created_by,updated_by)
  values (p_service_id,v_fin.id,v_service.customer_id,'open',v_fin.currency_code,v_fin.pending_amount,v_fin.pending_amount,p_due_at,p_notes,v_actor,v_actor)
  returning id into v_id;
  perform public.secure_audit('insert', 'receivables', v_id, null, null, jsonb_build_object('service_id', p_service_id, 'amount', v_fin.pending_amount), 'Receivable created from service.', '{}'::jsonb, v_actor, null);
  return v_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='create_service(uuid,text,timestamp with time zone,text,text,text,text,text,text,text)'::regprocedure))<>'3b350add62039af0f79971c96d381ad6' then raise exception '0058 function dependency drift: %','create_service(uuid,text,timestamp with time zone,text,text,text,text,text,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.create_service(p_customer_id uuid, p_service_type text, p_scheduled_start_at timestamp with time zone, p_origin_label text, p_origin_address text, p_destination_label text, p_destination_address text, p_passenger_display_name text DEFAULT NULL::text, p_passenger_phone text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(service_id uuid, human_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_service_id uuid;
  v_human_code text;
  v_periodic_enabled boolean;
begin
  v_actor := public.require_admin_user();

  if not exists (select 1 from elara_scoped.customers where id = p_customer_id and status in ('new', 'active')) then
    raise exception 'Service customer must exist and not be blocked or inactive.' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_service_type, ''))) = 0 then raise exception 'Service type is required.' using errcode = '23514'; end if;
  if p_scheduled_start_at is null then raise exception 'scheduled_start_at is required.' using errcode = '23514'; end if;
  if length(trim(coalesce(p_origin_label, ''))) = 0 or length(trim(coalesce(p_destination_label, ''))) = 0 then
    raise exception 'Origin and destination labels are required.' using errcode = '23514';
  end if;

  if lower(trim(p_service_type)) = 'periodic' then
    select coalesce((setting.value_json #>> '{}')::boolean, false)
      into v_periodic_enabled
    from public.app_settings setting
    where setting.setting_key = 'operations.periodic_services_enabled'
      and setting.setting_scope = 'operations'
      and setting.is_active = true
    limit 1;

    if coalesce(v_periodic_enabled, false) = false then
      raise exception 'Periodic services are disabled for the MVP.' using errcode = '0A000';
    end if;
  end if;

  insert into public.services (customer_id, service_type, operational_status, scheduled_start_at, notes, requested_by_user_id, created_by, updated_by)
  values (p_customer_id, trim(p_service_type), 'pending', p_scheduled_start_at, p_notes, v_actor, v_actor, v_actor)
  returning id, public.services.human_code into v_service_id, v_human_code;

  insert into public.service_locations (service_id, location_type, label, address, sort_order, scheduled_at, created_by, updated_by)
  values
    (v_service_id, 'origin', trim(p_origin_label), nullif(trim(coalesce(p_origin_address, '')), ''), 0, p_scheduled_start_at, v_actor, v_actor),
    (v_service_id, 'destination', trim(p_destination_label), nullif(trim(coalesce(p_destination_address, '')), ''), 1, null, v_actor, v_actor);

  if length(trim(coalesce(p_passenger_display_name, ''))) > 0 then
    insert into public.service_passengers (service_id, display_name, phone, is_primary, created_by, updated_by)
    values (v_service_id, trim(p_passenger_display_name), nullif(trim(coalesce(p_passenger_phone, '')), ''), true, v_actor, v_actor);
  end if;

  insert into public.service_financials (service_id, currency_code, created_by, updated_by)
  values (v_service_id, 'EUR', v_actor, v_actor);

  perform public.secure_audit('insert', 'services', v_service_id, v_human_code, null, jsonb_build_object('service_id', v_service_id), 'Service created.', '{}'::jsonb, v_actor, null);

  service_id := v_service_id;
  human_code := v_human_code;
  return next;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='current_driver_id()'::regprocedure))<>'d680513d575fc38af7bb33fb9a341c5c' then raise exception '0058 function dependency drift: %','current_driver_id()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.current_driver_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user_id uuid;
  v_driver_id uuid;
begin
  v_user_id := public.require_role('conductor');

  select l.driver_id
    into v_driver_id
  from public.user_driver_links l
  join elara_scoped.drivers d on d.id = l.driver_id
  where l.user_id = v_user_id
    and l.status = 'active'
    and (l.ended_at is null or l.ended_at > now())
    and d.administrative_status = 'active'
  limit 1;

  if v_driver_id is null then
    raise exception 'The active conductor user is not linked to an active driver.' using errcode = '42501';
  end if;

  return v_driver_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='driver_is_active(uuid)'::regprocedure))<>'af299a8d0fc807384e791c54f1426e72' then raise exception '0058 function dependency drift: %','driver_is_active(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.driver_is_active(p_driver_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p_driver_id is not null
    and exists (
      select 1
      from elara_scoped.drivers driver
      where driver.id = p_driver_id
        and driver.administrative_status = 'active'
    );
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.bootstrap_initial_superadmin(uuid,uuid,text,text,text,text,text)'::regprocedure))<>'41b536c083cc27fad3b36ca63d4aa5a5' then raise exception '0058 function dependency drift: %','elara_private.bootstrap_initial_superadmin(uuid,uuid,text,text,text,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.bootstrap_initial_superadmin(p_request_id uuid, p_auth_user_id uuid, p_expected_email text, p_first_name text, p_last_name text, p_reason text, p_operator_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
<<bootstrap>>
declare
 email text:=lower(btrim(p_expected_email)); first_name text:=btrim(p_first_name);
 last_name text:=btrim(p_last_name); reason text:=btrim(p_reason);
 operator_reference text:=btrim(p_operator_reference); args jsonb; fingerprint text;
 au auth.users%rowtype; receipt public.audit_logs%rowtype;
 person_id uuid; app_id uuid; role_id uuid; effective_count bigint; result jsonb;
begin
 -- A SQL administration connection is required; API roles never get EXECUTE.
 if current_user<>'postgres' or auth.uid() is not null then
  raise exception 'Database owner connection without an application identity required.' using errcode='42501';
 end if;
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception 'READ COMMITTED required.' using errcode='0A000';
 end if;
 if p_request_id is null or p_request_id='00000000-0000-0000-0000-000000000000'::uuid
  or p_auth_user_id is null or p_auth_user_id='00000000-0000-0000-0000-000000000000'::uuid
  or email is null or length(email)>254 or email!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  or nullif(first_name,'') is null or length(first_name)>150
  or nullif(last_name,'') is null or length(last_name)>150
  or nullif(reason,'') is null or length(reason)>1000
  or nullif(operator_reference,'') is null or length(operator_reference)>250 then
  raise exception 'Explicit valid identity, request, names, reason and operator reference required.' using errcode='22023';
 end if;
 args:=jsonb_build_object('auth_user_id',p_auth_user_id,'email',email,'first_name',first_name,
  'last_name',last_name,'reason',reason,'operator_reference',operator_reference);
 fingerprint:=encode(extensions.digest(args::text,'sha256'),'hex');

 -- Same advisory lock as last-superadmin guards. NOWAIT table/row locks avoid
 -- cycles with ordinary writers that acquired rows before entering those guards.
 perform pg_advisory_xact_lock(451004,3003);
 lock table public.persons,public.app_users,public.user_roles,public.roles
  in share row exclusive mode nowait;

 select * into receipt from public.audit_logs
 where metadata->>'bootstrap_contract'='0052_initial_superadmin' and metadata->>'phase'='applied';
 if found then
  if receipt.request_id=p_request_id and receipt.metadata->>'fingerprint' is distinct from fingerprint then
   raise exception 'Bootstrap request payload changed.' using errcode='23505';
  end if;
  -- No write replay, even for the same payload. Recover its result by SELECT.
  raise exception 'Bootstrap permanently consumed; recover the existing receipt read-only.' using errcode='23514';
 end if;
 if exists(select 1 from public.audit_logs a where a.request_id=p_request_id
  or a.metadata->>'request_key'=p_request_id::text) then
  raise exception 'Request UUID already used.' using errcode='23505';
 end if;
 select count(*) into effective_count from public.app_users u
 where public.user_has_active_role(u.id,'superadmin');
 if effective_count<>0 then raise exception 'An effective superadmin already exists.' using errcode='23514'; end if;
 if not exists(select 1 from public.roles r where r.key='superadmin' and r.is_active) then
  raise exception 'Superadmin role must already be enabled.' using errcode='23514';
 end if;

 select * into au from auth.users where id=p_auth_user_id for update nowait;
 if not found then raise exception 'Dedicated Auth identity not found.' using errcode='23503'; end if;
 if lower(btrim(au.email)) is distinct from email or au.email_confirmed_at is null
  or au.is_anonymous is distinct from false or au.deleted_at is not null
  or au.banned_until>now() then
  raise exception 'Dedicated Auth identity is not confirmed, eligible or email-matched.' using errcode='23514';
 end if;
 if exists(select 1 from auth.users a where a.id<>au.id and lower(btrim(a.email))=bootstrap.email)
  or exists(select 1 from public.app_users u where u.auth_user_id=au.id)
  or exists(select 1 from elara_scoped.persons p where lower(btrim(p.contact_email))=bootstrap.email) then
  raise exception 'Existing application/person identity requires separate review; no adoption or reactivation.' using errcode='23514';
 end if;

 insert into public.persons(first_name,last_name,contact_email)
 values(bootstrap.first_name,bootstrap.last_name,bootstrap.email) returning id into person_id;
 insert into public.app_users(auth_user_id,person_id,status,default_context)
 values(au.id,bootstrap.person_id,'active','superadmin') returning id into app_id;
 -- No invented functional actor. The existing role trigger records its own audit.
 insert into public.user_roles(user_id,role_key,status,starts_at,ends_at,assigned_by,reason)
 values(app_id,'superadmin','active',now(),null,null,bootstrap.reason) returning id into role_id;
 result:=jsonb_build_object('state','bootstrapped','request_id',p_request_id,'auth_user_id',au.id,
  'person_id',person_id,'app_user_id',app_id,'role_id',role_id,'default_context','superadmin');

 insert into public.audit_logs(event_source,action,entity_table,entity_id,request_id,old_data,new_data,reason,metadata)
 values('system','permission_change','app_users',app_id,p_request_id,
  jsonb_build_object('effective_superadmins',0,'bootstrap_consumed',false),
  jsonb_build_object('effective_superadmins',1,'bootstrap_consumed',true,'result',result),bootstrap.reason,
  jsonb_build_object('bootstrap_contract','0052_initial_superadmin','phase','applied',
   'request_key',p_request_id,'fingerprint',fingerprint,'arguments',args,'result',result,
   'operator_reference',operator_reference,'db_session_user',session_user,'db_effective_role',current_user));
 select count(*) into effective_count from public.app_users u
 where public.user_has_active_role(u.id,'superadmin');
 if effective_count<>1 or not public.user_has_active_role(app_id,'superadmin')
  or (select count(*) from public.audit_logs a where a.metadata->>'bootstrap_contract'='0052_initial_superadmin'
    and a.metadata->>'phase'='applied')<>1 then
  raise exception 'Bootstrap postconditions failed.' using errcode='23514';
 end if;
 return result;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.cash_close_driver(uuid)'::regprocedure))<>'0e49fd00f80dd8c3f7241b68eab3681d' then raise exception '0058 function dependency drift: %','elara_private.cash_close_driver(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.cash_close_driver(p_service uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare v_driver uuid;
begin
 v_driver:=public.rls_current_driver_id();
 if v_driver is null or not exists(
  select 1 from elara_scoped.service_closures c join elara_scoped.service_assignments a on a.id=c.assignment_id
  where c.service_id=p_service and c.closure_type='completed' and c.closed_by_driver_id=v_driver
   and a.service_id=p_service and a.driver_id=v_driver and a.assignment_status='ended'
   and a.accepted_at is not null and a.accepted_by_driver_id=v_driver and a.ended_at is not null
 ) then raise exception 'Only the finishing conductor may close these financials.' using errcode='42501'; end if;
 return v_driver;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.cash_service_close(uuid,text,numeric,text,text,text,uuid,boolean,timestamp with time zone,text,uuid)'::regprocedure))<>'b94edd18b73839088ffa0269f59cde5b' then raise exception '0058 function dependency drift: %','elara_private.cash_service_close(uuid,text,numeric,text,text,text,uuid,boolean,timestamp with time zone,text,uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.cash_service_close(p_service uuid, p_result text, p_amount numeric, p_key text, p_reason text, p_notes text, p_account uuid, p_driver_mode boolean, p_paid_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_reference text DEFAULT NULL::text, p_receivable uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
 v_actor uuid; v_driver uuid; v_account public.cash_accounts%rowtype;
 v_service public.services%rowtype; v_fin public.service_financials%rowtype;
 v_rec public.receivables%rowtype; v_receipt public.audit_logs%rowtype;
 v_args jsonb; v_hash text; v_response jsonb; v_payment uuid; v_allocation uuid; v_rec_allocation uuid; v_cash uuid;
 v_amount numeric; v_initial boolean; v_result text:=lower(trim(p_result)); v_key text:=nullif(trim(p_key),'');
 v_reason text:=nullif(trim(p_reason),''); v_now timestamptz:=clock_timestamp();
begin
 v_actor:=public.rls_current_app_user_id();
 if v_actor is null then raise exception 'A valid app session is required.' using errcode='28000'; end if;
 if p_driver_mode then v_driver:=elara_private.cash_close_driver(p_service);
 else perform public.require_admin_user(); end if;
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Cash close requires READ COMMITTED.' using errcode='0A000'; end if;
 if v_key is null or length(v_key)>160 then raise exception 'A bounded request key is required.' using errcode='22023'; end if;
 if length(v_reason)>160 or length(p_notes)>2000 then raise exception 'Reason or notes exceed contract limits.' using errcode='22023'; end if;
 if v_result is null or v_result not in ('full','partial','unpaid','no_charge') then raise exception 'Invalid payment result.' using errcode='22023'; end if;
 v_args:=jsonb_build_object('service',p_service,'result',v_result,'amount',p_amount,'reason',v_reason,
  'notes',nullif(trim(p_notes),''),'account',p_account,'driver_mode',p_driver_mode,'paid_at',p_paid_at,'reference',p_reference,'receivable',p_receivable);
 v_hash:=encode(extensions.digest(v_args::text,'sha256'),'hex');
 perform pg_advisory_xact_lock(hashtextextended('0050/request/'||v_key,0));
 select * into v_receipt from public.audit_logs where metadata->>'financial_contract'='0050' and metadata->>'request_key'=v_key;
 if found then
  if v_receipt.actor_app_user_id is distinct from v_actor or v_receipt.metadata->>'fingerprint' is distinct from v_hash then
   raise exception 'Request key reused with different arguments.' using errcode='23505'; end if;
  return v_receipt.metadata->'result';
 end if;
 if v_result='no_charge' then
  if p_account is not null then raise exception 'No-charge close has no custody account.' using errcode='23514'; end if;
 elsif v_driver is not null then
  select * into v_account from elara_scoped.cash_accounts where driver_id=v_driver and account_type='driver' and status='active' for no key update;
 else
  select * into v_account from elara_scoped.cash_accounts where id=p_account for no key update;
 end if;
 -- unpaid needs no cash account; a supplied/derived account must nevertheless be valid.
 if v_result not in ('unpaid','no_charge') and v_account.id is null then raise exception 'An active cash custody account is required.' using errcode='23503'; end if;
 if v_account.id is not null and (v_account.status<>'active' or
   (not p_driver_mode and v_account.account_type not in ('central','administrative')) or
   (p_driver_mode and (v_account.account_type<>'driver' or v_account.driver_id is distinct from v_driver))) then
  raise exception 'Cash custody account is not authorized.' using errcode='23514'; end if;
 select * into v_service from elara_scoped.services where id=p_service for update;
 if not found or v_service.deleted_at is not null then raise exception 'Service not found.' using errcode='23503'; end if;
 if v_service.operational_status<>'completed' then raise exception 'Complete the operational service first.' using errcode='23514'; end if;
 select * into v_fin from elara_scoped.service_financials where service_id=p_service for update;
 if not found or v_fin.pricing_status<>'finalized' then raise exception 'Finalized pricing is required; contact administration.' using errcode='23514'; end if;
 if v_account.id is not null and v_account.currency_code<>v_fin.currency_code then raise exception 'Cash currency mismatch.' using errcode='23514'; end if;
 v_initial:=not exists(select 1 from public.audit_logs where entity_id=p_service and metadata->>'financial_contract'='0050' and metadata->>'initial_close'='true');
 if p_driver_mode and not v_initial then raise exception 'Initial financial close already resolved; only administration may collect the balance.' using errcode='23514'; end if;
 if v_result='no_charge' then
  if not v_initial then raise exception 'No-charge close already resolved.' using errcode='23514'; end if;
  if v_fin.total_amount<>0 or v_fin.paid_amount<>0 or v_fin.pending_amount<>0 or p_amount is distinct from 0::numeric
   or exists(select 1 from elara_scoped.receivables where service_id=p_service)
   or exists(select 1 from elara_scoped.service_payments where service_id=p_service) then
   raise exception 'No-charge resolution requires finalized zero pricing without payments or debt.' using errcode='23514'; end if;
 elsif v_fin.pending_amount<=0 then raise exception 'Service has no pending amount.' using errcode='23514'; end if;
 v_amount:=case when p_amount is null and v_result='full' and not p_driver_mode then v_fin.pending_amount else p_amount end;
 if v_amount is null or v_amount::text in ('NaN','Infinity','-Infinity') or v_amount<>round(v_amount,2) or v_amount<0
  or (v_result='full' and (v_amount<=0 or v_amount<>v_fin.pending_amount))
  or (v_result='partial' and (v_amount<=0 or v_amount>=v_fin.pending_amount))
  or (v_result='unpaid' and v_amount<>0) then raise exception 'Invalid received amount for payment result.' using errcode='23514'; end if;
 if v_result in ('partial','unpaid') and v_reason is null then raise exception 'A reason is required.' using errcode='23514'; end if;
 select * into v_rec from elara_scoped.receivables where service_id=p_service and status in ('open','overdue','partial') for update;
 if p_receivable is not null and v_rec.id is distinct from p_receivable then raise exception 'Receivable is no longer collectible.' using errcode='23514'; end if;
 if v_rec.id is null and v_result not in ('full','no_charge') then
  -- Open before the partial payment so original_amount preserves the initial debt.
  insert into public.receivables(service_id,service_financial_id,customer_id,status,currency_code,original_amount,pending_amount,created_by,updated_by)
  values(p_service,v_fin.id,v_service.customer_id,'open',v_fin.currency_code,v_fin.pending_amount,v_fin.pending_amount,v_actor,v_actor)
  returning * into v_rec;
 end if;
 if v_rec.id is not null and v_rec.pending_amount<>v_fin.pending_amount then raise exception 'Receivable and service balance disagree.' using errcode='23514'; end if;
 if v_amount>0 then
  update public.service_financials set updated_by=v_actor where id=v_fin.id;
  insert into public.service_payments(service_id,service_financial_id,payment_method,payment_status,amount,currency_code,paid_at,external_reference,idempotency_key,notes,created_by,updated_by)
  values(p_service,v_fin.id,'cash','completed',v_amount,v_fin.currency_code,coalesce(p_paid_at,v_now),p_reference,
   '0050:'||v_actor::text||':'||v_key,nullif(trim(p_notes),''),v_actor,v_actor) returning id into v_payment;
  -- The existing trigger is the ONLY allocation writer.
  select id into strict v_allocation from elara_scoped.service_payment_allocations
   where payment_id=v_payment and service_financial_id=v_fin.id and allocated_amount=v_amount;
  if v_rec.id is not null then
   insert into public.receivable_allocations(receivable_id,payment_id,service_payment_allocation_id,allocated_amount,created_by)
   values(v_rec.id,v_payment,v_allocation,v_amount,v_actor) returning id into v_rec_allocation;
  end if;
  insert into public.cash_movements(cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,
   service_id,service_payment_id,source_type,source_id,idempotency_key,description,created_by,actor_driver_id)
  values(v_account.id,'inflow','service_payment',v_amount,v_fin.currency_code,coalesce(p_paid_at,v_now),p_service,v_payment,
   'service_payment',v_payment,'0050:cash:'||v_payment::text,'Cash service collection',v_actor,v_driver) returning id into v_cash;
 end if;
 select * into v_fin from elara_scoped.service_financials where id=v_fin.id;
 v_response:=jsonb_build_object('service_id',p_service,'payment_result',v_result,'amount_received',v_amount,
  'total_amount',v_fin.total_amount,'paid_amount',v_fin.paid_amount,'pending_amount',v_fin.pending_amount,
  'currency_code',v_fin.currency_code,'payment_id',v_payment,'allocation_id',v_allocation,
  'receivable_id',v_rec.id,'receivable_allocation_id',v_rec_allocation,'cash_movement_id',v_cash,
  'cash_account_id',case when v_amount>0 then v_account.id end,'financial_close','resolved');
 perform public.secure_audit('payment','services',p_service,v_service.human_code,null,v_response,v_reason,
  jsonb_build_object('financial_contract','0050','request_key',v_key,'fingerprint',v_hash,
   'initial_close',v_initial,'result',v_response),v_actor,v_driver);
 return v_response;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.catalog_person(text,text,text,text,text)'::regprocedure))<>'073542c90ae31cbc0c5c003fd46dedd8' then raise exception '0058 function dependency drift: %','elara_private.catalog_person(text,text,text,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.catalog_person(p_first text, p_last text, p_phone text, p_email text, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id uuid; v_actor uuid;
begin
 v_actor:=public.require_admin_user();
 if p_first is null or p_last is null then raise exception 'First and last name are required.' using errcode='23514'; end if;
 -- All 0048 identity creators acquire contact locks in a fixed order.
 if p_email is not null then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('0048/email/'||p_email,0)); end if;
 if p_phone is not null then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('0048/phone/'||p_phone,0)); end if;
 if exists(select 1 from elara_scoped.persons p where
  (p_email is not null and lower(trim(p.contact_email))=p_email) or
  (p_phone is not null and trim(p.phone)=p_phone and lower(trim(p.first_name))=lower(p_first) and lower(trim(p.last_name))=lower(p_last))) then
  raise exception 'An evident person duplicate requires administrative review.' using errcode='23505';
 end if;
 insert into public.persons(first_name,last_name,phone,contact_email,notes,status,created_by,updated_by)
 values(p_first,p_last,p_phone,p_email,p_notes,'active',v_actor,v_actor) returning id into v_id;
 perform elara_private.catalog_audit('admin_person_created','insert','persons',v_id,null,null,
  jsonb_build_object('id',v_id,'status','active'),null);
 return v_id;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.central_0051_snapshot(uuid)'::regprocedure))<>'d96567d0aa6a867c84d272debce6067b' then raise exception '0058 function dependency drift: %','elara_private.central_0051_snapshot(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.central_0051_snapshot(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select jsonb_build_object('account',(select to_jsonb(a) from elara_scoped.cash_accounts a where a.id=p_id),
 'movements',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.cash_movements x where x.cash_account_id=p_id),
 'remittances',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.cash_remittances x where x.source_cash_account_id=p_id or x.destination_cash_account_id=p_id),
 'remittance_items',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.cash_remittance_items x where x.remittance_id in (select id from elara_scoped.cash_remittances where source_cash_account_id=p_id or destination_cash_account_id=p_id)),
 'remittance_sources',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.driver_cash_source_allocations x where x.remittance_id in (select id from elara_scoped.cash_remittances where source_cash_account_id=p_id or destination_cash_account_id=p_id)),
 'transfer_movements',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.cash_movements x where x.remittance_id in (select id from elara_scoped.cash_remittances where source_cash_account_id=p_id or destination_cash_account_id=p_id)),
 'counts',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.cash_counts x where x.cash_account_id=p_id),
 'discrepancies',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.cash_discrepancies x where x.cash_account_id=p_id),
 'expense_payments',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.expense_payments x where x.cash_account_id=p_id),
 'reimbursements',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.expense_reimbursements x where x.cash_account_id=p_id),
 'settlement_payments',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.settlement_payments x where x.cash_account_id=p_id),
 'sources',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from elara_scoped.driver_cash_source_allocations x where x.cash_account_id=p_id));
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.check_remittance_allocations()'::regprocedure))<>'56a1a64f11c69b08b3f51754bb5fef13' then raise exception '0058 function dependency drift: %','elara_private.check_remittance_allocations()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.check_remittance_allocations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id uuid; v_r public.cash_remittances%rowtype; v_reserved numeric; v_applied numeric; begin
 if TG_TABLE_NAME='cash_remittances' then v_id:=new.id; else v_id:=new.remittance_id; end if;
 if v_id is null then return null; end if;
 select * into v_r from elara_scoped.cash_remittances where id=v_id;
 if v_r.source_model_version=1 then return null; end if;
 select coalesce(sum(amount) filter(where status='reserved'),0),coalesce(sum(amount) filter(where status='applied'),0)
 into v_reserved,v_applied from elara_scoped.driver_cash_source_allocations where remittance_id=v_id;
 if exists(select 1 from elara_scoped.driver_cash_source_allocations a where a.remittance_id=v_id and a.status<>'released'
    and (a.driver_id is distinct from v_r.driver_id or a.cash_account_id is distinct from v_r.source_cash_account_id or a.currency_code<>v_r.currency_code))
  or (v_r.status in ('draft','prepared') and v_applied<>0)
  or (v_r.status in ('submitted','received') and (v_reserved<>v_r.declared_amount or v_applied<>0))
  or (v_r.status='verified' and (v_applied<>v_r.verified_amount or v_reserved<>0))
  or (v_r.status='cancelled' and (v_reserved<>0 or v_applied<>0)) then
  raise exception 'Remittance state and structural cash allocations disagree.' using errcode='23514';
 end if; return null;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.check_settlement_economics()'::regprocedure))<>'edb77a083f95be95fd22d9d123ee00cf' then raise exception '0058 function dependency drift: %','elara_private.check_settlement_economics()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.check_settlement_economics()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id uuid;v_s public.settlements%rowtype;v_gross numeric;v_driver numeric;v_elara numeric;v_cash numeric;begin
 if TG_TABLE_NAME='settlements' then v_id:=new.id;else v_id:=new.settlement_id;end if;
 if v_id is null then return null;end if;
 select * into v_s from elara_scoped.settlements where id=v_id;
 if v_s.calculation_version=1 then return null;end if;
 select coalesce(sum(gross_amount),0),coalesce(sum(driver_amount_snapshot),0),coalesce(sum(elara_amount_snapshot),0)
 into v_gross,v_driver,v_elara from elara_scoped.settlement_items where settlement_id=v_id;
 select coalesce(sum(amount),0) into v_cash from elara_scoped.driver_cash_source_allocations where settlement_id=v_id and status<>'released';
 if v_s.gross_eligible_amount<>v_gross or v_s.driver_amount<>v_driver or v_s.elara_amount<>v_elara or v_s.cash_offset_amount<>v_cash then
  raise exception 'Settlement totals must match immutable items and structural cash reservations.' using errcode='23514';end if;return null;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.company_contact_company(uuid)'::regprocedure))<>'f3848b3eda348e18918dc03685fa4a5b' then raise exception '0058 function dependency drift: %','elara_private.company_contact_company(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.company_contact_company(p_customer uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare v_customer public.customers%rowtype; v_company public.companies%rowtype;
begin
  perform public.require_admin_user();
  if p_customer is null then raise exception 'Customer UUID is required.' using errcode='22023'; end if;
  select * into v_customer from elara_scoped.customers where id=p_customer for update;
  if not found then raise exception 'Company customer is not available.' using errcode='23503'; end if;
  if v_customer.customer_type <> 'company' or v_customer.status not in ('new','active') then
    raise exception 'Company customer is incompatible.' using errcode='23514';
  end if;
  select * into v_company from elara_scoped.companies where id=v_customer.company_id for update;
  if not found or v_company.status <> 'active' then
    raise exception 'Company is not available.' using errcode='23514';
  end if;
  return v_company.id;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.control_0051_request(uuid,text,text,jsonb)'::regprocedure))<>'9efbad1f1c9a747ceaa6c82ff05cc455' then raise exception '0058 function dependency drift: %','elara_private.control_0051_request(uuid,text,text,jsonb)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.control_0051_request(p_key uuid, p_scope text, p_phase text, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare a uuid; r public.audit_logs%rowtype; h text;
begin
 if elara_private.operation_scope_enabled() and p_scope='access' and (
  (p_args->>'driver' is not null and not elara_private.operation_row_visible('drivers',(p_args->>'driver')::uuid))
  or exists(select 1 from public.audit_logs b where b.metadata->>'control_contract'='0051' and b.metadata->>'request_key'=p_key::text and b.metadata->>'phase'='begin' and not elara_private.operation_row_visible('drivers',b.entity_id))) then
  raise exception 'QA driver access cannot be prepared or replayed in real operation.' using errcode='23514';
 end if;
 a:=public.require_superadmin_user();
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required.' using errcode='0A000'; end if;
 if p_key is null then raise exception 'Request key required.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('0051/control',0));
 h:=encode(extensions.digest(p_args::text,'sha256'),'hex');
 select * into r from public.audit_logs where metadata->>'control_contract'='0051' and metadata->>'request_key'=p_key::text order by created_at,id limit 1;
 if found and (r.actor_app_user_id is distinct from a or r.metadata->>'scope' is distinct from p_scope) then
  raise exception 'Request key belongs to another actor/operation.' using errcode='23505'; end if;
 select * into r from public.audit_logs where metadata->>'control_contract'='0051' and metadata->>'request_key'=p_key::text and metadata->>'phase'=p_phase;
 if found then
  if r.metadata->>'fingerprint' is distinct from h then raise exception 'Request payload changed.' using errcode='23505'; end if;
  return r.metadata->'result';
 end if;
 return null;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.guard_cash_account_identity()'::regprocedure))<>'35cbd634b2e1cbfb2af4a1d02f5b3e08' then raise exception '0058 function dependency drift: %','elara_private.guard_cash_account_identity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.guard_cash_account_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
 if (new.driver_id is distinct from old.driver_id or new.currency_code is distinct from old.currency_code or new.account_type is distinct from old.account_type)
  and exists(select 1 from elara_scoped.cash_movements where cash_account_id=old.id) then
  raise exception 'Cash account ownership, type and currency are immutable after cash movements.' using errcode='23514';end if;
 return new;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.guard_cash_allocation()'::regprocedure))<>'33b7455fe570d833df5dca43f1ecc763' then raise exception '0058 function dependency drift: %','elara_private.guard_cash_allocation()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.guard_cash_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_source record; v_owner record; v_used numeric; v_coverage record; v_delta numeric; begin
 if TG_OP='DELETE' then raise exception 'Cash allocations are append-only.' using errcode='23514'; end if;
 perform 1 from elara_scoped.cash_accounts where id=new.cash_account_id for no key update;
 if TG_OP='UPDATE' then
  if (to_jsonb(new)-array['status','updated_at','updated_by']) is distinct from (to_jsonb(old)-array['status','updated_at','updated_by'])
    or old.status<>'reserved' or new.status not in ('applied','released') then
   raise exception 'Only reserved allocations may be applied or released; economics are immutable.' using errcode='23514';
  end if;
 end if;
 select * into v_source from elara_private.driver_cash_available where cash_movement_id=new.cash_movement_id;
 if not found or v_source.driver_id<>new.driver_id or v_source.cash_account_id<>new.cash_account_id or v_source.currency_code<>new.currency_code then
  raise exception 'Invalid, reversed or legacy-reserved cash source.' using errcode='23514';
 end if;
 if new.allocation_type='remittance' then
  select * into v_owner from elara_scoped.cash_remittances where id=new.remittance_id;
  if not found or v_owner.source_model_version<>2 or v_owner.driver_id<>new.driver_id or v_owner.source_cash_account_id<>new.cash_account_id or v_owner.currency_code<>new.currency_code
    or v_owner.status not in ('draft','prepared','submitted','received') then
   raise exception 'Allocation must match an open version 2 driver remittance.' using errcode='23514';
  end if;
 else
  select * into v_owner from elara_scoped.settlements where id=new.settlement_id;
  if not found or coalesce((to_jsonb(v_owner)->>'calculation_version')::integer,1)<>2 or v_owner.driver_id<>new.driver_id or v_owner.currency_code<>new.currency_code or v_owner.status<>'draft' then
   raise exception 'Settlement cash allocation must match a draft settlement.' using errcode='23514';
  end if;
 end if;
 select coalesce(sum(amount),0) into v_used from elara_scoped.driver_cash_source_allocations
 where cash_movement_id=new.cash_movement_id and status<>'released' and id<>new.id;
 if new.status<>'released' and v_used+new.amount>v_source.original_amount then
  raise exception 'Cash source would be overallocated.' using errcode='23514';
 end if;
 select * into v_coverage from elara_private.driver_cash_coverage where cash_account_id=new.cash_account_id;
 v_delta:=case when new.status<>'released' then new.amount else 0 end
  -case when TG_OP='UPDATE' and old.status<>'released' then old.amount else 0 end;
 if v_delta>0 and v_coverage.committed_amount+v_delta>v_coverage.book_balance then
  raise exception 'Identified cash sources require reconciliation with account movements.' using errcode='23514';end if;
 insert into elara_private.driver_cash_source_usage(cash_movement_id,original_amount)
 values(new.cash_movement_id,v_source.original_amount) on conflict do nothing;
 update elara_private.driver_cash_source_usage
 set allocated_amount=allocated_amount
   +case when new.status<>'released' then new.amount else 0 end
   -case when TG_OP='UPDATE' and old.status<>'released' then old.amount else 0 end
 where cash_movement_id=new.cash_movement_id;
 new.updated_at:=now(); return new;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.guard_cash_payment()'::regprocedure))<>'8d03b03821b2e1c4e1a8c6ec25e613ca' then raise exception '0058 function dependency drift: %','elara_private.guard_cash_payment()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.guard_cash_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_account uuid; begin
 if new.payment_status is distinct from old.payment_status or new.payment_method is distinct from old.payment_method or new.amount is distinct from old.amount or new.currency_code is distinct from old.currency_code or new.service_id is distinct from old.service_id or new.service_financial_id is distinct from old.service_financial_id then
  for v_account in select distinct m.cash_account_id from elara_scoped.cash_movements m where m.service_payment_id=old.id order by m.cash_account_id loop
   perform 1 from elara_scoped.cash_accounts where id=v_account for no key update;
  end loop;
  if exists(select 1 from elara_scoped.driver_cash_source_allocations a join elara_scoped.cash_movements m on m.id=a.cash_movement_id where m.service_payment_id=old.id and a.status<>'released') then
   raise exception 'A cash payment with active allocations cannot be changed or reversed.' using errcode='23514';
  end if;
 end if; return new;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.guard_cash_reversal()'::regprocedure))<>'36465ed1401b9bce2c3d5f12ec06c7e1' then raise exception '0058 function dependency drift: %','elara_private.guard_cash_reversal()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.guard_cash_reversal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_account uuid; begin
 if new.movement_category='reversal' then
  select cash_account_id into v_account from elara_scoped.cash_movements where id=new.original_movement_id;
  perform 1 from elara_scoped.cash_accounts where id=v_account for no key update;
  if exists(select 1 from elara_scoped.driver_cash_source_allocations a join elara_scoped.cash_movements m on m.id=new.original_movement_id
    where a.status<>'released' and (a.cash_movement_id=m.id or (a.remittance_id=m.remittance_id and m.movement_category in ('remittance_sent','remittance_received')))) then
   raise exception 'Allocated cash cannot be reversed without an explicit reconciliation policy.' using errcode='23514';
  end if;
 end if; return new;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.guard_reserved_cash_outflow()'::regprocedure))<>'2250f9adb4630393cf9e81fa4ded7eb0' then raise exception '0058 function dependency drift: %','elara_private.guard_reserved_cash_outflow()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.guard_reserved_cash_outflow()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_c record;v_own numeric:=0;begin
 if new.movement_type<>'outflow' then return new;end if;
 perform 1 from elara_scoped.cash_accounts where id=new.cash_account_id for no key update;
 select * into v_c from elara_private.driver_cash_coverage where cash_account_id=new.cash_account_id;
 if not found then return new;end if;
 if new.movement_category='remittance_sent' then
  select coalesce(sum(amount),0) into v_own from elara_scoped.driver_cash_source_allocations where remittance_id=new.remittance_id and status='applied';
 end if;
 if v_c.committed_amount-v_own>0 and v_c.book_balance-new.amount<v_c.committed_amount-v_own then
  raise exception 'Cash outflow would spend reserved cash sources.' using errcode='23514';end if;return new;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.guard_settlement_override()'::regprocedure))<>'7cb9a78b6e5d4144ecb708113d8a2f1d' then raise exception '0058 function dependency drift: %','elara_private.guard_settlement_override()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.guard_settlement_override()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
 if TG_OP='DELETE' then raise exception 'Settlement overrides use a soft lifecycle.' using errcode='23514';end if;
 perform 1 from elara_scoped.drivers where id=new.driver_id for update;
 if TG_OP='UPDATE' and exists(select 1 from elara_scoped.settlement_items where settlement_override_id=old.id)
  and (to_jsonb(new)-'status') is distinct from (to_jsonb(old)-'status') then
  raise exception 'Referenced override economic history is immutable.' using errcode='23514';end if;
 return new;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.recalculate_settlement_legacy(uuid)'::regprocedure))<>'d08cf17edc6953121b0f6a1a098a2193' then raise exception '0058 function dependency drift: %','elara_private.recalculate_settlement_legacy(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.recalculate_settlement_legacy(p_settlement_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_settlement public.settlements%rowtype;
  v_gross numeric(14, 2);
  v_deduction numeric(14, 2);
  v_adjustment numeric(14, 2);
  v_base numeric(14, 2);
  v_driver_amount numeric(14, 2);
  v_elara_amount numeric(14, 2);
  v_paid_amount numeric(14, 2);
  v_pending_amount numeric(14, 2);
  v_payment_status text;
begin
  if p_settlement_id is null then
    raise exception 'Settlement recalculation requires a settlement id.'
      using errcode = '22004';
  end if;

  select * into v_settlement
  from elara_scoped.settlements settlement
  where settlement.id = p_settlement_id
  for update;

  if not found then
    raise exception 'Settlement not found for recalculation.'
      using errcode = '23503';
  end if;

  select
    round(coalesce(sum(case when item.item_type in ('service_income', 'other') then item.gross_amount else 0 end), 0), 2),
    round(coalesce(sum(case when item.item_type in ('expense_deduction', 'other') then item.deduction_amount else 0 end), 0), 2),
    round(coalesce(sum(case when item.item_type in ('positive_adjustment', 'negative_adjustment', 'other') then item.adjustment_amount else 0 end), 0), 2)
  into v_gross, v_deduction, v_adjustment
  from elara_scoped.settlement_items item
  where item.settlement_id = p_settlement_id;

  v_base := greatest(round(v_gross - v_deduction + v_adjustment, 2), 0);

  if v_settlement.calculation_method_snapshot = 'driver_share' then
    v_driver_amount := round(v_base * v_settlement.driver_percentage / 100, 2);
    v_elara_amount := round(v_base - v_driver_amount, 2);
  else
    v_elara_amount := round(v_base * v_settlement.elara_percentage / 100, 2);
    v_driver_amount := round(v_base - v_elara_amount, 2);
  end if;

  select round(coalesce(sum(payment.amount), 0), 2)
  into v_paid_amount
  from elara_scoped.settlement_payments payment
  where payment.settlement_id = p_settlement_id
    and payment.payment_status = 'completed';

  if v_paid_amount > v_driver_amount then
    raise exception 'Completed settlement payments cannot exceed the driver amount.'
      using errcode = '23514';
  end if;

  v_pending_amount := round(v_driver_amount - v_paid_amount, 2);

  if v_settlement.status = 'cancelled' then
    v_payment_status := 'cancelled';
  elsif v_pending_amount = 0 then
    v_payment_status := 'paid';
  elsif v_paid_amount = 0 and v_driver_amount > 0 then
    v_payment_status := 'unpaid';
  elsif v_paid_amount > 0 and v_pending_amount > 0 then
    v_payment_status := 'partial';
  else
    v_payment_status := 'unpaid';
  end if;

  perform set_config('elara.settlement_recalculate', p_settlement_id::text, true);

  update public.settlements
  set gross_eligible_amount = v_gross,
      expense_deduction_amount = v_deduction,
      adjustment_amount = v_adjustment,
      calculation_base_amount = v_base,
      driver_amount = v_driver_amount,
      elara_amount = v_elara_amount,
      paid_amount = v_paid_amount,
      pending_amount = v_pending_amount,
      payment_status = v_payment_status,
      updated_at = now()
  where id = p_settlement_id;

  perform set_config('elara.settlement_recalculate', '', true);
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.service_percentage(uuid,date,text)'::regprocedure))<>'c0eddc2e204e1283cecabb1f94b745f5' then raise exception '0058 function dependency drift: %','elara_private.service_percentage(uuid,date,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.service_percentage(p_driver uuid, p_date date, p_currency text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_o public.driver_settlement_overrides%rowtype; v_r public.settlement_rules%rowtype; v_count integer; begin
 select * into v_o from elara_scoped.driver_settlement_overrides where driver_id=p_driver and currency_code=p_currency
 and status='active' and effective_from<=p_date and (effective_to is null or effective_to>=p_date);
 if found then return jsonb_build_object('source','driver_override','override_id',v_o.id,'driver_percentage',v_o.driver_percentage,'elara_percentage',v_o.elara_percentage); end if;
 select count(*) into v_count from public.settlement_rules r join elara_scoped.drivers d on d.driver_type=r.driver_type
 where d.id=p_driver and r.currency_code=p_currency and r.is_active and r.effective_from<=p_date and (r.effective_until is null or r.effective_until>=p_date);
 if v_count<>1 then return jsonb_build_object('blocker','missing_or_ambiguous_percentage_rule'); end if;
 select r.* into v_r from public.settlement_rules r join elara_scoped.drivers d on d.driver_type=r.driver_type
 where d.id=p_driver and r.currency_code=p_currency and r.is_active and r.effective_from<=p_date and (r.effective_until is null or r.effective_until>=p_date);
 return jsonb_build_object('source','settlement_rule','rule_id',v_r.id,'driver_percentage',v_r.driver_percentage,'elara_percentage',v_r.elara_percentage);
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.settlement_plan(uuid,date,date)'::regprocedure))<>'7a49b5818b131e2d2533444e7cf8d121' then raise exception '0058 function dependency drift: %','elara_private.settlement_plan(uuid,date,date)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.settlement_plan(p_driver uuid, p_start date, p_end date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_d public.drivers%rowtype; v_r public.settlement_rules%rowtype; v_currency text; v_s record; v_percentage jsonb;
 v_reason text; v_items jsonb:='[]';v_excluded jsonb:='[]';v_blockers jsonb:='[]';v_warnings jsonb:='[]';v_reimbursements jsonb;
 v_gross numeric:=0;v_earnings numeric:=0;v_elara numeric:=0;v_cash numeric:=0;v_offset numeric:=0;v_driver_item numeric; begin
 select * into v_d from elara_scoped.drivers where id=p_driver;
 if not found or v_d.administrative_status<>'active' then v_blockers:=v_blockers||jsonb_build_array('active_driver_required'); end if;
 if p_start is null or p_end is null or p_end<p_start then v_blockers:=v_blockers||jsonb_build_array('invalid_period');
 elsif (v_d.driver_type='internal_driver' and (p_start<>date_trunc('month',p_start)::date or p_end<>(p_start+interval '1 month - 1 day')::date))
 or (v_d.driver_type='external_collaborator' and (extract(isodow from p_start)<>1 or p_end<>p_start+6)) then
  v_blockers:=v_blockers||jsonb_build_array('invalid_natural_period');
 end if;
 select currency_code into v_currency from elara_scoped.cash_accounts where driver_id=p_driver and account_type='driver' and status='active';
 if v_currency is null then
  select case when count(distinct currency_code)=1 then min(currency_code) end into v_currency from (
   select r.currency_code from public.settlement_rules r where r.driver_type=v_d.driver_type and r.is_active and r.effective_from<=p_end and (r.effective_until is null or r.effective_until>=p_start)
   union select o.currency_code from elara_scoped.driver_settlement_overrides o where o.driver_id=p_driver and o.status='active' and o.effective_from<=p_end and (o.effective_to is null or o.effective_to>=p_start)
  ) currencies;
  if v_currency is null then v_blockers:=v_blockers||jsonb_build_array('missing_or_ambiguous_currency');end if;
 end if;
 -- Header rule supplies type/frequency/currency metadata. Each service resolves its own dated economic rule/override.
 select * into v_r from public.settlement_rules r where r.driver_type=v_d.driver_type and r.currency_code=v_currency
 order by (r.is_active and r.effective_from<=p_start and (r.effective_until is null or r.effective_until>=p_end)) desc,r.effective_from desc,r.id limit 1;
 if not found then v_blockers:=v_blockers||jsonb_build_array('missing_rule_metadata'); end if;
 if exists(select 1 from elara_scoped.settlements where driver_id=p_driver and status in ('draft','generated','submitted','approved') and period_start<=p_end and period_end>=p_start) then
  v_blockers:=v_blockers||jsonb_build_array('overlapping_active_settlement');
 end if;
 for v_s in
  select s.id,s.human_code,s.operational_status,f.id financial_id,f.pricing_status,f.total_amount,f.currency_code,f.financial_status,f.paid_amount,f.pending_amount,
   c.id closure_id,c.assignment_id closure_assignment_id,(c.closed_at at time zone 'Europe/Madrid')::date economic_date,
   a.id assignment_id,a.driver_id assignment_driver_id,a.assignment_status,a.accepted_at,
   (select count(*) from elara_scoped.service_assignments x where x.service_id=s.id and x.assignment_status in ('accepted','ended') and x.accepted_at is not null) assignment_count
  from elara_scoped.services s left join elara_scoped.service_financials f on f.service_id=s.id
  left join elara_scoped.service_closures c on c.service_id=s.id
  left join elara_scoped.service_assignments a on a.id=c.assignment_id and a.service_id=s.id
  where s.deleted_at is null and exists(select 1 from elara_scoped.service_assignments x where x.service_id=s.id and x.driver_id=p_driver)
  order by c.closed_at,s.id
 loop
  v_reason:=null;
  if v_s.economic_date is not null and (v_s.economic_date<p_start or v_s.economic_date>p_end) then v_reason:='outside_period';
  elsif v_s.operational_status<>'completed' then v_reason:='service_not_completed';
  elsif v_s.closure_id is null or v_s.assignment_id is null then
   v_reason:='missing_inequivalent_closure_assignment';v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('service_id',v_s.id,'reason',v_reason));
  elsif v_s.assignment_count<>1 or v_s.accepted_at is null or v_s.assignment_status not in ('accepted','ended') then
   v_reason:='ambiguous_or_invalid_economic_assignment';v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('service_id',v_s.id,'reason',v_reason));
  elsif v_s.assignment_driver_id<>p_driver then v_reason:='other_economic_driver';
  elsif v_s.pricing_status is distinct from 'finalized' or coalesce(v_s.total_amount,0)<=0 then v_reason:='finalized_positive_price_required';
  elsif v_s.currency_code<>v_currency then v_reason:='currency_mismatch';v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('service_id',v_s.id,'reason',v_reason));
  elsif exists(select 1 from elara_scoped.settlement_items where item_type='service_income' and service_id=v_s.id) then v_reason:='service_entitlement_already_consumed';
  end if;
  if v_reason is null then
   v_percentage:=elara_private.service_percentage(p_driver,v_s.economic_date,v_currency);
   if v_percentage ? 'blocker' then v_reason:=v_percentage->>'blocker';v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('service_id',v_s.id,'reason',v_reason)); end if;
  end if;
  if v_reason is not null then
   v_excluded:=v_excluded||jsonb_build_array(jsonb_build_object('service_id',v_s.id,'human_code',v_s.human_code,'reason',v_reason));continue;
  end if;
  v_driver_item:=round(v_s.total_amount*(v_percentage->>'driver_percentage')::numeric/100,2);
  v_gross:=v_gross+v_s.total_amount;v_earnings:=v_earnings+v_driver_item;v_elara:=v_elara+v_s.total_amount-v_driver_item;
  v_items:=v_items||jsonb_build_array(jsonb_build_object('service_id',v_s.id,'human_code',v_s.human_code,'assignment_id',v_s.assignment_id,'closure_id',v_s.closure_id,
   'financial_id',v_s.financial_id,'economic_date',v_s.economic_date,'service_price',v_s.total_amount,'percentage',v_percentage,
   'driver_amount',v_driver_item,'elara_amount',v_s.total_amount-v_driver_item,'currency_code',v_currency,
   'cx_c',jsonb_build_object('financial_status',v_s.financial_status,'paid_amount',v_s.paid_amount,'pending_amount',v_s.pending_amount)));
 end loop;
 select coalesce(sum(a.available_amount),0) into v_cash from elara_private.driver_cash_available a join elara_scoped.cash_accounts c on c.id=a.cash_account_id
 where a.driver_id=p_driver and a.currency_code=v_currency and c.status='active';
 if v_cash>(select coalesce(sum(greatest(x.book_balance-x.committed_amount,0)),0) from elara_private.driver_cash_coverage x join elara_scoped.cash_accounts c on c.id=x.cash_account_id where c.driver_id=p_driver and c.status='active' and c.currency_code=v_currency) then
  v_blockers:=v_blockers||jsonb_build_array('cash_sources_require_reconciliation_with_account_movements');end if;
 v_offset:=least(v_earnings,v_cash);
 if exists(select 1 from elara_scoped.cash_remittances r where r.driver_id=p_driver and r.source_model_version=1 and r.status<>'cancelled') then
  v_warnings:=v_warnings||jsonb_build_array('legacy_remittance_sources_excluded_without_reconstructing_differences');
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('expense_id',e.id,'human_code',e.human_code,'amount',e.total_amount,'currency_code',e.currency_code,'reimbursement_status',e.reimbursement_status)), '[]') into v_reimbursements
 from elara_scoped.expenses e where e.advanced_by_driver_id=p_driver and e.payment_responsibility='driver_advance' and e.status='approved' and e.reimbursable;
 return jsonb_build_object('driver',jsonb_build_object('id',v_d.id,'human_code',v_d.human_code,'type',v_d.driver_type),
 'period_start',p_start,'period_end',p_end,'timezone','Europe/Madrid','currency_code',v_currency,'header_rule',to_jsonb(v_r),
 'percentage_source','per_service','eligible_services',v_items,'excluded_services',v_excluded,'gross_service_amount',v_gross,
 'driver_earnings_amount',v_earnings,'elara_amount',v_elara,'compensable_cash_available',v_cash,'cash_offset_proposed',v_offset,
 'remaining_cash_to_remit',v_cash-v_offset,'payable_amount',v_earnings-v_offset,'reimbursements_informational',v_reimbursements,'warnings',v_warnings,'blockers',v_blockers);
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.sync_remittance_item_allocation()'::regprocedure))<>'88f6c31caef294824fa4b8dcc004e500' then raise exception '0058 function dependency drift: %','elara_private.sync_remittance_item_allocation()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.sync_remittance_item_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_r public.cash_remittances%rowtype; v_m public.cash_movements%rowtype; begin
 select * into v_r from elara_scoped.cash_remittances where id=case when TG_OP='DELETE' then old.remittance_id else new.remittance_id end;
 if v_r.source_model_version=1 then return null; end if;
 if TG_OP<>'INSERT' then
  update public.driver_cash_source_allocations set status='released',updated_by=coalesce(public.rls_current_app_user_id(),v_r.created_by)
   where remittance_id=old.remittance_id and cash_movement_id=old.cash_movement_id and status='reserved';
 end if;
 if TG_OP<>'DELETE' then
  select * into v_m from elara_scoped.cash_movements where id=new.cash_movement_id;
  insert into public.driver_cash_source_allocations(cash_movement_id,driver_id,cash_account_id,currency_code,allocation_type,remittance_id,amount,status,created_by,updated_by)
  values(v_m.id,v_r.driver_id,v_r.source_cash_account_id,v_r.currency_code,'remittance',v_r.id,new.amount,'reserved',new.created_by,new.created_by);
 end if; return null;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.verify_cash_remittance_transfer(uuid,numeric)'::regprocedure))<>'6b78b19e80136328dc5c8cb084c5c613' then raise exception '0058 function dependency drift: %','elara_private.verify_cash_remittance_transfer(uuid,numeric)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.verify_cash_remittance_transfer(p_remittance_id uuid, p_verified_amount numeric)
 RETURNS TABLE(remittance_id uuid, human_code text, status text, declared_amount numeric, verified_amount numeric, difference_amount numeric, currency_code text, verified_at timestamp with time zone, verified_by_user_id uuid, driver_id uuid, driver_human_code text, driver_outflow_movement_id uuid, central_inflow_movement_id uuid, discrepancy_id uuid, discrepancy_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_verified_amount numeric(14, 2);
  v_difference_amount numeric(14, 2);
  v_now timestamptz := now();
  v_remittance_before public.cash_remittances%rowtype;
  v_remittance_after public.cash_remittances%rowtype;
  v_source_account public.cash_accounts%rowtype;
  v_destination_account public.cash_accounts%rowtype;
  v_existing_discrepancy public.cash_discrepancies%rowtype;
  v_discrepancy public.cash_discrepancies%rowtype;
  v_driver_human_code text;
  v_driver_outflow_movement_id uuid;
  v_central_inflow_movement_id uuid;
begin
  v_actor_id := public.require_admin_user();

  if p_remittance_id is null then
    raise exception 'Cash remittance id is required.'
      using errcode = '23502';
  end if;

  if p_verified_amount is null then
    raise exception 'Verified amount is required.'
      using errcode = '23502';
  end if;

  if p_verified_amount < 0 then
    raise exception 'Verified amount cannot be negative.'
      using errcode = '23514';
  end if;

  if p_verified_amount <> round(p_verified_amount, 2) then
    raise exception 'Verified amount must use at most two decimal places.'
      using errcode = '23514';
  end if;

  v_verified_amount := round(p_verified_amount, 2);

  if v_verified_amount <= 0 then
    raise exception 'Verified amount must be greater than zero to create remittance cash movements.'
      using errcode = '23514';
  end if;

  select *
    into v_remittance_before
  from elara_scoped.cash_remittances remittance
  where remittance.id = p_remittance_id
  for no key update;

  if not found then
    raise exception 'Cash remittance was not found.'
      using errcode = '23503';
  end if;

  if v_remittance_before.status = 'verified' then
    raise exception 'Cash remittance % is already verified.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.status = 'cancelled' then
    raise exception 'Cancelled cash remittance % cannot be verified.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.status <> 'received' then
    raise exception 'Cash remittance % cannot be verified from status %.', v_remittance_before.human_code, v_remittance_before.status
      using errcode = '23514';
  end if;

  if v_remittance_before.received_at is null
     or v_remittance_before.received_by_user_id is null then
    raise exception 'Cash remittance % must be received before verification.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.verified_at is not null
     or v_remittance_before.verified_by_user_id is not null
     or v_remittance_before.verified_amount is not null then
    raise exception 'Cash remittance % already has verification metadata.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.declared_amount < 0 then
    raise exception 'Cash remittance % has an invalid declared amount.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  select *
    into v_source_account
  from elara_scoped.cash_accounts account
  where account.id = v_remittance_before.source_cash_account_id
  for no key update;

  if not found then
    raise exception 'Cash remittance % references a missing source cash account.', v_remittance_before.human_code
      using errcode = '23503';
  end if;

  select *
    into v_destination_account
  from elara_scoped.cash_accounts account
  where account.id = v_remittance_before.destination_cash_account_id
  for no key update;

  if not found then
    raise exception 'Cash remittance % references a missing destination cash account.', v_remittance_before.human_code
      using errcode = '23503';
  end if;

  if v_source_account.id = v_destination_account.id then
    raise exception 'Cash remittance % must use distinct cash accounts.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_source_account.status <> 'active'
     or v_destination_account.status <> 'active' then
    raise exception 'Cash remittance % requires active source and destination cash accounts.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_source_account.currency_code <> v_remittance_before.currency_code
     or v_destination_account.currency_code <> v_remittance_before.currency_code then
    raise exception 'Cash remittance % currency must match source and destination cash accounts.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_source_account.account_type <> 'driver' then
    raise exception 'Cash remittance % must originate from a driver cash account.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_destination_account.account_type <> 'central' then
    raise exception 'Cash remittance % must be received into the central cash account.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.driver_id is null
     or v_source_account.driver_id is distinct from v_remittance_before.driver_id then
    raise exception 'Driver cash remittance % must be linked to its source driver account.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.submitted_by_driver_id is null
     or v_remittance_before.submitted_by_driver_id is distinct from v_remittance_before.driver_id then
    raise exception 'Driver cash remittance % must have the submitting driver recorded.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from elara_scoped.cash_movements movement
    where movement.remittance_id = v_remittance_before.id
      and movement.movement_category in ('remittance_sent', 'remittance_received')
  ) then
    raise exception 'Cash remittance % already has remittance cash movements.', v_remittance_before.human_code
      using errcode = '23505';
  end if;

  v_difference_amount := round(v_verified_amount - v_remittance_before.declared_amount, 2);

  update public.cash_remittances remittance
     set status = 'verified',
         verified_amount = v_verified_amount,
         verified_at = v_now,
         verified_by_user_id = v_actor_id,
         updated_by = v_actor_id
   where remittance.id = v_remittance_before.id
     and remittance.status = 'received'
  returning * into v_remittance_after;

  if not found then
    raise exception 'Cash remittance % could not be verified because its status changed concurrently.', v_remittance_before.human_code
      using errcode = '40001';
  end if;

  insert into public.cash_movements (
    cash_account_id,
    movement_type,
    movement_category,
    amount,
    currency_code,
    occurred_at,
    remittance_id,
    source_type,
    source_id,
    idempotency_key,
    description,
    metadata,
    created_by,
    actor_driver_id
  )
  values (
    v_remittance_after.source_cash_account_id,
    'outflow',
    'remittance_sent',
    v_verified_amount,
    v_remittance_after.currency_code,
    v_now,
    v_remittance_after.id,
    'cash_remittance',
    v_remittance_after.id,
    'cash_remittance_verified:' || v_remittance_after.id::text || ':driver_outflow',
    'Driver cash remittance sent after administrative verification.',
    jsonb_build_object(
      'operation', 'admin_cash_remittance_verified',
      'remittance_id', v_remittance_after.id,
      'human_code', v_remittance_after.human_code
    ),
    v_actor_id,
    v_remittance_after.driver_id
  )
  returning id into v_driver_outflow_movement_id;

  insert into public.cash_movements (
    cash_account_id,
    movement_type,
    movement_category,
    amount,
    currency_code,
    occurred_at,
    remittance_id,
    source_type,
    source_id,
    idempotency_key,
    description,
    metadata,
    created_by,
    actor_driver_id
  )
  values (
    v_remittance_after.destination_cash_account_id,
    'inflow',
    'remittance_received',
    v_verified_amount,
    v_remittance_after.currency_code,
    v_now,
    v_remittance_after.id,
    'cash_remittance',
    v_remittance_after.id,
    'cash_remittance_verified:' || v_remittance_after.id::text || ':central_inflow',
    'Central cash remittance received after administrative verification.',
    jsonb_build_object(
      'operation', 'admin_cash_remittance_verified',
      'remittance_id', v_remittance_after.id,
      'human_code', v_remittance_after.human_code
    ),
    v_actor_id,
    v_remittance_after.driver_id
  )
  returning id into v_central_inflow_movement_id;

  select *
    into v_existing_discrepancy
  from elara_scoped.cash_discrepancies discrepancy
  where discrepancy.discrepancy_type = 'remittance'
    and discrepancy.remittance_id = v_remittance_after.id
    and discrepancy.status in ('open', 'under_review')
  order by discrepancy.created_at, discrepancy.id
  limit 1
  for no key update;

  if found then
    update public.cash_discrepancies discrepancy
       set expected_amount = v_remittance_after.declared_amount,
           actual_amount = v_verified_amount,
           difference_amount = v_difference_amount,
           status = 'under_review',
           updated_by = v_actor_id
     where discrepancy.id = v_existing_discrepancy.id
    returning * into v_discrepancy;
  elsif v_difference_amount <> 0 then
    insert into public.cash_discrepancies (
      discrepancy_type,
      cash_account_id,
      remittance_id,
      expected_amount,
      actual_amount,
      difference_amount,
      currency_code,
      status,
      reason_code,
      reason_details,
      created_by,
      updated_by
    )
    values (
      'remittance',
      v_remittance_after.source_cash_account_id,
      v_remittance_after.id,
      v_remittance_after.declared_amount,
      v_verified_amount,
      v_difference_amount,
      v_remittance_after.currency_code,
      'open',
      'admin_verification_difference',
      U&'Diferencia detectada durante la verificaci\00F3n administrativa de la rendici\00F3n.',
      v_actor_id,
      v_actor_id
    )
    returning * into v_discrepancy;

    update public.cash_discrepancies discrepancy
       set status = 'under_review',
           updated_by = v_actor_id
     where discrepancy.id = v_discrepancy.id
    returning * into v_discrepancy;
  end if;

  select driver.human_code
    into v_driver_human_code
  from elara_scoped.drivers driver
  where driver.id = v_remittance_after.driver_id;

  perform public.secure_audit(
    'status_change',
    'cash_remittances',
    v_remittance_after.id,
    v_remittance_after.human_code,
    to_jsonb(v_remittance_before),
    to_jsonb(v_remittance_after),
    'Admin cash remittance verified.',
    jsonb_build_object(
      'operation', 'admin_cash_remittance_verified',
      'remittance_id', v_remittance_after.id,
      'human_code', v_remittance_after.human_code,
      'driver_id', v_remittance_after.driver_id,
      'declared_amount', v_remittance_after.declared_amount,
      'verified_amount', v_verified_amount,
      'difference_amount', v_difference_amount,
      'currency_code', v_remittance_after.currency_code,
      'driver_outflow_movement_id', v_driver_outflow_movement_id,
      'central_inflow_movement_id', v_central_inflow_movement_id,
      'discrepancy_id', v_discrepancy.id,
      'verified_by_app_user_id', v_actor_id
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_remittance_after.id,
      v_remittance_after.human_code,
      v_remittance_after.status,
      v_remittance_after.declared_amount,
      v_remittance_after.verified_amount,
      v_difference_amount,
      v_remittance_after.currency_code,
      v_remittance_after.verified_at,
      v_remittance_after.verified_by_user_id,
      v_remittance_after.driver_id,
      v_driver_human_code,
      v_driver_outflow_movement_id,
      v_central_inflow_movement_id,
      v_discrepancy.id,
      v_discrepancy.status;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.write_service_status_history()'::regprocedure))<>'740f8bb8cb8f93c574c476c840cb9abc' then raise exception '0058 function dependency drift: %','elara_private.write_service_status_history()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION elara_private.write_service_status_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_user uuid;
  v_driver uuid;
  v_context text;
  v_assignment uuid;
  v_metadata jsonb := pg_catalog.jsonb_build_object('source', 'service_status_transition_trigger');
begin
  v_user := public.rls_current_app_user_id();
  v_context := public.rls_current_active_context();
  if v_user is not null then
    v_metadata := v_metadata || pg_catalog.jsonb_build_object(
      'session_id', public.current_auth_session_id(), 'active_context', v_context);
    if v_context = 'conductor' then
      v_driver := public.rls_current_driver_id();
      -- Do not silently misattribute a conductor without a valid driver link.
      if v_driver is null then
        raise exception 'A valid conductor identity is required for status history.' using errcode = '42501';
      end if;
      v_user := null;
    end if;
  elsif auth.uid() is not null then
    raise exception 'A valid app session is required for status history.' using errcode = '28000';
  end if;

  select a.id into v_assignment
  from elara_scoped.service_assignments a
  where a.service_id = new.id
    and a.assignment_status in ('pending_acceptance', 'accepted', 'reassignment_required')
    and a.ended_at is null
    and (v_driver is null or a.driver_id = v_driver);

  if v_driver is not null and v_assignment is not null then
    if old.operational_status = 'confirmed' and new.operational_status = 'in_progress' then
      v_metadata := v_metadata || pg_catalog.jsonb_build_object('driver_stage', 'on_way');
    elsif old.operational_status = 'in_progress' and new.operational_status = 'completed' then
      v_metadata := v_metadata || pg_catalog.jsonb_build_object('driver_stage', 'finished');
    end if;
  end if;

  insert into public.service_status_history
    (service_id, from_status, to_status, changed_at, changed_by_user_id,
     changed_by_driver_id, assignment_id, reason, metadata)
  values
    (new.id, old.operational_status, new.operational_status, pg_catalog.clock_timestamp(),
     v_user, v_driver, v_assignment, null, v_metadata);
  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='expense_is_locked_by_settlement(uuid)'::regprocedure))<>'96487459f37230c4ad00678cf92e6158' then raise exception '0058 function dependency drift: %','expense_is_locked_by_settlement(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.expense_is_locked_by_settlement(p_expense_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from elara_scoped.settlement_items item
    join elara_scoped.settlements settlement on settlement.id = item.settlement_id
    where item.expense_id = p_expense_id
      and item.item_type = 'expense_deduction'
      and settlement.status in ('generated', 'submitted', 'approved')
  );
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='finalize_service_pricing(uuid,numeric,numeric,text)'::regprocedure))<>'fcc794fc51542b947eac1ad37db97f44' then raise exception '0058 function dependency drift: %','finalize_service_pricing(uuid,numeric,numeric,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.finalize_service_pricing(p_service_id uuid, p_base_amount numeric, p_tax_rate numeric DEFAULT NULL::numeric, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_fin public.service_financials%rowtype;
  v_tax_rate numeric(7,4);
begin
  v_actor := public.require_admin_user();
  if p_base_amount is null or p_base_amount < 0 then raise exception 'Base amount must be non-negative.' using errcode = '23514'; end if;

  select * into v_fin from elara_scoped.service_financials where service_id = p_service_id for update;
  if not found then raise exception 'Service financial row was not found.' using errcode = '23503'; end if;
  if v_fin.pricing_status = 'finalized' then raise exception 'Service pricing is already finalized.' using errcode = '23514'; end if;

  v_tax_rate := p_tax_rate;
  if v_tax_rate is null then
    select (setting.value_json #>> '{}')::numeric into v_tax_rate
    from public.app_settings setting
    where setting.setting_key = 'finance.default_tax_rate' and setting.setting_scope = 'finance' and setting.is_active = true
    limit 1;
  end if;
  v_tax_rate := coalesce(v_tax_rate, 0);

  delete from elara_scoped.service_price_components where service_financial_id = v_fin.id;
  insert into public.service_price_components (service_financial_id, component_type, label, quantity, unit_amount, line_amount, sort_order, created_by, updated_by)
  values (v_fin.id, 'base_fare', 'Base service price', 1, round(p_base_amount,2), round(p_base_amount,2), 0, v_actor, v_actor);

  update public.service_financials
     set tax_rate = round(v_tax_rate, 4), pricing_status = 'finalized', finalized_at = now(), finalized_by = v_actor, notes = coalesce(p_notes, notes), updated_by = v_actor
   where id = v_fin.id;

  perform public.recalculate_service_financial(v_fin.id);
  perform public.secure_audit('update', 'service_financials', v_fin.id, null, to_jsonb(v_fin), jsonb_build_object('pricing_status','finalized'), 'Service pricing finalized.', '{}'::jsonb, v_actor, null);
  return v_fin.id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='generate_settlement(uuid,date,date,text)'::regprocedure))<>'38d11ba57bb76217b964dd2d4114bd39' then raise exception '0058 function dependency drift: %','generate_settlement(uuid,date,date,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.generate_settlement(p_driver_id uuid, p_period_start date, p_period_end date, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid;v_plan jsonb;v_id uuid;v_item jsonb;v_source record;v_remaining numeric;v_rule public.settlement_rules%rowtype;begin
 v_actor:=public.require_admin_user();
 if p_notes ~ '<[[:alpha:]/][^>]*>' then raise exception 'Settlement notes cannot contain HTML.' using errcode='23514';end if;
 perform 1 from elara_scoped.drivers where id=p_driver_id for update;
 -- Account before sources: shared with remittance. No central-account lock is needed for offset.
 perform 1 from elara_scoped.cash_accounts where driver_id=p_driver_id and account_type='driver' order by id for no key update;
 perform 1 from elara_scoped.settlements where driver_id=p_driver_id order by id for update;
 -- Parent service locks also serialize competing entitlement claims and child FK insertion.
 perform 1 from elara_scoped.services s where exists(select 1 from elara_scoped.service_assignments a where a.service_id=s.id and a.driver_id=p_driver_id) order by s.id for update;
 perform 1 from elara_scoped.service_assignments a where exists(select 1 from elara_scoped.service_assignments x where x.service_id=a.service_id and x.driver_id=p_driver_id) order by a.id for update;
 perform 1 from elara_scoped.service_closures c where exists(select 1 from elara_scoped.service_assignments a where a.service_id=c.service_id and a.driver_id=p_driver_id) order by c.id for update;
 perform 1 from elara_scoped.service_financials f where exists(select 1 from elara_scoped.service_assignments a where a.service_id=f.service_id and a.driver_id=p_driver_id) order by f.id for update;
 perform 1 from public.settlement_rules r where r.driver_type=(select driver_type from elara_scoped.drivers where id=p_driver_id) order by r.id for share;
 perform 1 from elara_scoped.driver_settlement_overrides where driver_id=p_driver_id order by id for share;
 v_plan:=elara_private.settlement_plan(p_driver_id,p_period_start,p_period_end);
 if jsonb_array_length(v_plan->'blockers')>0 then raise exception 'Settlement generation blocked: %',v_plan->'blockers' using errcode='23514';end if;
 if jsonb_array_length(v_plan->'eligible_services')=0 then raise exception 'No eligible unconsumed completed services.' using errcode='23514';end if;
 select * into v_rule from public.settlement_rules where id=(v_plan->'header_rule'->>'id')::uuid;
 insert into public.settlements(driver_id,settlement_rule_id,driver_type_snapshot,frequency_snapshot,calculation_method_snapshot,period_start,period_end,currency_code,driver_percentage,elara_percentage,status,notes,created_by,updated_by)
 values(p_driver_id,v_rule.id,v_rule.driver_type,v_rule.frequency,v_rule.calculation_method,p_period_start,p_period_end,v_rule.currency_code,v_rule.driver_percentage,v_rule.elara_percentage,'draft',p_notes,v_actor,v_actor) returning id into v_id;
 for v_item in select value from jsonb_array_elements(v_plan->'eligible_services') loop
  insert into public.settlement_items(settlement_id,item_type,service_id,service_assignment_id,service_financial_id,settlement_override_id,percentage_source,description,occurred_on,gross_amount,driver_percentage_snapshot,elara_percentage_snapshot,snapshot_data,created_by)
  values(v_id,'service_income',(v_item->>'service_id')::uuid,(v_item->>'assignment_id')::uuid,(v_item->>'financial_id')::uuid,(v_item->'percentage'->>'override_id')::uuid,v_item->'percentage'->>'source',
   'Service '||(v_item->>'human_code'),(v_item->>'economic_date')::date,(v_item->>'service_price')::numeric,(v_item->'percentage'->>'driver_percentage')::numeric,(v_item->'percentage'->>'elara_percentage')::numeric,v_item,v_actor);
 end loop;
 v_remaining:=(v_plan->>'cash_offset_proposed')::numeric;
 for v_source in select a.* from elara_private.driver_cash_available a join elara_scoped.cash_accounts c on c.id=a.cash_account_id
  where a.driver_id=p_driver_id and a.currency_code=v_rule.currency_code and c.status='active' and a.available_amount>0 order by a.occurred_at,a.cash_movement_id loop
  exit when v_remaining=0;
  insert into public.driver_cash_source_allocations(cash_movement_id,driver_id,cash_account_id,currency_code,allocation_type,settlement_id,amount,status,created_by,updated_by)
  values(v_source.cash_movement_id,p_driver_id,v_source.cash_account_id,v_rule.currency_code,'settlement_offset',v_id,least(v_source.available_amount,v_remaining),'reserved',v_actor,v_actor);
  v_remaining:=greatest(v_remaining-v_source.available_amount,0);
 end loop;
 if v_remaining<>0 then raise exception 'Cash availability changed during generation.' using errcode='40001';end if;
 perform public.recalculate_settlement(v_id);
 update public.settlements set status='generated',generated_at=now(),updated_by=v_actor where id=v_id;
 perform public.secure_audit('insert','settlements',v_id,(select human_code from elara_scoped.settlements where id=v_id),null,(select to_jsonb(s) from elara_scoped.settlements s where id=v_id),
 'Settlement generated from unique service entitlements and shared cash sources.',jsonb_build_object('operation','admin_settlement_generated','calculation_version',2,'plan',v_plan),v_actor,p_driver_id);
 return v_id;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_cash_discrepancies(text,text,uuid,text,integer,integer)'::regprocedure))<>'df4f3d011f4f5bdcaa7b9cefbb29af02' then raise exception '0058 function dependency drift: %','get_admin_cash_discrepancies(text,text,uuid,text,integer,integer)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_cash_discrepancies(p_status text DEFAULT NULL::text, p_type text DEFAULT NULL::text, p_driver_id uuid DEFAULT NULL::uuid, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(discrepancy_id uuid, human_code text, discrepancy_type text, status text, expected_amount numeric, actual_amount numeric, difference_amount numeric, currency_code text, reason_code text, reason_details text, opened_at timestamp with time zone, created_at timestamp with time zone, remittance_id uuid, remittance_human_code text, cash_count_id uuid, cash_count_human_code text, driver_id uuid, driver_human_code text, driver_name text, total_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_status text;
  v_type text;
  v_search text;
  v_limit integer;
  v_offset integer;
begin
  v_actor_id := public.require_admin_user();
  v_status := nullif(trim(coalesce(p_status, '')), '');
  v_type := nullif(trim(coalesce(p_type, '')), '');
  v_search := lower(trim(coalesce(p_search, '')));
  v_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  if v_status is not null
     and v_status not in ('open', 'under_review', 'resolved', 'cancelled') then
    raise exception 'Invalid cash discrepancy status filter.'
      using errcode = '23514';
  end if;

  if v_type is not null
     and v_type not in ('remittance', 'cash_count') then
    raise exception 'Invalid cash discrepancy type filter.'
      using errcode = '23514';
  end if;

  if p_offset is not null and p_offset < 0 then
    raise exception 'Cash discrepancy offset cannot be negative.'
      using errcode = '23514';
  end if;

  return query
    with filtered as (
      select
        discrepancy.id as discrepancy_id,
        discrepancy.human_code,
        discrepancy.discrepancy_type,
        discrepancy.status,
        discrepancy.expected_amount,
        discrepancy.actual_amount,
        discrepancy.difference_amount,
        discrepancy.currency_code,
        discrepancy.reason_code,
        discrepancy.reason_details,
        discrepancy.opened_at,
        discrepancy.created_at,
        remittance.id as remittance_id,
        remittance.human_code as remittance_human_code,
        cash_count.id as cash_count_id,
        cash_count.human_code as cash_count_human_code,
        driver.id as driver_id,
        driver.human_code as driver_human_code,
        coalesce(nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), ''), '') as driver_name
      from elara_scoped.cash_discrepancies discrepancy
      left join elara_scoped.cash_remittances remittance
        on remittance.id = discrepancy.remittance_id
      left join elara_scoped.cash_counts cash_count
        on cash_count.id = discrepancy.cash_count_id
      left join elara_scoped.drivers driver
        on driver.id = remittance.driver_id
      left join elara_scoped.persons driver_person
        on driver_person.id = driver.person_id
      where (v_status is null or discrepancy.status = v_status)
        and (v_type is null or discrepancy.discrepancy_type = v_type)
        and (p_driver_id is null or remittance.driver_id = p_driver_id)
        and (
          v_search = ''
          or lower(discrepancy.human_code) like '%' || v_search || '%'
          or lower(coalesce(remittance.human_code, '')) like '%' || v_search || '%'
          or lower(coalesce(cash_count.human_code, '')) like '%' || v_search || '%'
          or lower(coalesce(driver.human_code, '')) like '%' || v_search || '%'
          or lower(coalesce(nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), ''), '')) like '%' || v_search || '%'
        )
    ),
    counted as (
      select
        filtered.*,
        count(*) over()::integer as total_count
      from filtered
    )
    select
      counted.discrepancy_id,
      counted.human_code,
      counted.discrepancy_type,
      counted.status,
      counted.expected_amount,
      counted.actual_amount,
      counted.difference_amount,
      counted.currency_code,
      counted.reason_code,
      counted.reason_details,
      counted.opened_at,
      counted.created_at,
      counted.remittance_id,
      counted.remittance_human_code,
      counted.cash_count_id,
      counted.cash_count_human_code,
      counted.driver_id,
      counted.driver_human_code,
      counted.driver_name,
      counted.total_count
    from counted
    order by counted.created_at desc, counted.discrepancy_id desc
    limit v_limit
    offset v_offset;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_cash_discrepancy_detail(uuid)'::regprocedure))<>'693cab764cb34b752ede9243c4abf758' then raise exception '0058 function dependency drift: %','get_admin_cash_discrepancy_detail(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_cash_discrepancy_detail(p_discrepancy_id uuid)
 RETURNS TABLE(discrepancy_id uuid, human_code text, discrepancy_type text, status text, currency_code text, expected_amount numeric, actual_amount numeric, difference_amount numeric, reason_code text, reason_details text, opened_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, resolved_at timestamp with time zone, cancelled_at timestamp with time zone, resolution_notes text, resolved_by uuid, resolved_by_human_code text, resolved_by_name text, cancelled_by uuid, cancelled_by_human_code text, cancelled_by_name text, remittance_id uuid, remittance_human_code text, remittance_status text, remittance_declared_amount numeric, remittance_verified_amount numeric, cash_count_id uuid, cash_count_human_code text, driver_id uuid, driver_human_code text, driver_name text, cash_account_id uuid, cash_account_human_code text, cash_account_name text, cash_account_type text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_row_count integer;
begin
  v_actor_id := public.require_admin_user();

  if p_discrepancy_id is null then
    raise exception 'Cash discrepancy id is required.'
      using errcode = '23502';
  end if;

  return query
    select
      discrepancy.id,
      discrepancy.human_code,
      discrepancy.discrepancy_type,
      discrepancy.status,
      discrepancy.currency_code,
      discrepancy.expected_amount,
      discrepancy.actual_amount,
      discrepancy.difference_amount,
      discrepancy.reason_code,
      discrepancy.reason_details,
      discrepancy.opened_at,
      discrepancy.created_at,
      discrepancy.updated_at,
      discrepancy.resolved_at,
      discrepancy.cancelled_at,
      discrepancy.resolution_notes,
      resolved_user.id,
      resolved_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', resolved_person.first_name, resolved_person.last_name)), ''), ''),
      cancelled_user.id,
      cancelled_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', cancelled_person.first_name, cancelled_person.last_name)), ''), ''),
      remittance.id,
      remittance.human_code,
      remittance.status,
      remittance.declared_amount,
      remittance.verified_amount,
      cash_count.id,
      cash_count.human_code,
      driver.id,
      driver.human_code,
      coalesce(nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), ''), ''),
      cash_account.id,
      null::text,
      cash_account.name,
      cash_account.account_type
    from elara_scoped.cash_discrepancies discrepancy
    join elara_scoped.cash_accounts cash_account
      on cash_account.id = discrepancy.cash_account_id
    left join elara_scoped.cash_remittances remittance
      on remittance.id = discrepancy.remittance_id
    left join elara_scoped.cash_counts cash_count
      on cash_count.id = discrepancy.cash_count_id
    left join elara_scoped.drivers driver
      on driver.id = remittance.driver_id
    left join elara_scoped.persons driver_person
      on driver_person.id = driver.person_id
    left join public.app_users resolved_user
      on resolved_user.id = discrepancy.resolved_by
    left join elara_scoped.persons resolved_person
      on resolved_person.id = resolved_user.person_id
    left join public.app_users cancelled_user
      on cancelled_user.id = discrepancy.cancelled_by
    left join elara_scoped.persons cancelled_person
      on cancelled_person.id = cancelled_user.person_id
    where discrepancy.id = p_discrepancy_id;

  get diagnostics v_row_count = row_count;

  if v_row_count = 0 then
    raise exception 'Cash discrepancy was not found.'
      using errcode = 'P0002';
  end if;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_cash_movements(uuid,text,text,timestamp with time zone,timestamp with time zone,text,integer,integer)'::regprocedure))<>'d5ad8f0c7c69e83fd8404c3d2f7c1b7c' then raise exception '0058 function dependency drift: %','get_admin_cash_movements(uuid,text,text,timestamp with time zone,timestamp with time zone,text,integer,integer)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_cash_movements(p_cash_account_id uuid DEFAULT NULL::uuid, p_movement_type text DEFAULT NULL::text, p_source_type text DEFAULT NULL::text, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS TABLE(cash_movement_id uuid, human_code text, cash_account_id uuid, cash_account_name text, cash_account_type text, movement_type text, movement_category text, amount numeric, currency_code text, occurred_at timestamp with time zone, created_at timestamp with time zone, description text, source_type text, source_id uuid, remittance_id uuid, remittance_human_code text, original_movement_id uuid, original_movement_human_code text, created_by uuid, created_by_human_code text, actor_driver_id uuid, actor_name text, metadata jsonb, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
 v_type text:=nullif(trim(p_movement_type),'');
 v_source text:=nullif(trim(p_source_type),'');
 v_search text:=nullif(trim(p_search),'');
 v_limit integer:=coalesce(p_limit,100);
 v_offset integer:=coalesce(p_offset,0);
begin
 perform public.require_admin_user();
 if v_limit<1 or v_limit>200 or v_offset<0 then
  raise exception 'Cash movement limit must be 1..200 and offset nonnegative.' using errcode='23514';
 end if;
 if v_type is not null and v_type not in ('inflow','outflow') then
  raise exception 'Invalid cash movement type filter.' using errcode='23514';
 end if;
 if p_date_from is not null and p_date_to is not null and p_date_from>p_date_to then
  raise exception 'Invalid cash movement date range.' using errcode='23514';
 end if;
 return query
 select m.id,m.human_code,c.id,c.name,c.account_type,m.movement_type,m.movement_category,
  m.amount,m.currency_code,m.occurred_at,m.created_at,m.description,m.source_type,m.source_id,
  m.remittance_id,r.human_code,m.original_movement_id,o.human_code,m.created_by,u.human_code,m.actor_driver_id,
  coalesce(nullif(trim(concat_ws(' ',p.first_name,p.last_name)),''),u.human_code,
   nullif(trim(concat_ws(' ',dp.first_name,dp.last_name)),''),d.human_code),
  m.metadata,count(*) over()
 from elara_scoped.cash_movements m
 join elara_scoped.cash_accounts c on c.id=m.cash_account_id
 left join public.app_users u on u.id=m.created_by
 left join elara_scoped.persons p on p.id=u.person_id
 left join elara_scoped.drivers d on d.id=m.actor_driver_id
 left join elara_scoped.persons dp on dp.id=d.person_id
 left join elara_scoped.cash_remittances r on r.id=coalesce(m.remittance_id,case when m.source_type='cash_remittance' then m.source_id end)
 left join elara_scoped.cash_movements o on o.id=m.original_movement_id
 where (p_cash_account_id is null or m.cash_account_id=p_cash_account_id)
  and (v_type is null or m.movement_type=v_type)
  and (v_source is null or m.source_type=v_source)
  and (p_date_from is null or m.occurred_at>=p_date_from)
  and (p_date_to is null or m.occurred_at<=p_date_to)
  and (v_search is null or concat_ws(' ',m.human_code,m.description,c.name,m.source_type,m.source_id::text,
   r.human_code,o.human_code,p.first_name,p.last_name,u.human_code,d.human_code) ilike '%'||v_search||'%')
 order by m.occurred_at desc,m.created_at desc,m.human_code desc,m.id desc
 limit v_limit offset v_offset;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_cash_remittance_detail(uuid)'::regprocedure))<>'87c55bf6525fd6b8c1f030b95f8c6180' then raise exception '0058 function dependency drift: %','get_admin_cash_remittance_detail(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_cash_remittance_detail(p_remittance_id uuid)
 RETURNS TABLE(remittance_id uuid, human_code text, status text, notes text, currency_code text, declared_amount numeric, verified_amount numeric, prepared_at timestamp with time zone, submitted_at timestamp with time zone, received_at timestamp with time zone, verified_at timestamp with time zone, cancelled_at timestamp with time zone, cancellation_reason text, created_at timestamp with time zone, driver_id uuid, driver_human_code text, driver_name text, source_cash_account_id uuid, source_cash_account_name text, source_cash_account_type text, destination_cash_account_id uuid, destination_cash_account_name text, destination_cash_account_type text, prepared_by_user_id uuid, prepared_by_user_human_code text, prepared_by_user_name text, submitted_by_driver_id uuid, submitted_by_driver_human_code text, submitted_by_driver_name text, received_by_user_id uuid, received_by_user_human_code text, received_by_user_name text, verified_by_user_id uuid, verified_by_user_human_code text, verified_by_user_name text, cancelled_by_user_id uuid, cancelled_by_user_human_code text, cancelled_by_user_name text, items jsonb, discrepancies jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_row_count integer;
begin
  v_actor_id := public.require_admin_user();

  if p_remittance_id is null then
    raise exception 'Cash remittance id is required.'
      using errcode = '23502';
  end if;

  return query
    select
      remittance.id,
      remittance.human_code,
      remittance.status,
      remittance.notes,
      remittance.currency_code,
      remittance.declared_amount,
      remittance.verified_amount,
      remittance.prepared_at,
      remittance.submitted_at,
      remittance.received_at,
      remittance.verified_at,
      remittance.cancelled_at,
      remittance.cancellation_reason,
      remittance.created_at,
      driver.id,
      driver.human_code,
      coalesce(nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), ''), ''),
      source_account.id,
      source_account.name,
      source_account.account_type,
      destination_account.id,
      destination_account.name,
      destination_account.account_type,
      prepared_user.id,
      prepared_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', prepared_person.first_name, prepared_person.last_name)), ''), ''),
      submitted_driver.id,
      submitted_driver.human_code,
      coalesce(nullif(trim(concat_ws(' ', submitted_person.first_name, submitted_person.last_name)), ''), ''),
      received_user.id,
      received_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', received_person.first_name, received_person.last_name)), ''), ''),
      verified_user.id,
      verified_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', verified_person.first_name, verified_person.last_name)), ''), ''),
      cancelled_user.id,
      cancelled_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', cancelled_person.first_name, cancelled_person.last_name)), ''), ''),
      coalesce(item_rows.items, '[]'::jsonb),
      coalesce(discrepancy_rows.discrepancies, '[]'::jsonb)
    from elara_scoped.cash_remittances remittance
    left join elara_scoped.drivers driver
      on driver.id = remittance.driver_id
    left join elara_scoped.persons driver_person
      on driver_person.id = driver.person_id
    join elara_scoped.cash_accounts source_account
      on source_account.id = remittance.source_cash_account_id
    join elara_scoped.cash_accounts destination_account
      on destination_account.id = remittance.destination_cash_account_id
    left join public.app_users prepared_user
      on prepared_user.id = remittance.prepared_by_user_id
    left join elara_scoped.persons prepared_person
      on prepared_person.id = prepared_user.person_id
    left join elara_scoped.drivers submitted_driver
      on submitted_driver.id = remittance.submitted_by_driver_id
    left join elara_scoped.persons submitted_person
      on submitted_person.id = submitted_driver.person_id
    left join public.app_users received_user
      on received_user.id = remittance.received_by_user_id
    left join elara_scoped.persons received_person
      on received_person.id = received_user.person_id
    left join public.app_users verified_user
      on verified_user.id = remittance.verified_by_user_id
    left join elara_scoped.persons verified_person
      on verified_person.id = verified_user.person_id
    left join public.app_users cancelled_user
      on cancelled_user.id = remittance.cancelled_by
    left join elara_scoped.persons cancelled_person
      on cancelled_person.id = cancelled_user.person_id
    left join lateral (
      select jsonb_agg(
        jsonb_build_object(
          'item_id', item.id,
          'cash_movement_id', item.cash_movement_id,
          'cash_movement_human_code', movement.human_code,
          'service_payment_id', item.service_payment_id,
          'service_payment_human_code', payment.human_code,
          'service_id', coalesce(item.service_id, movement.service_id, payment.service_id),
          'service_human_code', service.human_code,
          'amount', item.amount,
          'description', item.description,
          'created_at', item.created_at
        )
        order by item.created_at, item.id
      ) as items
      from elara_scoped.cash_remittance_items item
      left join elara_scoped.cash_movements movement
        on movement.id = item.cash_movement_id
      left join elara_scoped.service_payments payment
        on payment.id = item.service_payment_id
      left join elara_scoped.services service
        on service.id = coalesce(item.service_id, movement.service_id, payment.service_id)
      where item.remittance_id = remittance.id
    ) item_rows on true
    left join lateral (
      select jsonb_agg(
        jsonb_build_object(
          'discrepancy_id', discrepancy.id,
          'human_code', discrepancy.human_code,
          'status', discrepancy.status,
          'reason_code', discrepancy.reason_code,
          'reason_details', discrepancy.reason_details,
          'expected_amount', discrepancy.expected_amount,
          'actual_amount', discrepancy.actual_amount,
          'difference_amount', discrepancy.difference_amount,
          'opened_at', discrepancy.opened_at,
          'created_at', discrepancy.created_at,
          'resolved_at', discrepancy.resolved_at,
          'cancelled_at', discrepancy.cancelled_at,
          'resolution_notes', discrepancy.resolution_notes
        )
        order by discrepancy.created_at, discrepancy.id
      ) as discrepancies
      from elara_scoped.cash_discrepancies discrepancy
      where discrepancy.discrepancy_type = 'remittance'
        and discrepancy.remittance_id = remittance.id
    ) discrepancy_rows on true
    where remittance.id = p_remittance_id;

  get diagnostics v_row_count = row_count;

  if v_row_count = 0 then
    raise exception 'Cash remittance was not found.'
      using errcode = 'P0002';
  end if;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_cash_remittances(text,uuid,text,integer,integer)'::regprocedure))<>'82f337c19f9516c47a310716a767dfc0' then raise exception '0058 function dependency drift: %','get_admin_cash_remittances(text,uuid,text,integer,integer)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_cash_remittances(p_status text DEFAULT NULL::text, p_driver_id uuid DEFAULT NULL::uuid, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(remittance_id uuid, human_code text, status text, driver_id uuid, driver_human_code text, driver_name text, source_cash_account_id uuid, source_cash_account_name text, source_cash_account_type text, destination_cash_account_id uuid, destination_cash_account_name text, destination_cash_account_type text, currency_code text, declared_amount numeric, verified_amount numeric, prepared_at timestamp with time zone, submitted_at timestamp with time zone, received_at timestamp with time zone, verified_at timestamp with time zone, cancelled_at timestamp with time zone, created_at timestamp with time zone, discrepancy_count integer, open_discrepancy_count integer, has_open_discrepancy boolean, open_difference_amount numeric, total_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_status text;
  v_search text;
  v_limit integer;
  v_offset integer;
begin
  v_actor_id := public.require_admin_user();
  v_status := nullif(trim(coalesce(p_status, '')), '');
  v_search := lower(trim(coalesce(p_search, '')));
  v_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  if v_status is not null
     and v_status not in ('draft', 'prepared', 'submitted', 'received', 'verified', 'cancelled') then
    raise exception 'Invalid cash remittance status filter.'
      using errcode = '23514';
  end if;

  return query
    with filtered as (
      select
        remittance.id,
        remittance.human_code,
        remittance.status,
        remittance.driver_id,
        driver.human_code as driver_human_code,
        nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), '') as driver_name,
        remittance.source_cash_account_id,
        source_account.name as source_cash_account_name,
        source_account.account_type as source_cash_account_type,
        remittance.destination_cash_account_id,
        destination_account.name as destination_cash_account_name,
        destination_account.account_type as destination_cash_account_type,
        remittance.currency_code,
        remittance.declared_amount,
        remittance.verified_amount,
        remittance.prepared_at,
        remittance.submitted_at,
        remittance.received_at,
        remittance.verified_at,
        remittance.cancelled_at,
        remittance.created_at,
        count(discrepancy.id)::integer as discrepancy_count,
        count(discrepancy.id) filter (
          where discrepancy.status in ('open', 'under_review')
        )::integer as open_discrepancy_count,
        coalesce(round(sum(discrepancy.difference_amount) filter (
          where discrepancy.status in ('open', 'under_review')
        ), 2), 0)::numeric(14, 2) as open_difference_amount
      from elara_scoped.cash_remittances remittance
      left join elara_scoped.drivers driver
        on driver.id = remittance.driver_id
      left join elara_scoped.persons driver_person
        on driver_person.id = driver.person_id
      join elara_scoped.cash_accounts source_account
        on source_account.id = remittance.source_cash_account_id
      join elara_scoped.cash_accounts destination_account
        on destination_account.id = remittance.destination_cash_account_id
      left join elara_scoped.cash_discrepancies discrepancy
        on discrepancy.discrepancy_type = 'remittance'
       and discrepancy.remittance_id = remittance.id
      where (v_status is null or remittance.status = v_status)
        and (p_driver_id is null or remittance.driver_id = p_driver_id)
        and (
          v_search = ''
          or lower(remittance.human_code) like '%' || v_search || '%'
          or lower(coalesce(driver.human_code, '')) like '%' || v_search || '%'
          or lower(coalesce(nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), ''), '')) like '%' || v_search || '%'
        )
      group by
        remittance.id,
        remittance.human_code,
        remittance.status,
        remittance.driver_id,
        remittance.source_cash_account_id,
        remittance.destination_cash_account_id,
        remittance.currency_code,
        remittance.declared_amount,
        remittance.verified_amount,
        remittance.prepared_at,
        remittance.submitted_at,
        remittance.received_at,
        remittance.verified_at,
        remittance.cancelled_at,
        remittance.created_at,
        driver.human_code,
        driver_person.first_name,
        driver_person.last_name,
        source_account.name,
        source_account.account_type,
        destination_account.name,
        destination_account.account_type
    ),
    counted as (
      select
        filtered.*,
        count(*) over()::integer as total_count
      from filtered
    )
    select
      counted.id,
      counted.human_code,
      counted.status,
      counted.driver_id,
      counted.driver_human_code,
      coalesce(counted.driver_name, ''),
      counted.source_cash_account_id,
      counted.source_cash_account_name,
      counted.source_cash_account_type,
      counted.destination_cash_account_id,
      counted.destination_cash_account_name,
      counted.destination_cash_account_type,
      counted.currency_code,
      counted.declared_amount,
      counted.verified_amount,
      counted.prepared_at,
      counted.submitted_at,
      counted.received_at,
      counted.verified_at,
      counted.cancelled_at,
      counted.created_at,
      counted.discrepancy_count,
      counted.open_discrepancy_count,
      counted.open_discrepancy_count > 0,
      counted.open_difference_amount,
      counted.total_count
    from counted
    order by coalesce(counted.submitted_at, counted.created_at) desc,
             counted.created_at desc,
             counted.id desc
    limit v_limit
    offset v_offset;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_driver_portal_access_context(uuid)'::regprocedure))<>'2fc59f49874e8314664cedec9f3b9a5b' then raise exception '0058 function dependency drift: %','get_admin_driver_portal_access_context(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_driver_portal_access_context(p_driver_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare l public.user_driver_links%rowtype; u public.app_users%rowtype; b public.audit_logs%rowtype; v public.audit_logs%rowtype; confirmed boolean; state text;
begin
 perform public.require_superadmin_user();
 if not exists(select 1 from elara_scoped.drivers where id=p_driver_id) then raise exception 'Driver not found.' using errcode='23503'; end if;
 select * into l from public.user_driver_links where driver_id=p_driver_id and status='active';
 select * into u from public.app_users where id=l.user_id;
 select email_confirmed_at is not null into confirmed from auth.users where id=u.auth_user_id;
 select * into b from public.audit_logs where entity_id=p_driver_id and metadata->>'control_contract'='0051' and metadata->>'phase'='begin' order by created_at desc,id desc limit 1;
 select * into v from public.audit_logs where entity_id=p_driver_id and metadata->>'control_contract'='0051' and metadata->>'phase'='revoke' order by created_at desc,id desc limit 1;
 state:=case when l.id is not null and (u.status<>'active' or not public.user_has_active_role(u.id,'conductor')) then 'requires_review'
  when l.id is not null then case when confirmed then 'active' else 'pending' end
  when v.id is not null and (b.id is null or v.created_at>=b.created_at) then 'revoked'
  when b.id is not null then b.metadata->'result'->>'state' else 'none' end;
 return jsonb_build_object('driver_id',p_driver_id,'state',state,'app_user_id',u.id,'attempt',case when b.id is not null and (v.id is null or v.created_at<b.created_at) then
  jsonb_build_object('request_id',b.metadata->'result'->>'request_id','email',b.metadata->'arguments'->>'email','reason',b.reason,'confirm_existing',b.metadata->'arguments'->'confirm_existing',
   'owned',b.actor_app_user_id=public.require_superadmin_user()) end,
  'candidate_auth_user_id',(select id from auth.users where lower(email)=b.metadata->'arguments'->>'email'),
  'linked_result',(select metadata->'result' from public.audit_logs where metadata->>'control_contract'='0051' and metadata->>'phase'='link' and metadata->>'request_key'=b.metadata->'result'->>'request_id'));
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_expense_detail(uuid)'::regprocedure))<>'0f69afe1d0f1f363374d3953b818d67a' then raise exception '0058 function dependency drift: %','get_admin_expense_detail(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_expense_detail(p_expense_id uuid)
 RETURNS TABLE(expense_id uuid, human_code text, status text, expense_date date, amount numeric, subtotal_amount numeric, tax_rate numeric, tax_amount numeric, currency_code text, payment_responsibility text, payment_status text, reimbursement_status text, reimbursable boolean, paid_amount numeric, reimbursed_amount numeric, pending_payment_amount numeric, pending_reimbursement_amount numeric, description text, notes text, internal_notes text, rejection_reason text, cancellation_reason text, created_at timestamp with time zone, created_by uuid, created_by_human_code text, created_by_name text, submitted_at timestamp with time zone, submitted_by uuid, submitted_by_human_code text, submitted_by_name text, approved_at timestamp with time zone, approved_by uuid, approved_by_human_code text, approved_by_name text, rejected_at timestamp with time zone, rejected_by uuid, rejected_by_human_code text, rejected_by_name text, cancelled_at timestamp with time zone, cancelled_by uuid, cancelled_by_human_code text, cancelled_by_name text, updated_at timestamp with time zone, updated_by uuid, updated_by_human_code text, updated_by_name text, category_id uuid, category_code text, category_name text, driver_id uuid, driver_human_code text, driver_name text, advanced_by_driver_id uuid, advanced_by_driver_human_code text, advanced_by_driver_name text, advanced_by_user_id uuid, advanced_by_user_human_code text, advanced_by_user_name text, service_id uuid, service_human_code text, service_type text, service_status text, vehicle_id uuid, vehicle_human_code text, vehicle_plate text, vehicle_label text, supplier_id uuid, supplier_human_code text, supplier_name text, document_count integer, has_documents boolean, settlement_reference_count integer, has_settlement_reference boolean, documents jsonb, payments jsonb, reimbursements jsonb, history jsonb, allocations jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_row_count integer;
begin
  v_actor_id := public.require_admin_user();

  if p_expense_id is null then
    raise exception 'Expense id is required.'
      using errcode = '23502';
  end if;

  return query
    select
      expense.id,
      expense.human_code,
      expense.status,
      expense.expense_date,
      expense.total_amount,
      expense.subtotal_amount,
      expense.tax_rate,
      expense.tax_amount,
      expense.currency_code,
      expense.payment_responsibility,
      expense.payment_status,
      expense.reimbursement_status,
      expense.reimbursable,
      expense.paid_amount,
      reimbursement_summary.reimbursed_amount,
      case
        when expense.payment_responsibility = 'elara' then expense.pending_amount
        else 0::numeric
      end::numeric(14, 2),
      case
        when expense.reimbursable then greatest(round(expense.total_amount - reimbursement_summary.reimbursed_amount, 2), 0)
        else 0::numeric
      end::numeric(14, 2),
      expense.description,
      expense.notes,
      expense.internal_notes,
      expense.rejection_reason,
      expense.cancellation_reason,
      expense.created_at,
      created_user.id,
      created_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', created_person.first_name, created_person.last_name)), ''), ''),
      submitted_status.changed_at,
      submitted_user.id,
      submitted_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', submitted_person.first_name, submitted_person.last_name)), ''), ''),
      expense.approved_at,
      approved_user.id,
      approved_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', approved_person.first_name, approved_person.last_name)), ''), ''),
      expense.rejected_at,
      rejected_user.id,
      rejected_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', rejected_person.first_name, rejected_person.last_name)), ''), ''),
      expense.cancelled_at,
      cancelled_user.id,
      cancelled_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', cancelled_person.first_name, cancelled_person.last_name)), ''), ''),
      expense.updated_at,
      updated_user.id,
      updated_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', updated_person.first_name, updated_person.last_name)), ''), ''),
      category.id,
      category.key,
      category.name_es,
      operational_driver.id,
      operational_driver.human_code,
      coalesce(nullif(trim(concat_ws(' ', operational_driver_person.first_name, operational_driver_person.last_name)), ''), ''),
      advanced_driver.id,
      advanced_driver.human_code,
      coalesce(nullif(trim(concat_ws(' ', advanced_driver_person.first_name, advanced_driver_person.last_name)), ''), ''),
      advanced_user.id,
      advanced_user.human_code,
      coalesce(nullif(trim(concat_ws(' ', advanced_user_person.first_name, advanced_user_person.last_name)), ''), ''),
      service.id,
      service.human_code,
      service.service_type,
      service.operational_status,
      vehicle.id,
      vehicle.human_code,
      vehicle.plate_normalized,
      nullif(trim(concat_ws(' ', vehicle.human_code, vehicle.plate_normalized, vehicle.brand, vehicle.model)), ''),
      supplier.id,
      supplier.human_code,
      supplier.display_name,
      document_rows.document_count,
      document_rows.document_count > 0,
      settlement_summary.settlement_reference_count,
      settlement_summary.settlement_reference_count > 0,
      coalesce(document_rows.documents, '[]'::jsonb),
      coalesce(payment_rows.payments, '[]'::jsonb),
      coalesce(reimbursement_rows.reimbursements, '[]'::jsonb),
      coalesce(history_rows.history, '[]'::jsonb),
      coalesce(allocation_rows.allocations, '[]'::jsonb)
    from elara_scoped.expenses expense
    join public.expense_categories category
      on category.id = expense.category_id
    left join elara_scoped.services service
      on service.id = expense.service_id
    left join elara_scoped.vehicles vehicle
      on vehicle.id = expense.vehicle_id
    left join elara_scoped.suppliers supplier
      on supplier.id = expense.supplier_id
    left join elara_scoped.drivers operational_driver
      on operational_driver.id = expense.driver_id
    left join elara_scoped.persons operational_driver_person
      on operational_driver_person.id = operational_driver.person_id
    left join elara_scoped.drivers advanced_driver
      on advanced_driver.id = expense.advanced_by_driver_id
    left join elara_scoped.persons advanced_driver_person
      on advanced_driver_person.id = advanced_driver.person_id
    left join public.app_users advanced_user
      on advanced_user.id = expense.advanced_by_user_id
    left join elara_scoped.persons advanced_user_person
      on advanced_user_person.id = advanced_user.person_id
    left join public.app_users created_user
      on created_user.id = expense.created_by
    left join elara_scoped.persons created_person
      on created_person.id = created_user.person_id
    left join public.app_users approved_user
      on approved_user.id = expense.approved_by
    left join elara_scoped.persons approved_person
      on approved_person.id = approved_user.person_id
    left join public.app_users rejected_user
      on rejected_user.id = expense.rejected_by
    left join elara_scoped.persons rejected_person
      on rejected_person.id = rejected_user.person_id
    left join public.app_users cancelled_user
      on cancelled_user.id = expense.cancelled_by
    left join elara_scoped.persons cancelled_person
      on cancelled_person.id = cancelled_user.person_id
    left join public.app_users updated_user
      on updated_user.id = expense.updated_by
    left join elara_scoped.persons updated_person
      on updated_person.id = updated_user.person_id
    left join lateral (
      select history.changed_at, history.changed_by_user_id
      from elara_scoped.expense_status_history history
      where history.expense_id = expense.id
        and history.to_status = 'submitted'
      order by history.changed_at desc, history.id desc
      limit 1
    ) submitted_status on true
    left join public.app_users submitted_user
      on submitted_user.id = submitted_status.changed_by_user_id
    left join elara_scoped.persons submitted_person
      on submitted_person.id = submitted_user.person_id
    cross join lateral (
      select
        coalesce(round(sum(reimbursement.amount) filter (
          where reimbursement.status = 'completed'
        ), 2), 0)::numeric(14, 2) as reimbursed_amount
      from elara_scoped.expense_reimbursements reimbursement
      where reimbursement.expense_id = expense.id
    ) reimbursement_summary
    cross join lateral (
      select count(*)::integer as settlement_reference_count
      from elara_scoped.settlement_items item
      where item.expense_id = expense.id
        and item.item_type = 'expense_deduction'
    ) settlement_summary
    left join lateral (
      select
        count(document.id)::integer as document_count,
        jsonb_agg(
          jsonb_build_object(
            'document_id', document.id,
            'document_type', document.document_type,
            'status', document.status,
            'document_number', document.document_number,
            'issued_at', document.issued_at,
            'storage_bucket', document.storage_bucket,
            'storage_path', document.storage_path,
            'file_name', document.file_name,
            'mime_type', document.mime_type,
            'file_size', document.file_size,
            'notes', document.notes,
            'replaced_at', document.replaced_at,
            'replaced_by_document_id', document.replaced_by_document_id,
            'created_at', document.created_at,
            'created_by', document_created_user.id,
            'created_by_human_code', document_created_user.human_code,
            'created_by_name', coalesce(nullif(trim(concat_ws(' ', document_created_person.first_name, document_created_person.last_name)), ''), '')
          )
          order by document.created_at, document.id
        ) as documents
      from elara_scoped.expense_documents document
      left join public.app_users document_created_user
        on document_created_user.id = document.created_by
      left join elara_scoped.persons document_created_person
        on document_created_person.id = document_created_user.person_id
      where document.expense_id = expense.id
    ) document_rows on true
    left join lateral (
      select jsonb_agg(
        jsonb_build_object(
          'payment_id', payment.id,
          'human_code', payment.human_code,
          'amount', payment.amount,
          'currency_code', payment.currency_code,
          'payment_method', payment.payment_method,
          'status', payment.payment_status,
          'paid_at', payment.paid_at,
          'registered_at', payment.registered_at,
          'cash_account_id', cash_account.id,
          'cash_account_name', cash_account.name,
          'cash_account_type', cash_account.account_type,
          'external_reference', payment.external_reference,
          'notes', payment.notes,
          'cancelled_at', payment.cancelled_at,
          'cancellation_reason', payment.cancellation_reason,
          'created_at', payment.created_at,
          'created_by', payment_created_user.id,
          'created_by_human_code', payment_created_user.human_code,
          'created_by_name', coalesce(nullif(trim(concat_ws(' ', payment_created_person.first_name, payment_created_person.last_name)), ''), '')
        )
        order by payment.created_at, payment.id
      ) as payments
      from elara_scoped.expense_payments payment
      left join elara_scoped.cash_accounts cash_account
        on cash_account.id = payment.cash_account_id
      left join public.app_users payment_created_user
        on payment_created_user.id = payment.created_by
      left join elara_scoped.persons payment_created_person
        on payment_created_person.id = payment_created_user.person_id
      where payment.expense_id = expense.id
    ) payment_rows on true
    left join lateral (
      select jsonb_agg(
        jsonb_build_object(
          'reimbursement_id', reimbursement.id,
          'human_code', reimbursement.human_code,
          'amount', reimbursement.amount,
          'currency_code', reimbursement.currency_code,
          'payment_method', reimbursement.payment_method,
          'status', reimbursement.status,
          'reimbursed_at', reimbursement.reimbursed_at,
          'reimbursed_user_id', reimbursed_user.id,
          'reimbursed_user_human_code', reimbursed_user.human_code,
          'reimbursed_user_name', coalesce(nullif(trim(concat_ws(' ', reimbursed_user_person.first_name, reimbursed_user_person.last_name)), ''), ''),
          'reimbursed_driver_id', reimbursed_driver.id,
          'reimbursed_driver_human_code', reimbursed_driver.human_code,
          'reimbursed_driver_name', coalesce(nullif(trim(concat_ws(' ', reimbursed_driver_person.first_name, reimbursed_driver_person.last_name)), ''), ''),
          'cash_account_id', cash_account.id,
          'cash_account_name', cash_account.name,
          'cash_account_type', cash_account.account_type,
          'external_reference', reimbursement.external_reference,
          'notes', reimbursement.notes,
          'cancelled_at', reimbursement.cancelled_at,
          'cancellation_reason', reimbursement.cancellation_reason,
          'created_at', reimbursement.created_at,
          'created_by', reimbursement_created_user.id,
          'created_by_human_code', reimbursement_created_user.human_code,
          'created_by_name', coalesce(nullif(trim(concat_ws(' ', reimbursement_created_person.first_name, reimbursement_created_person.last_name)), ''), '')
        )
        order by reimbursement.created_at, reimbursement.id
      ) as reimbursements
      from elara_scoped.expense_reimbursements reimbursement
      left join public.app_users reimbursed_user
        on reimbursed_user.id = reimbursement.reimbursed_user_id
      left join elara_scoped.persons reimbursed_user_person
        on reimbursed_user_person.id = reimbursed_user.person_id
      left join elara_scoped.drivers reimbursed_driver
        on reimbursed_driver.id = reimbursement.reimbursed_driver_id
      left join elara_scoped.persons reimbursed_driver_person
        on reimbursed_driver_person.id = reimbursed_driver.person_id
      left join elara_scoped.cash_accounts cash_account
        on cash_account.id = reimbursement.cash_account_id
      left join public.app_users reimbursement_created_user
        on reimbursement_created_user.id = reimbursement.created_by
      left join elara_scoped.persons reimbursement_created_person
        on reimbursement_created_person.id = reimbursement_created_user.person_id
      where reimbursement.expense_id = expense.id
    ) reimbursement_rows on true
    left join lateral (
      select jsonb_agg(
        jsonb_build_object(
          'history_id', history.id,
          'previous_status', history.from_status,
          'new_status', history.to_status,
          'changed_at', history.changed_at,
          'changed_by', history_user.id,
          'changed_by_human_code', history_user.human_code,
          'changed_by_name', coalesce(nullif(trim(concat_ws(' ', history_person.first_name, history_person.last_name)), ''), ''),
          'payment_id', history.payment_id,
          'reimbursement_id', history.reimbursement_id,
          'reason', history.reason,
          'metadata', history.metadata
        )
        order by history.changed_at, history.id
      ) as history
      from elara_scoped.expense_status_history history
      left join public.app_users history_user
        on history_user.id = history.changed_by_user_id
      left join elara_scoped.persons history_person
        on history_person.id = history_user.person_id
      where history.expense_id = expense.id
    ) history_rows on true
    left join lateral (
      select jsonb_agg(
        jsonb_build_object(
          'allocation_id', allocation.id,
          'allocation_type', allocation.allocation_type,
          'service_id', allocation.service_id,
          'service_human_code', allocation_service.human_code,
          'vehicle_id', allocation.vehicle_id,
          'vehicle_human_code', allocation_vehicle.human_code,
          'driver_id', allocation.driver_id,
          'driver_human_code', allocation_driver.human_code,
          'driver_name', coalesce(nullif(trim(concat_ws(' ', allocation_driver_person.first_name, allocation_driver_person.last_name)), ''), ''),
          'allocated_amount', allocation.allocated_amount,
          'percentage', allocation.percentage,
          'description', allocation.description,
          'created_at', allocation.created_at,
          'created_by', allocation_user.id,
          'created_by_human_code', allocation_user.human_code,
          'created_by_name', coalesce(nullif(trim(concat_ws(' ', allocation_user_person.first_name, allocation_user_person.last_name)), ''), '')
        )
        order by allocation.created_at, allocation.id
      ) as allocations
      from elara_scoped.expense_allocations allocation
      left join elara_scoped.services allocation_service
        on allocation_service.id = allocation.service_id
      left join elara_scoped.vehicles allocation_vehicle
        on allocation_vehicle.id = allocation.vehicle_id
      left join elara_scoped.drivers allocation_driver
        on allocation_driver.id = allocation.driver_id
      left join elara_scoped.persons allocation_driver_person
        on allocation_driver_person.id = allocation_driver.person_id
      left join public.app_users allocation_user
        on allocation_user.id = allocation.created_by
      left join elara_scoped.persons allocation_user_person
        on allocation_user_person.id = allocation_user.person_id
      where allocation.expense_id = expense.id
    ) allocation_rows on true
    where expense.id = p_expense_id;

  get diagnostics v_row_count = row_count;

  if v_row_count = 0 then
    raise exception 'Expense was not found.'
      using errcode = 'P0002';
  end if;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_expenses(text,uuid,uuid,uuid,text,text,integer,integer)'::regprocedure))<>'e8262489f9abbe566277c3c0ff3bf7e1' then raise exception '0058 function dependency drift: %','get_admin_expenses(text,uuid,uuid,uuid,text,text,integer,integer)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_expenses(p_status text DEFAULT NULL::text, p_category_id uuid DEFAULT NULL::uuid, p_driver_id uuid DEFAULT NULL::uuid, p_service_id uuid DEFAULT NULL::uuid, p_payment_responsibility text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(expense_id uuid, human_code text, status text, expense_date date, created_at timestamp with time zone, submitted_at timestamp with time zone, category_id uuid, category_code text, category_name text, amount numeric, currency_code text, payment_responsibility text, payment_status text, reimbursement_status text, reimbursable boolean, driver_id uuid, driver_human_code text, driver_name text, service_id uuid, service_human_code text, vehicle_id uuid, vehicle_human_code text, vehicle_plate text, vehicle_label text, supplier_id uuid, supplier_human_code text, supplier_name text, description text, notes text, paid_amount numeric, reimbursed_amount numeric, pending_payment_amount numeric, pending_reimbursement_amount numeric, document_count integer, latest_status_at timestamp with time zone, settlement_reference_count integer, has_settlement_reference boolean, total_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_status text;
  v_payment_responsibility text;
  v_search text;
  v_limit integer;
  v_offset integer;
begin
  v_actor_id := public.require_admin_user();
  v_status := nullif(trim(coalesce(p_status, '')), '');
  v_payment_responsibility := nullif(trim(coalesce(p_payment_responsibility, '')), '');
  v_search := lower(trim(coalesce(p_search, '')));
  v_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  if v_status is not null
     and v_status not in ('draft', 'submitted', 'approved', 'rejected', 'cancelled') then
    raise exception 'Invalid expense status filter.'
      using errcode = '23514';
  end if;

  if v_payment_responsibility is not null
     and v_payment_responsibility not in ('elara', 'user_advance', 'driver_advance') then
    raise exception 'Invalid expense payment responsibility filter.'
      using errcode = '23514';
  end if;

  if p_offset is not null and p_offset < 0 then
    raise exception 'Expense offset cannot be negative.'
      using errcode = '23514';
  end if;

  return query
    with filtered as (
      select
        expense.id as expense_id,
        expense.human_code,
        expense.status,
        expense.expense_date,
        expense.created_at,
        status_summary.submitted_at,
        category.id as category_id,
        category.key as category_code,
        category.name_es as category_name,
        expense.total_amount as amount,
        expense.currency_code,
        expense.payment_responsibility,
        expense.payment_status,
        expense.reimbursement_status,
        expense.reimbursable,
        related_driver.id as driver_id,
        related_driver.human_code as driver_human_code,
        coalesce(nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), ''), '') as driver_name,
        expense.service_id,
        service.human_code as service_human_code,
        expense.vehicle_id,
        vehicle.human_code as vehicle_human_code,
        vehicle.plate_normalized as vehicle_plate,
        nullif(trim(concat_ws(' ', vehicle.human_code, vehicle.plate_normalized, vehicle.brand, vehicle.model)), '') as vehicle_label,
        supplier.id as supplier_id,
        supplier.human_code as supplier_human_code,
        supplier.display_name as supplier_name,
        expense.description,
        expense.notes,
        expense.paid_amount,
        reimbursement_summary.reimbursed_amount,
        case
          when expense.payment_responsibility = 'elara' then expense.pending_amount
          else 0::numeric
        end::numeric(14, 2) as pending_payment_amount,
        case
          when expense.reimbursable then greatest(round(expense.total_amount - reimbursement_summary.reimbursed_amount, 2), 0)
          else 0::numeric
        end::numeric(14, 2) as pending_reimbursement_amount,
        document_summary.document_count,
        status_summary.latest_status_at,
        settlement_summary.settlement_reference_count
      from elara_scoped.expenses expense
      join public.expense_categories category
        on category.id = expense.category_id
      left join elara_scoped.services service
        on service.id = expense.service_id
      left join elara_scoped.vehicles vehicle
        on vehicle.id = expense.vehicle_id
      left join elara_scoped.suppliers supplier
        on supplier.id = expense.supplier_id
      left join elara_scoped.drivers related_driver
        on related_driver.id = coalesce(expense.driver_id, expense.advanced_by_driver_id)
      left join elara_scoped.persons driver_person
        on driver_person.id = related_driver.person_id
      cross join lateral (
        select
          coalesce(round(sum(reimbursement.amount) filter (
            where reimbursement.status = 'completed'
          ), 2), 0)::numeric(14, 2) as reimbursed_amount
        from elara_scoped.expense_reimbursements reimbursement
        where reimbursement.expense_id = expense.id
      ) reimbursement_summary
      cross join lateral (
        select count(*)::integer as document_count
        from elara_scoped.expense_documents document
        where document.expense_id = expense.id
      ) document_summary
      cross join lateral (
        select
          max(history.changed_at) filter (where history.to_status = 'submitted') as submitted_at,
          max(history.changed_at) as latest_status_at
        from elara_scoped.expense_status_history history
        where history.expense_id = expense.id
      ) status_summary
      cross join lateral (
        select count(*)::integer as settlement_reference_count
        from elara_scoped.settlement_items item
        where item.expense_id = expense.id
          and item.item_type = 'expense_deduction'
      ) settlement_summary
      where (v_status is null or expense.status = v_status)
        and (p_category_id is null or expense.category_id = p_category_id)
        and (p_driver_id is null or coalesce(expense.driver_id, expense.advanced_by_driver_id) = p_driver_id)
        and (p_service_id is null or expense.service_id = p_service_id)
        and (v_payment_responsibility is null or expense.payment_responsibility = v_payment_responsibility)
        and (
          v_search = ''
          or lower(expense.human_code) like '%' || v_search || '%'
          or lower(coalesce(service.human_code, '')) like '%' || v_search || '%'
          or lower(coalesce(related_driver.human_code, '')) like '%' || v_search || '%'
          or lower(coalesce(nullif(trim(concat_ws(' ', driver_person.first_name, driver_person.last_name)), ''), '')) like '%' || v_search || '%'
          or lower(coalesce(supplier.display_name, '')) like '%' || v_search || '%'
          or lower(coalesce(expense.description, '')) like '%' || v_search || '%'
        )
    ),
    counted as (
      select
        filtered.*,
        count(*) over()::integer as total_count
      from filtered
    )
    select
      counted.expense_id,
      counted.human_code,
      counted.status,
      counted.expense_date,
      counted.created_at,
      counted.submitted_at,
      counted.category_id,
      counted.category_code,
      counted.category_name,
      counted.amount,
      counted.currency_code,
      counted.payment_responsibility,
      counted.payment_status,
      counted.reimbursement_status,
      counted.reimbursable,
      counted.driver_id,
      counted.driver_human_code,
      counted.driver_name,
      counted.service_id,
      counted.service_human_code,
      counted.vehicle_id,
      counted.vehicle_human_code,
      counted.vehicle_plate,
      counted.vehicle_label,
      counted.supplier_id,
      counted.supplier_human_code,
      counted.supplier_name,
      counted.description,
      counted.notes,
      counted.paid_amount,
      counted.reimbursed_amount,
      counted.pending_payment_amount,
      counted.pending_reimbursement_amount,
      counted.document_count,
      counted.latest_status_at,
      counted.settlement_reference_count,
      counted.settlement_reference_count > 0,
      counted.total_count
    from counted
    order by counted.expense_date desc, counted.created_at desc, counted.human_code desc
    limit v_limit
    offset v_offset;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_operational_central_context()'::regprocedure))<>'9560ebbb4ed5a21973a0034f8e1d970d' then raise exception '0058 function dependency drift: %','get_admin_operational_central_context()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_operational_central_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare id uuid; s jsonb;
begin
 perform public.require_superadmin_user();
 select a.id into id from elara_scoped.cash_accounts a where account_type='central' and status='active';
 s:=elara_private.central_0051_snapshot(id);
 return jsonb_build_object('old_id',id,'snapshot',s,'eligible',id='60000000-0000-4000-8000-000000000100'::uuid);
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_settlement_detail(uuid)'::regprocedure))<>'2d2b00070e7a7db549b039349c177631' then raise exception '0058 function dependency drift: %','get_admin_settlement_detail(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_settlement_detail(p_settlement_id uuid)
 RETURNS TABLE(settlement_id uuid, human_code text, driver_id uuid, driver_human_code text, driver_name text, driver_type_snapshot text, frequency_snapshot text, calculation_method_snapshot text, period_start date, period_end date, currency_code text, status text, payment_status text, gross_eligible_amount numeric, expense_deduction_amount numeric, adjustment_amount numeric, calculation_base_amount numeric, driver_percentage numeric, elara_percentage numeric, driver_amount numeric, elara_amount numeric, paid_amount numeric, pending_amount numeric, generated_at timestamp with time zone, submitted_at timestamp with time zone, approved_at timestamp with time zone, rejected_at timestamp with time zone, cancelled_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, settlement_rule_id uuid, approved_by uuid, approved_by_human_code text, approved_by_name text, rejected_by uuid, rejected_by_human_code text, rejected_by_name text, cancelled_by uuid, cancelled_by_human_code text, cancelled_by_name text, created_by uuid, created_by_human_code text, created_by_name text, updated_by uuid, updated_by_human_code text, updated_by_name text, rejection_reason text, cancellation_reason text, notes text, internal_notes text, total_item_count bigint, service_item_count bigint, expense_deduction_count bigint, adjustment_item_count bigint, other_item_count bigint, payment_count bigint, completed_payment_count bigint, rule jsonb, items jsonb, payments jsonb, history jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  perform public.require_admin_user();
  if p_settlement_id is null then
    raise exception 'Settlement id is required.' using errcode = '23502';
  end if;

  return query
    select
      s.id as settlement_id,
      s.human_code as human_code,
      s.driver_id as driver_id,
      d.human_code as driver_human_code,
      nullif(trim(concat_ws(' ', dp.first_name, dp.last_name)), '') as driver_name,
      s.driver_type_snapshot as driver_type_snapshot,
      s.frequency_snapshot as frequency_snapshot,
      s.calculation_method_snapshot as calculation_method_snapshot,
      s.period_start as period_start,
      s.period_end as period_end,
      s.currency_code as currency_code,
      s.status as status,
      s.payment_status as payment_status,
      s.gross_eligible_amount as gross_eligible_amount,
      s.expense_deduction_amount as expense_deduction_amount,
      s.adjustment_amount as adjustment_amount,
      s.calculation_base_amount as calculation_base_amount,
      s.driver_percentage as driver_percentage,
      s.elara_percentage as elara_percentage,
      s.driver_amount as driver_amount,
      s.elara_amount as elara_amount,
      s.paid_amount as paid_amount,
      s.pending_amount as pending_amount,
      s.generated_at as generated_at,
      s.submitted_at as submitted_at,
      s.approved_at as approved_at,
      s.rejected_at as rejected_at,
      s.cancelled_at as cancelled_at,
      s.created_at as created_at,
      s.updated_at as updated_at,
      s.settlement_rule_id as settlement_rule_id,
      s.approved_by as approved_by,
      approved_by_user.human_code as approved_by_human_code,
      nullif(trim(concat_ws(' ', approved_by_person.first_name, approved_by_person.last_name)), '') as approved_by_name,
      s.rejected_by as rejected_by,
      rejected_by_user.human_code as rejected_by_human_code,
      nullif(trim(concat_ws(' ', rejected_by_person.first_name, rejected_by_person.last_name)), '') as rejected_by_name,
      s.cancelled_by as cancelled_by,
      cancelled_by_user.human_code as cancelled_by_human_code,
      nullif(trim(concat_ws(' ', cancelled_by_person.first_name, cancelled_by_person.last_name)), '') as cancelled_by_name,
      s.created_by as created_by,
      created_by_user.human_code as created_by_human_code,
      nullif(trim(concat_ws(' ', created_by_person.first_name, created_by_person.last_name)), '') as created_by_name,
      s.updated_by as updated_by,
      updated_by_user.human_code as updated_by_human_code,
      nullif(trim(concat_ws(' ', updated_by_person.first_name, updated_by_person.last_name)), '') as updated_by_name,
      s.rejection_reason as rejection_reason,
      s.cancellation_reason as cancellation_reason,
      s.notes as notes,
      s.internal_notes as internal_notes,
      item_summary.total_item_count as total_item_count,
      item_summary.service_item_count as service_item_count,
      item_summary.expense_deduction_count as expense_deduction_count,
      item_summary.adjustment_item_count as adjustment_item_count,
      item_summary.other_item_count as other_item_count,
      payment_summary.payment_count as payment_count,
      payment_summary.completed_payment_count as completed_payment_count,
      to_jsonb(rule_row) as rule,
      coalesce(item_data.items, '[]'::jsonb) as items,
      coalesce(payment_data.payments, '[]'::jsonb) as payments,
      coalesce(history_data.history, '[]'::jsonb) as history
    from elara_scoped.settlements s
    join elara_scoped.drivers d on d.id = s.driver_id
    join elara_scoped.persons dp on dp.id = d.person_id
    left join public.settlement_rules rule_row on rule_row.id = s.settlement_rule_id
    left join public.app_users approved_by_user on approved_by_user.id = s.approved_by
    left join elara_scoped.persons approved_by_person on approved_by_person.id = approved_by_user.person_id
    left join public.app_users rejected_by_user on rejected_by_user.id = s.rejected_by
    left join elara_scoped.persons rejected_by_person on rejected_by_person.id = rejected_by_user.person_id
    left join public.app_users cancelled_by_user on cancelled_by_user.id = s.cancelled_by
    left join elara_scoped.persons cancelled_by_person on cancelled_by_person.id = cancelled_by_user.person_id
    left join public.app_users created_by_user on created_by_user.id = s.created_by
    left join elara_scoped.persons created_by_person on created_by_person.id = created_by_user.person_id
    left join public.app_users updated_by_user on updated_by_user.id = s.updated_by
    left join elara_scoped.persons updated_by_person on updated_by_person.id = updated_by_user.person_id
    cross join lateral (
      select count(*) as total_item_count,
        count(*) filter (where i.item_type = 'service_income') as service_item_count,
        count(*) filter (where i.item_type = 'expense_deduction') as expense_deduction_count,
        count(*) filter (where i.item_type in ('positive_adjustment', 'negative_adjustment')) as adjustment_item_count,
        count(*) filter (where i.item_type = 'other') as other_item_count
      from elara_scoped.settlement_items i where i.settlement_id = s.id
    ) item_summary
    cross join lateral (
      select count(*) as payment_count,
        count(*) filter (where p.payment_status = 'completed') as completed_payment_count
      from elara_scoped.settlement_payments p where p.settlement_id = s.id
    ) payment_summary
    left join lateral (
      select jsonb_agg(
        to_jsonb(i) || jsonb_build_object(
          'service_human_code', service_row.human_code,
          'expense_human_code', expense_row.human_code,
          'created_by_actor', case when item_user.id is null then null else jsonb_build_object('id', item_user.id, 'human_code', item_user.human_code, 'name', nullif(trim(concat_ws(' ', item_person.first_name, item_person.last_name)), '')) end
        ) order by i.created_at asc, i.id asc
      ) as items
      from elara_scoped.settlement_items i
      left join elara_scoped.services service_row on service_row.id = i.service_id
      left join elara_scoped.expenses expense_row on expense_row.id = i.expense_id
      left join public.app_users item_user on item_user.id = i.created_by
      left join elara_scoped.persons item_person on item_person.id = item_user.person_id
      where i.settlement_id = s.id
    ) item_data on true
    left join lateral (
      select jsonb_agg(
        to_jsonb(p) || jsonb_build_object(
          'cash_account_name', account_row.name,
          'cash_account_type', account_row.account_type,
          'created_by_actor', case when payment_user.id is null then null else jsonb_build_object('id', payment_user.id, 'human_code', payment_user.human_code, 'name', nullif(trim(concat_ws(' ', payment_person.first_name, payment_person.last_name)), '')) end,
          'updated_by_actor', case when payment_update_user.id is null then null else jsonb_build_object('id', payment_update_user.id, 'human_code', payment_update_user.human_code, 'name', nullif(trim(concat_ws(' ', payment_update_person.first_name, payment_update_person.last_name)), '')) end,
          'cancelled_by_actor', case when payment_cancel_user.id is null then null else jsonb_build_object('id', payment_cancel_user.id, 'human_code', payment_cancel_user.human_code, 'name', nullif(trim(concat_ws(' ', payment_cancel_person.first_name, payment_cancel_person.last_name)), '')) end
        ) order by p.paid_at asc nulls last, p.created_at asc, p.id asc
      ) as payments
      from elara_scoped.settlement_payments p
      left join elara_scoped.cash_accounts account_row on account_row.id = p.cash_account_id
      left join public.app_users payment_user on payment_user.id = p.created_by
      left join elara_scoped.persons payment_person on payment_person.id = payment_user.person_id
      left join public.app_users payment_update_user on payment_update_user.id = p.updated_by
      left join elara_scoped.persons payment_update_person on payment_update_person.id = payment_update_user.person_id
      left join public.app_users payment_cancel_user on payment_cancel_user.id = p.cancelled_by
      left join elara_scoped.persons payment_cancel_person on payment_cancel_person.id = payment_cancel_user.person_id
      where p.settlement_id = s.id
    ) payment_data on true
    left join lateral (
      select jsonb_agg(
        to_jsonb(h) || jsonb_build_object('changed_by_actor', case when history_user.id is null then null else jsonb_build_object('id', history_user.id, 'human_code', history_user.human_code, 'name', nullif(trim(concat_ws(' ', history_person.first_name, history_person.last_name)), '')) end)
        order by h.changed_at asc, h.id asc
      ) as history
      from elara_scoped.settlement_status_history h
      left join public.app_users history_user on history_user.id = h.changed_by_user_id
      left join elara_scoped.persons history_person on history_person.id = history_user.person_id
      where h.settlement_id = s.id
    ) history_data on true
    where s.id = p_settlement_id;

  if not found then
    raise exception 'Settlement was not found.' using errcode = 'P0002';
  end if;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_admin_settlements(text,text,uuid,text,date,date,text,integer,integer)'::regprocedure))<>'aa01e37b5efad632cb2c649ccc0cf14a' then raise exception '0058 function dependency drift: %','get_admin_settlements(text,text,uuid,text,date,date,text,integer,integer)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_admin_settlements(p_status text DEFAULT NULL::text, p_payment_status text DEFAULT NULL::text, p_driver_id uuid DEFAULT NULL::uuid, p_driver_type text DEFAULT NULL::text, p_period_from date DEFAULT NULL::date, p_period_to date DEFAULT NULL::date, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS TABLE(settlement_id uuid, human_code text, driver_id uuid, driver_human_code text, driver_name text, driver_type_snapshot text, frequency_snapshot text, calculation_method_snapshot text, period_start date, period_end date, currency_code text, status text, payment_status text, gross_eligible_amount numeric, expense_deduction_amount numeric, adjustment_amount numeric, calculation_base_amount numeric, driver_percentage numeric, elara_percentage numeric, driver_amount numeric, elara_amount numeric, paid_amount numeric, pending_amount numeric, generated_at timestamp with time zone, submitted_at timestamp with time zone, approved_at timestamp with time zone, rejected_at timestamp with time zone, cancelled_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, total_item_count bigint, service_item_count bigint, expense_deduction_count bigint, adjustment_item_count bigint, other_item_count bigint, payment_count bigint, completed_payment_count bigint, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_status text;
  v_payment_status text;
  v_driver_type text;
  v_search text;
  v_limit integer;
  v_offset integer;
begin
  perform public.require_admin_user();
  v_status := nullif(lower(trim(coalesce(p_status, ''))), '');
  v_payment_status := nullif(lower(trim(coalesce(p_payment_status, ''))), '');
  v_driver_type := nullif(lower(trim(coalesce(p_driver_type, ''))), '');
  v_search := nullif(lower(trim(coalesce(p_search, ''))), '');
  v_limit := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_offset := coalesce(p_offset, 0);

  if v_status is not null and v_status not in ('draft', 'generated', 'submitted', 'approved', 'rejected', 'cancelled') then
    raise exception 'Invalid settlement status filter.' using errcode = '23514';
  end if;
  if v_payment_status is not null and v_payment_status not in ('unpaid', 'partial', 'paid', 'cancelled') then
    raise exception 'Invalid settlement payment status filter.' using errcode = '23514';
  end if;
  if v_driver_type is not null and v_driver_type not in ('internal_driver', 'external_collaborator') then
    raise exception 'Invalid settlement driver type filter.' using errcode = '23514';
  end if;
  if v_offset < 0 then
    raise exception 'Settlement offset cannot be negative.' using errcode = '23514';
  end if;
  if p_period_from is not null and p_period_to is not null and p_period_from > p_period_to then
    raise exception 'Settlement period filter start cannot be after end.' using errcode = '23514';
  end if;

  -- Inclusive overlap with the requested period. Search is a literal substring;
  -- '%' and '_' are not wildcards. Window count is computed before pagination.
  return query
    with filtered as (
      select
      s.id as settlement_id,
      s.human_code as human_code,
      s.driver_id as driver_id,
      d.human_code as driver_human_code,
      nullif(trim(concat_ws(' ', dp.first_name, dp.last_name)), '') as driver_name,
      s.driver_type_snapshot as driver_type_snapshot,
      s.frequency_snapshot as frequency_snapshot,
      s.calculation_method_snapshot as calculation_method_snapshot,
      s.period_start as period_start,
      s.period_end as period_end,
      s.currency_code as currency_code,
      s.status as status,
      s.payment_status as payment_status,
      s.gross_eligible_amount as gross_eligible_amount,
      s.expense_deduction_amount as expense_deduction_amount,
      s.adjustment_amount as adjustment_amount,
      s.calculation_base_amount as calculation_base_amount,
      s.driver_percentage as driver_percentage,
      s.elara_percentage as elara_percentage,
      s.driver_amount as driver_amount,
      s.elara_amount as elara_amount,
      s.paid_amount as paid_amount,
      s.pending_amount as pending_amount,
      s.generated_at as generated_at,
      s.submitted_at as submitted_at,
      s.approved_at as approved_at,
      s.rejected_at as rejected_at,
      s.cancelled_at as cancelled_at,
      s.created_at as created_at,
      s.updated_at as updated_at,
      item_summary.total_item_count as total_item_count,
      item_summary.service_item_count as service_item_count,
      item_summary.expense_deduction_count as expense_deduction_count,
      item_summary.adjustment_item_count as adjustment_item_count,
      item_summary.other_item_count as other_item_count,
      payment_summary.payment_count as payment_count,
      payment_summary.completed_payment_count as completed_payment_count
    from elara_scoped.settlements s
    join elara_scoped.drivers d on d.id = s.driver_id
    join elara_scoped.persons dp on dp.id = d.person_id
    cross join lateral (
      select count(*) as total_item_count,
        count(*) filter (where i.item_type = 'service_income') as service_item_count,
        count(*) filter (where i.item_type = 'expense_deduction') as expense_deduction_count,
        count(*) filter (where i.item_type in ('positive_adjustment', 'negative_adjustment')) as adjustment_item_count,
        count(*) filter (where i.item_type = 'other') as other_item_count
      from elara_scoped.settlement_items i where i.settlement_id = s.id
    ) item_summary
    cross join lateral (
      select count(*) as payment_count,
        count(*) filter (where p.payment_status = 'completed') as completed_payment_count
      from elara_scoped.settlement_payments p where p.settlement_id = s.id
    ) payment_summary
      where (v_status is null or s.status = v_status)
        and (v_payment_status is null or s.payment_status = v_payment_status)
        and (p_driver_id is null or s.driver_id = p_driver_id)
        and (v_driver_type is null or s.driver_type_snapshot = v_driver_type)
        and (p_period_from is null or s.period_end >= p_period_from)
        and (p_period_to is null or s.period_start <= p_period_to)
        and (v_search is null
          or strpos(lower(s.human_code), v_search) > 0
          or strpos(lower(d.human_code), v_search) > 0
          or strpos(lower(concat_ws(' ', dp.first_name, dp.last_name)), v_search) > 0)
    )
    select f.*, count(*) over () as total_count
    from filtered f
    order by f.period_end desc, f.created_at desc, f.human_code desc, f.settlement_id desc
    limit v_limit offset v_offset;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_driver_cash_finance_summary()'::regprocedure))<>'fb2db1bb844f1a33b2c1b398c498e552' then raise exception '0058 function dependency drift: %','get_driver_cash_finance_summary()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_driver_cash_finance_summary()
 RETURNS TABLE(driver_id uuid, currency_code text, cash_collected_amount numeric, remitted_amount numeric, pending_remittance_amount numeric, open_discrepancy_count integer, open_discrepancy_amount numeric, excess_under_review_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_cash_account_id uuid;
  v_currency_code text;
  v_cash_collected_amount numeric(14, 2);
  v_remitted_amount numeric(14, 2);
  v_open_discrepancy_count integer;
  v_open_discrepancy_amount numeric(14, 2);
  v_excess_under_review_amount numeric(14, 2);
begin
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to read driver cash finance summary.'
      using errcode = '42501';
  end if;

  select account.id, account.currency_code
    into v_cash_account_id, v_currency_code
  from elara_scoped.cash_accounts account
  where account.driver_id = v_driver_id
    and account.account_type = 'driver'
    and account.status = 'active';

  if v_cash_account_id is null then
    raise exception 'An active driver cash account is required to read driver cash finance summary.'
      using errcode = '23503';
  end if;

  select coalesce(round(sum(movement.amount), 2), 0)
    into v_cash_collected_amount
  from elara_scoped.cash_movements movement
  join elara_scoped.service_payments payment
    on payment.id = movement.service_payment_id
  where movement.cash_account_id = v_cash_account_id
    and (movement.actor_driver_id is null or movement.actor_driver_id = v_driver_id)
    and movement.movement_type = 'inflow'
    and movement.movement_category = 'service_payment'
    and payment.payment_method = 'cash'
    and payment.payment_status = 'completed'
    and not exists (
      select 1
      from elara_scoped.cash_movements reversal
      where reversal.original_movement_id = movement.id
        and reversal.movement_category = 'reversal'
    );

  select coalesce(round(sum(
      case
        when remittance.status = 'verified' then coalesce(remittance.verified_amount, remittance.declared_amount)
        else remittance.declared_amount
      end
    ), 2), 0)
    into v_remitted_amount
  from elara_scoped.cash_remittances remittance
  where remittance.driver_id = v_driver_id
    and remittance.source_cash_account_id = v_cash_account_id
    and remittance.currency_code = v_currency_code
    and remittance.status in ('submitted', 'received', 'verified');

  select
      count(*)::integer,
      coalesce(round(sum(discrepancy.difference_amount), 2), 0),
      coalesce(round(sum(greatest(discrepancy.difference_amount, 0)), 2), 0)
    into
      v_open_discrepancy_count,
      v_open_discrepancy_amount,
      v_excess_under_review_amount
  from elara_scoped.cash_discrepancies discrepancy
  where discrepancy.cash_account_id = v_cash_account_id
    and discrepancy.currency_code = v_currency_code
    and discrepancy.status in ('open', 'under_review');

  driver_id := v_driver_id;
  currency_code := v_currency_code;
  cash_collected_amount := v_cash_collected_amount;
  remitted_amount := v_remitted_amount;
  select coalesce(sum(available_amount),0) into pending_remittance_amount
  from elara_private.driver_cash_available where cash_account_id=v_cash_account_id;
  open_discrepancy_count := v_open_discrepancy_count;
  open_discrepancy_amount := v_open_discrepancy_amount;
  excess_under_review_amount := v_excess_under_review_amount;

  return next;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_driver_expense_detail(uuid)'::regprocedure))<>'7726b098e35f4685fa05a0049efbafcd' then raise exception '0058 function dependency drift: %','get_driver_expense_detail(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_driver_expense_detail(p_expense_id uuid)
 RETURNS TABLE(expense_id uuid, human_code text, expense_date date, description text, category_id uuid, category_key text, category_name text, currency_code text, amount numeric, status text, payment_status text, reimbursable boolean, reimbursement_status text, approved_at timestamp with time zone, rejected_at timestamp with time zone, rejection_reason text, cancelled_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, service_human_code text, vehicle_human_code text, reimbursed_amount numeric, last_reimbursed_at timestamp with time zone, completed_reimbursement_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
begin
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to read driver expense detail.'
      using errcode = '42501';
  end if;

  if p_expense_id is null then
    return;
  end if;

  return query
  select
    expense.id as expense_id,
    expense.human_code,
    expense.expense_date,
    expense.description,
    category.id as category_id,
    category.key as category_key,
    category.name_es as category_name,
    expense.currency_code,
    expense.total_amount as amount,
    expense.status,
    expense.payment_status,
    expense.reimbursable,
    expense.reimbursement_status,
    expense.approved_at,
    expense.rejected_at,
    expense.rejection_reason,
    expense.cancelled_at,
    expense.created_at,
    expense.updated_at,
    service.human_code as service_human_code,
    vehicle.human_code as vehicle_human_code,
    reimbursement.reimbursed_amount,
    reimbursement.last_reimbursed_at,
    reimbursement.completed_reimbursement_count
  from elara_scoped.expenses expense
  join public.expense_categories category
    on category.id = expense.category_id
  left join elara_scoped.services service
    on service.id = expense.service_id
    and public.rls_driver_can_access_service(expense.service_id)
  left join elara_scoped.vehicles vehicle
    on vehicle.id = expense.vehicle_id
    and public.rls_driver_can_access_vehicle(expense.vehicle_id)
  cross join lateral (
    select
      round(sum(reimbursement_record.amount), 2)::numeric(14, 2) as reimbursed_amount,
      max(reimbursement_record.reimbursed_at) as last_reimbursed_at,
      count(*)::integer as completed_reimbursement_count
    from elara_scoped.expense_reimbursements reimbursement_record
    where reimbursement_record.expense_id = expense.id
      and reimbursement_record.reimbursed_driver_id = v_driver_id
      and reimbursement_record.status = 'completed'
  ) reimbursement
  where expense.id = p_expense_id
    and expense.payment_responsibility = 'driver_advance'
    and expense.advanced_by_driver_id = v_driver_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_driver_expenses()'::regprocedure))<>'c34b97e146a9687db097b6f50f0536ff' then raise exception '0058 function dependency drift: %','get_driver_expenses()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_driver_expenses()
 RETURNS TABLE(expense_id uuid, human_code text, expense_date date, description text, category_id uuid, category_key text, category_name text, currency_code text, amount numeric, status text, payment_status text, reimbursable boolean, reimbursement_status text, approved_at timestamp with time zone, rejected_at timestamp with time zone, cancelled_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, service_id uuid, service_human_code text, vehicle_id uuid, vehicle_human_code text, reimbursed_amount numeric, last_reimbursed_at timestamp with time zone, completed_reimbursement_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
begin
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to read driver expenses.'
      using errcode = '42501';
  end if;

  return query
  select
    expense.id as expense_id,
    expense.human_code,
    expense.expense_date,
    expense.description,
    category.id as category_id,
    category.key as category_key,
    category.name_es as category_name,
    expense.currency_code,
    expense.total_amount as amount,
    expense.status,
    expense.payment_status,
    expense.reimbursable,
    expense.reimbursement_status,
    expense.approved_at,
    expense.rejected_at,
    expense.cancelled_at,
    expense.created_at,
    expense.updated_at,
    expense.service_id,
    service.human_code as service_human_code,
    expense.vehicle_id,
    vehicle.human_code as vehicle_human_code,
    reimbursement.reimbursed_amount,
    reimbursement.last_reimbursed_at,
    reimbursement.completed_reimbursement_count
  from elara_scoped.expenses expense
  join public.expense_categories category
    on category.id = expense.category_id
  left join elara_scoped.services service
    on service.id = expense.service_id
    and public.rls_driver_can_access_service(expense.service_id)
  left join elara_scoped.vehicles vehicle
    on vehicle.id = expense.vehicle_id
    and public.rls_driver_can_access_vehicle(expense.vehicle_id)
  cross join lateral (
    select
      round(sum(reimbursement_record.amount), 2)::numeric(14, 2) as reimbursed_amount,
      max(reimbursement_record.reimbursed_at) as last_reimbursed_at,
      count(*)::integer as completed_reimbursement_count
    from elara_scoped.expense_reimbursements reimbursement_record
    where reimbursement_record.expense_id = expense.id
      and reimbursement_record.reimbursed_driver_id = v_driver_id
      and reimbursement_record.status = 'completed'
  ) reimbursement
  where expense.payment_responsibility = 'driver_advance'
    and expense.advanced_by_driver_id = v_driver_id
  order by expense.expense_date desc, expense.created_at desc, expense.id desc;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_driver_service_overview()'::regprocedure))<>'83f4ca4c2e8522a408e0ab0def16686e' then raise exception '0058 function dependency drift: %','get_driver_service_overview()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_driver_service_overview()
 RETURNS TABLE(service_id uuid, human_code text, service_type text, operational_status text, scheduled_start_at timestamp with time zone, assignment_id uuid, assignment_status text, assigned_at timestamp with time zone, accepted_at timestamp with time zone, rejected_at timestamp with time zone, ended_at timestamp with time zone, vehicle_id uuid, vehicle_human_code text, plate_normalized text, brand text, model text, customer_display_name text, origin_label text, origin_address text, origin_city text, destination_label text, destination_address text, destination_city text, primary_passenger_name text, primary_passenger_phone text, driver_stage text, driver_stage_updated_at timestamp with time zone, closure_type text, closed_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
begin
  v_driver_id := public.rls_current_driver_id();

  if v_driver_id is null then
    raise exception 'A valid conductor active context is required to read driver services.'
      using errcode = '42501';
  end if;

  return query
    select
      service.id as service_id,
      service.human_code,
      service.service_type,
      service.operational_status,
      service.scheduled_start_at,
      assignment.id as assignment_id,
      assignment.assignment_status,
      assignment.assigned_at,
      assignment.accepted_at,
      assignment.rejected_at,
      assignment.ended_at,
      assignment.vehicle_id,
      vehicle.human_code as vehicle_human_code,
      vehicle.plate_normalized,
      vehicle.brand,
      vehicle.model,
      coalesce(
        case
          when customer.customer_type = 'company' then coalesce(company.trade_name, company.legal_name)
          else concat_ws(' ', person.first_name, person.last_name)
        end,
        ''
      ) as customer_display_name,
      origin_location.label as origin_label,
      origin_location.address as origin_address,
      origin_location.city as origin_city,
      destination_location.label as destination_label,
      destination_location.address as destination_address,
      destination_location.city as destination_city,
      passenger.display_name as primary_passenger_name,
      passenger.phone as primary_passenger_phone,
      progress.stage as driver_stage,
      progress.last_update_at as driver_stage_updated_at,
      closure.closure_type,
      closure.closed_at
    from elara_scoped.service_assignments assignment
    join elara_scoped.services service
      on service.id = assignment.service_id
      and service.deleted_at is null
    join elara_scoped.customers customer on customer.id = service.customer_id
    left join elara_scoped.companies company on company.id = customer.company_id
    left join elara_scoped.persons person on person.id = customer.person_id
    left join elara_scoped.vehicles vehicle on vehicle.id = assignment.vehicle_id
    left join lateral (
      select location.label, location.address, location.city
      from elara_scoped.service_locations location
      where location.service_id = service.id
        and location.location_type = 'origin'
      order by location.sort_order, location.created_at
      limit 1
    ) origin_location on true
    left join lateral (
      select location.label, location.address, location.city
      from elara_scoped.service_locations location
      where location.service_id = service.id
        and location.location_type = 'destination'
      order by location.sort_order, location.created_at
      limit 1
    ) destination_location on true
    left join lateral (
      select passenger_row.display_name, passenger_row.phone
      from elara_scoped.service_passengers passenger_row
      where passenger_row.service_id = service.id
      order by passenger_row.is_primary desc, passenger_row.created_at
      limit 1
    ) passenger on true
    left join elara_scoped.service_driver_progress progress
      on progress.service_id = service.id
      and progress.assignment_id = assignment.id
      and progress.driver_id = v_driver_id
    left join elara_scoped.service_closures closure on closure.service_id = service.id
    where assignment.driver_id = v_driver_id
      and (
        assignment.assignment_status in ('pending_acceptance', 'accepted')
        or (
          assignment.assignment_status = 'ended'
          and assignment.accepted_at is not null
          and assignment.ended_at is not null
        )
      )
    order by service.scheduled_start_at asc, service.id asc;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='get_service_financial_close_context(uuid)'::regprocedure))<>'639086aa3f20a828e70015c0d297b614' then raise exception '0058 function dependency drift: %','get_service_financial_close_context(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.get_service_financial_close_context(p_service_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare v_actor uuid; v_driver uuid; v_service public.services%rowtype; v_fin public.service_financials%rowtype; v_close jsonb;
begin
 v_actor:=public.rls_current_app_user_id();
 if v_actor is null then raise exception 'Valid app session required.' using errcode='28000'; end if;
 select * into v_service from elara_scoped.services where id=p_service_id and deleted_at is null;
 if not found then raise exception 'Service not found.' using errcode='23503'; end if;
 if not public.rls_is_admin() then
  v_driver:=public.rls_current_driver_id();
  if v_service.operational_status='completed' then perform elara_private.cash_close_driver(p_service_id);
  elsif v_driver is null or not exists(select 1 from elara_scoped.service_assignments a where a.service_id=p_service_id
   and a.driver_id=v_driver and a.assignment_status='accepted' and a.ended_at is null and a.accepted_by_driver_id=v_driver) then
   raise exception 'Service is not owned by current conductor.' using errcode='42501'; end if;
 end if;
 select * into v_fin from elara_scoped.service_financials where service_id=p_service_id;
 select metadata->'result' into v_close from public.audit_logs where entity_id=p_service_id and metadata->>'financial_contract'='0050' and metadata->>'initial_close'='true';
 return jsonb_build_object('service_id',p_service_id,'operational_status',v_service.operational_status,'pricing_status',v_fin.pricing_status,
  'total_amount',v_fin.total_amount,'paid_amount',v_fin.paid_amount,'pending_amount',v_fin.pending_amount,'currency_code',v_fin.currency_code,
  'financial_close',case when v_close is null then 'pending' else 'resolved' end,
  'no_charge',v_fin.pricing_status='finalized' and v_fin.total_amount=0,
  'last_receipt',(select jsonb_build_object('request_key',metadata->>'request_key','result',metadata->'result')
    from public.audit_logs where entity_id=p_service_id and actor_app_user_id=v_actor and metadata->>'financial_contract'='0050'
    order by created_at desc,id desc limit 1),
  'cash_account_ready',exists(select 1 from elara_scoped.cash_accounts where driver_id=v_driver and account_type='driver' and status='active' and currency_code=v_fin.currency_code),
  'payments',(select coalesce(jsonb_agg(jsonb_build_object('payment_id',p.id,'amount',p.amount,'status',p.payment_status)),'[]') from elara_scoped.service_payments p where p.service_id=p_service_id),
  'receivable',(select jsonb_build_object('id',r.id,'pending_amount',r.pending_amount,'status',r.status) from elara_scoped.receivables r where r.service_id=p_service_id and r.status in ('open','overdue','partial') limit 1));
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='has_available_internal_driver(timestamp with time zone,uuid)'::regprocedure))<>'1ec4191c8f6e26093441a112a9cb83d8' then raise exception '0058 function dependency drift: %','has_available_internal_driver(timestamp with time zone,uuid)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='investigate_incident(uuid)'::regprocedure))<>'85578d416f510bf9f410e85437309e3f' then raise exception '0058 function dependency drift: %','investigate_incident(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.investigate_incident(p_incident_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_inc public.incidents%rowtype;
begin v_actor:=public.require_admin_user(); select * into v_inc from elara_scoped.incidents where id=p_incident_id for update; if not found then raise exception 'Incident was not found.' using errcode='23503'; end if; update public.incidents set status='investigating', updated_by=v_actor where id=p_incident_id; return p_incident_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='pay_settlement(uuid,uuid,timestamp with time zone,text)'::regprocedure))<>'2cfe8803a9887b67d00f861fd9228116' then raise exception '0058 function dependency drift: %','pay_settlement(uuid,uuid,timestamp with time zone,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.pay_settlement(p_settlement_id uuid, p_cash_account_id uuid, p_paid_at timestamp with time zone DEFAULT now(), p_notes text DEFAULT NULL::text)
 RETURNS TABLE(settlement_payment_id uuid, cash_movement_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_set public.settlements%rowtype; v_cash_account public.cash_accounts%rowtype; v_payment_id uuid; v_cash_id uuid;
begin
  v_actor := public.require_admin_user();
  select * into v_set from elara_scoped.settlements where id=p_settlement_id for update;
  if not found then raise exception 'Settlement was not found.' using errcode='23503'; end if;
  if v_set.status <> 'approved' then raise exception 'Only approved settlements can be paid.' using errcode='23514'; end if;
  if v_set.pending_amount <= 0 then raise exception 'Settlement has no pending amount.' using errcode='23514'; end if;
  select * into v_cash_account from elara_scoped.cash_accounts where id=p_cash_account_id and status='active' for update;
  if not found then raise exception 'Active cash account was not found.' using errcode='23503'; end if;
  if v_cash_account.currency_code <> v_set.currency_code then raise exception 'Settlement payment cash account currency must match settlement currency.' using errcode='23514'; end if;
  insert into public.settlement_payments (settlement_id,payment_method,payment_status,amount,currency_code,cash_account_id,paid_at,notes,created_by,updated_by)
  values (p_settlement_id,'cash','completed',v_set.pending_amount,v_set.currency_code,p_cash_account_id,coalesce(p_paid_at,now()),p_notes,v_actor,v_actor)
  returning id into v_payment_id;
  insert into public.cash_movements (cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,source_type,source_id,description,created_by)
  values (p_cash_account_id,'outflow','other',v_set.pending_amount,v_set.currency_code,coalesce(p_paid_at,now()),'settlement_payment',v_payment_id,'Settlement payment '||v_set.human_code,v_actor)
  returning id into v_cash_id;
  perform public.recalculate_settlement(p_settlement_id);
  perform public.secure_audit('payment','settlement_payments',v_payment_id,null,null,jsonb_build_object('settlement_id',p_settlement_id,'cash_movement_id',v_cash_id,'amount',v_set.pending_amount),'Settlement payment registered.','{}'::jsonb,v_actor,null);
  settlement_payment_id:=v_payment_id; cash_movement_id:=v_cash_id; return next;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_cash_count()'::regprocedure))<>'bed52e98740793d5268bbfdcf29b0df3' then raise exception '0058 function dependency drift: %','prepare_cash_count()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_cash_count()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_account_currency text;
  v_overlap_id uuid;
begin
  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));

  if tg_op = 'INSERT' and new.status <> 'draft' then
    raise exception 'Cash counts must be created in draft status.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and old.status in ('verified', 'cancelled') then
    raise exception 'Final cash counts cannot be updated directly.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if old.status = 'draft' and new.status not in ('counted', 'cancelled') then
      raise exception 'Invalid cash count status transition: draft can only move to counted or cancelled.'
        using errcode = '23514';
    elsif old.status = 'counted' and new.status not in ('verified', 'cancelled') then
      raise exception 'Invalid cash count status transition: counted can only move to verified or cancelled.'
        using errcode = '23514';
    end if;
  end if;

  select account.currency_code
  into v_account_currency
  from elara_scoped.cash_accounts account
  where account.id = new.cash_account_id;

  if v_account_currency is null then
    raise exception 'Cash count references a missing cash account.'
      using errcode = '23503';
  end if;

  if new.currency_code <> v_account_currency then
    raise exception 'Cash count currency must match the cash account currency.'
      using errcode = '23514';
  end if;

  if new.status in ('draft', 'counted')
    and new.period_start_at is not null
    and new.period_end_at is not null
  then
    select existing_count.id
    into v_overlap_id
    from elara_scoped.cash_counts existing_count
    where existing_count.cash_account_id = new.cash_account_id
      and existing_count.id <> new.id
      and existing_count.status in ('draft', 'counted')
      and existing_count.period_start_at is not null
      and existing_count.period_end_at is not null
      and tstzrange(existing_count.period_start_at, existing_count.period_end_at, '[]')
          && tstzrange(new.period_start_at, new.period_end_at, '[]')
    limit 1;

    if found then
      raise exception 'Cash account already has an active cash count overlapping this period.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_cash_count_item()'::regprocedure))<>'86026a32789f894602877c431f7e9130' then raise exception '0058 function dependency drift: %','prepare_cash_count_item()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_cash_count_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count_status text;
  v_cash_count_id uuid;
begin
  if tg_op = 'DELETE' then
    v_cash_count_id := old.cash_count_id;
  else
    v_cash_count_id := new.cash_count_id;
  end if;

  select cash_count.status
  into v_count_status
  from elara_scoped.cash_counts cash_count
  where cash_count.id = v_cash_count_id;

  if v_count_status is null then
    raise exception 'Cash count item references a missing cash count.'
      using errcode = '23503';
  end if;

  if v_count_status in ('verified', 'cancelled') then
    raise exception 'Cash count items cannot be changed after verification or cancellation.'
      using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  new.line_amount := round(new.denomination * new.quantity, 2);

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_cash_discrepancy()'::regprocedure))<>'fb75b762d4e92876f545b2da56ea4a10' then raise exception '0058 function dependency drift: %','prepare_cash_discrepancy()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_cash_discrepancy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_account_currency text;
  v_count public.cash_counts%rowtype;
  v_remittance public.cash_remittances%rowtype;
begin
  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));

  if tg_op = 'INSERT' and new.status <> 'open' then
    raise exception 'Cash discrepancies must be created in open status.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and old.status in ('resolved', 'cancelled') then
    raise exception 'Final cash discrepancies cannot be updated directly.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if old.status = 'open' and new.status not in ('under_review', 'resolved', 'cancelled') then
      raise exception 'Invalid cash discrepancy status transition: open can only move to under_review, resolved or cancelled.'
        using errcode = '23514';
    elsif old.status = 'under_review' and new.status not in ('resolved', 'cancelled') then
      raise exception 'Invalid cash discrepancy status transition: under_review can only move to resolved or cancelled.'
        using errcode = '23514';
    end if;
  end if;

  select account.currency_code
  into v_account_currency
  from elara_scoped.cash_accounts account
  where account.id = new.cash_account_id;

  if v_account_currency is null then
    raise exception 'Cash discrepancy references a missing cash account.'
      using errcode = '23503';
  end if;

  if new.currency_code <> v_account_currency then
    raise exception 'Cash discrepancy currency must match cash account currency.'
      using errcode = '23514';
  end if;

  if new.discrepancy_type = 'cash_count' then
    select *
    into v_count
    from elara_scoped.cash_counts cash_count
    where cash_count.id = new.cash_count_id;

    if not found then
      raise exception 'Cash discrepancy references a missing cash count.'
        using errcode = '23503';
    end if;

    if v_count.cash_account_id <> new.cash_account_id or v_count.currency_code <> new.currency_code then
      raise exception 'Cash discrepancy must match the cash count account and currency.'
        using errcode = '23514';
    end if;
  elsif new.discrepancy_type = 'remittance' then
    select *
    into v_remittance
    from elara_scoped.cash_remittances remittance
    where remittance.id = new.remittance_id;

    if not found then
      raise exception 'Cash discrepancy references a missing cash remittance.'
        using errcode = '23503';
    end if;

    if v_remittance.currency_code <> new.currency_code then
      raise exception 'Cash discrepancy must match the remittance currency.'
        using errcode = '23514';
    end if;

    if v_remittance.source_cash_account_id <> new.cash_account_id
      and v_remittance.destination_cash_account_id <> new.cash_account_id
    then
      raise exception 'Cash discrepancy account must be part of the remittance.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_cash_remittance()'::regprocedure))<>'ef5d7f8a555945d7d9f52e39f664259b' then raise exception '0058 function dependency drift: %','prepare_cash_remittance()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_cash_remittance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source public.cash_accounts%rowtype;
  v_destination public.cash_accounts%rowtype;
begin
  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));

  if tg_op = 'INSERT' and new.status <> 'draft' then
    raise exception 'Cash remittances must be created in draft status.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and old.status in ('verified', 'cancelled') then
    raise exception 'Final cash remittances cannot be updated directly.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if old.status = 'draft' and new.status not in ('prepared', 'cancelled') then
      raise exception 'Invalid cash remittance status transition: draft can only move to prepared or cancelled.'
        using errcode = '23514';
    elsif old.status = 'prepared' and new.status not in ('submitted', 'cancelled') then
      raise exception 'Invalid cash remittance status transition: prepared can only move to submitted or cancelled.'
        using errcode = '23514';
    elsif old.status = 'submitted' and new.status not in ('received', 'cancelled') then
      raise exception 'Invalid cash remittance status transition: submitted can only move to received or cancelled.'
        using errcode = '23514';
    elsif old.status = 'received' and new.status not in ('verified', 'cancelled') then
      raise exception 'Invalid cash remittance status transition: received can only move to verified or cancelled.'
        using errcode = '23514';
    end if;
  end if;

  select *
  into v_source
  from elara_scoped.cash_accounts account
  where account.id = new.source_cash_account_id;

  if not found then
    raise exception 'Cash remittance references a missing source cash account.'
      using errcode = '23503';
  end if;

  select *
  into v_destination
  from elara_scoped.cash_accounts account
  where account.id = new.destination_cash_account_id;

  if not found then
    raise exception 'Cash remittance references a missing destination cash account.'
      using errcode = '23503';
  end if;

  if v_source.currency_code <> new.currency_code or v_destination.currency_code <> new.currency_code then
    raise exception 'Cash remittance currency must match source and destination cash accounts.'
      using errcode = '23514';
  end if;

  if new.status in ('submitted', 'received', 'verified') then
    if v_source.status <> 'active' or v_destination.status <> 'active' then
      raise exception 'Submitted, received or verified remittances require active cash accounts.'
        using errcode = '23514';
    end if;

    if v_source.account_type = 'driver' and new.submitted_by_driver_id is null then
      raise exception 'Driver cash remittances require submitted_by_driver_id when submitted or later.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_cash_remittance_item()'::regprocedure))<>'90d561912df163676c11d0e4660f9b36' then raise exception '0058 function dependency drift: %','prepare_cash_remittance_item()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_cash_remittance_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_remittance_status text;
  v_remittance_id uuid;
  v_existing_remittance_id uuid;
  v_payment public.service_payments%rowtype;
  v_movement public.cash_movements%rowtype;
begin
  if tg_op = 'DELETE' then
    v_remittance_id := old.remittance_id;
  else
    v_remittance_id := new.remittance_id;
  end if;

  select remittance.status
  into v_remittance_status
  from elara_scoped.cash_remittances remittance
  where remittance.id = v_remittance_id;

  if v_remittance_status is null then
    raise exception 'Cash remittance item references a missing remittance.'
      using errcode = '23503';
  end if;

  if v_remittance_status not in ('draft', 'prepared') then
    raise exception 'Cash remittance items cannot be changed after submission.'
      using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if new.service_payment_id is not null then
    select *
    into v_payment
    from elara_scoped.service_payments payment
    where payment.id = new.service_payment_id;

    if not found then
      raise exception 'Cash remittance item references a missing service payment.'
        using errcode = '23503';
    end if;

    if new.service_id is not null and new.service_id <> v_payment.service_id then
      raise exception 'Cash remittance item service_id must match the service payment.'
        using errcode = '23514';
    end if;

    new.service_id := v_payment.service_id;
  end if;

  if new.cash_movement_id is not null then
    select *
    into v_movement
    from elara_scoped.cash_movements movement
    where movement.id = new.cash_movement_id;

    if not found then
      raise exception 'Cash remittance item references a missing cash movement.'
        using errcode = '23503';
    end if;

    if new.service_payment_id is not null and v_movement.service_payment_id is not null and new.service_payment_id <> v_movement.service_payment_id then
      raise exception 'Cash movement and service payment references must represent the same operation.'
        using errcode = '23514';
    end if;

    if new.service_id is not null and v_movement.service_id is not null and new.service_id <> v_movement.service_id then
      raise exception 'Cash remittance item service_id must match the cash movement.'
        using errcode = '23514';
    end if;

    if new.service_id is null then
      new.service_id := v_movement.service_id;
    end if;
  end if;

  if new.cash_movement_id is not null then
    select item.remittance_id
    into v_existing_remittance_id
    from elara_scoped.cash_remittance_items item
    join elara_scoped.cash_remittances remittance on remittance.id = item.remittance_id
    where item.cash_movement_id = new.cash_movement_id
      and item.id <> new.id
      and remittance.status <> 'cancelled'
      and (remittance.source_model_version=1 or (select source_model_version from elara_scoped.cash_remittances where id=new.remittance_id)=1)
    limit 1;

    if found then
      raise exception 'Cash movement already belongs to another active remittance.'
        using errcode = '23514';
    end if;
  end if;

  if new.service_payment_id is not null then
    select item.remittance_id
    into v_existing_remittance_id
    from elara_scoped.cash_remittance_items item
    join elara_scoped.cash_remittances remittance on remittance.id = item.remittance_id
    where item.service_payment_id = new.service_payment_id
      and item.id <> new.id
      and remittance.status <> 'cancelled'
      and (remittance.source_model_version=1 or (select source_model_version from elara_scoped.cash_remittances where id=new.remittance_id)=1)
    limit 1;

    if found then
      raise exception 'Service payment already belongs to another active remittance.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_expense_allocation()'::regprocedure))<>'7627bb995842427602f9c7ed50f8002f' then raise exception '0058 function dependency drift: %','prepare_expense_allocation()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_expense_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_expense_status text;
begin
  if TG_OP = 'DELETE' then
    select e.status into v_expense_status from elara_scoped.expenses e where e.id = OLD.expense_id;
    if v_expense_status in ('approved', 'cancelled') then
      raise exception 'No se pueden eliminar allocations de un gasto aprobado o cancelado';
    end if;
    return OLD;
  elsif TG_OP = 'UPDATE' then
    select e.status into v_expense_status from elara_scoped.expenses e where e.id = OLD.expense_id;
    if v_expense_status in ('approved', 'cancelled') then
      raise exception 'No se pueden modificar allocations de un gasto aprobado o cancelado';
    end if;

    if NEW.expense_id is distinct from OLD.expense_id then
      raise exception 'No se puede mover una allocation entre gastos';
    end if;
  elsif TG_OP = 'INSERT' then
    select e.status into v_expense_status from elara_scoped.expenses e where e.id = NEW.expense_id;
    if v_expense_status in ('approved', 'cancelled') then
      raise exception 'No se pueden crear allocations sobre un gasto aprobado o cancelado';
    end if;
  end if;

  NEW.allocated_amount := round(NEW.allocated_amount, 2);

  if NEW.service_id is not null and not exists (select 1 from elara_scoped.services s where s.id = NEW.service_id and s.deleted_at is null) then
    raise exception 'El servicio de la allocation no existe o está eliminado';
  end if;

  if NEW.vehicle_id is not null and not exists (select 1 from elara_scoped.vehicles v where v.id = NEW.vehicle_id and v.inactive_at is null) then
    raise exception 'El vehículo de la allocation no existe o está inactivo';
  end if;

  if NEW.driver_id is not null and not exists (select 1 from elara_scoped.drivers d where d.id = NEW.driver_id and d.administrative_status <> 'inactive') then
    raise exception 'El conductor de la allocation no existe o está inactivo';
  end if;

  return NEW;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_expense_document()'::regprocedure))<>'e5e8884a586a5836a59f50e5fec8334a' then raise exception '0058 function dependency drift: %','prepare_expense_document()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_expense_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_expense_status text;
  v_replacement_allowed boolean := false;
begin
  if TG_OP = 'DELETE' then
    raise exception 'Los documentos de gastos no se eliminan físicamente; deben reemplazarse o anularse';
  elsif TG_OP = 'UPDATE' then
    if NEW.expense_id is distinct from OLD.expense_id then
      raise exception 'No se puede mover un documento entre gastos';
    end if;

    select e.status into v_expense_status from elara_scoped.expenses e where e.id = NEW.expense_id;
    v_replacement_allowed := current_setting('elara.expense_document_replacement', true) is not distinct from NEW.expense_id::text;

    if v_expense_status = 'approved' and not v_replacement_allowed then
      raise exception 'No se pueden modificar documentos de un gasto aprobado fuera del flujo controlado de reemplazo';
    end if;

    if v_expense_status = 'cancelled' and NEW.status not in ('annulled', OLD.status) then
      raise exception 'No se pueden añadir cambios documentales activos a un gasto cancelado';
    end if;
  elsif TG_OP = 'INSERT' then
    select e.status into v_expense_status from elara_scoped.expenses e where e.id = NEW.expense_id;

    if not found then
      raise exception 'El gasto del documento no existe';
    end if;

    v_replacement_allowed := current_setting('elara.expense_document_replacement', true) is not distinct from NEW.expense_id::text;

    if v_expense_status = 'approved' and not v_replacement_allowed then
      raise exception 'No se pueden añadir documentos a un gasto aprobado fuera del flujo controlado de reemplazo';
    end if;

    if v_expense_status = 'cancelled' then
      raise exception 'No se pueden añadir documentos a un gasto cancelado';
    end if;
  end if;

  if NEW.storage_bucket is not null then
    NEW.storage_bucket := trim(NEW.storage_bucket);
  end if;

  if NEW.storage_path is not null then
    NEW.storage_path := trim(NEW.storage_path);
  end if;

  if NEW.file_name is not null then
    NEW.file_name := trim(NEW.file_name);
  end if;

  if NEW.status = 'replaced' and NEW.replaced_by_document_id is null then
    raise exception 'Un documento reemplazado debe indicar el documento sustituto';
  end if;

  return NEW;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_expense_payment()'::regprocedure))<>'789cc4343c1509e6e897d9543253d4dc' then raise exception '0058 function dependency drift: %','prepare_expense_payment()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_expense_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_expense public.expenses%rowtype;
  v_becoming_completed boolean := false;
begin
  if TG_OP = 'DELETE' then
    raise exception 'Los pagos de gastos no se eliminan físicamente; deben anularse o revertirse';
  elsif TG_OP = 'UPDATE' then
    if NEW.expense_id is distinct from OLD.expense_id then
      raise exception 'No se puede mover un pago entre gastos';
    end if;

    if OLD.payment_status in ('cancelled', 'reversed') and NEW.payment_status is distinct from OLD.payment_status then
      raise exception 'No se puede reactivar un pago de gasto anulado o revertido';
    end if;

    if OLD.payment_status = 'completed' then
      if NEW.payment_status not in ('completed', 'cancelled', 'reversed') then
        raise exception 'Un pago completado solo puede conservarse, anularse o revertirse';
      end if;

      if NEW.amount is distinct from OLD.amount
        or NEW.currency_code is distinct from OLD.currency_code
        or NEW.payment_method is distinct from OLD.payment_method
        or NEW.cash_account_id is distinct from OLD.cash_account_id then
        raise exception 'No se pueden alterar los datos económicos de un pago completado';
      end if;
    end if;

    v_becoming_completed := NEW.payment_status = 'completed' and OLD.payment_status is distinct from 'completed';
  elsif TG_OP = 'INSERT' then
    v_becoming_completed := NEW.payment_status = 'completed';
  end if;

  NEW.currency_code := upper(trim(NEW.currency_code));
  NEW.amount := round(NEW.amount, 2);

  select *
  into v_expense
  from elara_scoped.expenses
  where id = NEW.expense_id
  for update;

  if not found then
    raise exception 'El gasto asociado al pago no existe';
  end if;

  if NEW.currency_code <> v_expense.currency_code then
    raise exception 'La moneda del pago debe coincidir con la moneda del gasto';
  end if;

  if v_expense.payment_responsibility <> 'elara' then
    raise exception 'Los gastos adelantados deben reembolsarse, no registrarse como pago a proveedor';
  end if;

  if NEW.payment_method = 'cash' then
    if not exists (
      select 1
      from elara_scoped.cash_accounts account
      where account.id = NEW.cash_account_id
        and account.status = 'active'
        and account.currency_code = NEW.currency_code
    ) then
      raise exception 'El pago en efectivo requiere una caja activa con la misma moneda';
    end if;
  end if;

  if v_becoming_completed then
    if v_expense.status <> 'approved' then
      raise exception 'Solo se puede pagar un gasto aprobado';
    end if;

    if v_expense.payment_responsibility <> 'elara' then
      raise exception 'Los gastos adelantados deben reembolsarse, no pagarse a proveedor';
    end if;

    if exists (
      select 1
      from elara_scoped.expense_payments payment
      where payment.expense_id = NEW.expense_id
        and payment.payment_status = 'completed'
        and payment.id <> NEW.id
    ) then
      raise exception 'El gasto ya tiene un pago completado';
    end if;

    if NEW.amount <> v_expense.pending_amount then
      raise exception 'El pago de gasto debe cubrir el pendiente completo';
    end if;

    if NEW.created_by is null or not exists (select 1 from public.app_users u where u.id = NEW.created_by and u.status = 'active') then
      raise exception 'El pago completado requiere un actor activo en created_by';
    end if;
  end if;

  return NEW;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_expense_reimbursement()'::regprocedure))<>'8753b9ab29145534e7122c4263e096e1' then raise exception '0058 function dependency drift: %','prepare_expense_reimbursement()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_expense_reimbursement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_expense public.expenses%rowtype;
  v_becoming_completed boolean := false;
begin
  if TG_OP = 'DELETE' then
    raise exception 'Los reembolsos de gastos no se eliminan físicamente; deben anularse o revertirse';
  elsif TG_OP = 'UPDATE' then
    if NEW.expense_id is distinct from OLD.expense_id then
      raise exception 'No se puede mover un reembolso entre gastos';
    end if;

    if OLD.status in ('cancelled', 'reversed') and NEW.status is distinct from OLD.status then
      raise exception 'No se puede reactivar un reembolso anulado o revertido';
    end if;

    if OLD.status = 'completed' then
      if NEW.status not in ('completed', 'cancelled', 'reversed') then
        raise exception 'Un reembolso completado solo puede conservarse, anularse o revertirse';
      end if;

      if NEW.amount is distinct from OLD.amount
        or NEW.currency_code is distinct from OLD.currency_code
        or NEW.payment_method is distinct from OLD.payment_method
        or NEW.cash_account_id is distinct from OLD.cash_account_id
        or NEW.reimbursed_user_id is distinct from OLD.reimbursed_user_id
        or NEW.reimbursed_driver_id is distinct from OLD.reimbursed_driver_id then
        raise exception 'No se pueden alterar los datos económicos de un reembolso completado';
      end if;
    end if;

    v_becoming_completed := NEW.status = 'completed' and OLD.status is distinct from 'completed';
  elsif TG_OP = 'INSERT' then
    v_becoming_completed := NEW.status = 'completed';
  end if;

  NEW.currency_code := upper(trim(NEW.currency_code));
  NEW.amount := round(NEW.amount, 2);

  select *
  into v_expense
  from elara_scoped.expenses
  where id = NEW.expense_id
  for update;

  if not found then
    raise exception 'El gasto asociado al reembolso no existe';
  end if;

  if NEW.currency_code <> v_expense.currency_code then
    raise exception 'La moneda del reembolso debe coincidir con la moneda del gasto';
  end if;

  if v_expense.reimbursable = false or v_expense.payment_responsibility = 'elara' then
    raise exception 'El gasto no corresponde a un adelanto reembolsable';
  end if;

  if v_expense.payment_responsibility = 'user_advance'
    and (NEW.reimbursed_user_id is distinct from v_expense.advanced_by_user_id or NEW.reimbursed_driver_id is not null) then
    raise exception 'El beneficiario del reembolso no coincide con el usuario que adelantó el gasto';
  end if;

  if v_expense.payment_responsibility = 'driver_advance'
    and (NEW.reimbursed_driver_id is distinct from v_expense.advanced_by_driver_id or NEW.reimbursed_user_id is not null) then
    raise exception 'El beneficiario del reembolso no coincide con el conductor que adelantó el gasto';
  end if;

  if NEW.payment_method = 'cash' then
    if not exists (
      select 1
      from elara_scoped.cash_accounts account
      where account.id = NEW.cash_account_id
        and account.status = 'active'
        and account.currency_code = NEW.currency_code
    ) then
      raise exception 'El reembolso en efectivo requiere una caja activa con la misma moneda';
    end if;
  end if;

  if v_becoming_completed then
    if v_expense.status <> 'approved' then
      raise exception 'Solo se puede reembolsar un gasto aprobado';
    end if;

    if v_expense.reimbursable = false or v_expense.payment_responsibility = 'elara' then
      raise exception 'El gasto no corresponde a un adelanto reembolsable';
    end if;

    if v_expense.payment_responsibility = 'user_advance'
      and (NEW.reimbursed_user_id is distinct from v_expense.advanced_by_user_id or NEW.reimbursed_driver_id is not null) then
      raise exception 'El beneficiario del reembolso no coincide con el usuario que adelantó el gasto';
    end if;

    if v_expense.payment_responsibility = 'driver_advance'
      and (NEW.reimbursed_driver_id is distinct from v_expense.advanced_by_driver_id or NEW.reimbursed_user_id is not null) then
      raise exception 'El beneficiario del reembolso no coincide con el conductor que adelantó el gasto';
    end if;

    if exists (
      select 1
      from elara_scoped.expense_reimbursements reimbursement
      where reimbursement.expense_id = NEW.expense_id
        and reimbursement.status = 'completed'
        and reimbursement.id <> NEW.id
    ) then
      raise exception 'El gasto ya tiene un reembolso completado';
    end if;

    if NEW.amount <> v_expense.total_amount then
      raise exception 'El reembolso de gasto debe cubrir el importe completo';
    end if;

    if NEW.created_by is null or not exists (select 1 from public.app_users u where u.id = NEW.created_by and u.status = 'active') then
      raise exception 'El reembolso completado requiere un actor activo en created_by';
    end if;
  end if;

  return NEW;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_incident_comment()'::regprocedure))<>'c800dd699e6e3b44f3d889b887aee78c' then raise exception '0058 function dependency drift: %','prepare_incident_comment()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_incident_comment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_incident public.incidents%rowtype;
begin
  if tg_op = 'DELETE' then
    raise exception 'Incident comments are append-only.'
      using errcode = '23514';
  elsif tg_op = 'UPDATE' then
    raise exception 'Incident comments are append-only.'
      using errcode = '23514';
  end if;

  new.content := trim(new.content);

  select * into v_incident
  from elara_scoped.incidents incident
  where incident.id = new.incident_id;

  if not found then
    raise exception 'Incident comment references a missing incident.'
      using errcode = '23503';
  end if;

  if v_incident.status = 'cancelled' and new.comment_type not in ('resolution', 'system') then
    raise exception 'Normal comments cannot be added to cancelled incidents.'
      using errcode = '23514';
  end if;

  if new.author_user_id is not null and not public.app_user_is_active(new.author_user_id) then
    raise exception 'Incident comment author_user_id must reference an active app user.'
      using errcode = '23514';
  end if;

  if new.author_driver_id is not null and not public.driver_is_active(new.author_driver_id) then
    raise exception 'Incident comment author_driver_id must reference an active driver.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_receivable()'::regprocedure))<>'deb6d9553ea7ba7edfba6dd1adb79847' then raise exception '0058 function dependency drift: %','prepare_receivable()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_receivable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_service public.services%rowtype;
  v_financial public.service_financials%rowtype;
begin
  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));
  new.original_amount := round(new.original_amount, 2);
  new.collected_amount := round(coalesce(new.collected_amount, 0), 2);
  new.pending_amount := round(new.pending_amount, 2);

  if tg_op = 'UPDATE' then
    if old.status in ('paid', 'cancelled', 'written_off') then
      raise exception 'Final receivables cannot be updated directly.'
        using errcode = '23514';
    end if;

    if new.service_id <> old.service_id
      or new.service_financial_id <> old.service_financial_id
      or new.customer_id <> old.customer_id
      or new.currency_code <> old.currency_code
      or new.original_amount <> old.original_amount
      or new.opened_at <> old.opened_at
    then
      raise exception 'Receivable source, currency, original_amount and opened_at are immutable.'
        using errcode = '23514';
    end if;
  end if;

  select *
  into v_service
  from elara_scoped.services service
  where service.id = new.service_id;

  if not found then
    raise exception 'Receivable references a missing service.'
      using errcode = '23503';
  end if;

  select *
  into v_financial
  from elara_scoped.service_financials financial
  where financial.id = new.service_financial_id
  for update;

  if not found then
    raise exception 'Receivable references a missing service financial row.'
      using errcode = '23503';
  end if;

  if v_financial.service_id <> new.service_id then
    raise exception 'Receivable service_id must match the service financial row.'
      using errcode = '23514';
  end if;

  if v_service.customer_id <> new.customer_id then
    raise exception 'Receivable customer_id must match the service customer.'
      using errcode = '23514';
  end if;

  if v_financial.currency_code <> new.currency_code then
    raise exception 'Receivable currency must match the service financial currency.'
      using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'open' then
      raise exception 'Receivables must be created in open status.'
        using errcode = '23514';
    end if;

    if v_service.operational_status not in ('completed', 'no_show', 'not_performed') then
      raise exception 'Receivables can only be opened for completed, no-show or not-performed services.'
        using errcode = '23514';
    end if;

    if v_financial.pricing_status <> 'finalized' then
      raise exception 'Receivables require finalized service pricing.'
        using errcode = '23514';
    end if;

    if v_financial.financial_status not in ('pending', 'partial') then
      raise exception 'Receivables require pending or historically partial service financial status.'
        using errcode = '23514';
    end if;

    if v_financial.pending_amount <= 0 then
      raise exception 'Receivables require a positive service financial pending amount.'
        using errcode = '23514';
    end if;

    if new.original_amount <> v_financial.pending_amount then
      raise exception 'Receivable original_amount must match the current service financial pending_amount.'
        using errcode = '23514';
    end if;

    if new.collected_amount <> 0 or new.pending_amount <> new.original_amount then
      raise exception 'Receivables must start with collected_amount 0 and pending_amount equal to original_amount.'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      if current_setting('elara.receivable_recalculate', true) is distinct from new.id::text then
        if old.status = 'open' and new.status not in ('cancelled', 'written_off') then
          raise exception 'Invalid receivable status transition: open can only be administratively cancelled or written off.'
            using errcode = '23514';
        elsif old.status = 'overdue' and new.status not in ('cancelled', 'written_off') then
          raise exception 'Invalid receivable status transition: overdue can only be administratively cancelled or written off.'
            using errcode = '23514';
        elsif old.status = 'partial' and new.status <> 'written_off' then
          raise exception 'Invalid receivable status transition: partial can only be administratively written off.'
            using errcode = '23514';
        end if;
      end if;
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_receivable_allocation()'::regprocedure))<>'61960331989e9da89c5c22a9918bcbdd' then raise exception '0058 function dependency drift: %','prepare_receivable_allocation()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_receivable_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_receivable public.receivables%rowtype;
  v_payment public.service_payments%rowtype;
  v_service_allocation public.service_payment_allocations%rowtype;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'Receivable allocations are append-only.'
      using errcode = '23514';
  end if;

  new.allocated_amount := round(new.allocated_amount, 2);

  select *
  into v_receivable
  from elara_scoped.receivables receivable
  where receivable.id = new.receivable_id
  for update;

  if not found then
    raise exception 'Receivable allocation references a missing receivable.'
      using errcode = '23503';
  end if;

  if v_receivable.status in ('paid', 'cancelled', 'written_off') then
    raise exception 'Cannot allocate a payment to a final receivable.'
      using errcode = '23514';
  end if;


  select *
  into v_payment
  from elara_scoped.service_payments payment
  where payment.id = new.payment_id;

  if not found then
    raise exception 'Receivable allocation references a missing service payment.'
      using errcode = '23503';
  end if;

  if v_payment.payment_status <> 'completed' then
    raise exception 'Receivable allocation requires a completed service payment.'
      using errcode = '23514';
  end if;

  if v_payment.service_financial_id <> v_receivable.service_financial_id
    or v_payment.service_id <> v_receivable.service_id
  then
    raise exception 'Receivable allocation payment must match the receivable service and financial row.'
      using errcode = '23514';
  end if;

  if v_payment.currency_code <> v_receivable.currency_code then
    raise exception 'Receivable allocation payment currency must match the receivable currency.'
      using errcode = '23514';
  end if;

  if new.allocated_amount <> v_payment.amount then
    raise exception 'Receivable allocation amount must match the completed service payment amount.'
      using errcode = '23514';
  end if;

  if new.allocated_amount > v_receivable.pending_amount then
    raise exception 'Collection cannot exceed receivable pending amount.'
      using errcode = '23514';
  end if;

  -- Current CxC allocations always settle the full pending amount, so the actor is mandatory.
  if new.created_by is null or not exists (
    select 1
    from public.app_users app_user
    where app_user.id = new.created_by
      and app_user.status = 'active'
  ) then
    raise exception 'La allocation que liquida la cuenta por cobrar requiere un actor activo en created_by'
      using errcode = '23514';
  end if;

  if new.service_payment_allocation_id is not null then
    select *
    into v_service_allocation
    from elara_scoped.service_payment_allocations allocation
    where allocation.id = new.service_payment_allocation_id;

    if not found then
      raise exception 'Receivable allocation references a missing service payment allocation.'
        using errcode = '23503';
    end if;

    if v_service_allocation.payment_id <> v_payment.id
      or v_service_allocation.service_financial_id <> v_payment.service_financial_id
      or v_service_allocation.allocated_amount <> v_payment.amount
    then
      raise exception 'Receivable allocation must match the referenced service payment allocation.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_receivable_collection_attempt()'::regprocedure))<>'fec6be7da7d30debc5185ea0fb84dd59' then raise exception '0058 function dependency drift: %','prepare_receivable_collection_attempt()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_receivable_collection_attempt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_status text;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'Receivable collection attempts are append-only.'
      using errcode = '23514';
  end if;

  select receivable.status
  into v_status
  from elara_scoped.receivables receivable
  where receivable.id = new.receivable_id;

  if v_status is null then
    raise exception 'Collection attempt references a missing receivable.'
      using errcode = '23503';
  end if;

  if v_status in ('paid', 'cancelled', 'written_off') then
    raise exception 'Cannot register collection attempts for a final receivable.'
      using errcode = '23514';
  end if;

  if new.contacted_person is not null then
    new.contacted_person := trim(new.contacted_person);
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_service_financial()'::regprocedure))<>'a7802b01d5c69144ca6d18f5ec52931a' then raise exception '0058 function dependency drift: %','prepare_service_financial()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_service_financial()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_service_status text;
  v_has_completed_payment boolean;
begin
  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));
  new.tax_rate := round(coalesce(new.tax_rate, 0), 4);

  if new.currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Service financial currency_code must be an uppercase ISO code.'
      using errcode = '23514';
  end if;

  select service.operational_status
  into v_service_status
  from elara_scoped.services service
  where service.id = new.service_id;

  if v_service_status is null then
    raise exception 'Service financial row references a missing service.'
      using errcode = '23503';
  end if;

  if tg_op = 'UPDATE' then
    select exists (
      select 1
      from elara_scoped.service_payments payment
      where payment.service_financial_id = new.id
        and payment.payment_status = 'completed'
    )
    into v_has_completed_payment;

    -- Future secure administrative correction functions may set this transaction-local marker after explicit authorization.
    if v_has_completed_payment
      and current_setting('elara.service_financial_pricing_correction', true) is distinct from new.id::text
      and (
        new.currency_code is distinct from old.currency_code
        or new.tax_rate is distinct from old.tax_rate
        or new.pricing_status is distinct from old.pricing_status
      )
    then
      raise exception 'Service pricing cannot be changed after a completed payment exists.'
        using errcode = '23514';
    end if;
  end if;

  if new.pricing_status = 'finalized' and new.finalized_at is null then
    new.finalized_at := now();
  end if;

  if new.pricing_status = 'draft' then
    new.finalized_at := null;
    new.finalized_by := null;
  end if;

  if new.pricing_status = 'finalized'
    and v_service_status in ('cancelled', 'no_show', 'not_performed')
    and coalesce(nullif(trim(coalesce(new.notes, '')), ''), nullif(trim(coalesce(new.internal_notes, '')), '')) is null
  then
    raise exception 'Finalized financials on cancelled, no-show or not-performed services require a reason.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_service_price_component()'::regprocedure))<>'c19ae741721cbccb5e98c150b5c84960' then raise exception '0058 function dependency drift: %','prepare_service_price_component()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_service_price_component()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pricing_status text;
  v_service_financial_id uuid;
  v_has_completed_payment boolean;
begin
  if tg_op = 'DELETE' then
    v_service_financial_id := old.service_financial_id;
  else
    v_service_financial_id := new.service_financial_id;
  end if;

  select
    financial.pricing_status,
    exists (
      select 1
      from elara_scoped.service_payments payment
      where payment.service_financial_id = financial.id
        and payment.payment_status = 'completed'
    )
  into v_pricing_status, v_has_completed_payment
  from elara_scoped.service_financials financial
  where financial.id = v_service_financial_id;

  if v_pricing_status is null then
    raise exception 'Price component references a missing service financial row.'
      using errcode = '23503';
  end if;

  -- Future secure administrative correction functions may set this transaction-local marker after explicit authorization.
  if v_has_completed_payment
    and current_setting('elara.service_financial_pricing_correction', true) is distinct from v_service_financial_id::text
  then
    raise exception 'Price components cannot be changed after a completed service payment exists.'
      using errcode = '23514';
  end if;

  if v_pricing_status = 'finalized' then
    raise exception 'Price components cannot be changed after pricing is finalized.'
      using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  new.label := trim(new.label);
  new.quantity := round(coalesce(new.quantity, 1), 3);
  new.unit_amount := round(coalesce(new.unit_amount, 0), 2);
  new.line_amount := round(new.quantity * new.unit_amount, 2);

  if new.tax_rate is not null then
    new.tax_rate := round(new.tax_rate, 4);
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_settlement()'::regprocedure))<>'66a3cb21fd05d67b297a7c52cd28d8fe' then raise exception '0058 function dependency drift: %','prepare_settlement()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_settlement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rule public.settlement_rules%rowtype;
  v_driver public.drivers%rowtype;
  v_recalculate_allowed boolean;
  v_superadmin_cancel_allowed boolean;
  v_has_items boolean;
  v_active_statuses constant text[] := array['draft', 'generated', 'submitted', 'approved'];
begin
  if tg_op = 'INSERT' then
    if new.calculation_version<>2 then raise exception 'New settlements require calculation version 2.' using errcode='23514';end if;
    if new.status <> 'draft' then
      raise exception 'Settlements must be created in draft status.'
        using errcode = '23514';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.percentage_source<>old.percentage_source then raise exception 'Percentage source is immutable.' using errcode='23514';end if;
    if new.calculation_version<>old.calculation_version then raise exception 'Calculation version is immutable.' using errcode='23514';end if;
    if new.cash_offset_amount is distinct from old.cash_offset_amount and current_setting('elara.settlement_recalculate',true) is distinct from old.id::text then
     raise exception 'Cash offset must be changed through recalculation.' using errcode='42501';end if;
    v_recalculate_allowed := current_setting('elara.settlement_recalculate', true) is not distinct from old.id::text;
    v_superadmin_cancel_allowed := current_setting('elara.settlement_superadmin_cancel', true) is not distinct from old.id::text;

    if old.status in ('rejected', 'cancelled') and not v_recalculate_allowed then
      raise exception 'Rejected and cancelled settlements cannot be edited or reactivated.'
        using errcode = '23514';
    end if;

    if old.status = 'approved' and not v_recalculate_allowed then
      if not (
        v_superadmin_cancel_allowed
        and new.status = 'cancelled'
        and new.cancelled_at is not null
        and new.cancelled_by is not null
        and length(trim(coalesce(new.cancellation_reason, ''))) > 0
        and new.human_code is not distinct from old.human_code
        and new.driver_id is not distinct from old.driver_id
        and new.settlement_rule_id is not distinct from old.settlement_rule_id
        and new.driver_type_snapshot is not distinct from old.driver_type_snapshot
        and new.frequency_snapshot is not distinct from old.frequency_snapshot
        and new.calculation_method_snapshot is not distinct from old.calculation_method_snapshot
        and new.period_start is not distinct from old.period_start
        and new.period_end is not distinct from old.period_end
        and new.currency_code is not distinct from old.currency_code
        and new.gross_eligible_amount is not distinct from old.gross_eligible_amount
        and new.expense_deduction_amount is not distinct from old.expense_deduction_amount
        and new.adjustment_amount is not distinct from old.adjustment_amount
        and new.calculation_base_amount is not distinct from old.calculation_base_amount
        and new.driver_percentage is not distinct from old.driver_percentage
        and new.elara_percentage is not distinct from old.elara_percentage
        and new.driver_amount is not distinct from old.driver_amount
        and new.elara_amount is not distinct from old.elara_amount
        and new.paid_amount is not distinct from old.paid_amount
        and new.pending_amount is not distinct from old.pending_amount
        and new.generated_at is not distinct from old.generated_at
        and new.submitted_at is not distinct from old.submitted_at
        and new.approved_at is not distinct from old.approved_at
        and new.approved_by is not distinct from old.approved_by
        and new.rejected_at is not distinct from old.rejected_at
        and new.rejected_by is not distinct from old.rejected_by
        and new.rejection_reason is not distinct from old.rejection_reason
        and new.notes is not distinct from old.notes
        and new.internal_notes is not distinct from old.internal_notes
      ) then
        raise exception 'Approved settlements can only be cancelled through the future Superadmin secure function.'
          using errcode = '23514';
      end if;
    end if;

    if (old.status <> 'draft' or (old.calculation_version=2 and exists(select 1 from elara_scoped.settlement_items where settlement_id=old.id))) and not v_recalculate_allowed then
      if new.driver_id is distinct from old.driver_id
        or new.settlement_rule_id is distinct from old.settlement_rule_id
        or new.driver_type_snapshot is distinct from old.driver_type_snapshot
        or new.frequency_snapshot is distinct from old.frequency_snapshot
        or new.calculation_method_snapshot is distinct from old.calculation_method_snapshot
        or new.period_start is distinct from old.period_start
        or new.period_end is distinct from old.period_end
        or new.currency_code is distinct from old.currency_code
        or new.driver_percentage is distinct from old.driver_percentage
        or new.elara_percentage is distinct from old.elara_percentage
      then
        raise exception 'Driver, rule, period, currency and percentage snapshots cannot change after generated status.'
          using errcode = '23514';
      end if;
    end if;

    if new.status is distinct from old.status then
      if not (
        (old.status = 'draft' and new.status in ('generated', 'cancelled'))
        or (old.status = 'generated' and new.status in ('submitted', 'cancelled'))
        or (old.status = 'submitted' and new.status in ('approved', 'rejected', 'cancelled'))
        or (old.status = 'approved' and new.status = 'cancelled' and v_superadmin_cancel_allowed)
      ) then
        raise exception 'Invalid settlement status transition from % to %.', old.status, new.status
          using errcode = '23514';
      end if;
    end if;
  end if;

  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));

  select * into v_rule
  from public.settlement_rules rule
  where rule.id = new.settlement_rule_id;

  if not found then
    raise exception 'Settlement references a missing settlement rule.'
      using errcode = '23503';
  end if;

  select * into v_driver
  from elara_scoped.drivers driver
  where driver.id = new.driver_id;

  if not found then
    raise exception 'Settlement references a missing driver.'
      using errcode = '23503';
  end if;

  if tg_op = 'INSERT' then
    new.driver_type_snapshot := v_rule.driver_type;
    new.frequency_snapshot := v_rule.frequency;
    new.calculation_method_snapshot := v_rule.calculation_method;
    new.driver_percentage := v_rule.driver_percentage;
    new.elara_percentage := v_rule.elara_percentage;
    new.currency_code := v_rule.currency_code;
  end if;

  if new.driver_type_snapshot <> v_driver.driver_type then
    raise exception 'Settlement driver_type snapshot must match the driver.'
      using errcode = '23514';
  end if;

  if new.driver_type_snapshot <> v_rule.driver_type
    or new.frequency_snapshot <> v_rule.frequency
    or new.calculation_method_snapshot <> v_rule.calculation_method
    or new.currency_code <> v_rule.currency_code
  then
    raise exception 'Settlement snapshots must match the selected settlement rule.'
      using errcode = '23514';
  end if;

  if new.status in ('generated', 'submitted', 'approved') and v_driver.administrative_status <> 'active' then
    raise exception 'Generated, submitted or approved settlements require an active driver.'
      using errcode = '23514';
  end if;

  if new.driver_type_snapshot = 'internal_driver' then
    if new.frequency_snapshot <> 'monthly'
      or new.period_start <> date_trunc('month', new.period_start)::date
      or new.period_end <> (date_trunc('month', new.period_start)::date + interval '1 month - 1 day')::date
    then
      raise exception 'Internal driver settlements require a complete natural month period.'
        using errcode = '23514';
    end if;
  elsif new.driver_type_snapshot = 'external_collaborator' then
    if new.frequency_snapshot <> 'weekly' or new.period_end <> new.period_start + 6 or (new.calculation_version=2 and extract(isodow from new.period_start)<>1) then
      raise exception 'External collaborator settlements require an inclusive seven-day period.'
        using errcode = '23514';
    end if;
  end if;

  if new.approved_by is not null and not public.settlement_app_user_is_active(new.approved_by) then
    raise exception 'Settlement approved_by must reference an active app user.'
      using errcode = '23514';
  end if;
  if new.rejected_by is not null and not public.settlement_app_user_is_active(new.rejected_by) then
    raise exception 'Settlement rejected_by must reference an active app user.'
      using errcode = '23514';
  end if;
  if new.cancelled_by is not null and not public.settlement_app_user_is_active(new.cancelled_by) then
    raise exception 'Settlement cancelled_by must reference an active app user.'
      using errcode = '23514';
  end if;

  if new.status in ('generated', 'submitted', 'approved') then
    select exists (
      select 1 from elara_scoped.settlement_items item where item.settlement_id = new.id
    ) into v_has_items;

    if not v_has_items then
      raise exception 'Generated, submitted or approved settlements require at least one settlement item.'
        using errcode = '23514';
    end if;
  end if;

  if new.status = any(v_active_statuses) and exists (
    select 1
    from elara_scoped.settlements other
    where other.id <> new.id
      and other.driver_id = new.driver_id
      and other.status = any(v_active_statuses)
      and other.period_start <= new.period_end
      and new.period_start <= other.period_end
  ) then
    raise exception 'A driver cannot have overlapping active settlements.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_settlement_payment()'::regprocedure))<>'a2d49498ef259d46f4618e3141eb71e8' then raise exception '0058 function dependency drift: %','prepare_settlement_payment()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_settlement_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_settlement public.settlements%rowtype;
  v_cash_account public.cash_accounts%rowtype;
  v_cancel_allowed boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'Settlement payments cannot be physically deleted.'
      using errcode = '23514';
  end if;

  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));
  new.amount := round(new.amount, 2);

  select * into v_settlement from elara_scoped.settlements settlement where settlement.id = new.settlement_id for update;
  if not found then
    raise exception 'Settlement payment references a missing settlement.'
      using errcode = '23503';
  end if;

  if new.currency_code <> v_settlement.currency_code then
    raise exception 'Settlement payment currency must match settlement currency.'
      using errcode = '23514';
  end if;

  if new.payment_method = 'cash' then
    select * into v_cash_account from elara_scoped.cash_accounts account where account.id = new.cash_account_id;
    if not found then
      raise exception 'Cash settlement payments require an existing cash account.'
        using errcode = '23503';
    end if;
    if v_cash_account.status <> 'active' or v_cash_account.currency_code <> new.currency_code then
      raise exception 'Cash settlement payment requires an active cash account with matching currency.'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' and new.payment_status = 'completed' then
    if v_settlement.status <> 'approved' then
      raise exception 'Completed settlement payments require an approved settlement.'
        using errcode = '23514';
    end if;
    if new.amount <> v_settlement.pending_amount then
      raise exception 'Settlement payment amount must equal the current settlement pending amount.'
        using errcode = '23514';
    end if;
    if new.created_by is null or not public.settlement_app_user_is_active(new.created_by) then
      raise exception 'Completed settlement payments require an active created_by actor.'
        using errcode = '23514';
    end if;
    if exists (
      select 1 from elara_scoped.settlement_payments payment
      where payment.settlement_id = new.settlement_id
        and payment.payment_status = 'completed'
    ) then
      raise exception 'Settlement already has a completed payment.'
        using errcode = '23514';
    end if;
  elsif tg_op = 'UPDATE' then
    if old.payment_status = 'completed' and new.payment_status in ('pending', 'failed') then
      raise exception 'Completed settlement payments cannot return to pending or failed.'
        using errcode = '23514';
    end if;

    if old.payment_status in ('cancelled', 'reversed') then
      raise exception 'Cancelled or reversed settlement payments cannot be reactivated or edited.'
        using errcode = '23514';
    end if;

    if old.payment_status = 'completed' and new.payment_status in ('cancelled', 'reversed') then
      v_cancel_allowed := current_setting('elara.settlement_payment_superadmin_cancel', true) is not distinct from old.id::text;
      if not v_cancel_allowed then
        raise exception 'Cancelling or reversing a completed settlement payment requires the future Superadmin secure function.'
          using errcode = '23514';
      end if;
    end if;

    if new.payment_status = 'completed' and old.payment_status <> 'completed' then
      if v_settlement.status <> 'approved' then
        raise exception 'Completed settlement payments require an approved settlement.'
          using errcode = '23514';
      end if;
      if new.amount <> v_settlement.pending_amount then
        raise exception 'Settlement payment amount must equal the current settlement pending amount.'
          using errcode = '23514';
      end if;
      if new.created_by is null or not public.settlement_app_user_is_active(new.created_by) then
        raise exception 'Completed settlement payments require an active created_by actor.'
          using errcode = '23514';
      end if;
    end if;

    if old.payment_status = 'completed'
      and (
        new.settlement_id is distinct from old.settlement_id
        or new.amount is distinct from old.amount
        or new.currency_code is distinct from old.currency_code
        or new.payment_method is distinct from old.payment_method
        or new.cash_account_id is distinct from old.cash_account_id
        or new.paid_at is distinct from old.paid_at
        or new.created_by is distinct from old.created_by
      )
    then
      raise exception 'Completed settlement payment economics cannot be edited.'
        using errcode = '23514';
    end if;
  end if;

  if new.cancelled_by is not null and not public.settlement_app_user_is_active(new.cancelled_by) then
    raise exception 'Settlement payment cancelled_by must reference an active app user.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prevent_cash_account_delete_with_movements()'::regprocedure))<>'e21536883d30e7f178c294b8bd294121' then raise exception '0058 function dependency drift: %','prevent_cash_account_delete_with_movements()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prevent_cash_account_delete_with_movements()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if exists (
    select 1
    from elara_scoped.cash_movements movement
    where movement.cash_account_id = old.id
  ) then
    raise exception 'Cash accounts with movements cannot be physically deleted.'
      using errcode = '23514';
  end if;

  return old;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prevent_expense_category_delete()'::regprocedure))<>'3f4ad4121eb05a51548ff2dedf66b02c' then raise exception '0058 function dependency drift: %','prevent_expense_category_delete()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prevent_expense_category_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if exists (select 1 from public.expense_categories c where c.parent_category_id = OLD.id) then
    raise exception 'No se puede eliminar una categoría de gasto con subcategorías';
  end if;

  if exists (select 1 from elara_scoped.expenses e where e.category_id = OLD.id) then
    raise exception 'No se puede eliminar una categoría de gasto con gastos asociados';
  end if;

  return OLD;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prevent_incident_category_delete()'::regprocedure))<>'bde043f66ea101557dc15b8717bd7030' then raise exception '0058 function dependency drift: %','prevent_incident_category_delete()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prevent_incident_category_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if exists (select 1 from elara_scoped.incidents incident where incident.category_id = old.id) then
    raise exception 'Incident categories used by incidents cannot be physically deleted.'
      using errcode = '23514';
  end if;
  return old;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='prevent_service_physical_delete_with_history()'::regprocedure))<>'40667257064b97b59dfc9494beebb064' then raise exception '0058 function dependency drift: %','prevent_service_physical_delete_with_history()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.prevent_service_physical_delete_with_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if exists (select 1 from elara_scoped.service_locations where service_id = old.id)
    or exists (select 1 from elara_scoped.service_passengers where service_id = old.id)
    or exists (select 1 from elara_scoped.service_assignments where service_id = old.id)
    or exists (select 1 from elara_scoped.service_driver_progress where service_id = old.id)
    or exists (select 1 from elara_scoped.service_closures where service_id = old.id)
    or exists (select 1 from elara_scoped.service_cancellations where service_id = old.id)
    or exists (select 1 from elara_scoped.service_status_history where service_id = old.id)
    or exists (select 1 from elara_scoped.service_events where service_id = old.id)
    or exists (select 1 from elara_scoped.service_snapshots where service_id = old.id)
  then
    raise exception 'Services with operational history must be soft-deleted, not physically deleted.'
      using errcode = '23514';
  end if;

  return old;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='provision_driver_cash_account(uuid)'::regprocedure))<>'ffee7a69e69c2e01d0a7e29ba1298914' then raise exception '0058 function dependency drift: %','provision_driver_cash_account(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.provision_driver_cash_account(p_driver_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare v_actor uuid; v_id uuid;
begin
 v_actor:=public.require_admin_user();
 perform pg_advisory_xact_lock(hashtextextended('0050/driver-account/'||p_driver_id::text,0));
 perform 1 from elara_scoped.drivers where id=p_driver_id and administrative_status='active' and inactive_at is null for update;
 if not found then raise exception 'Active driver required.' using errcode='23514'; end if;
 select id into v_id from elara_scoped.cash_accounts where driver_id=p_driver_id and account_type='driver' and status='active';
 if v_id is not null then return v_id; end if;
 if exists(select 1 from elara_scoped.cash_accounts where driver_id=p_driver_id) then raise exception 'Existing inactive account requires separate administrative review.' using errcode='23514'; end if;
 insert into public.cash_accounts(name,account_type,driver_id,currency_code,created_by,updated_by)
 values('Driver cash custody','driver',p_driver_id,'EUR',v_actor,v_actor) returning id into v_id;
 perform public.secure_audit('insert','cash_accounts',v_id,null,null,jsonb_build_object('driver_id',p_driver_id),'Explicit driver account provision.',jsonb_build_object('operation','driver_cash_account_provision'),v_actor,null);
 return v_id;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='recalculate_cash_count(uuid)'::regprocedure))<>'f0a2650768d571fd36a5f537de36b32f' then raise exception '0058 function dependency drift: %','recalculate_cash_count(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.recalculate_cash_count(p_cash_count_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count public.cash_counts%rowtype;
  v_until_at timestamptz;
  v_expected numeric(14, 2);
  v_counted numeric(14, 2);
begin
  select *
  into v_count
  from elara_scoped.cash_counts cash_count
  where cash_count.id = p_cash_count_id
  for update;

  if not found then
    raise exception 'Cash count "%" does not exist.', p_cash_count_id
      using errcode = '23503';
  end if;

  v_until_at := coalesce(v_count.period_end_at, v_count.counted_at, now());
  v_expected := public.calculate_cash_account_balance(v_count.cash_account_id, v_until_at);

  select coalesce(round(sum(item.line_amount), 2), 0)
  into v_counted
  from elara_scoped.cash_count_items item
  where item.cash_count_id = p_cash_count_id;

  perform set_config('elara.cash_count_recalculate', p_cash_count_id::text, true);

  update public.cash_counts
  set expected_amount = v_expected,
      counted_amount = v_counted,
      difference_amount = round(v_counted - v_expected, 2)
  where id = p_cash_count_id;

  perform set_config('elara.cash_count_recalculate', '', true);

  return;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='recalculate_expense(uuid)'::regprocedure))<>'76873864416cdc4e6dfa28dc029e71db' then raise exception '0058 function dependency drift: %','recalculate_expense(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.recalculate_expense(p_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_expense public.expenses%rowtype;
  v_paid_amount numeric(14, 2);
  v_reimbursed_amount numeric(14, 2);
  v_payment_status text;
  v_reimbursement_status text;
begin
  select *
  into v_expense
  from elara_scoped.expenses
  where id = p_expense_id
  for update;

  if not found then
    raise exception 'El gasto no existe';
  end if;

  select coalesce(round(sum(p.amount), 2), 0)
  into v_paid_amount
  from elara_scoped.expense_payments p
  where p.expense_id = p_expense_id
    and p.payment_status = 'completed';

  if v_paid_amount > v_expense.total_amount then
    raise exception 'Los pagos activos superan el total del gasto';
  end if;

  if v_expense.status = 'cancelled' then
    v_payment_status := 'cancelled';
  elsif v_paid_amount = 0 then
    v_payment_status := 'unpaid';
  elsif v_paid_amount = v_expense.total_amount then
    v_payment_status := 'paid';
  else
    v_payment_status := 'partial';
  end if;

  select coalesce(round(sum(r.amount), 2), 0)
  into v_reimbursed_amount
  from elara_scoped.expense_reimbursements r
  where r.expense_id = p_expense_id
    and r.status = 'completed';

  if v_reimbursed_amount > v_expense.total_amount then
    raise exception 'Los reembolsos activos superan el total del gasto';
  end if;

  if v_expense.status = 'cancelled' then
    v_reimbursement_status := 'cancelled';
  elsif v_expense.reimbursable = false then
    v_reimbursement_status := 'not_applicable';
  elsif v_reimbursed_amount = v_expense.total_amount then
    v_reimbursement_status := 'reimbursed';
  else
    v_reimbursement_status := 'pending';
  end if;

  perform set_config('elara.expense_recalculate', p_expense_id::text, true);

  update public.expenses
  set paid_amount = v_paid_amount,
      pending_amount = round(total_amount - v_paid_amount, 2),
      payment_status = v_payment_status,
      reimbursement_status = v_reimbursement_status,
      updated_at = now()
  where id = p_expense_id;

  perform set_config('elara.expense_recalculate', '', true);
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='recalculate_receivable(uuid)'::regprocedure))<>'2e5b51e63852e5d529482873900f1794' then raise exception '0058 function dependency drift: %','recalculate_receivable(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.recalculate_receivable(p_receivable_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_receivable public.receivables%rowtype;
  v_collected numeric(14, 2);
  v_pending numeric(14, 2);
  v_status text;
  v_closed_at timestamptz;
  v_closed_by uuid;
begin
  select *
  into v_receivable
  from elara_scoped.receivables receivable
  where receivable.id = p_receivable_id
  for update;

  if not found then
    raise exception 'Receivable "%" does not exist.', p_receivable_id
      using errcode = '23503';
  end if;

  if v_receivable.status in ('paid', 'cancelled', 'written_off') then
    return;
  end if;

  select coalesce(round(sum(allocation.allocated_amount), 2), 0)
  into v_collected
  from elara_scoped.receivable_allocations allocation
  join elara_scoped.service_payments payment on payment.id = allocation.payment_id
  where allocation.receivable_id = p_receivable_id
    and payment.payment_status = 'completed';

  select allocation.created_by
  into v_closed_by
  from elara_scoped.receivable_allocations allocation
  join elara_scoped.service_payments payment on payment.id = allocation.payment_id
  where allocation.receivable_id = p_receivable_id
    and payment.payment_status = 'completed'
  order by allocation.allocated_at desc, allocation.created_at desc
  limit 1;

  if v_collected > v_receivable.original_amount then
    raise exception 'Receivable collected amount cannot exceed original amount.'
      using errcode = '23514';
  end if;

  v_pending := round(v_receivable.original_amount - v_collected, 2);

  if v_pending = 0 and v_receivable.original_amount > 0 then
    v_status := 'paid';
    v_closed_at := coalesce(v_receivable.closed_at, now());
    v_closed_by := coalesce(v_closed_by, v_receivable.closed_by, v_receivable.updated_by, v_receivable.created_by);

    if v_closed_by is null then
      raise exception 'Receivable cannot be marked paid without an active closing actor.'
        using errcode = '23514';
    end if;
  elsif v_collected > 0 and v_pending > 0 then
    v_status := 'partial';
    v_closed_at := null;
  elsif v_receivable.due_at is not null and v_receivable.due_at < now() then
    v_status := 'overdue';
    v_closed_at := null;
  else
    v_status := 'open';
    v_closed_at := null;
  end if;

  perform set_config('elara.receivable_recalculate', p_receivable_id::text, true);

  update public.receivables
  set collected_amount = v_collected,
      pending_amount = v_pending,
      status = v_status,
      closed_at = v_closed_at,
      closed_by = case when v_status = 'paid' then v_closed_by else closed_by end
  where id = p_receivable_id;

  perform set_config('elara.receivable_recalculate', '', true);
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='recalculate_service_financial(uuid)'::regprocedure))<>'b9f998c7ed0f79e157e86368ff181afc' then raise exception '0058 function dependency drift: %','recalculate_service_financial(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.recalculate_service_financial(p_service_financial_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_financial public.service_financials%rowtype;
  v_subtotal numeric(14, 2);
  v_discount numeric(14, 2);
  v_surcharge numeric(14, 2);
  v_taxable numeric(14, 2);
  v_tax numeric(14, 2);
  v_total numeric(14, 2);
  v_paid numeric(14, 2);
  v_pending numeric(14, 2);
  v_status text;
begin
  select *
  into v_financial
  from elara_scoped.service_financials financial
  where financial.id = p_service_financial_id
  for update;

  if not found then
    raise exception 'Service financial row "%" does not exist.', p_service_financial_id
      using errcode = '23503';
  end if;

  select
    coalesce(round(sum(component.line_amount) filter (
      where component.is_active
        and component.component_type not in (
          'discount',
          'night_surcharge',
          'holiday_surcharge',
          'airport_fee',
          'toll',
          'parking'
        )
    ), 2), 0),
    coalesce(round(sum(component.line_amount) filter (
      where component.is_active
        and component.component_type = 'discount'
    ), 2), 0),
    coalesce(round(sum(component.line_amount) filter (
      where component.is_active
        and component.component_type in (
          'night_surcharge',
          'holiday_surcharge',
          'airport_fee',
          'toll',
          'parking'
        )
    ), 2), 0)
  into v_subtotal, v_discount, v_surcharge
  from elara_scoped.service_price_components component
  where component.service_financial_id = p_service_financial_id;

  v_taxable := round(v_subtotal + v_surcharge - v_discount, 2);

  if v_taxable < 0 then
    raise exception 'Service financial taxable base amount cannot be negative.'
      using errcode = '23514';
  end if;

  v_tax := round(v_taxable * v_financial.tax_rate / 100, 2);
  v_total := round(v_taxable + v_tax, 2);

  select coalesce(round(sum(payment.amount), 2), 0)
  into v_paid
  from elara_scoped.service_payments payment
  where payment.service_financial_id = p_service_financial_id
    and payment.payment_status = 'completed';

  if v_paid > v_total then
    raise exception 'Service financial paid amount cannot exceed total amount.'
      using errcode = '23514';
  end if;

  v_pending := round(v_total - v_paid, 2);

  if v_financial.pricing_status = 'cancelled' then
    v_status := 'cancelled';
  elsif v_total > 0 and v_pending = 0 then
    v_status := 'paid';
  elsif v_paid > 0 and v_pending > 0 then
    v_status := 'partial';
  else
    v_status := 'pending';
  end if;

  perform set_config('elara.service_financial_recalculate', p_service_financial_id::text, true);

  update public.service_financials
  set subtotal_amount = v_subtotal,
      discount_amount = v_discount,
      surcharge_amount = v_surcharge,
      taxable_base_amount = v_taxable,
      tax_amount = v_tax,
      total_amount = v_total,
      paid_amount = v_paid,
      pending_amount = v_pending,
      financial_status = v_status
  where id = p_service_financial_id
  returning *
  into v_financial;

  perform set_config('elara.service_financial_recalculate', '', true);

  return;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='recalculate_settlement(uuid)'::regprocedure))<>'db88a66fe2482e9233bc4a7d2f88ac47' then raise exception '0058 function dependency drift: %','recalculate_settlement(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.recalculate_settlement(p_settlement_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_s public.settlements%rowtype;v_gross numeric;v_driver numeric;v_elara numeric;v_cash numeric;v_paid numeric;v_payable numeric;v_marker text;begin
 select * into v_s from elara_scoped.settlements where id=p_settlement_id for update;
 if not found then raise exception 'Settlement not found.' using errcode='23503';end if;
 if v_s.calculation_version=1 then perform elara_private.recalculate_settlement_legacy(p_settlement_id);return;end if;
 select coalesce(sum(gross_amount),0),coalesce(sum(driver_amount_snapshot),0),coalesce(sum(elara_amount_snapshot),0)
 into v_gross,v_driver,v_elara from elara_scoped.settlement_items where settlement_id=p_settlement_id and item_type='service_income';
 select coalesce(sum(amount),0) into v_cash from elara_scoped.driver_cash_source_allocations where settlement_id=p_settlement_id and status<>'released';
 select coalesce(sum(amount),0) into v_paid from elara_scoped.settlement_payments where settlement_id=p_settlement_id and payment_status='completed';
 v_payable:=v_driver-v_cash;
 if v_cash>v_driver or v_paid>v_payable then raise exception 'Offset or payments exceed driver earnings/payable.' using errcode='23514';end if;
 v_marker:=current_setting('elara.settlement_recalculate',true);
 perform set_config('elara.settlement_recalculate',p_settlement_id::text,true);
 update public.settlements set gross_eligible_amount=v_gross,expense_deduction_amount=0,adjustment_amount=0,calculation_base_amount=v_gross,
 driver_amount=v_driver,elara_amount=v_elara,cash_offset_amount=v_cash,paid_amount=v_paid,pending_amount=v_payable-v_paid,
 payment_status=case when status='cancelled' then 'cancelled' when v_payable-v_paid=0 then 'paid' when v_paid=0 then 'unpaid' else 'partial' end
 where id=p_settlement_id;
 perform set_config('elara.settlement_recalculate',coalesce(v_marker,''),true);
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='recalculate_settlement_from_item()'::regprocedure))<>'9782791e34c3e598b893cb494c94f0d5' then raise exception '0058 function dependency drift: %','recalculate_settlement_from_item()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.recalculate_settlement_from_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_settlement_id uuid;
  v_old_settlement_id uuid;
  v_status text;
begin
  if tg_op = 'INSERT' then
    v_settlement_id := new.settlement_id;
  elsif tg_op = 'UPDATE' then
    v_settlement_id := new.settlement_id;
    v_old_settlement_id := old.settlement_id;
  elsif tg_op = 'DELETE' then
    v_settlement_id := old.settlement_id;
  end if;

  select settlement.status into v_status from elara_scoped.settlements settlement where settlement.id = v_settlement_id;
  if v_status = 'draft' then
    perform public.recalculate_settlement(v_settlement_id);
  end if;

  if v_old_settlement_id is not null and v_old_settlement_id <> v_settlement_id then
    select settlement.status into v_status from elara_scoped.settlements settlement where settlement.id = v_old_settlement_id;
    if v_status = 'draft' then
      perform public.recalculate_settlement(v_old_settlement_id);
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='receivable_is_overdue(uuid,timestamp with time zone)'::regprocedure))<>'1c2e920e20211a3a278ebd38447a0ae4' then raise exception '0058 function dependency drift: %','receivable_is_overdue(uuid,timestamp with time zone)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.receivable_is_overdue(p_receivable_id uuid, p_reference_at timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_receivable public.receivables%rowtype;
begin
  select *
  into v_receivable
  from elara_scoped.receivables receivable
  where receivable.id = p_receivable_id;

  if not found then
    raise exception 'Receivable "%" does not exist.', p_receivable_id
      using errcode = '23503';
  end if;

  return v_receivable.status not in ('paid', 'cancelled', 'written_off')
    and v_receivable.pending_amount > 0
    and v_receivable.due_at is not null
    and v_receivable.due_at < p_reference_at;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='receive_cash_remittance(uuid)'::regprocedure))<>'9b57eaba79e27b80d365f901261e73fa' then raise exception '0058 function dependency drift: %','receive_cash_remittance(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.receive_cash_remittance(p_remittance_id uuid)
 RETURNS TABLE(remittance_id uuid, human_code text, status text, declared_amount numeric, currency_code text, received_at timestamp with time zone, received_by_user_id uuid, driver_id uuid, driver_human_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_remittance_before public.cash_remittances%rowtype;
  v_remittance_after public.cash_remittances%rowtype;
  v_source_account public.cash_accounts%rowtype;
  v_destination_account public.cash_accounts%rowtype;
  v_driver_human_code text;
begin
  v_actor_id := public.require_admin_user();

  if p_remittance_id is null then
    raise exception 'Cash remittance id is required.'
      using errcode = '23502';
  end if;

  select *
    into v_remittance_before
  from elara_scoped.cash_remittances remittance
  where remittance.id = p_remittance_id
  for update;

  if not found then
    raise exception 'Cash remittance was not found.'
      using errcode = '23503';
  end if;

  if v_remittance_before.status = 'received' then
    raise exception 'Cash remittance % is already received.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.status = 'verified' then
    raise exception 'Cash remittance % is already verified.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.status = 'cancelled' then
    raise exception 'Cancelled cash remittance % cannot be received.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.status <> 'submitted' then
    raise exception 'Cash remittance % cannot be received from status %.', v_remittance_before.human_code, v_remittance_before.status
      using errcode = '23514';
  end if;

  if v_remittance_before.received_at is not null
     or v_remittance_before.received_by_user_id is not null then
    raise exception 'Cash remittance % already has reception metadata.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.verified_at is not null
     or v_remittance_before.verified_by_user_id is not null
     or v_remittance_before.verified_amount is not null then
    raise exception 'Cash remittance % already has verification metadata.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.cancelled_at is not null
     or v_remittance_before.cancelled_by is not null then
    raise exception 'Cash remittance % already has cancellation metadata.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.submitted_at is null then
    raise exception 'Submitted cash remittance % must have submitted_at.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_remittance_before.declared_amount <= 0 then
    raise exception 'Cash remittance % must have a positive declared amount.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  select *
    into v_source_account
  from elara_scoped.cash_accounts account
  where account.id = v_remittance_before.source_cash_account_id;

  if not found then
    raise exception 'Cash remittance % references a missing source cash account.', v_remittance_before.human_code
      using errcode = '23503';
  end if;

  select *
    into v_destination_account
  from elara_scoped.cash_accounts account
  where account.id = v_remittance_before.destination_cash_account_id;

  if not found then
    raise exception 'Cash remittance % references a missing destination cash account.', v_remittance_before.human_code
      using errcode = '23503';
  end if;

  if v_source_account.id = v_destination_account.id then
    raise exception 'Cash remittance % must use distinct cash accounts.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_source_account.status <> 'active'
     or v_destination_account.status <> 'active' then
    raise exception 'Cash remittance % requires active source and destination cash accounts.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_source_account.currency_code <> v_remittance_before.currency_code
     or v_destination_account.currency_code <> v_remittance_before.currency_code then
    raise exception 'Cash remittance % currency must match source and destination cash accounts.', v_remittance_before.human_code
      using errcode = '23514';
  end if;

  if v_source_account.account_type = 'driver' then
    if v_remittance_before.driver_id is null
       or v_source_account.driver_id is distinct from v_remittance_before.driver_id then
      raise exception 'Driver cash remittance % must be linked to its source driver account.', v_remittance_before.human_code
        using errcode = '23514';
    end if;

    if v_remittance_before.submitted_by_driver_id is null
       or v_remittance_before.submitted_by_driver_id is distinct from v_remittance_before.driver_id then
      raise exception 'Driver cash remittance % must have the submitting driver recorded.', v_remittance_before.human_code
        using errcode = '23514';
    end if;
  end if;

  update public.cash_remittances remittance
     set status = 'received',
         received_at = now(),
         received_by_user_id = v_actor_id,
         updated_by = v_actor_id
   where remittance.id = p_remittance_id
     and remittance.status = 'submitted'
  returning * into v_remittance_after;

  if not found then
    raise exception 'Cash remittance % could not be received because its status changed concurrently.', v_remittance_before.human_code
      using errcode = '40001';
  end if;

  select driver.human_code
    into v_driver_human_code
  from elara_scoped.drivers driver
  where driver.id = v_remittance_after.driver_id;

  perform public.secure_audit(
    'status_change',
    'cash_remittances',
    v_remittance_after.id,
    v_remittance_after.human_code,
    to_jsonb(v_remittance_before),
    to_jsonb(v_remittance_after),
    'Admin cash remittance received.',
    jsonb_build_object(
      'operation', 'admin_cash_remittance_received',
      'remittance_id', v_remittance_after.id,
      'human_code', v_remittance_after.human_code,
      'driver_id', v_remittance_after.driver_id,
      'declared_amount', v_remittance_after.declared_amount,
      'currency_code', v_remittance_after.currency_code,
      'received_by_app_user_id', v_actor_id
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_remittance_after.id,
      v_remittance_after.human_code,
      v_remittance_after.status,
      v_remittance_after.declared_amount,
      v_remittance_after.currency_code,
      v_remittance_after.received_at,
      v_remittance_after.received_by_user_id,
      v_remittance_after.driver_id,
      v_driver_human_code;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='record_receivable_status_change()'::regprocedure))<>'811b2d902b876ee18f2ec07823d9dc59' then raise exception '0058 function dependency drift: %','record_receivable_status_change()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.record_receivable_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_payment_id uuid;
begin
  if tg_op = 'INSERT' then
    insert into public.receivable_status_history (
      receivable_id,
      from_status,
      to_status,
      changed_at,
      changed_by_user_id,
      reason,
      metadata
    )
    values (
      new.id,
      null,
      new.status,
      now(),
      new.created_by,
      'receivable_opened',
      jsonb_build_object(
        'original_amount', new.original_amount,
        'pending_amount', new.pending_amount,
        'currency_code', new.currency_code
      )
    );

    return new;
  end if;

  if tg_op <> 'UPDATE' then
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  select allocation.payment_id
  into v_payment_id
  from elara_scoped.receivable_allocations allocation
  where allocation.receivable_id = new.id
  order by allocation.allocated_at desc, allocation.created_at desc
  limit 1;

  insert into public.receivable_status_history (
    receivable_id,
    from_status,
    to_status,
    changed_at,
    changed_by_user_id,
    payment_id,
    reason,
    metadata
  )
  values (
    new.id,
    old.status,
    new.status,
    now(),
    case
      when new.status = 'paid' then new.closed_by
      when new.status = 'cancelled' then new.cancelled_by
      when new.status = 'written_off' then new.written_off_by
      else new.updated_by
    end,
    v_payment_id,
    'receivable_status_changed',
    jsonb_build_object(
      'collected_amount', new.collected_amount,
      'pending_amount', new.pending_amount,
      'due_at', new.due_at
    )
  );

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='register_expense_payment(uuid,uuid,text,timestamp with time zone,text)'::regprocedure))<>'9b5cc18fd511714604d5733a74233366' then raise exception '0058 function dependency drift: %','register_expense_payment(uuid,uuid,text,timestamp with time zone,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.register_expense_payment(p_expense_id uuid, p_cash_account_id uuid, p_payment_method text DEFAULT 'cash'::text, p_paid_at timestamp with time zone DEFAULT now(), p_notes text DEFAULT NULL::text)
 RETURNS TABLE(expense_payment_id uuid, cash_movement_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_before public.expenses%rowtype;
  v_after public.expenses%rowtype;
  v_cash_account public.cash_accounts%rowtype;
  v_available_balance numeric(14, 2);
  v_payment public.expense_payments%rowtype;
  v_cash_movement_id uuid;
  v_method text;
  v_notes text;
  v_paid_at timestamptz;
  v_payment_amount numeric(14, 2);
begin
  v_actor_id := public.require_admin_user();

  if p_expense_id is null then
    raise exception 'Expense id is required.' using errcode = '23502';
  end if;

  if p_cash_account_id is null then
    raise exception 'Cash account id is required.' using errcode = '23502';
  end if;

  v_method := lower(trim(coalesce(p_payment_method, 'cash')));
  v_notes := nullif(trim(coalesce(p_notes, '')), '');
  v_paid_at := coalesce(p_paid_at, now());

  if v_method <> 'cash' then
    raise exception 'Only cash expense payments are available in the MVP secure RPC layer.' using errcode = '0A000';
  end if;

  if v_notes is not null and length(v_notes) > 1000 then
    raise exception 'Expense payment notes are too long.' using errcode = '23514';
  end if;

  select * into v_before
  from elara_scoped.expenses expense
  where expense.id = p_expense_id
  for update;

  if not found then
    raise exception 'Expense was not found.' using errcode = 'P0002';
  end if;

  if v_before.status <> 'approved' then
    raise exception 'Expense % cannot be paid from status %.', v_before.human_code, v_before.status using errcode = '23514';
  end if;

  if v_before.payment_responsibility <> 'elara' then
    raise exception 'Only ELARA-paid provider expenses can be paid by this operation.' using errcode = '23514';
  end if;

  if v_before.payment_status <> 'unpaid' then
    raise exception 'Expense % cannot be paid because payment_status is %.', v_before.human_code, v_before.payment_status using errcode = '23514';
  end if;

  v_payment_amount := round(coalesce(v_before.pending_amount, 0), 2);

  if v_payment_amount <= 0 then
    raise exception 'Expense % has no positive pending amount to pay.', v_before.human_code using errcode = '23514';
  end if;

  if public.expense_is_locked_by_settlement(v_before.id) then
    raise exception 'Expense is locked by a settlement.' using errcode = '23514';
  end if;

  if exists (
    select 1
    from elara_scoped.expense_payments payment
    where payment.expense_id = v_before.id
      and payment.payment_status = 'completed'
    for update
  ) then
    raise exception 'Expense % already has a completed payment.', v_before.human_code using errcode = '23514';
  end if;

  select * into v_cash_account
  from elara_scoped.cash_accounts account
  where account.id = p_cash_account_id
  for update;

  if not found then
    raise exception 'Cash account was not found.' using errcode = 'P0002';
  end if;

  if v_cash_account.status <> 'active' then
    raise exception 'Cash account must be active.' using errcode = '23514';
  end if;

  if v_cash_account.account_type not in ('central', 'administrative') then
    raise exception 'Expense payments must use a central or administrative cash account.' using errcode = '23514';
  end if;

  if v_cash_account.currency_code <> v_before.currency_code then
    raise exception 'Expense payment cash account currency must match expense currency.' using errcode = '23514';
  end if;

  -- A row lock alone cannot refresh a REPEATABLE READ snapshot.
  -- Use READ COMMITTED so the balance query sees commits made while waiting.
  if current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception 'Expense cash operations require READ COMMITTED isolation.'
      using errcode = '0A000';
  end if;

  -- The cash account FOR UPDATE lock above is retained until transaction end.
  -- NULL cutoff includes every posted movement, matching the overview view.
  v_available_balance := public.calculate_cash_account_balance(v_cash_account.id);
  if v_available_balance < v_payment_amount then
    raise exception 'Insufficient cash account balance.'
      using errcode = '23514';
  end if;

  insert into public.expense_payments (
    expense_id,
    payment_method,
    payment_status,
    amount,
    currency_code,
    cash_account_id,
    paid_at,
    notes,
    created_by,
    updated_by
  ) values (
    v_before.id,
    'cash',
    'completed',
    v_payment_amount,
    v_before.currency_code,
    v_cash_account.id,
    v_paid_at,
    v_notes,
    v_actor_id,
    v_actor_id
  ) returning * into v_payment;

  insert into public.cash_movements (
    cash_account_id,
    movement_type,
    movement_category,
    amount,
    currency_code,
    occurred_at,
    source_type,
    source_id,
    idempotency_key,
    description,
    metadata,
    created_by
  ) values (
    v_cash_account.id,
    'outflow',
    'other',
    v_payment.amount,
    v_payment.currency_code,
    v_payment.paid_at,
    'expense_payment',
    v_payment.id,
    'expense_payment:' || v_payment.id::text,
    'Expense payment ' || v_before.human_code,
    jsonb_build_object(
      'operation', 'admin_expense_paid',
      'expense_id', v_before.id,
      'expense_human_code', v_before.human_code,
      'expense_payment_id', v_payment.id,
      'expense_payment_human_code', v_payment.human_code,
      'cash_account_id', v_cash_account.id,
      'method', 'cash',
      'amount_source', 'expenses.pending_amount'
    ),
    v_actor_id
  ) returning id into v_cash_movement_id;

  perform public.recalculate_expense(v_before.id);

  perform set_config('elara.expense_recalculate', v_before.id::text, true);

  update public.expenses expense
     set updated_by = v_actor_id
   where expense.id = v_before.id
  returning * into v_after;

  perform set_config('elara.expense_recalculate', '', true);

  perform public.secure_audit(
    'payment',
    'expense_payments',
    v_payment.id,
    v_payment.human_code,
    null,
    to_jsonb(v_payment),
    'Admin expense paid.',
    jsonb_build_object(
      'operation', 'admin_expense_paid',
      'expense_id', v_after.id,
      'human_code', v_after.human_code,
      'expense_payment_id', v_payment.id,
      'expense_payment_human_code', v_payment.human_code,
      'cash_movement_id', v_cash_movement_id,
      'amount', v_payment.amount,
      'currency_code', v_payment.currency_code,
      'cash_account_id', v_cash_account.id,
      'method', 'cash',
      'settlement_conflict_checked', true,
      'amount_source', 'expenses.pending_amount'
    ),
    v_actor_id,
    null
  );

  expense_payment_id := v_payment.id;
  cash_movement_id := v_cash_movement_id;
  return next;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='register_service_payment(uuid,numeric,text,uuid,timestamp with time zone,text,text,text)'::regprocedure))<>'0a4397f544fc202b1b0b98faea969c54' then raise exception '0058 function dependency drift: %','register_service_payment(uuid,numeric,text,uuid,timestamp with time zone,text,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.register_service_payment(p_service_id uuid, p_amount numeric, p_payment_method text DEFAULT 'cash'::text, p_cash_account_id uuid DEFAULT NULL::uuid, p_paid_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_external_reference text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(payment_id uuid, cash_movement_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare r jsonb; v_pending numeric; v_result text;
begin
 perform public.require_admin_user();
 if lower(trim(coalesce(p_payment_method,'cash'))) <> 'cash' then raise exception 'Only cash is supported.' using errcode='0A000'; end if;
 -- Compatibility entry always uses an explicit amount. Infer result from the ORIGINAL receipt on replay.
 select a.metadata->'result'->>'payment_result' into v_result from public.audit_logs a
 where a.actor_app_user_id=public.rls_current_app_user_id() and a.metadata->>'financial_contract'='0050' and a.metadata->>'request_key'=trim(p_idempotency_key);
 if v_result is null then
  select pending_amount into v_pending from elara_scoped.service_financials where service_id=p_service_id;
  v_result:=case when p_amount=v_pending then 'full' else 'partial' end;
 end if;
 r:=elara_private.cash_service_close(p_service_id,v_result,p_amount,p_idempotency_key,
  case when v_result='partial' then 'administrative_collection' end,p_notes,p_cash_account_id,false,p_paid_at,p_external_reference);
 return query select (r->>'payment_id')::uuid,(r->>'cash_movement_id')::uuid;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='reimburse_expense(uuid,uuid,text,text,text)'::regprocedure))<>'45bb52500091e319074acb692e80e59c' then raise exception '0058 function dependency drift: %','reimburse_expense(uuid,uuid,text,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.reimburse_expense(p_expense_id uuid, p_cash_account_id uuid, p_method text, p_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(expense_id uuid, human_code text, reimbursement_id uuid, reimbursement_human_code text, cash_movement_id uuid, reimbursement_status text, amount numeric, currency_code text, reimbursed_at timestamp with time zone, reimbursed_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_before public.expenses%rowtype;
  v_after public.expenses%rowtype;
  v_cash_account public.cash_accounts%rowtype;
  v_available_balance numeric(14, 2);
  v_reimbursement public.expense_reimbursements%rowtype;
  v_cash_movement_id uuid;
  v_method text;
  v_reference text;
  v_notes text;
begin
  v_actor_id := public.require_admin_user();

  if p_expense_id is null then
    raise exception 'Expense id is required.'
      using errcode = '23502';
  end if;

  if p_cash_account_id is null then
    raise exception 'Cash account id is required.'
      using errcode = '23502';
  end if;

  v_method := lower(trim(coalesce(p_method, '')));
  v_reference := nullif(trim(coalesce(p_reference, '')), '');
  v_notes := nullif(trim(coalesce(p_notes, '')), '');

  if v_method not in ('cash', 'bank_transfer', 'card', 'other') then
    raise exception 'Invalid expense reimbursement method.'
      using errcode = '23514';
  end if;

  if v_reference is not null and length(v_reference) > 200 then
    raise exception 'Expense reimbursement reference is too long.'
      using errcode = '23514';
  end if;

  if v_notes is not null and length(v_notes) > 1000 then
    raise exception 'Expense reimbursement notes are too long.'
      using errcode = '23514';
  end if;

  select *
    into v_before
  from elara_scoped.expenses expense
  where expense.id = p_expense_id
  for update;

  if not found then
    raise exception 'Expense was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.status <> 'approved' then
    raise exception 'Expense % cannot be reimbursed from status %.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  if v_before.payment_responsibility <> 'driver_advance' then
    raise exception 'Only driver advance expenses can be reimbursed by this operation.'
      using errcode = '23514';
  end if;

  if v_before.reimbursable is not true then
    raise exception 'Expense % is not reimbursable.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.reimbursement_status <> 'pending' then
    raise exception 'Expense % cannot be reimbursed because reimbursement_status is %.', v_before.human_code, v_before.reimbursement_status
      using errcode = '23514';
  end if;

  if v_before.advanced_by_driver_id is null then
    raise exception 'Expense % has no driver beneficiary.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.total_amount is null or v_before.total_amount <= 0 then
    raise exception 'Expense % has no positive reimbursable amount.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.currency_code is null or v_before.currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Expense % has an invalid currency.', v_before.human_code
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from elara_scoped.expense_reimbursements reimbursement
    where reimbursement.expense_id = v_before.id
      and reimbursement.status = 'completed'
    for update
  ) then
    raise exception 'Expense % already has a completed reimbursement.', v_before.human_code
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from elara_scoped.settlement_items item
    join elara_scoped.settlements settlement on settlement.id = item.settlement_id
    where item.expense_id = v_before.id
      and item.item_type = 'expense_deduction'
      and settlement.status in ('draft', 'generated', 'submitted', 'approved')
  ) then
    raise exception 'Expense is already referenced by a settlement and cannot be reimbursed directly.'
      using errcode = '23514';
  end if;

  select *
    into v_cash_account
  from elara_scoped.cash_accounts account
  where account.id = p_cash_account_id
  for update;

  if not found then
    raise exception 'Cash account was not found.'
      using errcode = 'P0002';
  end if;

  if v_cash_account.status <> 'active' then
    raise exception 'Cash account must be active.'
      using errcode = '23514';
  end if;

  if v_cash_account.account_type not in ('central', 'administrative') then
    raise exception 'Expense reimbursements must be paid from a central or administrative cash account.'
      using errcode = '23514';
  end if;

  if v_cash_account.currency_code <> v_before.currency_code then
    raise exception 'Expense reimbursement cash account currency must match expense currency.'
      using errcode = '23514';
  end if;

  -- A row lock alone cannot refresh a REPEATABLE READ snapshot.
  -- Use READ COMMITTED so the balance query sees commits made while waiting.
  if current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception 'Expense cash operations require READ COMMITTED isolation.'
      using errcode = '0A000';
  end if;

  -- The cash account FOR UPDATE lock above is retained until transaction end.
  -- NULL cutoff includes every posted movement, matching the overview view.
  v_available_balance := public.calculate_cash_account_balance(v_cash_account.id);
  if v_available_balance < v_before.total_amount then
    raise exception 'Insufficient cash account balance.'
      using errcode = '23514';
  end if;

  insert into public.expense_reimbursements (
    expense_id,
    reimbursed_driver_id,
    payment_method,
    status,
    amount,
    currency_code,
    cash_account_id,
    reimbursed_at,
    external_reference,
    notes,
    created_by,
    updated_by
  )
  values (
    v_before.id,
    v_before.advanced_by_driver_id,
    v_method,
    'completed',
    v_before.total_amount,
    v_before.currency_code,
    v_cash_account.id,
    now(),
    v_reference,
    v_notes,
    v_actor_id,
    v_actor_id
  )
  returning * into v_reimbursement;

  insert into public.cash_movements (
    cash_account_id,
    movement_type,
    movement_category,
    amount,
    currency_code,
    occurred_at,
    source_type,
    source_id,
    idempotency_key,
    description,
    metadata,
    created_by
  )
  values (
    v_cash_account.id,
    'outflow',
    'other',
    v_reimbursement.amount,
    v_reimbursement.currency_code,
    v_reimbursement.reimbursed_at,
    'expense_reimbursement',
    v_reimbursement.id,
    'expense_reimbursement:' || v_reimbursement.id::text,
    'Expense reimbursement ' || v_before.human_code,
    jsonb_build_object(
      'operation', 'admin_expense_reimbursed',
      'expense_id', v_before.id,
      'expense_human_code', v_before.human_code,
      'reimbursement_id', v_reimbursement.id,
      'reimbursement_human_code', v_reimbursement.human_code,
      'beneficiary_driver_id', v_before.advanced_by_driver_id,
      'cash_account_id', v_cash_account.id,
      'method', v_method,
      'reference', v_reference
    ),
    v_actor_id
  )
  returning id into v_cash_movement_id;

  perform set_config('elara.expense_recalculate', v_before.id::text, true);

  update public.expenses expense
     set updated_by = v_actor_id
   where expense.id = v_before.id
  returning * into v_after;

  perform set_config('elara.expense_recalculate', '', true);

  perform public.secure_audit(
    'payment',
    'expense_reimbursements',
    v_reimbursement.id,
    v_reimbursement.human_code,
    null,
    to_jsonb(v_reimbursement),
    'Admin expense reimbursed.',
    jsonb_build_object(
      'operation', 'admin_expense_reimbursed',
      'expense_id', v_after.id,
      'human_code', v_after.human_code,
      'reimbursement_id', v_reimbursement.id,
      'reimbursement_human_code', v_reimbursement.human_code,
      'cash_movement_id', v_cash_movement_id,
      'amount', v_reimbursement.amount,
      'currency_code', v_reimbursement.currency_code,
      'beneficiary_driver_id', v_reimbursement.reimbursed_driver_id,
      'cash_account_id', v_cash_account.id,
      'method', v_method,
      'reference_provided', v_reference is not null,
      'settlement_conflict_checked', true
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_reimbursement.id,
      v_reimbursement.human_code,
      v_cash_movement_id,
      v_after.reimbursement_status,
      v_reimbursement.amount,
      v_reimbursement.currency_code,
      v_reimbursement.reimbursed_at,
      v_actor_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='reject_expense(uuid,text)'::regprocedure))<>'e81072436b865003dd43679c8355a695' then raise exception '0058 function dependency drift: %','reject_expense(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.reject_expense(p_expense_id uuid, p_reason text)
 RETURNS TABLE(expense_id uuid, human_code text, status text, rejected_at timestamp with time zone, rejected_by uuid, rejection_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_reason text;
  v_before public.expenses%rowtype;
  v_after public.expenses%rowtype;
begin
  v_actor_id := public.require_admin_user();

  if p_expense_id is null then
    raise exception 'Expense id is required.'
      using errcode = '23502';
  end if;

  v_reason := trim(coalesce(p_reason, ''));

  if length(v_reason) = 0 then
    raise exception 'Expense rejection reason is required.'
      using errcode = '23514';
  end if;

  if length(v_reason) > 1000 then
    raise exception 'Expense rejection reason is too long.'
      using errcode = '23514';
  end if;

  select *
    into v_before
  from elara_scoped.expenses expense
  where expense.id = p_expense_id
  for update;

  if not found then
    raise exception 'Expense was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.status = 'rejected' then
    raise exception 'Expense % is already rejected.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.status = 'approved' then
    raise exception 'Expense % is already approved and cannot be rejected.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.status = 'cancelled' then
    raise exception 'Expense % is cancelled and cannot be rejected.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.status <> 'submitted' then
    raise exception 'Expense % cannot be rejected from status %. Submit it before rejection.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  update public.expenses expense
     set status = 'rejected',
         rejected_at = now(),
         rejected_by = v_actor_id,
         rejection_reason = v_reason,
         updated_by = v_actor_id
   where expense.id = v_before.id
     and expense.status = 'submitted'
  returning * into v_after;

  if not found then
    raise exception 'Expense % could not be rejected because its status changed concurrently.', v_before.human_code
      using errcode = '40001';
  end if;

  perform public.secure_audit(
    'status_change',
    'expenses',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    'Admin expense rejected.',
    jsonb_build_object(
      'operation', 'admin_expense_rejected',
      'expense_id', v_after.id,
      'human_code', v_after.human_code,
      'previous_status', v_before.status,
      'reason', v_reason,
      'amount', v_after.total_amount,
      'currency_code', v_after.currency_code,
      'payment_responsibility', v_after.payment_responsibility,
      'driver_id', v_after.driver_id,
      'advanced_by_driver_id', v_after.advanced_by_driver_id,
      'service_id', v_after.service_id
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_after.status,
      v_after.rejected_at,
      v_after.rejected_by,
      v_after.rejection_reason;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='reject_service_assignment(uuid,text)'::regprocedure))<>'b58c47a69396bad6bd16d609fe7cb9ed' then raise exception '0058 function dependency drift: %','reject_service_assignment(uuid,text)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='reject_settlement(uuid,text)'::regprocedure))<>'c7efa7ccf9f23d38f2f157fccfda82a1' then raise exception '0058 function dependency drift: %','reject_settlement(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.reject_settlement(p_settlement_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_set public.settlements%rowtype;
begin v_actor:=public.require_admin_user(); if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Settlement rejection requires a reason.' using errcode='23514'; end if; select * into v_set from elara_scoped.settlements where id=p_settlement_id for update; if not found then raise exception 'Settlement was not found.' using errcode='23503'; end if; if v_set.status not in ('submitted','generated') then raise exception 'Settlement cannot be rejected from status %.', v_set.status using errcode='23514'; end if; update public.settlements set status='rejected', rejected_at=now(), rejected_by=v_actor, rejection_reason=p_reason, updated_by=v_actor where id=p_settlement_id; perform public.secure_audit('status_change','settlements',p_settlement_id,v_set.human_code,to_jsonb(v_set),jsonb_build_object('operation','settlement_rejected','status','rejected'),p_reason,'{}'::jsonb,v_actor,null); return p_settlement_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='resolve_cash_discrepancy(uuid,text)'::regprocedure))<>'6f0d2c558c6cb9a20edbe8657af86898' then raise exception '0058 function dependency drift: %','resolve_cash_discrepancy(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.resolve_cash_discrepancy(p_discrepancy_id uuid, p_resolution_notes text)
 RETURNS TABLE(discrepancy_id uuid, human_code text, status text, difference_amount numeric, currency_code text, resolved_at timestamp with time zone, resolved_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_notes text;
  v_before public.cash_discrepancies%rowtype;
  v_after public.cash_discrepancies%rowtype;
begin
  v_actor_id := public.require_admin_user();

  if p_discrepancy_id is null then
    raise exception 'Cash discrepancy id is required.'
      using errcode = '23502';
  end if;

  v_notes := trim(coalesce(p_resolution_notes, ''));

  if length(v_notes) = 0 then
    raise exception 'Cash discrepancy resolution notes are required.'
      using errcode = '23514';
  end if;

  if length(v_notes) > 1000 then
    raise exception 'Cash discrepancy resolution notes are too long.'
      using errcode = '23514';
  end if;

  select *
    into v_before
  from elara_scoped.cash_discrepancies discrepancy
  where discrepancy.id = p_discrepancy_id
  for update;

  if not found then
    raise exception 'Cash discrepancy was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.status not in ('open', 'under_review') then
    raise exception 'Cash discrepancy % cannot be resolved from status %.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  update public.cash_discrepancies discrepancy
     set status = 'resolved',
         resolved_at = now(),
         resolved_by = v_actor_id,
         resolution_notes = v_notes,
         updated_by = v_actor_id
   where discrepancy.id = v_before.id
     and discrepancy.status in ('open', 'under_review')
  returning * into v_after;

  if not found then
    raise exception 'Cash discrepancy % could not be resolved because its status changed concurrently.', v_before.human_code
      using errcode = '40001';
  end if;

  perform public.secure_audit(
    'status_change',
    'cash_discrepancies',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    'Admin cash discrepancy resolved.',
    jsonb_build_object(
      'operation', 'admin_cash_discrepancy_resolved',
      'previous_status', v_before.status,
      'difference_amount', v_after.difference_amount,
      'currency_code', v_after.currency_code,
      'remittance_id', v_after.remittance_id,
      'cash_count_id', v_after.cash_count_id
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_after.status,
      v_after.difference_amount,
      v_after.currency_code,
      v_after.resolved_at,
      v_after.resolved_by;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='resolve_incident(uuid,text)'::regprocedure))<>'878d379c0dc452b765b16f8caffab75f' then raise exception '0058 function dependency drift: %','resolve_incident(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.resolve_incident(p_incident_id uuid, p_resolution_summary text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_inc public.incidents%rowtype;
begin v_actor:=public.require_admin_user(); select * into v_inc from elara_scoped.incidents where id=p_incident_id for update; if not found then raise exception 'Incident was not found.' using errcode='23503'; end if; update public.incidents set status='resolved', resolved_at=now(), resolved_by=v_actor, resolution_summary=p_resolution_summary, updated_by=v_actor where id=p_incident_id; perform public.secure_audit('status_change','incidents',p_incident_id,null,to_jsonb(v_inc),jsonb_build_object('operation','incident_resolved','status','resolved'),'Incident resolved.','{}'::jsonb,v_actor,null); return p_incident_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='reverse_cash_movement(uuid,text)'::regprocedure))<>'3bf1ef961b71e5bac291b7feca0e9614' then raise exception '0058 function dependency drift: %','reverse_cash_movement(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.reverse_cash_movement(p_cash_movement_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_original public.cash_movements%rowtype;
  v_id uuid;
begin
  v_actor := public.require_superadmin_user();
  if length(trim(coalesce(p_reason,''))) = 0 then raise exception 'Cash movement reversal requires a reason.' using errcode = '23514'; end if;
  perform 1 from elara_scoped.cash_accounts where id=(select cash_account_id from elara_scoped.cash_movements where id=p_cash_movement_id) for no key update;
  select * into v_original from elara_scoped.cash_movements where id = p_cash_movement_id for update;
  if not found then raise exception 'Cash movement was not found.' using errcode = '23503'; end if;
  if v_original.movement_category = 'reversal' then raise exception 'A reversal movement cannot be reversed.' using errcode = '23514'; end if;
  if exists (select 1 from elara_scoped.cash_movements where original_movement_id = p_cash_movement_id and movement_category = 'reversal') then raise exception 'Cash movement has already been reversed.' using errcode = '23514'; end if;

  insert into public.cash_movements (cash_account_id, movement_type, movement_category, amount, currency_code, occurred_at, original_movement_id, source_type, source_id, description, metadata, created_by)
  values (v_original.cash_account_id, case when v_original.movement_type='inflow' then 'outflow' else 'inflow' end, 'reversal', v_original.amount, v_original.currency_code, now(), v_original.id, 'cash_movement_reversal', v_original.id, 'Cash movement reversal', jsonb_build_object('reason', p_reason), v_actor)
  returning id into v_id;
  perform public.secure_audit('reversal', 'cash_movements', v_id, null, to_jsonb(v_original), jsonb_build_object('original_movement_id', v_original.id, 'reversal_movement_id', v_id), p_reason, '{}'::jsonb, v_actor, null);
  return v_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='reverse_service_payment(uuid,text)'::regprocedure))<>'3e0ce9dfdb30314e1c0a7fcf90cee3e3' then raise exception '0058 function dependency drift: %','reverse_service_payment(uuid,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.reverse_service_payment(p_payment_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_payment public.service_payments%rowtype;
  v_original public.cash_movements%rowtype;
  v_reversal_id uuid;
begin
  v_actor := public.require_superadmin_user();
  if length(trim(coalesce(p_reason,''))) = 0 then raise exception 'Payment reversal requires a reason.' using errcode = '23514'; end if;
  perform 1 from elara_scoped.cash_accounts where id in (select cash_account_id from elara_scoped.cash_movements where service_payment_id=p_payment_id) order by id for no key update;
  select * into v_payment from elara_scoped.service_payments where id = p_payment_id for update;
  if not found then raise exception 'Service payment was not found.' using errcode = '23503'; end if;
  if v_payment.payment_status <> 'completed' then raise exception 'Only completed service payments can be reversed.' using errcode = '23514'; end if;

  update public.service_payments
     set payment_status = 'reversed', cancelled_at = now(), cancelled_by = v_actor, cancellation_reason = p_reason, updated_by = v_actor
   where id = p_payment_id;
  perform public.recalculate_service_financial(v_payment.service_financial_id);

  select * into v_original from elara_scoped.cash_movements where service_payment_id = p_payment_id and movement_category = 'service_payment' limit 1;
  if found then
    insert into public.cash_movements (cash_account_id, movement_type, movement_category, amount, currency_code, occurred_at, service_id, service_payment_id, original_movement_id, source_type, source_id, description, metadata, created_by)
    values (v_original.cash_account_id, 'outflow', 'reversal', v_original.amount, v_original.currency_code, now(), v_original.service_id, v_original.service_payment_id, v_original.id, 'service_payment_reversal', p_payment_id, 'Reversal of service payment', jsonb_build_object('reason', p_reason), v_actor)
    returning id into v_reversal_id;
  end if;

  perform public.secure_audit('reversal', 'service_payments', p_payment_id, v_payment.human_code, to_jsonb(v_payment), jsonb_build_object('status','reversed'), p_reason, '{}'::jsonb, v_actor, null);
  return p_payment_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='review_cash_discrepancy(uuid)'::regprocedure))<>'253eb99e81ed88caccb4aa4382e30ae3' then raise exception '0058 function dependency drift: %','review_cash_discrepancy(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.review_cash_discrepancy(p_discrepancy_id uuid)
 RETURNS TABLE(discrepancy_id uuid, human_code text, status text, difference_amount numeric, currency_code text, updated_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_before public.cash_discrepancies%rowtype;
  v_after public.cash_discrepancies%rowtype;
begin
  v_actor_id := public.require_admin_user();

  if p_discrepancy_id is null then
    raise exception 'Cash discrepancy id is required.'
      using errcode = '23502';
  end if;

  select *
    into v_before
  from elara_scoped.cash_discrepancies discrepancy
  where discrepancy.id = p_discrepancy_id
  for update;

  if not found then
    raise exception 'Cash discrepancy was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.status <> 'open' then
    raise exception 'Cash discrepancy % cannot start review from status %.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  update public.cash_discrepancies discrepancy
     set status = 'under_review',
         updated_by = v_actor_id
   where discrepancy.id = v_before.id
     and discrepancy.status = 'open'
  returning * into v_after;

  if not found then
    raise exception 'Cash discrepancy % could not start review because its status changed concurrently.', v_before.human_code
      using errcode = '40001';
  end if;

  perform public.secure_audit(
    'status_change',
    'cash_discrepancies',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    'Admin cash discrepancy review started.',
    jsonb_build_object(
      'operation', 'admin_cash_discrepancy_review_started',
      'previous_status', v_before.status,
      'difference_amount', v_after.difference_amount,
      'currency_code', v_after.currency_code,
      'remittance_id', v_after.remittance_id,
      'cash_count_id', v_after.cash_count_id
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_after.status,
      v_after.difference_amount,
      v_after.currency_code,
      v_after.updated_by;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='rls_current_driver_id()'::regprocedure))<>'7ebd40225be359e615254ea22ce3ec2d' then raise exception '0058 function dependency drift: %','rls_current_driver_id()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.rls_current_driver_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select l.driver_id
  from public.user_driver_links l
  join elara_scoped.drivers d on d.id = l.driver_id
  where l.user_id = public.rls_current_app_user_id()
    and public.rls_has_active_context('conductor')
    and l.status = 'active'
    and l.started_at <= now()
    and (l.ended_at is null or l.ended_at > now())
    and d.administrative_status = 'active'
  limit 1;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='rls_driver_can_access_customer(uuid)'::regprocedure))<>'4580ba85d617caf489db91552c8b2ab1' then raise exception '0058 function dependency drift: %','rls_driver_can_access_customer(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.rls_driver_can_access_customer(p_customer_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.rls_current_driver_id() is not null
    and exists (
      select 1
      from elara_scoped.services s
      where s.customer_id = p_customer_id
        and public.rls_driver_can_access_service(s.id)
    );
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='rls_driver_can_access_incident(uuid)'::regprocedure))<>'903687244a46a527c84d083911c4f573' then raise exception '0058 function dependency drift: %','rls_driver_can_access_incident(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.rls_driver_can_access_incident(p_incident_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with current_context as (
    select
      public.rls_current_driver_id() as driver_id,
      public.rls_current_app_user_id() as app_user_id
  )
  select exists (
      select 1
      from elara_scoped.incidents i
      cross join current_context ctx
      where i.id = p_incident_id
        and ctx.driver_id is not null
        and (i.driver_id is null or i.driver_id = ctx.driver_id)
        and (i.reported_by_driver_id is null or i.reported_by_driver_id = ctx.driver_id)
        and not exists (
          select 1
          from public.user_driver_links linked_user
          where linked_user.user_id = i.app_user_id
            and linked_user.status = 'active'
            and linked_user.started_at <= now()
            and (linked_user.ended_at is null or linked_user.ended_at > now())
            and linked_user.driver_id <> ctx.driver_id
        )
        and not exists (
          select 1
          from public.user_driver_links linked_reporter
          where linked_reporter.user_id = i.reported_by_user_id
            and linked_reporter.status = 'active'
            and linked_reporter.started_at <= now()
            and (linked_reporter.ended_at is null or linked_reporter.ended_at > now())
            and linked_reporter.driver_id <> ctx.driver_id
        )
        and (
          i.driver_id = ctx.driver_id
          or i.reported_by_driver_id = ctx.driver_id
          or i.app_user_id = ctx.app_user_id
          or i.reported_by_user_id = ctx.app_user_id
          or (i.service_id is not null and public.rls_driver_can_access_service(i.service_id))
          or (i.vehicle_id is not null and public.rls_driver_can_access_vehicle(i.vehicle_id))
        )
    );
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='rls_driver_can_access_remittance(uuid)'::regprocedure))<>'0ca7aa43836290f73f2724979417fcfa' then raise exception '0058 function dependency drift: %','rls_driver_can_access_remittance(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.rls_driver_can_access_remittance(p_remittance_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.rls_current_driver_id() is not null
    and exists (select 1 from elara_scoped.cash_remittances r where r.id = p_remittance_id and r.driver_id = public.rls_current_driver_id());
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='rls_driver_can_access_service(uuid)'::regprocedure))<>'e972c9f8bf15d46eff8d2f895e19e381' then raise exception '0058 function dependency drift: %','rls_driver_can_access_service(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.rls_driver_can_access_service(p_service_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.rls_current_driver_id() is not null
    and exists (
      select 1
      from elara_scoped.service_assignments a
      where a.service_id = p_service_id
        and a.driver_id = public.rls_current_driver_id()
        and (
          a.assignment_status in ('pending_acceptance', 'accepted')
          or (
            a.assignment_status = 'ended'
            and a.accepted_at is not null
            and a.ended_at is not null
          )
        )
    );
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='rls_driver_can_access_settlement(uuid)'::regprocedure))<>'c687db6c241d718f19d8f3bae7158eb6' then raise exception '0058 function dependency drift: %','rls_driver_can_access_settlement(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.rls_driver_can_access_settlement(p_settlement_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.rls_current_driver_id() is not null
    and exists (select 1 from elara_scoped.settlements s where s.id = p_settlement_id and s.driver_id = public.rls_current_driver_id());
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='rls_driver_can_access_vehicle(uuid)'::regprocedure))<>'5a016d7d3d165a92ec14dd6a4eb74158' then raise exception '0058 function dependency drift: %','rls_driver_can_access_vehicle(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.rls_driver_can_access_vehicle(p_vehicle_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.rls_current_driver_id() is not null and (
    exists (
      select 1
      from elara_scoped.driver_vehicle_assignments a
      where a.vehicle_id = p_vehicle_id
        and a.driver_id = public.rls_current_driver_id()
        and a.status = 'active'
        and a.started_at <= now()
        and (a.ended_at is null or a.ended_at > now())
    )
    or exists (
      select 1
      from elara_scoped.service_assignments a
      where a.vehicle_id = p_vehicle_id
        and a.driver_id = public.rls_current_driver_id()
        and (
          a.assignment_status in ('pending_acceptance', 'accepted')
          or (
            a.assignment_status = 'ended'
            and a.accepted_at is not null
            and a.ended_at is not null
          )
        )
    )
  );
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='start_driver_service(uuid)'::regprocedure))<>'2f79a397797a1afbb86fb7cb5a58ef82' then raise exception '0058 function dependency drift: %','start_driver_service(uuid)'; end if; end $pin$;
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

do $pin$ begin if md5((select prosrc from pg_proc where oid='storage_expense_document_path_is_valid(text,text)'::regprocedure))<>'7a229897566cda6fd1070832a1dd1e75' then raise exception '0058 function dependency drift: %','storage_expense_document_path_is_valid(text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.storage_expense_document_path_is_valid(p_bucket_id text, p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_parts text[];
  v_expense_id uuid;
  v_document_id uuid;
begin
  if coalesce(public.rls_is_admin(), false) = false then
    return false;
  end if;

  if p_bucket_id <> 'expense-documents'
    or not public.storage_path_has_exact_segments(p_name, 'expenses', 4)
  then
    return false;
  end if;

  v_parts := string_to_array(p_name, '/');

  if not public.storage_path_segment_is_uuid(v_parts[2])
    or not public.storage_path_segment_is_uuid(v_parts[3])
  then
    return false;
  end if;

  v_expense_id := v_parts[2]::uuid;
  v_document_id := v_parts[3]::uuid;

  return exists (
    select 1
    from elara_scoped.expense_documents document
    join elara_scoped.expenses expense on expense.id = document.expense_id
    where document.id = v_document_id
      and document.expense_id = v_expense_id
      and (document.storage_bucket is null or document.storage_bucket = p_bucket_id)
      and (document.storage_path is null or document.storage_path = p_name)
  );
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='storage_vehicle_document_path_is_valid(text,text)'::regprocedure))<>'449be9dafd209c19df0ea8ae56036dc2' then raise exception '0058 function dependency drift: %','storage_vehicle_document_path_is_valid(text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.storage_vehicle_document_path_is_valid(p_bucket_id text, p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_parts text[];
  v_vehicle_id uuid;
  v_document_id uuid;
begin
  if coalesce(public.rls_is_admin(), false) = false then
    return false;
  end if;

  if p_bucket_id <> 'vehicle-documents'
    or not public.storage_path_has_exact_segments(p_name, 'vehicles', 4)
  then
    return false;
  end if;

  v_parts := string_to_array(p_name, '/');

  if not public.storage_path_segment_is_uuid(v_parts[2])
    or not public.storage_path_segment_is_uuid(v_parts[3])
  then
    return false;
  end if;

  v_vehicle_id := v_parts[2]::uuid;
  v_document_id := v_parts[3]::uuid;

  return exists (
    select 1
    from elara_scoped.vehicle_documents document
    join elara_scoped.vehicles vehicle on vehicle.id = document.vehicle_id
    where document.id = v_document_id
      and document.vehicle_id = v_vehicle_id
      and (document.storage_bucket is null or document.storage_bucket = p_bucket_id)
      and (document.storage_path is null or document.storage_path = p_name)
  );
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='submit_driver_expense(uuid)'::regprocedure))<>'1c337bca0dcbc9190e6a8fcd41467bb6' then raise exception '0058 function dependency drift: %','submit_driver_expense(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.submit_driver_expense(p_expense_id uuid)
 RETURNS TABLE(expense_id uuid, human_code text, status text, submitted_at timestamp with time zone, submitted_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_driver_id uuid;
  v_before public.expenses%rowtype;
  v_after public.expenses%rowtype;
begin
  if p_expense_id is null then
    raise exception 'Expense id is required.'
      using errcode = '23502';
  end if;

  v_actor_id := public.rls_current_app_user_id();
  v_driver_id := public.rls_current_driver_id();

  if v_actor_id is null or v_driver_id is null then
    raise exception 'A valid conductor active context is required to submit an expense.'
      using errcode = '42501';
  end if;

  select *
    into v_before
  from elara_scoped.expenses expense
  where expense.id = p_expense_id
  for update;

  if not found then
    raise exception 'Expense was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.payment_responsibility <> 'driver_advance'
     or v_before.driver_id is distinct from v_driver_id
     or v_before.advanced_by_driver_id is distinct from v_driver_id
     or v_before.created_by is distinct from v_actor_id then
    raise exception 'The selected expense is not available for this driver.'
      using errcode = '42501';
  end if;

  if v_before.status <> 'draft' then
    raise exception 'Expense % cannot be submitted from status %.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  if not exists (
    select 1
    from public.expense_categories category
    where category.id = v_before.category_id
      and category.is_active = true
  ) then
    raise exception 'Expense % cannot be submitted because its category is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  if length(trim(coalesce(v_before.description, ''))) = 0 then
    raise exception 'Expense % cannot be submitted without a description.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.total_amount <= 0 or v_before.subtotal_amount <= 0 then
    raise exception 'Expense % cannot be submitted without a positive amount.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Expense % cannot be submitted with an invalid currency.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.payment_responsibility not in ('driver_advance', 'user_advance', 'elara') then
    raise exception 'Expense % cannot be submitted with an invalid payment responsibility.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.advanced_by_user_id is not null
     or v_before.advanced_by_driver_id is null
     or v_before.reimbursable is distinct from true
     or v_before.reimbursement_status not in ('pending', 'reimbursed', 'cancelled') then
    raise exception 'Expense % does not satisfy driver advance rules.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.supplier_id is not null and not exists (
    select 1
    from elara_scoped.suppliers supplier
    where supplier.id = v_before.supplier_id
      and supplier.status = 'active'
  ) then
    raise exception 'Expense % cannot be submitted because its supplier is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.service_id is not null and not exists (
    select 1
    from elara_scoped.services service
    where service.id = v_before.service_id
      and service.deleted_at is null
  ) then
    raise exception 'Expense % cannot be submitted because its service is not available.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.vehicle_id is not null and not exists (
    select 1
    from elara_scoped.vehicles vehicle
    where vehicle.id = v_before.vehicle_id
      and vehicle.inactive_at is null
  ) then
    raise exception 'Expense % cannot be submitted because its vehicle is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  if not exists (
    select 1
    from elara_scoped.drivers driver
    where driver.id = v_before.driver_id
      and driver.administrative_status <> 'inactive'
  ) then
    raise exception 'Expense % cannot be submitted because its driver is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  update public.expenses expense
     set status = 'submitted',
         updated_by = v_actor_id
   where expense.id = v_before.id
     and expense.status = 'draft'
  returning * into v_after;

  if not found then
    raise exception 'Expense % could not be submitted because its status changed concurrently.', v_before.human_code
      using errcode = '40001';
  end if;

  perform public.secure_audit(
    'status_change',
    'expenses',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    'Driver expense submitted.',
    jsonb_build_object(
      'operation', 'driver_expense_submitted',
      'expense_id', v_after.id,
      'human_code', v_after.human_code,
      'previous_status', v_before.status,
      'amount', v_after.total_amount,
      'currency_code', v_after.currency_code,
      'payment_responsibility', v_after.payment_responsibility,
      'driver_id', v_after.driver_id,
      'service_id', v_after.service_id
    ),
    v_actor_id,
    v_driver_id
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_after.status,
      history.changed_at,
      history.changed_by_user_id
    from elara_scoped.expense_status_history history
    where history.expense_id = v_after.id
      and history.from_status = 'draft'
      and history.to_status = 'submitted'
    order by history.changed_at desc
    limit 1;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='submit_expense(uuid)'::regprocedure))<>'e8136c448639d937ba2db1e101ba57ba' then raise exception '0058 function dependency drift: %','submit_expense(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.submit_expense(p_expense_id uuid)
 RETURNS TABLE(expense_id uuid, human_code text, status text, submitted_at timestamp with time zone, submitted_by uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor_id uuid;
  v_before public.expenses%rowtype;
  v_after public.expenses%rowtype;
begin
  if p_expense_id is null then
    raise exception 'Expense id is required.'
      using errcode = '23502';
  end if;

  v_actor_id := public.require_admin_user();

  select *
    into v_before
  from elara_scoped.expenses expense
  where expense.id = p_expense_id
  for update;

  if not found then
    raise exception 'Expense was not found.'
      using errcode = 'P0002';
  end if;

  if v_before.status <> 'draft' then
    raise exception 'Expense % cannot be submitted from status %.', v_before.human_code, v_before.status
      using errcode = '23514';
  end if;

  if v_before.payment_responsibility <> 'elara' then
    raise exception 'Expense % must be an administrative ELARA expense to use submit_expense.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.advanced_by_user_id is not null
     or v_before.advanced_by_driver_id is not null
     or v_before.reimbursable is distinct from false
     or v_before.reimbursement_status <> 'not_applicable' then
    raise exception 'Expense % does not satisfy ELARA payment responsibility rules.', v_before.human_code
      using errcode = '23514';
  end if;

  if not exists (
    select 1
    from public.expense_categories category
    where category.id = v_before.category_id
      and category.is_active = true
  ) then
    raise exception 'Expense % cannot be submitted because its category is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  if length(trim(coalesce(v_before.description, ''))) = 0 then
    raise exception 'Expense % cannot be submitted without a description.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.total_amount <= 0 or v_before.subtotal_amount <= 0 then
    raise exception 'Expense % cannot be submitted without a positive amount.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Expense % cannot be submitted with an invalid currency.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.supplier_id is not null and not exists (
    select 1
    from elara_scoped.suppliers supplier
    where supplier.id = v_before.supplier_id
      and supplier.status = 'active'
  ) then
    raise exception 'Expense % cannot be submitted because its supplier is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.service_id is not null and not exists (
    select 1
    from elara_scoped.services service
    where service.id = v_before.service_id
      and service.deleted_at is null
  ) then
    raise exception 'Expense % cannot be submitted because its service is not available.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.vehicle_id is not null and not exists (
    select 1
    from elara_scoped.vehicles vehicle
    where vehicle.id = v_before.vehicle_id
      and vehicle.inactive_at is null
  ) then
    raise exception 'Expense % cannot be submitted because its vehicle is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  if v_before.driver_id is not null and not exists (
    select 1
    from elara_scoped.drivers driver
    where driver.id = v_before.driver_id
      and driver.administrative_status <> 'inactive'
  ) then
    raise exception 'Expense % cannot be submitted because its driver is not active.', v_before.human_code
      using errcode = '23514';
  end if;

  update public.expenses expense
     set status = 'submitted',
         updated_by = v_actor_id
   where expense.id = v_before.id
     and expense.status = 'draft'
  returning * into v_after;

  if not found then
    raise exception 'Expense % could not be submitted because its status changed concurrently.', v_before.human_code
      using errcode = '40001';
  end if;

  perform public.secure_audit(
    'status_change',
    'expenses',
    v_after.id,
    v_after.human_code,
    to_jsonb(v_before),
    to_jsonb(v_after),
    'Admin expense submitted.',
    jsonb_build_object(
      'operation', 'admin_expense_submitted',
      'expense_id', v_after.id,
      'human_code', v_after.human_code,
      'previous_status', v_before.status,
      'amount', v_after.total_amount,
      'currency_code', v_after.currency_code,
      'payment_responsibility', v_after.payment_responsibility,
      'driver_id', v_after.driver_id,
      'service_id', v_after.service_id
    ),
    v_actor_id,
    null
  );

  return query
    select
      v_after.id,
      v_after.human_code,
      v_after.status,
      history.changed_at,
      history.changed_by_user_id
    from elara_scoped.expense_status_history history
    where history.expense_id = v_after.id
      and history.from_status = 'draft'
      and history.to_status = 'submitted'
    order by history.changed_at desc
    limit 1;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='submit_settlement(uuid)'::regprocedure))<>'a48e7d612120b6ae5ae6e5d056b174f3' then raise exception '0058 function dependency drift: %','submit_settlement(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.submit_settlement(p_settlement_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_actor uuid; v_set public.settlements%rowtype;
begin v_actor:=public.require_admin_user(); select * into v_set from elara_scoped.settlements where id=p_settlement_id for update; if not found then raise exception 'Settlement was not found.' using errcode='23503'; end if; if v_set.status not in ('draft','generated') then raise exception 'Settlement cannot be submitted from status %.', v_set.status using errcode='23514'; end if; update public.settlements set status='submitted', submitted_at=now(), updated_by=v_actor where id=p_settlement_id; perform public.secure_audit('status_change','settlements',p_settlement_id,v_set.human_code,to_jsonb(v_set),jsonb_build_object('status','submitted'),'Settlement submitted.','{}'::jsonb,v_actor,null); return p_settlement_id; end; $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='update_current_driver_availability(text)'::regprocedure))<>'cfda0996624e0810ed4c85c30dc66d37' then raise exception '0058 function dependency drift: %','update_current_driver_availability(text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.update_current_driver_availability(p_availability text)
 RETURNS TABLE(driver_id uuid, availability_preference text, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_availability text;
  v_old_driver public.drivers%rowtype;
  v_driver public.drivers%rowtype;
begin
  v_driver_id := public.rls_current_driver_id();
  v_app_user_id := public.rls_current_app_user_id();

  if v_driver_id is null or v_app_user_id is null then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  v_availability := lower(trim(coalesce(p_availability, '')));

  if v_availability not in ('available', 'unavailable') then
    raise exception 'Invalid driver availability preference.'
      using errcode = '23514';
  end if;

  select *
    into v_old_driver
  from elara_scoped.drivers d
  where d.id = v_driver_id
  for update;

  if v_old_driver.id is null then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  if v_old_driver.availability_preference is not distinct from v_availability then
    return query
      select
        v_old_driver.id,
        v_old_driver.availability_preference,
        v_old_driver.updated_at;
    return;
  end if;

  update public.drivers d
  set
    availability_preference = v_availability,
    updated_by = v_app_user_id
  where d.id = v_old_driver.id
  returning * into v_driver;

  perform public.secure_audit(
    'update',
    'drivers',
    v_driver.id,
    v_driver.human_code,
    to_jsonb(v_old_driver),
    to_jsonb(v_driver),
    'Driver updated own availability preference.',
    jsonb_build_object(
      'operation', 'driver_availability_updated',
      'availability_preference', v_driver.availability_preference
    ),
    v_app_user_id,
    v_driver_id
  );

  return query
    select
      v_driver.id,
      v_driver.availability_preference,
      v_driver.updated_at;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='update_current_driver_phone(text)'::regprocedure))<>'fb1af88cdb59a1471f56136b6ae9b4f6' then raise exception '0058 function dependency drift: %','update_current_driver_phone(text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.update_current_driver_phone(p_phone text)
 RETURNS TABLE(driver_id uuid, person_id uuid, phone text, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_driver_id uuid;
  v_app_user_id uuid;
  v_phone text;
  v_driver public.drivers%rowtype;
  v_old_person public.persons%rowtype;
  v_person public.persons%rowtype;
begin
  v_driver_id := public.rls_current_driver_id();
  v_app_user_id := public.rls_current_app_user_id();

  if v_driver_id is null or v_app_user_id is null then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  v_phone := nullif(trim(coalesce(p_phone, '')), '');

  if v_phone is not null and length(v_phone) > 50 then
    raise exception 'Driver phone cannot exceed 50 characters.'
      using errcode = '23514';
  end if;

  if v_phone is not null and v_phone ~ '[[:cntrl:]]' then
    raise exception 'Driver phone contains invalid characters.'
      using errcode = '23514';
  end if;

  select *
    into v_driver
  from elara_scoped.drivers d
  where d.id = v_driver_id
  for update;

  if v_driver.id is null then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  select *
    into v_old_person
  from elara_scoped.persons p
  where p.id = v_driver.person_id
  for update;

  if v_old_person.id is null then
    raise exception 'A valid conductor active context is required.'
      using errcode = '42501';
  end if;

  if v_old_person.phone is not distinct from v_phone then
    return query
      select
        v_driver.id,
        v_old_person.id,
        v_old_person.phone,
        v_old_person.updated_at;
    return;
  end if;

  update public.persons p
  set
    phone = v_phone,
    updated_by = v_app_user_id
  where p.id = v_old_person.id
  returning * into v_person;

  perform public.secure_audit(
    'update',
    'persons',
    v_person.id,
    null,
    to_jsonb(v_old_person),
    to_jsonb(v_person),
    'Driver updated own phone.',
    jsonb_build_object('operation', 'driver_phone_updated'),
    v_app_user_id,
    v_driver_id
  );

  return query
    select
      v_driver.id,
      v_person.id,
      v_person.phone,
      v_person.updated_at;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='update_service(uuid,timestamp with time zone,text,text)'::regprocedure))<>'7a5803a250c80365f1b2ec0703bcc70b' then raise exception '0058 function dependency drift: %','update_service(uuid,timestamp with time zone,text,text)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.update_service(p_service_id uuid, p_scheduled_start_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_notes text DEFAULT NULL::text, p_internal_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_service public.services%rowtype;
  v_has_accepted_assignment boolean;
begin
  v_actor := public.require_admin_user();
  select * into v_service from elara_scoped.services where id = p_service_id for update;
  if not found then raise exception 'Service was not found.' using errcode = '23503'; end if;
  if v_service.operational_status in ('in_progress', 'completed', 'cancelled', 'no_show', 'not_performed') then
    raise exception 'Service cannot be edited in status %.', v_service.operational_status using errcode = '23514';
  end if;

  if v_service.operational_status = 'confirmed' and p_scheduled_start_at is not null then
    select exists (
      select 1
      from elara_scoped.service_assignments assignment
      where assignment.service_id = p_service_id
        and assignment.assignment_status = 'accepted'
        and assignment.ended_at is null
    ) into v_has_accepted_assignment;

    if v_has_accepted_assignment then
      raise exception 'Confirmed services with an accepted assignment cannot be rescheduled through this MVP function.'
        using errcode = '23514';
    end if;
  end if;

  update public.services
     set scheduled_start_at = coalesce(p_scheduled_start_at, scheduled_start_at),
         notes = coalesce(p_notes, notes),
         internal_notes = coalesce(p_internal_notes, internal_notes),
         updated_by = v_actor
   where id = p_service_id;

  perform public.secure_audit('update', 'services', p_service_id, v_service.human_code, to_jsonb(v_service), jsonb_build_object('service_id', p_service_id), 'Service updated.', '{}'::jsonb, v_actor, null);
  return p_service_id;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_cash_count_totals()'::regprocedure))<>'c468e04fdf83ca1fbaa5305e78daf1de' then raise exception '0058 function dependency drift: %','validate_cash_count_totals()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_cash_count_totals()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cash_count_id uuid;
  v_count public.cash_counts%rowtype;
  v_items_total numeric(14, 2);
begin
  if tg_table_name = 'cash_counts' then
    v_cash_count_id := new.id;
  elsif tg_op = 'DELETE' then
    v_cash_count_id := old.cash_count_id;
  else
    v_cash_count_id := new.cash_count_id;
  end if;

  select *
  into v_count
  from elara_scoped.cash_counts cash_count
  where cash_count.id = v_cash_count_id;

  if not found then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if v_count.status in ('counted', 'verified') then
    select coalesce(round(sum(item.line_amount), 2), 0)
    into v_items_total
    from elara_scoped.cash_count_items item
    where item.cash_count_id = v_count.id;

    if v_items_total <> v_count.counted_amount then
      raise exception 'Cash count items total must match counted_amount before counted or verified status.'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_cash_movement_integrity()'::regprocedure))<>'3ed1d24772adb98d5f681e1b08acc265' then raise exception '0058 function dependency drift: %','validate_cash_movement_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_cash_movement_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_account public.cash_accounts%rowtype;
  v_original public.cash_movements%rowtype;
  v_service_payment public.service_payments%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Cash movements are append-only; create a reversal movement instead.'
      using errcode = '23514';
  end if;

  select *
  into v_account
  from elara_scoped.cash_accounts account
  where account.id = new.cash_account_id;

  if not found then
    raise exception 'Cash movement references a missing cash account.'
      using errcode = '23503';
  end if;

  if v_account.status <> 'active' and new.movement_category not in ('reversal', 'opening_balance') then
    raise exception 'Cash movements require an active cash account.'
      using errcode = '23514';
  end if;

  if new.currency_code <> v_account.currency_code then
    raise exception 'Cash movement currency must match the cash account currency.'
      using errcode = '23514';
  end if;

  if new.movement_category = 'service_payment' then
    select *
    into v_service_payment
    from elara_scoped.service_payments payment
    where payment.id = new.service_payment_id;

    if not found then
      raise exception 'Cash service payment movement references a missing service payment.'
        using errcode = '23503';
    end if;

    if v_service_payment.service_id <> new.service_id then
      raise exception 'Cash movement service_id must match the service payment.'
        using errcode = '23514';
    end if;

    if v_service_payment.payment_method <> 'cash' then
      raise exception 'Only cash service payments can create cash movements in this domain.'
        using errcode = '23514';
    end if;

    if v_service_payment.payment_status <> 'completed' then
      raise exception 'Cash movement requires a completed service payment.'
        using errcode = '23514';
    end if;

    if v_service_payment.amount <> new.amount or v_service_payment.currency_code <> new.currency_code then
      raise exception 'Cash movement amount and currency must match the service payment.'
        using errcode = '23514';
    end if;
  end if;

  if new.movement_category = 'reversal' then
    select *
    into v_original
    from elara_scoped.cash_movements movement
    where movement.id = new.original_movement_id;

    if not found then
      raise exception 'Cash reversal references a missing original movement.'
        using errcode = '23503';
    end if;

    if v_original.movement_category = 'reversal' then
      raise exception 'Cash reversal cannot reverse another reversal.'
        using errcode = '23514';
    end if;

    if v_original.cash_account_id <> new.cash_account_id then
      raise exception 'Cash reversal must use the same cash account as the original movement.'
        using errcode = '23514';
    end if;

    if v_original.amount <> new.amount or v_original.currency_code <> new.currency_code then
      raise exception 'Cash reversal must match original amount and currency.'
        using errcode = '23514';
    end if;

    if v_original.movement_type = new.movement_type then
      raise exception 'Cash reversal movement_type must be opposite to the original movement.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_cash_remittance_totals()'::regprocedure))<>'d2d03f4c2917ff4927749e6b07f3eea1' then raise exception '0058 function dependency drift: %','validate_cash_remittance_totals()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_cash_remittance_totals()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_remittance_id uuid;
  v_remittance public.cash_remittances%rowtype;
  v_items_total numeric(14, 2);
begin
  if tg_table_name = 'cash_remittances' then
    v_remittance_id := new.id;
  elsif tg_op = 'DELETE' then
    v_remittance_id := old.remittance_id;
  else
    v_remittance_id := new.remittance_id;
  end if;

  select *
  into v_remittance
  from elara_scoped.cash_remittances remittance
  where remittance.id = v_remittance_id;

  if not found then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if v_remittance.status in ('submitted', 'received', 'verified') then
    v_items_total := public.calculate_cash_remittance_items_total(v_remittance.id);

    if v_items_total <> v_remittance.declared_amount then
      raise exception 'Cash remittance items total must match declared_amount before submission or verification.'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_driver_vehicle_assignment()'::regprocedure))<>'091574a749c48a30d5cbe3216aa6f382' then raise exception '0058 function dependency drift: %','validate_driver_vehicle_assignment()'; end if; end $pin$;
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
  ) then
    raise exception 'Active driver-vehicle assignments require an active driver.'
      using errcode = '23514';
  end if;

  if not public.vehicle_is_assignable(new.vehicle_id) then
    raise exception 'Vehicle "%" is not assignable.', new.vehicle_id
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_expense_allocation_totals()'::regprocedure))<>'edaa4d8c196459204adc305d616ac6d4' then raise exception '0058 function dependency drift: %','validate_expense_allocation_totals()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_expense_allocation_totals()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_expense_id uuid;
  v_total numeric(14, 2);
  v_allocated numeric(14, 2);
  v_status text;
begin
  if TG_TABLE_NAME = 'expense_allocations' then
    if TG_OP = 'DELETE' then
      v_expense_id := OLD.expense_id;
    else
      v_expense_id := NEW.expense_id;
    end if;
  elsif TG_TABLE_NAME = 'expenses' then
    v_expense_id := NEW.id;
  end if;

  select e.total_amount, e.status
  into v_total, v_status
  from elara_scoped.expenses e
  where e.id = v_expense_id;

  select coalesce(round(sum(a.allocated_amount), 2), 0)
  into v_allocated
  from elara_scoped.expense_allocations a
  where a.expense_id = v_expense_id;

  if v_allocated > v_total then
    raise exception 'Las allocations del gasto superan el total aprobado';
  end if;

  if v_status = 'approved' and v_allocated > 0 and v_allocated <> v_total then
    raise exception 'Un gasto aprobado con allocations debe distribuir el total completo';
  end if;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;

  return NEW;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_expense_references()'::regprocedure))<>'f1708feaaf15202a58ca8b0fcc7742fa' then raise exception '0058 function dependency drift: %','validate_expense_references()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_expense_references()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not exists (select 1 from public.expense_categories c where c.id = NEW.category_id and c.is_active = true) then
    raise exception 'La categoría del gasto no existe o está inactiva';
  end if;

  if NEW.supplier_id is not null and not exists (select 1 from elara_scoped.suppliers s where s.id = NEW.supplier_id and s.status = 'active') then
    raise exception 'El proveedor del gasto no existe o está inactivo';
  end if;

  if NEW.service_id is not null and not exists (select 1 from elara_scoped.services s where s.id = NEW.service_id and s.deleted_at is null) then
    raise exception 'El servicio asociado al gasto no existe o está eliminado';
  end if;

  if NEW.vehicle_id is not null and not exists (select 1 from elara_scoped.vehicles v where v.id = NEW.vehicle_id and v.inactive_at is null) then
    raise exception 'El vehículo asociado al gasto no existe o está inactivo';
  end if;

  if NEW.driver_id is not null and not exists (select 1 from elara_scoped.drivers d where d.id = NEW.driver_id and d.administrative_status <> 'inactive') then
    raise exception 'El conductor asociado al gasto no existe o está inactivo';
  end if;

  if NEW.advanced_by_user_id is not null and not exists (select 1 from public.app_users u where u.id = NEW.advanced_by_user_id and u.status = 'active') then
    raise exception 'El usuario que adelantó el gasto no existe o está inactivo';
  end if;

  if NEW.advanced_by_driver_id is not null and not exists (select 1 from elara_scoped.drivers d where d.id = NEW.advanced_by_driver_id and d.administrative_status <> 'inactive') then
    raise exception 'El conductor que adelantó el gasto no existe o está inactivo';
  end if;

  return NEW;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_people_commercial_integrity()'::regprocedure))<>'dfa143d62d4d0eb2f9665b0fd599b986' then raise exception '0058 function dependency drift: %','validate_people_commercial_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_people_commercial_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_table_name = 'customers' then
    if new.customer_type = 'individual' and not exists (
      select 1 from elara_scoped.persons person
      where person.id = new.person_id
        and person.status = 'active'
    ) then
      raise exception 'Individual customers require an active person.'
        using errcode = '23514';
    end if;

    if new.customer_type = 'company' and not exists (
      select 1 from elara_scoped.companies company
      where company.id = new.company_id
        and company.status = 'active'
    ) then
      raise exception 'Company customers require an active company.'
        using errcode = '23514';
    end if;
  elsif tg_table_name = 'company_contacts' then
    if new.status = 'active' and not exists (
      select 1
      from elara_scoped.companies company
      join elara_scoped.persons person on person.id = new.person_id
      where company.id = new.company_id
        and company.status = 'active'
        and person.status = 'active'
    ) then
      raise exception 'Active company contacts require an active company and an active person.'
        using errcode = '23514';
    end if;
  elsif tg_table_name = 'drivers' then
    if not exists (
      select 1 from elara_scoped.persons person
      where person.id = new.person_id
        and person.status = 'active'
    ) then
      raise exception 'Drivers require an active person.'
        using errcode = '23514';
    end if;
  elsif tg_table_name = 'suppliers' then
    if new.supplier_type = 'individual' and not exists (
      select 1 from elara_scoped.persons person
      where person.id = new.person_id
        and person.status = 'active'
    ) then
      raise exception 'Individual suppliers require an active person.'
        using errcode = '23514';
    end if;

    if new.supplier_type = 'company' and not exists (
      select 1 from elara_scoped.companies company
      where company.id = new.company_id
        and company.status = 'active'
    ) then
      raise exception 'Company suppliers require an active company.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_receivable_integrity()'::regprocedure))<>'2956fc86422646139f8cdd39b89a19c6' then raise exception '0058 function dependency drift: %','validate_receivable_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_receivable_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_receivable_id uuid;
begin
  if tg_table_name = 'receivables' then
    v_receivable_id := new.id;
    perform public.validate_single_receivable_coherence(v_receivable_id);
  elsif tg_table_name = 'receivable_allocations' then
    v_receivable_id := new.receivable_id;
    perform public.validate_single_receivable_coherence(v_receivable_id);
  elsif tg_table_name = 'service_financials' then
    if tg_op = 'UPDATE' then
      if new.pricing_status is not distinct from old.pricing_status
        and new.financial_status is not distinct from old.financial_status
        and new.currency_code is not distinct from old.currency_code
        and new.total_amount is not distinct from old.total_amount
        and new.paid_amount is not distinct from old.paid_amount
        and new.pending_amount is not distinct from old.pending_amount
      then
        return new;
      end if;
    end if;

    for v_receivable_id in
      select receivable.id
      from elara_scoped.receivables receivable
      where receivable.service_financial_id = new.id
    loop
      perform public.validate_single_receivable_coherence(v_receivable_id);
    end loop;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_service_assignment_integrity()'::regprocedure))<>'d61c9be486dc285394b6325dc085c3ed' then raise exception '0058 function dependency drift: %','validate_service_assignment_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_service_assignment_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_service_status text;
  v_service_start timestamptz;
  v_driver_type text;
  v_driver_vehicle_assignment_id uuid;
begin
  if new.assignment_status not in ('pending_acceptance', 'accepted', 'reassignment_required') then
    return new;
  end if;

  select service.operational_status, service.scheduled_start_at
  into v_service_status, v_service_start
  from elara_scoped.services service
  where service.id = new.service_id;

  if v_service_status is null then
    raise exception 'Service assignment references a missing service.'
      using errcode = '23514';
  end if;

  if v_service_status in ('completed', 'cancelled', 'no_show', 'not_performed') then
    raise exception 'Final services cannot receive active assignments.'
      using errcode = '23514';
  end if;

  if v_service_status = 'in_progress' then
    raise exception 'Normal reassignment is not allowed while the service is in progress.'
      using errcode = '23514';
  end if;

  select driver.driver_type
  into v_driver_type
  from elara_scoped.drivers driver
  where driver.id = new.driver_id
    and driver.administrative_status = 'active';

  if v_driver_type is null then
    raise exception 'Active service assignments require an active driver.'
      using errcode = '23514';
  end if;

  if not public.vehicle_is_assignable(new.vehicle_id) then
    raise exception 'Active service assignments require an assignable vehicle.'
      using errcode = '23514';
  end if;

  select assignment.id
  into v_driver_vehicle_assignment_id
  from elara_scoped.driver_vehicle_assignments assignment
  where assignment.driver_id = new.driver_id
    and assignment.vehicle_id = new.vehicle_id
    and assignment.status = 'active'
  limit 1;

  if v_driver_vehicle_assignment_id is null then
    raise exception 'Active service assignments require an active driver-vehicle assignment.'
      using errcode = '23514';
  end if;

  if new.driver_vehicle_assignment_id is not null
    and new.driver_vehicle_assignment_id <> v_driver_vehicle_assignment_id
  then
    raise exception 'Service assignment driver_vehicle_assignment_id does not match the active driver-vehicle assignment.'
      using errcode = '23514';
  end if;

  if v_driver_type = 'external_collaborator'
    and public.has_available_internal_driver(v_service_start, new.driver_id)
    and (
      new.internal_priority_exception = false
      or length(trim(coalesce(new.priority_exception_reason, ''))) = 0
    )
  then
    raise exception 'External collaborator assignment requires an internal driver priority exception reason when an internal driver is available.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_service_cancellation_integrity()'::regprocedure))<>'ff98ed90cb6abe67ba0bbaf7ebd5bb59' then raise exception '0058 function dependency drift: %','validate_service_cancellation_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_service_cancellation_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_service_status text;
begin
  select service.operational_status
  into v_service_status
  from elara_scoped.services service
  where service.id = new.service_id;

  if v_service_status is null then
    raise exception 'Service cancellation references a missing service.'
      using errcode = '23514';
  end if;

  if v_service_status <> 'cancelled' then
    raise exception 'Service cancellations require services.operational_status = cancelled.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_service_closure_integrity()'::regprocedure))<>'fd03d5b529af15008535a0e20a2a5bdc' then raise exception '0058 function dependency drift: %','validate_service_closure_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_service_closure_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_service_status text;
begin
  select service.operational_status
  into v_service_status
  from elara_scoped.services service
  where service.id = new.service_id;

  if v_service_status is null then
    raise exception 'Service closure references a missing service.'
      using errcode = '23514';
  end if;

  if v_service_status <> new.closure_type then
    raise exception 'Service closure type must match the service final operational status.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_service_driver_progress_integrity()'::regprocedure))<>'2bed4675acebf5392d095b4b2c38955d' then raise exception '0058 function dependency drift: %','validate_service_driver_progress_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_service_driver_progress_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_assignment public.service_assignments%rowtype;
  v_service_status text;
begin
  select *
  into v_assignment
  from elara_scoped.service_assignments assignment
  where assignment.id = new.assignment_id;

  if v_assignment.id is null then
    raise exception 'Driver progress references a missing assignment.'
      using errcode = '23514';
  end if;

  if v_assignment.service_id <> new.service_id or v_assignment.driver_id <> new.driver_id then
    raise exception 'Driver progress must match the service and driver of its assignment.'
      using errcode = '23514';
  end if;

  if v_assignment.assignment_status <> 'accepted' then
    raise exception 'Driver progress requires an accepted assignment.'
      using errcode = '23514';
  end if;

  select service.operational_status
  into v_service_status
  from elara_scoped.services service
  where service.id = new.service_id;

  if new.stage <> 'not_started' and v_service_status <> 'in_progress' then
    raise exception 'Only in-progress services can advance driver stages.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and old.stage <> new.stage then
    if array_position(array['not_started', 'on_way', 'waiting_passenger', 'passenger_on_board', 'finishing', 'finished'], new.stage)
      < array_position(array['not_started', 'on_way', 'waiting_passenger', 'passenger_on_board', 'finishing', 'finished'], old.stage)
    then
      raise exception 'Driver progress stages cannot move backwards.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_service_integrity()'::regprocedure))<>'ae7996256348d6de23557a731d65ea9a' then raise exception '0058 function dependency drift: %','validate_service_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_service_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_has_origin boolean;
  v_has_destination boolean;
  v_has_accepted_assignment boolean;
  v_has_valid_start_assignment boolean;
begin
  if not exists (
    select 1
    from elara_scoped.customers customer
    where customer.id = new.customer_id
      and customer.status in ('new', 'active')
  ) then
    raise exception 'Services require an active or new customer.'
      using errcode = '23514';
  end if;

  if new.operational_status in ('confirmed', 'in_progress', 'completed', 'no_show', 'not_performed') then
    select exists (
      select 1 from elara_scoped.service_locations location
      where location.service_id = new.id and location.location_type = 'origin'
    )
    into v_has_origin;

    select exists (
      select 1 from elara_scoped.service_locations location
      where location.service_id = new.id and location.location_type = 'destination'
    )
    into v_has_destination;

    if not (v_has_origin and v_has_destination) then
      raise exception 'Services require origin and destination before confirmation.'
        using errcode = '23514';
    end if;
  end if;

  if new.operational_status in ('confirmed', 'in_progress') then
    select exists (
      select 1
      from elara_scoped.service_assignments assignment
      where assignment.service_id = new.id
        and assignment.assignment_status = 'accepted'
    )
    into v_has_accepted_assignment;

    if not v_has_accepted_assignment then
      raise exception 'Services require an accepted assignment before confirmation.'
        using errcode = '23514';
    end if;
  end if;

  if new.operational_status = 'in_progress' then
    select exists (
      select 1
      from elara_scoped.service_assignments assignment
      join elara_scoped.driver_vehicle_assignments driver_vehicle_assignment
        on driver_vehicle_assignment.driver_id = assignment.driver_id
        and driver_vehicle_assignment.vehicle_id = assignment.vehicle_id
        and driver_vehicle_assignment.status = 'active'
      where assignment.service_id = new.id
        and assignment.assignment_status = 'accepted'
        and public.vehicle_is_assignable(assignment.vehicle_id)
    )
    into v_has_valid_start_assignment;

    if not v_has_valid_start_assignment then
      raise exception 'Services require an accepted assignment with a valid driver-vehicle relation before starting.'
        using errcode = '23514';
    end if;
  end if;

  if new.operational_status in ('completed', 'no_show', 'not_performed') and not exists (
    select 1
    from elara_scoped.service_closures closure_record
    where closure_record.service_id = new.id
      and closure_record.closure_type = new.operational_status
  ) then
    raise exception 'Final closure status requires a matching service closure.'
      using errcode = '23514';
  end if;

  if new.operational_status = 'cancelled' and not exists (
    select 1
    from elara_scoped.service_cancellations cancellation
    where cancellation.service_id = new.id
  ) then
    raise exception 'Cancelled services require a service cancellation record.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_service_payment_allocation_integrity()'::regprocedure))<>'8692a10109c09d6fccbaca644ed32c23' then raise exception '0058 function dependency drift: %','validate_service_payment_allocation_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_service_payment_allocation_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_payment public.service_payments%rowtype;
  v_allocated_amount numeric(14, 2);
begin
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'Service payment allocations are append-only.'
      using errcode = '23514';
  end if;

  select *
  into v_payment
  from elara_scoped.service_payments payment
  where payment.id = new.payment_id;

  if not found then
    raise exception 'Payment allocation references a missing payment.'
      using errcode = '23503';
  end if;

  if v_payment.service_financial_id <> new.service_financial_id then
    raise exception 'Payment allocation must target the payment service financial row.'
      using errcode = '23514';
  end if;

  select coalesce(round(sum(allocation.allocated_amount), 2), 0)
  into v_allocated_amount
  from elara_scoped.service_payment_allocations allocation
  where allocation.payment_id = new.payment_id;

  if v_allocated_amount > v_payment.amount then
    raise exception 'Payment allocations cannot exceed the payment amount.'
      using errcode = '23514';
  end if;

  if v_payment.payment_status = 'completed' and v_allocated_amount <> v_payment.amount then
    raise exception 'Completed service payments must be fully allocated.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_service_payment_integrity()'::regprocedure))<>'28affb9cf9958c7a8f811e938c2520b1' then raise exception '0058 function dependency drift: %','validate_service_payment_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_service_payment_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_financial public.service_financials%rowtype;
  v_service_status text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Service payments cannot be deleted; use cancellation or reversal instead.'
      using errcode = '23514';
  end if;

  select *
  into v_financial
  from elara_scoped.service_financials financial
  where financial.id = new.service_financial_id
  for update;

  if not found then
    raise exception 'Service payment references a missing service financial row.'
      using errcode = '23503';
  end if;

  if v_financial.service_id <> new.service_id then
    raise exception 'Service payment service_id must match the service financial row.'
      using errcode = '23514';
  end if;

  select service.operational_status
  into v_service_status
  from elara_scoped.services service
  where service.id = new.service_id;

  if v_service_status is null then
    raise exception 'Service payment references a missing service.'
      using errcode = '23503';
  end if;

  if new.currency_code <> v_financial.currency_code then
    raise exception 'Service payment currency must match the service financial currency.'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' then
    if old.payment_status = 'completed' and (new.service_id,new.service_financial_id,new.amount,new.currency_code,new.payment_method,new.paid_at,new.idempotency_key) is distinct from (old.service_id,old.service_financial_id,old.amount,old.currency_code,old.payment_method,old.paid_at,old.idempotency_key) then
      raise exception 'Completed payment economics are immutable.' using errcode='23514';
    end if;
    if old.payment_status = 'completed' and new.payment_status in ('pending', 'failed') then
      raise exception 'Completed payments cannot return to pending or failed.'
        using errcode = '23514';
    end if;

    if old.payment_status in ('cancelled', 'reversed') and new.payment_status <> old.payment_status then
      raise exception 'Cancelled or reversed payments cannot be reactivated.'
        using errcode = '23514';
    end if;
  end if;

  if new.payment_status = 'completed' then
    if v_service_status in ('cancelled', 'no_show', 'not_performed') then
      raise exception 'Cannot register a payment for a cancelled, no-show or not-performed service.'
        using errcode = '23514';
    end if;

    if v_financial.pricing_status <> 'finalized' then
      raise exception 'Service pricing must be finalized before registering payment.'
        using errcode = '23514';
    end if;

    if v_financial.pending_amount <= 0 then
      raise exception 'Service has no pending amount to pay.'
        using errcode = '23514';
    end if;

    if new.amount > v_financial.pending_amount then
      raise exception 'Payment cannot exceed the current pending amount.'
        using errcode = '23514';
    end if;

  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_settlement_item()'::regprocedure))<>'5ddc695545589712101351d6af3a3bcf' then raise exception '0058 function dependency drift: %','validate_settlement_item()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_settlement_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_settlement public.settlements%rowtype;
  v_service public.services%rowtype;
  v_assignment public.service_assignments%rowtype;
  v_financial public.service_financials%rowtype;
  v_expense public.expenses%rowtype;
  v_item_date date;
  v_item_effect numeric(14, 2);
  v_item_net_effect numeric(14, 2);
  v_percentage jsonb;
begin
  if tg_op = 'DELETE' then
    select * into v_settlement from elara_scoped.settlements settlement where settlement.id = old.settlement_id;
    if v_settlement.calculation_version=2 then raise exception 'Version 2 service entitlements cannot be deleted.' using errcode='23514';end if;
    if v_settlement.status <> 'draft' then
      raise exception 'Settlement items cannot be deleted after the settlement leaves draft.'
        using errcode = '23514';
    end if;
    return old;
  end if;

  select * into v_settlement from elara_scoped.settlements settlement where settlement.id = new.settlement_id;
  if not found then
    raise exception 'Settlement item references a missing settlement.'
      using errcode = '23503';
  end if;

  if tg_op = 'UPDATE' then
    select * into v_settlement from elara_scoped.settlements settlement where settlement.id = old.settlement_id;
    if v_settlement.calculation_version=2 then raise exception 'Version 2 service entitlements are immutable.' using errcode='23514';end if;
    if v_settlement.status <> 'draft' then
      raise exception 'Settlement items cannot be updated after the settlement leaves draft.'
        using errcode = '23514';
    end if;
    select * into v_settlement from elara_scoped.settlements settlement where settlement.id = new.settlement_id;
  end if;

  if v_settlement.status <> 'draft' then
    raise exception 'Settlement items can only be inserted or edited while the settlement is draft.'
      using errcode = '23514';
  end if;

  if v_settlement.calculation_version=2 and new.item_type<>'service_income' then raise exception 'Version 2 accepts service earnings only.' using errcode='23514';end if;
  new.description := trim(new.description);
  new.gross_amount := round(coalesce(new.gross_amount, 0), 2);
  new.deduction_amount := round(coalesce(new.deduction_amount, 0), 2);
  new.adjustment_amount := round(coalesce(new.adjustment_amount, 0), 2);
  new.driver_percentage_snapshot := coalesce(new.driver_percentage_snapshot, v_settlement.driver_percentage);
  new.elara_percentage_snapshot := coalesce(new.elara_percentage_snapshot, v_settlement.elara_percentage);
  new.snapshot_data := coalesce(new.snapshot_data, '{}'::jsonb);

  if v_settlement.calculation_version=1 and (new.driver_percentage_snapshot <> v_settlement.driver_percentage
    or new.elara_percentage_snapshot <> v_settlement.elara_percentage)
  then
    raise exception 'Settlement item percentage snapshots must match the settlement percentage snapshots.'
      using errcode = '23514';
  end if;

  if new.item_type = 'service_income' then
    select * into v_service from elara_scoped.services service where service.id = new.service_id;
    if not found then
      raise exception 'Settlement service item references a missing service.'
        using errcode = '23503';
    end if;

    if (v_settlement.calculation_version=2 and v_service.operational_status<>'completed') or v_service.operational_status not in ('completed', 'no_show', 'not_performed') then
      raise exception 'Only completed, no-show or not-performed services can be included in settlements.'
        using errcode = '23514';
    end if;

    select * into v_assignment
    from elara_scoped.service_assignments assignment
    where assignment.id = new.service_assignment_id;

    if not found then
      raise exception 'Settlement service item references a missing service assignment.'
        using errcode = '23503';
    end if;

    if v_assignment.service_id <> new.service_id or v_assignment.driver_id <> v_settlement.driver_id then
      raise exception 'Settlement service item assignment must belong to the settlement driver and service.'
        using errcode = '23514';
    end if;

    select * into v_financial from elara_scoped.service_financials financial where financial.id = new.service_financial_id;
    if not found then
      raise exception 'Settlement service item references a missing service financial row.'
        using errcode = '23503';
    end if;

    if v_financial.service_id <> new.service_id then
      raise exception 'Settlement service financial row must belong to the referenced service.'
        using errcode = '23514';
    end if;

    if v_financial.pricing_status <> 'finalized' then
      raise exception 'Settlement services require finalized service financials.'
        using errcode = '23514';
    end if;

    if v_financial.currency_code <> v_settlement.currency_code then
      raise exception 'Settlement service item currency must match the settlement currency.'
        using errcode = '23514';
    end if;

    select coalesce(closure.closed_at::date, v_service.scheduled_start_at::date)
    into v_item_date
    from elara_scoped.services service
    left join elara_scoped.service_closures closure on closure.service_id = service.id
    where service.id = new.service_id;

    if v_settlement.calculation_version=2 then
     select (c.closed_at at time zone 'Europe/Madrid')::date into v_item_date from elara_scoped.service_closures c
      where c.service_id=new.service_id and c.assignment_id=new.service_assignment_id;
     if v_item_date is null or v_assignment.accepted_at is null or v_assignment.assignment_status not in ('accepted','ended')
      or (select count(*) from elara_scoped.service_assignments a where a.service_id=new.service_id and a.assignment_status in ('accepted','ended') and a.accepted_at is not null)<>1 then
      raise exception 'Unique economic assignment and explicit actual closure required.' using errcode='23514';end if;
     if new.gross_amount<>v_financial.total_amount or v_financial.total_amount<=0 then raise exception 'Service price snapshot must equal finalized total.' using errcode='23514';end if;
     v_percentage:=elara_private.service_percentage(v_settlement.driver_id,v_item_date,v_settlement.currency_code);
     if v_percentage ? 'blocker' or new.driver_percentage_snapshot<>(v_percentage->>'driver_percentage')::numeric
       or new.elara_percentage_snapshot<>(v_percentage->>'elara_percentage')::numeric
       or new.settlement_override_id is distinct from (v_percentage->>'override_id')::uuid
       or new.percentage_source is distinct from v_percentage->>'source' then
      raise exception 'Invalid dated percentage source or snapshot.' using errcode='23514';end if;
     new.occurred_on:=v_item_date;
    end if;
    new.occurred_on := coalesce(new.occurred_on, v_item_date);

    if new.occurred_on < v_settlement.period_start or new.occurred_on > v_settlement.period_end then
      raise exception 'Settlement service item date must be inside the settlement period.'
        using errcode = '23514';
    end if;

    if exists (
      select 1
      from elara_scoped.settlement_items other_item
      join elara_scoped.settlements other_settlement on other_settlement.id = other_item.settlement_id
      where other_item.id <> new.id
        and other_item.item_type = 'service_income'
        and other_item.service_id = new.service_id
        and other_item.service_assignment_id = new.service_assignment_id
        and other_settlement.driver_id = v_settlement.driver_id
        and other_settlement.status in ('draft', 'generated', 'submitted', 'approved')
    ) then
      raise exception 'Service assignment is already included in an active settlement for this driver.'
        using errcode = '23514';
    end if;

    if new.gross_amount <= 0 then
      new.gross_amount := v_financial.total_amount;
    end if;
    new.deduction_amount := 0;
    new.adjustment_amount := 0;
    new.eligible_amount := new.gross_amount;
  elsif new.item_type = 'expense_deduction' then
    select * into v_expense from elara_scoped.expenses expense where expense.id = new.expense_id;
    if not found then
      raise exception 'Settlement expense item references a missing expense.'
        using errcode = '23503';
    end if;

    if v_expense.status <> 'approved' then
      raise exception 'Only approved expenses can be deducted in settlements.'
        using errcode = '23514';
    end if;

    if v_expense.currency_code <> v_settlement.currency_code then
      raise exception 'Settlement expense item currency must match the settlement currency.'
        using errcode = '23514';
    end if;

    if v_expense.driver_id is not null and v_expense.driver_id <> v_settlement.driver_id then
      raise exception 'Driver-specific expenses can only be included in that driver settlement.'
        using errcode = '23514';
    end if;

    new.occurred_on := coalesce(new.occurred_on, v_expense.expense_date);
    if new.occurred_on < v_settlement.period_start or new.occurred_on > v_settlement.period_end then
      raise exception 'Settlement expense item date must be inside the settlement period.'
        using errcode = '23514';
    end if;

    if exists (
      select 1
      from elara_scoped.settlement_items other_item
      join elara_scoped.settlements other_settlement on other_settlement.id = other_item.settlement_id
      where other_item.id <> new.id
        and other_item.item_type = 'expense_deduction'
        and other_item.expense_id = new.expense_id
        and other_settlement.status in ('draft', 'generated', 'submitted', 'approved')
    ) then
      raise exception 'Expense is already included in an active settlement.'
        using errcode = '23514';
    end if;

    if new.deduction_amount <= 0 then
      new.deduction_amount := v_expense.total_amount;
    end if;
    new.gross_amount := 0;
    new.adjustment_amount := 0;
    new.eligible_amount := new.deduction_amount;
  elsif new.item_type in ('positive_adjustment', 'negative_adjustment') then
    new.gross_amount := 0;
    new.deduction_amount := 0;
    new.eligible_amount := abs(new.adjustment_amount);
  elsif new.item_type = 'other' then
    v_item_net_effect := round(new.gross_amount - new.deduction_amount + new.adjustment_amount, 2);
    if v_item_net_effect = 0 then
      raise exception 'Other settlement items must have a non-zero net financial impact.'
        using errcode = '23514';
    end if;
    new.eligible_amount := abs(v_item_net_effect);
  end if;

  v_item_effect := case
    when new.item_type = 'service_income' then new.gross_amount
    when new.item_type = 'expense_deduction' then new.deduction_amount
    when new.item_type = 'other' then abs(round(new.gross_amount - new.deduction_amount + new.adjustment_amount, 2))
    else abs(new.adjustment_amount)
  end;

  if v_settlement.calculation_version=2 or v_settlement.calculation_method_snapshot = 'driver_share' then
    new.driver_amount_snapshot := round(v_item_effect * new.driver_percentage_snapshot / 100, 2);
    new.elara_amount_snapshot := round(v_item_effect - new.driver_amount_snapshot, 2);
  else
    new.elara_amount_snapshot := round(v_item_effect * new.elara_percentage_snapshot / 100, 2);
    new.driver_amount_snapshot := round(v_item_effect - new.elara_amount_snapshot, 2);
  end if;

  if new.snapshot_data = '{}'::jsonb then
    new.snapshot_data := jsonb_build_object(
      'item_type', new.item_type,
      'source_reference', new.source_reference,
      'description', new.description,
      'occurred_on', new.occurred_on,
      'gross_amount', new.gross_amount,
      'deduction_amount', new.deduction_amount,
      'adjustment_amount', new.adjustment_amount,
      'driver_percentage', new.driver_percentage_snapshot,
      'elara_percentage', new.elara_percentage_snapshot
    );
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_settlement_rule_integrity()'::regprocedure))<>'59b7e576959bf2f06fae94243e725538' then raise exception '0058 function dependency drift: %','validate_settlement_rule_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_settlement_rule_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from elara_scoped.settlements settlement where settlement.settlement_rule_id = old.id) then
      raise exception 'Settlement rules used by settlements cannot be deleted.'
        using errcode = '23514';
    end if;
    return old;
  end if;

  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));
  new.name := trim(new.name);
  new.driver_percentage := round(new.driver_percentage, 4);
  new.elara_percentage := round(new.elara_percentage, 4);

  if tg_op = 'UPDATE'
    and exists (select 1 from elara_scoped.settlements settlement where settlement.settlement_rule_id = old.id)
    and (
      new.driver_percentage is distinct from old.driver_percentage
      or new.elara_percentage is distinct from old.elara_percentage
      or new.calculation_method is distinct from old.calculation_method
      or new.driver_type is distinct from old.driver_type
      or new.frequency is distinct from old.frequency
      or new.currency_code is distinct from old.currency_code
    )
  then
    raise exception 'Settlement rules already used by settlements cannot change percentages or calculation identity.'
      using errcode = '23514';
  end if;

  if new.is_active and exists (
    select 1
    from public.settlement_rules other
    where other.id <> new.id
      and other.is_active = true
      and other.driver_type = new.driver_type
      and other.frequency = new.frequency
      and other.effective_from <= coalesce(new.effective_until, date '9999-12-31')
      and new.effective_from <= coalesce(other.effective_until, date '9999-12-31')
  ) then
    raise exception 'Only one active settlement rule may apply per driver type, frequency and date range.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_single_receivable_coherence(uuid)'::regprocedure))<>'8a5e2aea81ff1f5d141ec9f794fa2c7b' then raise exception '0058 function dependency drift: %','validate_single_receivable_coherence(uuid)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_single_receivable_coherence(p_receivable_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_receivable public.receivables%rowtype;
  v_service public.services%rowtype;
  v_financial public.service_financials%rowtype;
begin
  select *
  into v_receivable
  from elara_scoped.receivables receivable
  where receivable.id = p_receivable_id;

  if not found then
    raise exception 'Receivable "%" does not exist.', p_receivable_id
      using errcode = '23503';
  end if;

  select *
  into v_service
  from elara_scoped.services service
  where service.id = v_receivable.service_id;

  if not found then
    raise exception 'Receivable references a missing service.'
      using errcode = '23503';
  end if;

  select *
  into v_financial
  from elara_scoped.service_financials financial
  where financial.id = v_receivable.service_financial_id;

  if not found then
    raise exception 'Receivable references a missing service financial row.'
      using errcode = '23503';
  end if;

  if v_financial.service_id <> v_receivable.service_id then
    raise exception 'Receivable service and financial row do not match.'
      using errcode = '23514';
  end if;

  if v_service.customer_id <> v_receivable.customer_id then
    raise exception 'Receivable customer does not match the service customer.'
      using errcode = '23514';
  end if;

  if v_financial.currency_code <> v_receivable.currency_code then
    raise exception 'Receivable currency does not match service financial currency.'
      using errcode = '23514';
  end if;

  if v_receivable.status in ('open', 'overdue', 'partial') then
    if v_financial.pricing_status <> 'finalized' then
      raise exception 'Active receivable requires finalized service pricing.'
        using errcode = '23514';
    end if;

    if v_financial.financial_status not in ('pending', 'partial') then
      raise exception 'Active receivable requires pending or partial service financial status.'
        using errcode = '23514';
    end if;

    if v_financial.pending_amount <= 0 or v_receivable.pending_amount <= 0 then
      raise exception 'Active receivable requires positive pending amounts.'
        using errcode = '23514';
    end if;

    if v_financial.pending_amount <> v_receivable.pending_amount then
      raise exception 'Active receivable pending_amount must match service financial pending_amount.'
        using errcode = '23514';
    end if;
  elsif v_receivable.status = 'paid' then
    if v_receivable.pending_amount <> 0 or v_receivable.closed_at is null or v_receivable.closed_by is null then
      raise exception 'Paid receivable requires zero pending amount, closed_at and closed_by.'
        using errcode = '23514';
    end if;

    if v_financial.financial_status <> 'paid' or v_financial.pending_amount <> 0 then
      raise exception 'Paid receivable requires paid service financial status and zero service pending amount.'
        using errcode = '23514';
    end if;
  elsif v_receivable.status = 'cancelled' then
    if v_receivable.cancelled_at is null or v_receivable.cancelled_by is null then
      raise exception 'Cancelled receivable requires cancelled_at and cancelled_by.'
        using errcode = '23514';
    end if;
  elsif v_receivable.status = 'written_off' then
    if v_receivable.written_off_at is null or v_receivable.written_off_by is null then
      raise exception 'Written-off receivable requires written_off_at and written_off_by.'
        using errcode = '23514';
    end if;
  end if;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_user_driver_link_integrity()'::regprocedure))<>'eec13e511e6875708ca0390ec406098c' then raise exception '0058 function dependency drift: %','validate_user_driver_link_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_user_driver_link_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user_id uuid;
  v_driver_id uuid;
begin
  if tg_table_name = 'user_driver_links' then
    if new.status <> 'active' then
      return new;
    end if;

    if not exists (
      select 1
      from public.app_users app_user
      join elara_scoped.drivers driver
        on driver.id = new.driver_id
      where app_user.id = new.user_id
        and app_user.status = 'active'
        and driver.administrative_status = 'active'
        and public.user_has_active_role(app_user.id, 'conductor')
    ) then
      raise exception 'Active user-driver links require an active app user, active conductor role and active driver.'
        using errcode = '23514';
    end if;

    return new;
  elsif tg_table_name = 'app_users' then
    v_user_id := new.id;
  elsif tg_table_name = 'drivers' then
    v_driver_id := new.id;
  elsif tg_table_name = 'user_roles' then
    if tg_op = 'DELETE' then
      v_user_id := old.user_id;
    else
      v_user_id := new.user_id;
    end if;
  end if;

  if exists (
    select 1
    from public.user_driver_links link
    join public.app_users app_user
      on app_user.id = link.user_id
    join elara_scoped.drivers driver
      on driver.id = link.driver_id
    where link.status = 'active'
      and (v_user_id is null or link.user_id = v_user_id)
      and (v_driver_id is null or link.driver_id = v_driver_id)
      and (
        app_user.status <> 'active'
        or driver.administrative_status <> 'active'
        or not public.user_has_active_role(app_user.id, 'conductor')
      )
  ) then
    raise exception 'Existing active user-driver links require an active app user, active conductor role and active driver.'
      using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_vehicle_integrity()'::regprocedure))<>'0fe7fc977a6122c398e793666e275914' then raise exception '0058 function dependency drift: %','validate_vehicle_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_vehicle_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.ownership_type = 'external' and not exists (
    select 1
    from elara_scoped.vehicle_external_owners owner_record
    where owner_record.id = new.external_owner_id
      and owner_record.status = 'active'
  ) then
    raise exception 'External vehicles require an active external owner.'
      using errcode = '23514';
  end if;

  if new.year is not null and new.year > extract(year from now())::integer + 1 then
    raise exception 'Vehicle year % is outside the allowed range.', new.year
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_vehicle_odometer_reading()'::regprocedure))<>'337647b6c492377b22ec3a9e23c5f65f' then raise exception '0058 function dependency drift: %','validate_vehicle_odometer_reading()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_vehicle_odometer_reading()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_latest_km bigint;
begin
  select max(reading_km)
  into v_latest_km
  from elara_scoped.vehicle_odometer_readings reading
  where reading.vehicle_id = new.vehicle_id
    and reading.id <> new.id;

  if v_latest_km is not null and new.reading_km < v_latest_km then
    if not new.is_correction then
      raise exception 'Normal odometer readings cannot decrease from % km to % km.', v_latest_km, new.reading_km
        using errcode = '23514';
    end if;

    if length(trim(coalesce(new.correction_reason, ''))) = 0 then
      raise exception 'Decreasing odometer corrections require a reason.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_vehicle_owner_integrity()'::regprocedure))<>'11de5a0eff0d6fef5b12edf41c41840d' then raise exception '0058 function dependency drift: %','validate_vehicle_owner_integrity()'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.validate_vehicle_owner_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status = 'active' and new.person_id is not null and not exists (
    select 1
    from elara_scoped.persons person
    where person.id = new.person_id
      and person.status = 'active'
  ) then
    raise exception 'Active external vehicle owners require an active person.'
      using errcode = '23514';
  end if;

  if new.status = 'active' and new.company_id is not null and not exists (
    select 1
    from elara_scoped.companies company
    where company.id = new.company_id
      and company.status = 'active'
  ) then
    raise exception 'Active external vehicle owners require an active company.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='vehicle_is_assignable(uuid)'::regprocedure))<>'778b9372fe66569ef2a206856c92e716' then raise exception '0058 function dependency drift: %','vehicle_is_assignable(uuid)'; end if; end $pin$;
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
      )
  ) then
    return false;
  end if;

  return true;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='verify_cash_remittance(uuid,numeric)'::regprocedure))<>'1fd17ec8d84d21226bb390677958f385' then raise exception '0058 function dependency drift: %','verify_cash_remittance(uuid,numeric)'; end if; end $pin$;
CREATE OR REPLACE FUNCTION public.verify_cash_remittance(p_remittance_id uuid, p_verified_amount numeric)
 RETURNS TABLE(remittance_id uuid, human_code text, status text, declared_amount numeric, verified_amount numeric, difference_amount numeric, currency_code text, verified_at timestamp with time zone, verified_by_user_id uuid, driver_id uuid, driver_human_code text, driver_outflow_movement_id uuid, central_inflow_movement_id uuid, discrepancy_id uuid, discrepancy_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare v_actor uuid; v_r public.cash_remittances%rowtype; v_a record; v_source record; v_remaining numeric; v_total numeric; v_discrepancy uuid; begin
 v_actor:=public.require_admin_user();
 select * into v_r from elara_scoped.cash_remittances where id=p_remittance_id for no key update;
 if not found then raise exception 'Cash remittance was not found.' using errcode='23503'; end if;
 if v_r.source_model_version=1 then
  return query select * from elara_private.verify_cash_remittance_transfer(p_remittance_id,p_verified_amount); return;
 end if;
 if v_r.status<>'received' then raise exception 'Remittance must be received before verification.' using errcode='23514'; end if;
 if p_verified_amount is null or p_verified_amount<=0 or p_verified_amount<>round(p_verified_amount,2) then
  raise exception 'Verified amount must be positive with at most two decimals.' using errcode='23514'; end if;
 perform 1 from elara_scoped.cash_accounts where id=v_r.source_cash_account_id for no key update;
 select coalesce(sum(amount),0) into v_total from elara_scoped.driver_cash_source_allocations where remittance_id=v_r.id and status='reserved';
 if v_total<>v_r.declared_amount then raise exception 'Declared amount must be backed by reservations.' using errcode='23514'; end if;
 select v_total+coalesce(sum(available_amount),0) into v_total from elara_private.driver_cash_available where cash_account_id=v_r.source_cash_account_id;
 if p_verified_amount>v_total then
  -- No under_review remittance state exists: keep received; discrepancy is under_review.
  select d.id into v_discrepancy from elara_scoped.cash_discrepancies d where d.remittance_id=v_r.id and d.discrepancy_type='remittance' and d.status in ('open','under_review') for no key update;
  if v_discrepancy is null then
   insert into public.cash_discrepancies(discrepancy_type,cash_account_id,remittance_id,status,expected_amount,actual_amount,difference_amount,currency_code,reason_code,created_by,updated_by)
    values('remittance',v_r.source_cash_account_id,v_r.id,'open',v_r.declared_amount,p_verified_amount,round(p_verified_amount-v_r.declared_amount,2),v_r.currency_code,'insufficient_identified_cash_sources',v_actor,v_actor) returning id into v_discrepancy;
  end if;
  update public.cash_discrepancies set status='under_review',expected_amount=v_r.declared_amount,actual_amount=p_verified_amount,difference_amount=round(p_verified_amount-v_r.declared_amount,2),updated_by=v_actor where id=v_discrepancy;
  perform public.secure_audit('update','cash_remittances',v_r.id,v_r.human_code,to_jsonb(v_r),to_jsonb(v_r),
   'Verification deferred: insufficient identified cash sources.',jsonb_build_object('operation','admin_cash_remittance_verification_deferred','verified_amount_attempted',p_verified_amount,'discrepancy_id',v_discrepancy),v_actor,v_r.driver_id);
  return query select v_r.id,v_r.human_code,v_r.status,v_r.declared_amount,v_r.verified_amount,round(p_verified_amount-v_r.declared_amount,2),v_r.currency_code,v_r.verified_at,v_r.verified_by_user_id,v_r.driver_id,
    (select d.human_code from elara_scoped.drivers d where d.id=v_r.driver_id),null::uuid,null::uuid,v_discrepancy,'under_review'::text;
  return;
 end if;
 v_remaining:=p_verified_amount;
 for v_a in select a.* from elara_scoped.driver_cash_source_allocations a join elara_scoped.cash_movements m on m.id=a.cash_movement_id
   where a.remittance_id=v_r.id and a.status='reserved' order by m.occurred_at,m.id,a.id loop
  update public.driver_cash_source_allocations set status='released',updated_by=v_actor where id=v_a.id;
  if v_remaining>0 then
   insert into public.driver_cash_source_allocations(cash_movement_id,driver_id,cash_account_id,currency_code,allocation_type,remittance_id,amount,status,created_by,updated_by)
    values(v_a.cash_movement_id,v_r.driver_id,v_r.source_cash_account_id,v_r.currency_code,'remittance',v_r.id,least(v_a.amount,v_remaining),'applied',v_actor,v_actor);
   v_remaining:=greatest(v_remaining-v_a.amount,0);
  end if;
 end loop;
 for v_source in select * from elara_private.driver_cash_available where cash_account_id=v_r.source_cash_account_id and available_amount>0 order by occurred_at,cash_movement_id loop
  exit when v_remaining=0;
  insert into public.driver_cash_source_allocations(cash_movement_id,driver_id,cash_account_id,currency_code,allocation_type,remittance_id,amount,status,created_by,updated_by)
    values(v_source.cash_movement_id,v_r.driver_id,v_r.source_cash_account_id,v_r.currency_code,'remittance',v_r.id,least(v_source.available_amount,v_remaining),'applied',v_actor,v_actor);
  v_remaining:=greatest(v_remaining-v_source.available_amount,0);
 end loop;
 if v_remaining<>0 then raise exception 'Cash availability changed during verification.' using errcode='40001'; end if;
 return query select * from elara_private.verify_cash_remittance_transfer(p_remittance_id,p_verified_amount);
end;
$function$
;

do $pin$ begin if md5(pg_get_viewdef('elara_private.driver_cash_available'::regclass))<>'233bd4fa5d4bcf7348309e53b736a464' then raise exception '0058 view dependency drift: %','elara_private.driver_cash_available'; end if; end $pin$;
create or replace view elara_private.driver_cash_available as  SELECT m.id AS cash_movement_id,
    m.cash_account_id,
    c.driver_id,
    m.currency_code,
    m.service_payment_id,
    m.service_id,
    m.occurred_at,
    m.amount AS original_amount,
    COALESCE(a.reserved_amount, (0)::numeric) AS reserved_amount,
    COALESCE(a.applied_amount, (0)::numeric) AS applied_amount,
    ((m.amount - COALESCE(a.reserved_amount, (0)::numeric)) - COALESCE(a.applied_amount, (0)::numeric)) AS available_amount
   FROM (((cash_movements m
     JOIN elara_scoped.cash_accounts c ON (((c.id = m.cash_account_id) AND (c.account_type = 'driver'::text) AND ((m.actor_driver_id IS NULL) OR (c.driver_id = m.actor_driver_id)))))
     JOIN elara_scoped.service_payments p ON (((p.id = m.service_payment_id) AND (p.payment_method = 'cash'::text) AND (p.payment_status = 'completed'::text))))
     LEFT JOIN LATERAL ( SELECT sum(x.amount) FILTER (WHERE (x.status = 'reserved'::text)) AS reserved_amount,
            sum(x.amount) FILTER (WHERE (x.status = 'applied'::text)) AS applied_amount
           FROM elara_scoped.driver_cash_source_allocations x
          WHERE (x.cash_movement_id = m.id)) a ON (true))
  WHERE ((m.movement_type = 'inflow'::text) AND (m.movement_category = 'service_payment'::text) AND (NOT (EXISTS ( SELECT 1
           FROM elara_scoped.cash_movements r
          WHERE ((r.original_movement_id = m.id) AND (r.movement_category = 'reversal'::text))))) AND (NOT (EXISTS ( SELECT 1
           FROM (cash_remittance_items i
             JOIN elara_scoped.cash_remittances r ON ((r.id = i.remittance_id)))
          WHERE ((r.source_model_version = 1) AND (r.status <> 'cancelled'::text) AND ((i.cash_movement_id = m.id) OR (i.service_payment_id = m.service_payment_id)))))));

do $pin$ begin if md5(pg_get_viewdef('elara_private.driver_cash_coverage'::regclass))<>'48a8c388a0bd932e0dbcac327cca3d23' then raise exception '0058 view dependency drift: %','elara_private.driver_cash_coverage'; end if; end $pin$;
create or replace view elara_private.driver_cash_coverage as  SELECT id AS cash_account_id,
    calculate_cash_account_balance(id) AS book_balance,
    (COALESCE(( SELECT sum(a.amount) AS sum
           FROM elara_scoped.driver_cash_source_allocations a
          WHERE ((a.cash_account_id = c.id) AND ((a.status = 'reserved'::text) OR ((a.status = 'applied'::text) AND ((a.allocation_type = 'settlement_offset'::text) OR (NOT (EXISTS ( SELECT 1
                   FROM elara_scoped.cash_movements m
                  WHERE ((m.remittance_id = a.remittance_id) AND (m.movement_category = 'remittance_sent'::text)))))))))), (0)::numeric) + COALESCE(( SELECT sum(r.declared_amount) AS sum
           FROM elara_scoped.cash_remittances r
          WHERE ((r.source_cash_account_id = c.id) AND (r.source_model_version = 1) AND (r.status = ANY (ARRAY['prepared'::text, 'submitted'::text, 'received'::text])))), (0)::numeric)) AS committed_amount
   FROM elara_scoped.cash_accounts c
  WHERE (account_type = 'driver'::text);

do $pin$ begin if md5(pg_get_viewdef('v_admin_cash_account_overview'::regclass))<>'f20743b9d236f6d60ebbf1701ce445e7' then raise exception '0058 view dependency drift: %','v_admin_cash_account_overview'; end if; end $pin$;
create or replace view v_admin_cash_account_overview as  SELECT account.id AS cash_account_id,
    account.name,
    account.account_type,
    account.currency_code,
    account.status,
    account.opening_balance,
    COALESCE(round(sum(
        CASE
            WHEN (movement.movement_type = 'inflow'::text) THEN movement.amount
            WHEN (movement.movement_type = 'outflow'::text) THEN (- movement.amount)
            ELSE (0)::numeric
        END), 2), (0)::numeric) AS movement_balance,
    round((account.opening_balance + COALESCE(sum(
        CASE
            WHEN (movement.movement_type = 'inflow'::text) THEN movement.amount
            WHEN (movement.movement_type = 'outflow'::text) THEN (- movement.amount)
            ELSE (0)::numeric
        END), (0)::numeric)), 2) AS theoretical_balance,
    max(movement.occurred_at) AS last_movement_at
   FROM (cash_accounts account
     LEFT JOIN elara_scoped.cash_movements movement ON ((movement.cash_account_id = account.id)))
  WHERE rls_is_admin()
  GROUP BY account.id;

do $pin$ begin if md5(pg_get_viewdef('v_admin_receivable_overview'::regclass))<>'aa2c8859367dc427794d44b95e4bf463' then raise exception '0058 view dependency drift: %','v_admin_receivable_overview'; end if; end $pin$;
create or replace view v_admin_receivable_overview as  SELECT receivable.id AS receivable_id,
    receivable.human_code,
    receivable.status,
    receivable.service_id,
    service.human_code AS service_human_code,
    receivable.service_financial_id,
    receivable.customer_id,
    customer.human_code AS customer_human_code,
        CASE
            WHEN (customer.customer_type = 'company'::text) THEN COALESCE(company.trade_name, company.legal_name)
            ELSE concat_ws(' '::text, person.first_name, person.last_name)
        END AS customer_display_name,
    receivable.currency_code,
    receivable.original_amount,
    receivable.collected_amount,
    receivable.pending_amount,
    receivable.opened_at,
    receivable.due_at,
    receivable.closed_at,
    last_payment.payment_id AS last_payment_id,
    last_payment.payment_human_code AS last_payment_code,
    last_payment.paid_at AS last_payment_at
   FROM (((((receivables receivable
     JOIN elara_scoped.services service ON ((service.id = receivable.service_id)))
     JOIN elara_scoped.customers customer ON ((customer.id = receivable.customer_id)))
     LEFT JOIN elara_scoped.companies company ON ((company.id = customer.company_id)))
     LEFT JOIN elara_scoped.persons person ON ((person.id = customer.person_id)))
     LEFT JOIN LATERAL ( SELECT payment.id AS payment_id,
            payment.human_code AS payment_human_code,
            payment.paid_at
           FROM (receivable_allocations allocation
             JOIN elara_scoped.service_payments payment ON ((payment.id = allocation.payment_id)))
          WHERE ((allocation.receivable_id = receivable.id) AND (payment.payment_status = 'completed'::text))
          ORDER BY allocation.allocated_at DESC, allocation.created_at DESC
         LIMIT 1) last_payment ON (true))
  WHERE rls_is_admin();

do $pin$ begin if md5(pg_get_viewdef('v_admin_service_overview'::regclass))<>'54546dabd155bf5e064c854ab1f03559' then raise exception '0058 view dependency drift: %','v_admin_service_overview'; end if; end $pin$;
create or replace view v_admin_service_overview as  SELECT service.id AS service_id,
    service.human_code,
    service.service_type,
    service.operational_status,
    service.scheduled_start_at,
    service.customer_id,
    customer.human_code AS customer_human_code,
        CASE
            WHEN (customer.customer_type = 'company'::text) THEN COALESCE(company.trade_name, company.legal_name)
            ELSE concat_ws(' '::text, customer_person.first_name, customer_person.last_name)
        END AS customer_display_name,
    assignment.id AS current_assignment_id,
    assignment.assignment_status,
    assignment.driver_id,
    driver.human_code AS driver_human_code,
    concat_ws(' '::text, driver_person.first_name, driver_person.last_name) AS driver_display_name,
    assignment.vehicle_id,
    vehicle.human_code AS vehicle_human_code,
    vehicle.plate_normalized,
    financial.id AS service_financial_id,
    financial.pricing_status,
    financial.financial_status,
    financial.currency_code,
    financial.total_amount,
    financial.paid_amount,
    financial.pending_amount,
    receivable.id AS active_receivable_id,
    receivable.human_code AS active_receivable_code,
    receivable.status AS active_receivable_status,
    receivable.pending_amount AS active_receivable_pending_amount
   FROM (((((((((services service
     JOIN elara_scoped.customers customer ON ((customer.id = service.customer_id)))
     LEFT JOIN elara_scoped.companies company ON ((company.id = customer.company_id)))
     LEFT JOIN elara_scoped.persons customer_person ON ((customer_person.id = customer.person_id)))
     LEFT JOIN LATERAL ( SELECT a.id,
            a.service_id,
            a.driver_id,
            a.vehicle_id,
            a.driver_vehicle_assignment_id,
            a.assignment_status,
            a.assigned_at,
            a.accepted_at,
            a.accepted_by_driver_id,
            a.rejected_at,
            a.rejected_by_driver_id,
            a.rejection_reason,
            a.ended_at,
            a.reassignment_reason,
            a.internal_priority_exception,
            a.priority_exception_reason,
            a.created_at,
            a.created_by,
            a.ended_by
           FROM elara_scoped.service_assignments a
          WHERE ((a.service_id = service.id) AND (a.assignment_status = ANY (ARRAY['pending_acceptance'::text, 'accepted'::text, 'reassignment_required'::text])))
          ORDER BY a.assigned_at DESC, a.created_at DESC
         LIMIT 1) assignment ON (true))
     LEFT JOIN elara_scoped.drivers driver ON ((driver.id = assignment.driver_id)))
     LEFT JOIN elara_scoped.persons driver_person ON ((driver_person.id = driver.person_id)))
     LEFT JOIN elara_scoped.vehicles vehicle ON ((vehicle.id = assignment.vehicle_id)))
     LEFT JOIN elara_scoped.service_financials financial ON ((financial.service_id = service.id)))
     LEFT JOIN elara_scoped.receivables receivable ON (((receivable.service_id = service.id) AND (receivable.status = ANY (ARRAY['open'::text, 'overdue'::text, 'partial'::text])))))
  WHERE rls_is_admin();

do $pin$ begin if md5(pg_get_viewdef('v_admin_settlement_overview'::regclass))<>'11c2383fddf9f32f9ccc3c58fe94fc97' then raise exception '0058 view dependency drift: %','v_admin_settlement_overview'; end if; end $pin$;
create or replace view v_admin_settlement_overview as  SELECT settlement.id AS settlement_id,
    settlement.human_code,
    settlement.driver_id,
    driver.human_code AS driver_human_code,
    concat_ws(' '::text, person.first_name, person.last_name) AS driver_display_name,
    settlement.driver_type_snapshot,
    settlement.frequency_snapshot,
    settlement.period_start,
    settlement.period_end,
    settlement.status,
    settlement.payment_status,
    settlement.currency_code,
    settlement.gross_eligible_amount,
    settlement.expense_deduction_amount,
    settlement.adjustment_amount,
    settlement.calculation_base_amount,
    settlement.driver_amount,
    settlement.elara_amount,
    settlement.paid_amount,
    settlement.pending_amount,
    payment_summary.completed_payment_count,
    payment_summary.last_payment_at
   FROM (((settlements settlement
     JOIN elara_scoped.drivers driver ON ((driver.id = settlement.driver_id)))
     JOIN elara_scoped.persons person ON ((person.id = driver.person_id)))
     LEFT JOIN LATERAL ( SELECT (count(*))::integer AS completed_payment_count,
            max(payment.paid_at) AS last_payment_at
           FROM elara_scoped.settlement_payments payment
          WHERE ((payment.settlement_id = settlement.id) AND (payment.payment_status = 'completed'::text))) payment_summary ON (true))
  WHERE rls_is_admin();

do $pin$ begin if md5(pg_get_viewdef('v_driver_service_overview'::regclass))<>'1b2f51a11473b09ce48ab1ff6aa41f41' then raise exception '0058 view dependency drift: %','v_driver_service_overview'; end if; end $pin$;
create or replace view v_driver_service_overview as  SELECT service.id AS service_id,
    service.human_code,
    service.service_type,
    service.operational_status,
    service.scheduled_start_at,
    assignment.id AS assignment_id,
    assignment.assignment_status,
    assignment.assigned_at,
    assignment.accepted_at,
    assignment.rejected_at,
    assignment.ended_at,
    assignment.vehicle_id,
    vehicle.human_code AS vehicle_human_code,
    vehicle.plate_normalized,
    vehicle.brand,
    vehicle.model,
        CASE
            WHEN (customer.customer_type = 'company'::text) THEN COALESCE(company.trade_name, company.legal_name)
            ELSE concat_ws(' '::text, person.first_name, person.last_name)
        END AS customer_display_name,
    origin_location.label AS origin_label,
    origin_location.address AS origin_address,
    origin_location.city AS origin_city,
    destination_location.label AS destination_label,
    destination_location.address AS destination_address,
    destination_location.city AS destination_city,
    passenger.display_name AS primary_passenger_name,
    passenger.phone AS primary_passenger_phone,
    progress.stage AS driver_stage,
    progress.last_update_at AS driver_stage_updated_at,
    closure.closure_type,
    closure.closed_at
   FROM ((((((((((services service
     JOIN elara_scoped.service_assignments assignment ON (((assignment.service_id = service.id) AND (assignment.driver_id = rls_current_driver_id()) AND ((assignment.assignment_status = ANY (ARRAY['pending_acceptance'::text, 'accepted'::text])) OR ((assignment.assignment_status = 'ended'::text) AND (assignment.accepted_at IS NOT NULL) AND (assignment.ended_at IS NOT NULL))))))
     JOIN elara_scoped.customers customer ON ((customer.id = service.customer_id)))
     LEFT JOIN elara_scoped.companies company ON ((company.id = customer.company_id)))
     LEFT JOIN elara_scoped.persons person ON ((person.id = customer.person_id)))
     LEFT JOIN elara_scoped.vehicles vehicle ON ((vehicle.id = assignment.vehicle_id)))
     LEFT JOIN LATERAL ( SELECT location.label,
            location.address,
            location.city
           FROM elara_scoped.service_locations location
          WHERE ((location.service_id = service.id) AND (location.location_type = 'origin'::text))
          ORDER BY location.sort_order, location.created_at
         LIMIT 1) origin_location ON (true))
     LEFT JOIN LATERAL ( SELECT location.label,
            location.address,
            location.city
           FROM elara_scoped.service_locations location
          WHERE ((location.service_id = service.id) AND (location.location_type = 'destination'::text))
          ORDER BY location.sort_order, location.created_at
         LIMIT 1) destination_location ON (true))
     LEFT JOIN LATERAL ( SELECT p.display_name,
            p.phone
           FROM elara_scoped.service_passengers p
          WHERE (p.service_id = service.id)
          ORDER BY p.is_primary DESC, p.created_at
         LIMIT 1) passenger ON (true))
     LEFT JOIN elara_scoped.service_driver_progress progress ON (((progress.service_id = service.id) AND (progress.assignment_id = assignment.id))))
     LEFT JOIN elara_scoped.service_closures closure ON ((closure.service_id = service.id)))
  WHERE (rls_current_driver_id() IS NOT NULL);

do $pin$ begin if md5(pg_get_viewdef('v_driver_settlement_summary'::regclass))<>'325bcdea1b717b3c1f42a6f2190ac1f7' then raise exception '0058 view dependency drift: %','v_driver_settlement_summary'; end if; end $pin$;
create or replace view v_driver_settlement_summary as  SELECT settlement.id AS settlement_id,
    settlement.human_code,
    settlement.driver_id,
    settlement.period_start,
    settlement.period_end,
    settlement.status,
    settlement.payment_status,
    settlement.currency_code,
    settlement.driver_type_snapshot,
    settlement.frequency_snapshot,
    settlement.gross_eligible_amount,
    settlement.expense_deduction_amount,
    settlement.adjustment_amount,
    settlement.calculation_base_amount,
    settlement.driver_percentage,
    settlement.elara_percentage,
    settlement.driver_amount,
    settlement.paid_amount,
    settlement.pending_amount,
    payment_summary.completed_payment_count,
    payment_summary.last_payment_at
   FROM (settlements settlement
     LEFT JOIN LATERAL ( SELECT (count(*))::integer AS completed_payment_count,
            max(payment.paid_at) AS last_payment_at
           FROM elara_scoped.settlement_payments payment
          WHERE ((payment.settlement_id = settlement.id) AND (payment.payment_status = 'completed'::text))) payment_summary ON (true))
  WHERE (rls_current_driver_id() IS NOT NULL);

do $pin$ begin if md5(pg_get_viewdef('v_integrity_cash_movements'::regclass))<>'82b6a6e8ea4a8d7c05fa3f25fbe94000' then raise exception '0058 view dependency drift: %','v_integrity_cash_movements'; end if; end $pin$;
create or replace view v_integrity_cash_movements as  SELECT 'cash'::text AS domain,
    'cash_reversal_invalid'::text AS issue_type,
    'critical'::text AS severity,
    'cash_movements'::text AS entity_table,
    reversal.id AS entity_id,
    reversal.human_code,
    'Cash reversal does not match the original movement or reverses another reversal.'::text AS issue_detail,
    'same account, amount and currency; opposite type; original not reversal'::text AS expected_value,
    concat_ws(' / '::text, ('account='::text || reversal.cash_account_id), ('amount='::text || reversal.amount), ('currency='::text || reversal.currency_code), ('type='::text || reversal.movement_type), ('original_category='::text || COALESCE(original.movement_category, 'missing'::text))) AS actual_value
   FROM (cash_movements reversal
     LEFT JOIN elara_scoped.cash_movements original ON ((original.id = reversal.original_movement_id)))
  WHERE (rls_is_admin() AND (reversal.movement_category = 'reversal'::text) AND ((original.id IS NULL) OR (original.movement_category = 'reversal'::text) OR (reversal.cash_account_id IS DISTINCT FROM original.cash_account_id) OR (reversal.amount IS DISTINCT FROM original.amount) OR (reversal.currency_code IS DISTINCT FROM original.currency_code) OR (NOT (reversal.movement_type IS DISTINCT FROM original.movement_type))))
UNION ALL
 SELECT 'cash'::text AS domain,
    'opening_balance_movement_present'::text AS issue_type,
    'warning'::text AS severity,
    'cash_movements'::text AS entity_table,
    movement.id AS entity_id,
    movement.human_code,
    'opening_balance category movement exists although opening_balance is already included from cash_accounts.'::text AS issue_detail,
    'no normal opening_balance movement'::text AS expected_value,
    (movement.amount)::text AS actual_value
   FROM elara_scoped.cash_movements movement
  WHERE (rls_is_admin() AND (movement.movement_category = 'opening_balance'::text))
UNION ALL
 SELECT 'cash'::text AS domain,
    'service_payment_cash_movement_mismatch'::text AS issue_type,
    'critical'::text AS severity,
    'cash_movements'::text AS entity_table,
    movement.id AS entity_id,
    movement.human_code,
    'Cash service_payment movement does not match the referenced service payment.'::text AS issue_detail,
    concat_ws(' / '::text, (payment.service_id)::text, (payment.amount)::text, payment.currency_code) AS expected_value,
    concat_ws(' / '::text, (movement.service_id)::text, (movement.amount)::text, movement.currency_code) AS actual_value
   FROM (cash_movements movement
     JOIN elara_scoped.service_payments payment ON ((payment.id = movement.service_payment_id)))
  WHERE (rls_is_admin() AND (movement.movement_category = 'service_payment'::text) AND ((movement.service_id IS DISTINCT FROM payment.service_id) OR (movement.amount IS DISTINCT FROM payment.amount) OR (movement.currency_code IS DISTINCT FROM payment.currency_code)));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_document_storage'::regclass))<>'5816dd54d069544cd9f174a62189fbe9' then raise exception '0058 view dependency drift: %','v_integrity_document_storage'; end if; end $pin$;
create or replace view v_integrity_document_storage as  SELECT 'storage'::text AS domain,
    'vehicle_document_storage_metadata_invalid'::text AS issue_type,
    'warning'::text AS severity,
    'vehicle_documents'::text AS entity_table,
    document.id AS entity_id,
    vehicle.human_code,
    'Vehicle document Storage metadata does not match the approved bucket/path convention.'::text AS issue_detail,
    'vehicle-documents / vehicles/<vehicle_id>/<document_id>/<filename>'::text AS expected_value,
    ((COALESCE(document.storage_bucket, 'NULL'::text) || ' / '::text) || COALESCE(document.storage_path, 'NULL'::text)) AS actual_value
   FROM (vehicle_documents document
     JOIN elara_scoped.vehicles vehicle ON ((vehicle.id = document.vehicle_id)))
  WHERE (rls_is_admin() AND (((document.storage_bucket IS NULL) AND (document.storage_path IS NOT NULL)) OR ((document.storage_bucket IS NOT NULL) AND (document.storage_path IS NULL)) OR ((document.storage_bucket IS NOT NULL) AND (document.storage_bucket <> 'vehicle-documents'::text)) OR ((document.storage_path IS NOT NULL) AND (NOT ((document.storage_path ~* '^vehicles/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'::text) AND (split_part(document.storage_path, '/'::text, 2) = (document.vehicle_id)::text) AND (split_part(document.storage_path, '/'::text, 3) = (document.id)::text))))))
UNION ALL
 SELECT 'storage'::text AS domain,
    'expense_document_storage_metadata_invalid'::text AS issue_type,
    'warning'::text AS severity,
    'expense_documents'::text AS entity_table,
    document.id AS entity_id,
    expense.human_code,
    'Expense document Storage metadata does not match the approved bucket/path convention.'::text AS issue_detail,
    'expense-documents / expenses/<expense_id>/<document_id>/<filename>'::text AS expected_value,
    ((COALESCE(document.storage_bucket, 'NULL'::text) || ' / '::text) || COALESCE(document.storage_path, 'NULL'::text)) AS actual_value
   FROM (expense_documents document
     JOIN elara_scoped.expenses expense ON ((expense.id = document.expense_id)))
  WHERE (rls_is_admin() AND (((document.storage_bucket IS NULL) AND (document.storage_path IS NOT NULL)) OR ((document.storage_bucket IS NOT NULL) AND (document.storage_path IS NULL)) OR ((document.storage_bucket IS NOT NULL) AND (document.storage_bucket <> 'expense-documents'::text)) OR ((document.storage_path IS NOT NULL) AND (NOT ((document.storage_path ~* '^expenses/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'::text) AND (split_part(document.storage_path, '/'::text, 2) = (document.expense_id)::text) AND (split_part(document.storage_path, '/'::text, 3) = (document.id)::text))))));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_expenses'::regclass))<>'22c5e7c90d57cd6c42722250c9baf804' then raise exception '0058 view dependency drift: %','v_integrity_expenses'; end if; end $pin$;
create or replace view v_integrity_expenses as  WITH payment_totals AS (
         SELECT expense_payments.expense_id,
            COALESCE(round(sum(expense_payments.amount), 2), (0)::numeric) AS paid_amount
           FROM elara_scoped.expense_payments
          WHERE (expense_payments.payment_status = 'completed'::text)
          GROUP BY expense_payments.expense_id
        ), reimbursement_totals AS (
         SELECT expense_reimbursements.expense_id,
            COALESCE(round(sum(expense_reimbursements.amount), 2), (0)::numeric) AS reimbursed_amount
           FROM elara_scoped.expense_reimbursements
          WHERE (expense_reimbursements.status = 'completed'::text)
          GROUP BY expense_reimbursements.expense_id
        ), allocation_totals AS (
         SELECT expense_allocations.expense_id,
            COALESCE(round(sum(expense_allocations.allocated_amount), 2), (0)::numeric) AS allocated_amount
           FROM elara_scoped.expense_allocations
          GROUP BY expense_allocations.expense_id
        )
 SELECT 'expenses'::text AS domain,
    'expense_payment_amounts_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'expenses'::text AS entity_table,
    expense.id AS entity_id,
    expense.human_code,
    'Expense paid/pending amounts do not match completed expense payments.'::text AS issue_detail,
    concat_ws(' / '::text, ('paid='::text || COALESCE(payment.paid_amount, (0)::numeric)), ('pending='::text || round((expense.total_amount - COALESCE(payment.paid_amount, (0)::numeric)), 2))) AS expected_value,
    concat_ws(' / '::text, ('paid='::text || expense.paid_amount), ('pending='::text || expense.pending_amount)) AS actual_value
   FROM (expenses expense
     LEFT JOIN payment_totals payment ON ((payment.expense_id = expense.id)))
  WHERE (rls_is_admin() AND ((expense.paid_amount <> COALESCE(payment.paid_amount, (0)::numeric)) OR (expense.pending_amount <> round((expense.total_amount - COALESCE(payment.paid_amount, (0)::numeric)), 2))))
UNION ALL
 SELECT 'expenses'::text AS domain,
    'expense_payment_status_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'expenses'::text AS entity_table,
    expense.id AS entity_id,
    expense.human_code,
    'Expense payment_status does not match completed expense payments.'::text AS issue_detail,
        CASE
            WHEN (expense.status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN (COALESCE(payment.paid_amount, (0)::numeric) = (0)::numeric) THEN 'unpaid'::text
            WHEN (COALESCE(payment.paid_amount, (0)::numeric) = expense.total_amount) THEN 'paid'::text
            ELSE 'partial'::text
        END AS expected_value,
    expense.payment_status AS actual_value
   FROM (expenses expense
     LEFT JOIN payment_totals payment ON ((payment.expense_id = expense.id)))
  WHERE (rls_is_admin() AND (expense.payment_status IS DISTINCT FROM
        CASE
            WHEN (expense.status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN (COALESCE(payment.paid_amount, (0)::numeric) = (0)::numeric) THEN 'unpaid'::text
            WHEN (COALESCE(payment.paid_amount, (0)::numeric) = expense.total_amount) THEN 'paid'::text
            ELSE 'partial'::text
        END))
UNION ALL
 SELECT 'expenses'::text AS domain,
    'expense_reimbursement_status_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'expenses'::text AS entity_table,
    expense.id AS entity_id,
    expense.human_code,
    'Expense reimbursement_status does not match completed reimbursements and reimbursable flag.'::text AS issue_detail,
        CASE
            WHEN (expense.status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN (expense.reimbursable = false) THEN 'not_applicable'::text
            WHEN (COALESCE(reimbursement.reimbursed_amount, (0)::numeric) = expense.total_amount) THEN 'reimbursed'::text
            ELSE 'pending'::text
        END AS expected_value,
    expense.reimbursement_status AS actual_value
   FROM (expenses expense
     LEFT JOIN reimbursement_totals reimbursement ON ((reimbursement.expense_id = expense.id)))
  WHERE (rls_is_admin() AND (expense.reimbursement_status IS DISTINCT FROM
        CASE
            WHEN (expense.status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN (expense.reimbursable = false) THEN 'not_applicable'::text
            WHEN (COALESCE(reimbursement.reimbursed_amount, (0)::numeric) = expense.total_amount) THEN 'reimbursed'::text
            ELSE 'pending'::text
        END))
UNION ALL
 SELECT 'expenses'::text AS domain,
    'expense_allocations_exceed_total'::text AS issue_type,
    'warning'::text AS severity,
    'expenses'::text AS entity_table,
    expense.id AS entity_id,
    expense.human_code,
    'Expense allocations exceed total_amount.'::text AS issue_detail,
    ('<= '::text || expense.total_amount) AS expected_value,
    (COALESCE(allocation.allocated_amount, (0)::numeric))::text AS actual_value
   FROM (expenses expense
     JOIN allocation_totals allocation ON ((allocation.expense_id = expense.id)))
  WHERE (rls_is_admin() AND (allocation.allocated_amount > expense.total_amount));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_identity_sessions'::regclass))<>'c4abc66c1bf116a12e5fabf2bcdd0637' then raise exception '0058 view dependency drift: %','v_integrity_identity_sessions'; end if; end $pin$;
create or replace view v_integrity_identity_sessions as  SELECT 'identity'::text AS domain,
    'active_session_without_valid_context_role'::text AS issue_type,
    'critical'::text AS severity,
    'app_sessions'::text AS entity_table,
    session.id AS entity_id,
    NULL::text AS human_code,
    'Active app_session has no matching active user_role for its active_context.'::text AS issue_detail,
    session.active_context AS expected_value,
    COALESCE(user_role.role_key, 'missing'::text) AS actual_value
   FROM (((app_sessions session
     JOIN app_users app_user ON ((app_user.id = session.app_user_id)))
     LEFT JOIN user_roles user_role ON (((user_role.user_id = session.app_user_id) AND (user_role.role_key = session.active_context) AND (user_role.status = 'active'::text) AND (user_role.starts_at <= now()) AND ((user_role.ends_at IS NULL) OR (user_role.ends_at > now())))))
     LEFT JOIN roles role ON (((role.key = user_role.role_key) AND (role.is_active = true))))
  WHERE (rls_is_admin() AND (session.ended_at IS NULL) AND (session.expires_at > now()) AND ((app_user.status <> 'active'::text) OR (user_role.id IS NULL) OR (role.key IS NULL)))
UNION ALL
 SELECT 'identity'::text AS domain,
    'active_user_without_active_role'::text AS issue_type,
    'warning'::text AS severity,
    'app_users'::text AS entity_table,
    app_user.id AS entity_id,
    app_user.human_code,
    'Active app_user has no active role in user_roles.'::text AS issue_detail,
    'at least one active role'::text AS expected_value,
    'none'::text AS actual_value
   FROM app_users app_user
  WHERE (rls_is_admin() AND (app_user.status = 'active'::text) AND (NOT (EXISTS ( SELECT 1
           FROM (user_roles user_role
             JOIN roles role ON ((role.key = user_role.role_key)))
          WHERE ((user_role.user_id = app_user.id) AND (user_role.status = 'active'::text) AND (user_role.starts_at <= now()) AND ((user_role.ends_at IS NULL) OR (user_role.ends_at > now())) AND (role.is_active = true))))))
UNION ALL
 SELECT 'identity'::text AS domain,
    'conductor_session_without_active_driver_link'::text AS issue_type,
    'critical'::text AS severity,
    'app_sessions'::text AS entity_table,
    session.id AS entity_id,
    NULL::text AS human_code,
    'Active conductor session has no active user_driver_link to an active driver.'::text AS issue_detail,
    'active user_driver_link'::text AS expected_value,
    'missing'::text AS actual_value
   FROM (app_sessions session
     JOIN app_users app_user ON ((app_user.id = session.app_user_id)))
  WHERE (rls_is_admin() AND (session.ended_at IS NULL) AND (session.expires_at > now()) AND (app_user.status = 'active'::text) AND (session.active_context = 'conductor'::text) AND (NOT (EXISTS ( SELECT 1
           FROM (user_driver_links link
             JOIN elara_scoped.drivers driver ON ((driver.id = link.driver_id)))
          WHERE ((link.user_id = session.app_user_id) AND (link.status = 'active'::text) AND (link.started_at <= now()) AND ((link.ended_at IS NULL) OR (link.ended_at > now())) AND (driver.administrative_status = 'active'::text))))));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_incidents'::regclass))<>'998ccbbb260067d773fbcdc36f693a2e' then raise exception '0058 view dependency drift: %','v_integrity_incidents'; end if; end $pin$;
create or replace view v_integrity_incidents as  SELECT 'incidents'::text AS domain,
    'incident_relation_not_allowed_by_category'::text AS issue_type,
    'warning'::text AS severity,
    'incidents'::text AS entity_table,
    incident.id AS entity_id,
    incident.human_code,
    'Incident has a related entity type not allowed by its category applies_to list.'::text AS issue_detail,
    array_to_string(category.applies_to, ','::text) AS expected_value,
    concat_ws(','::text,
        CASE
            WHEN (incident.service_id IS NOT NULL) THEN 'service'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.driver_id IS NOT NULL) THEN 'driver'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.vehicle_id IS NOT NULL) THEN 'vehicle'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.customer_id IS NOT NULL) THEN 'customer'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.app_user_id IS NOT NULL) THEN 'user'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.service_payment_id IS NOT NULL) THEN 'payment'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.cash_movement_id IS NOT NULL) THEN 'cash'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.receivable_id IS NOT NULL) THEN 'receivable'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.expense_id IS NOT NULL) THEN 'expense'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (incident.settlement_id IS NOT NULL) THEN 'settlement'::text
            ELSE NULL::text
        END) AS actual_value
   FROM (incidents incident
     JOIN incident_categories category ON ((category.id = incident.category_id)))
  WHERE (rls_is_admin() AND (((incident.service_id IS NOT NULL) AND (NOT ('service'::text = ANY (category.applies_to)))) OR ((incident.driver_id IS NOT NULL) AND (NOT ('driver'::text = ANY (category.applies_to)))) OR ((incident.vehicle_id IS NOT NULL) AND (NOT ('vehicle'::text = ANY (category.applies_to)))) OR ((incident.customer_id IS NOT NULL) AND (NOT ('customer'::text = ANY (category.applies_to)))) OR ((incident.app_user_id IS NOT NULL) AND (NOT ('user'::text = ANY (category.applies_to)))) OR ((incident.service_payment_id IS NOT NULL) AND (NOT ('payment'::text = ANY (category.applies_to)))) OR ((incident.cash_movement_id IS NOT NULL) AND (NOT ('cash'::text = ANY (category.applies_to)))) OR ((incident.receivable_id IS NOT NULL) AND (NOT ('receivable'::text = ANY (category.applies_to)))) OR ((incident.expense_id IS NOT NULL) AND (NOT ('expense'::text = ANY (category.applies_to)))) OR ((incident.settlement_id IS NOT NULL) AND (NOT ('settlement'::text = ANY (category.applies_to))))))
UNION ALL
 SELECT 'incidents'::text AS domain,
    'incident_without_required_relation'::text AS issue_type,
    'warning'::text AS severity,
    'incidents'::text AS entity_table,
    incident.id AS entity_id,
    incident.human_code,
    'Incident category expects an entity relation but the incident has none.'::text AS issue_detail,
    array_to_string(category.applies_to, ','::text) AS expected_value,
    'none'::text AS actual_value
   FROM (incidents incident
     JOIN incident_categories category ON ((category.id = incident.category_id)))
  WHERE (rls_is_admin() AND (NOT ('system'::text = ANY (category.applies_to))) AND (NOT ('other'::text = ANY (category.applies_to))) AND (incident.service_id IS NULL) AND (incident.driver_id IS NULL) AND (incident.vehicle_id IS NULL) AND (incident.customer_id IS NULL) AND (incident.app_user_id IS NULL) AND (incident.service_payment_id IS NULL) AND (incident.cash_movement_id IS NULL) AND (incident.receivable_id IS NULL) AND (incident.expense_id IS NULL) AND (incident.settlement_id IS NULL))
UNION ALL
 SELECT 'incidents'::text AS domain,
    'incident_final_fields_missing'::text AS issue_type,
    'critical'::text AS severity,
    'incidents'::text AS entity_table,
    incident.id AS entity_id,
    incident.human_code,
    'Resolved or cancelled incident has incomplete final actor/date fields.'::text AS issue_detail,
    'resolved_at/resolved_by or cancelled_at/cancelled_by'::text AS expected_value,
    incident.status AS actual_value
   FROM elara_scoped.incidents incident
  WHERE (rls_is_admin() AND (((incident.status = 'resolved'::text) AND ((incident.resolved_at IS NULL) OR (incident.resolved_by IS NULL))) OR ((incident.status = 'cancelled'::text) AND ((incident.cancelled_at IS NULL) OR (incident.cancelled_by IS NULL)))));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_receivables'::regclass))<>'0fd5f1663bf43576ef536ee90c4b4926' then raise exception '0058 view dependency drift: %','v_integrity_receivables'; end if; end $pin$;
create or replace view v_integrity_receivables as  WITH allocation_totals AS (
         SELECT allocation.receivable_id,
            COALESCE(round(sum(allocation.allocated_amount), 2), (0)::numeric) AS collected_amount
           FROM (receivable_allocations allocation
             JOIN elara_scoped.service_payments payment ON ((payment.id = allocation.payment_id)))
          WHERE (payment.payment_status = 'completed'::text)
          GROUP BY allocation.receivable_id
        ), expected AS (
         SELECT receivable.id,
            receivable.human_code,
            receivable.service_id,
            receivable.service_financial_id,
            receivable.customer_id,
            receivable.status,
            receivable.currency_code,
            receivable.original_amount,
            receivable.collected_amount,
            receivable.pending_amount,
            receivable.due_at,
            receivable.opened_at,
            receivable.closed_at,
            receivable.cancelled_at,
            receivable.written_off_at,
            receivable.reason_code,
            receivable.notes,
            receivable.internal_notes,
            receivable.created_at,
            receivable.updated_at,
            receivable.created_by,
            receivable.updated_by,
            receivable.closed_by,
            receivable.cancelled_by,
            receivable.written_off_by,
            COALESCE(total.collected_amount, (0)::numeric) AS expected_collected_amount,
            round((receivable.original_amount - COALESCE(total.collected_amount, (0)::numeric)), 2) AS expected_pending_amount
           FROM (receivables receivable
             LEFT JOIN allocation_totals total ON ((total.receivable_id = receivable.id)))
        )
 SELECT 'receivables'::text AS domain,
    'receivable_amounts_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'receivables'::text AS entity_table,
    expected.id AS entity_id,
    expected.human_code,
    'Receivable materialized amounts do not match completed receivable allocations.'::text AS issue_detail,
    concat_ws(' / '::text, ('collected='::text || expected.expected_collected_amount), ('pending='::text || expected.expected_pending_amount)) AS expected_value,
    concat_ws(' / '::text, ('collected='::text || expected.collected_amount), ('pending='::text || expected.pending_amount)) AS actual_value
   FROM expected
  WHERE (rls_is_admin() AND (expected.status = ANY (ARRAY['open'::text, 'overdue'::text, 'partial'::text, 'paid'::text])) AND ((expected.collected_amount <> expected.expected_collected_amount) OR (expected.pending_amount <> expected.expected_pending_amount)))
UNION ALL
 SELECT 'receivables'::text AS domain,
    'receivable_status_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'receivables'::text AS entity_table,
    expected.id AS entity_id,
    expected.human_code,
    'Receivable status does not match calculated collected/pending amounts.'::text AS issue_detail,
        CASE
            WHEN ((expected.expected_pending_amount = (0)::numeric) AND (expected.original_amount > (0)::numeric)) THEN 'paid'::text
            WHEN ((expected.expected_collected_amount > (0)::numeric) AND (expected.expected_pending_amount > (0)::numeric)) THEN 'partial'::text
            WHEN ((expected.due_at IS NOT NULL) AND (expected.due_at < now())) THEN 'overdue'::text
            ELSE 'open'::text
        END AS expected_value,
    expected.status AS actual_value
   FROM expected
  WHERE (rls_is_admin() AND (expected.status = ANY (ARRAY['open'::text, 'overdue'::text, 'partial'::text, 'paid'::text])) AND (expected.status IS DISTINCT FROM
        CASE
            WHEN ((expected.expected_pending_amount = (0)::numeric) AND (expected.original_amount > (0)::numeric)) THEN 'paid'::text
            WHEN ((expected.expected_collected_amount > (0)::numeric) AND (expected.expected_pending_amount > (0)::numeric)) THEN 'partial'::text
            WHEN ((expected.due_at IS NOT NULL) AND (expected.due_at < now())) THEN 'overdue'::text
            ELSE 'open'::text
        END))
UNION ALL
 SELECT 'receivables'::text AS domain,
    'receivable_source_mismatch'::text AS issue_type,
    'critical'::text AS severity,
    'receivables'::text AS entity_table,
    receivable.id AS entity_id,
    receivable.human_code,
    'Receivable service/customer/financial references are inconsistent.'::text AS issue_detail,
    concat_ws(' / '::text, (service.customer_id)::text, (financial.service_id)::text, financial.currency_code) AS expected_value,
    concat_ws(' / '::text, (receivable.customer_id)::text, (receivable.service_id)::text, receivable.currency_code) AS actual_value
   FROM ((receivables receivable
     JOIN elara_scoped.services service ON ((service.id = receivable.service_id)))
     JOIN elara_scoped.service_financials financial ON ((financial.id = receivable.service_financial_id)))
  WHERE (rls_is_admin() AND ((service.customer_id IS DISTINCT FROM receivable.customer_id) OR (financial.service_id IS DISTINCT FROM receivable.service_id) OR (financial.currency_code IS DISTINCT FROM receivable.currency_code)));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_service_financials'::regclass))<>'985f10ab2e7255c24860ad089e394c8d' then raise exception '0058 view dependency drift: %','v_integrity_service_financials'; end if; end $pin$;
create or replace view v_integrity_service_financials as  WITH component_totals AS (
         SELECT component.service_financial_id,
            COALESCE(round(sum(component.line_amount) FILTER (WHERE (component.is_active AND (component.component_type <> ALL (ARRAY['discount'::text, 'night_surcharge'::text, 'holiday_surcharge'::text, 'airport_fee'::text, 'toll'::text, 'parking'::text])))), 2), (0)::numeric) AS subtotal_amount,
            COALESCE(round(sum(component.line_amount) FILTER (WHERE (component.is_active AND (component.component_type = 'discount'::text))), 2), (0)::numeric) AS discount_amount,
            COALESCE(round(sum(component.line_amount) FILTER (WHERE (component.is_active AND (component.component_type = ANY (ARRAY['night_surcharge'::text, 'holiday_surcharge'::text, 'airport_fee'::text, 'toll'::text, 'parking'::text])))), 2), (0)::numeric) AS surcharge_amount
           FROM elara_scoped.service_price_components component
          GROUP BY component.service_financial_id
        ), payment_totals AS (
         SELECT payment.service_financial_id,
            COALESCE(round(sum(payment.amount), 2), (0)::numeric) AS paid_amount
           FROM elara_scoped.service_payments payment
          WHERE (payment.payment_status = 'completed'::text)
          GROUP BY payment.service_financial_id
        ), expected AS (
         SELECT financial.id,
            financial.service_id,
            financial.currency_code,
            financial.subtotal_amount,
            financial.discount_amount,
            financial.surcharge_amount,
            financial.taxable_base_amount,
            financial.tax_rate,
            financial.tax_amount,
            financial.total_amount,
            financial.paid_amount,
            financial.pending_amount,
            financial.financial_status,
            financial.pricing_status,
            financial.finalized_at,
            financial.finalized_by,
            financial.notes,
            financial.internal_notes,
            financial.created_at,
            financial.updated_at,
            financial.created_by,
            financial.updated_by,
            COALESCE(component.subtotal_amount, (0)::numeric) AS expected_subtotal_amount,
            COALESCE(component.discount_amount, (0)::numeric) AS expected_discount_amount,
            COALESCE(component.surcharge_amount, (0)::numeric) AS expected_surcharge_amount,
            round(((COALESCE(component.subtotal_amount, (0)::numeric) + COALESCE(component.surcharge_amount, (0)::numeric)) - COALESCE(component.discount_amount, (0)::numeric)), 2) AS expected_taxable_base_amount,
            round(((round(((COALESCE(component.subtotal_amount, (0)::numeric) + COALESCE(component.surcharge_amount, (0)::numeric)) - COALESCE(component.discount_amount, (0)::numeric)), 2) * financial.tax_rate) / (100)::numeric), 2) AS expected_tax_amount,
            round((round(((COALESCE(component.subtotal_amount, (0)::numeric) + COALESCE(component.surcharge_amount, (0)::numeric)) - COALESCE(component.discount_amount, (0)::numeric)), 2) + round(((round(((COALESCE(component.subtotal_amount, (0)::numeric) + COALESCE(component.surcharge_amount, (0)::numeric)) - COALESCE(component.discount_amount, (0)::numeric)), 2) * financial.tax_rate) / (100)::numeric), 2)), 2) AS expected_total_amount,
            COALESCE(payment.paid_amount, (0)::numeric) AS expected_paid_amount
           FROM ((service_financials financial
             LEFT JOIN component_totals component ON ((component.service_financial_id = financial.id)))
             LEFT JOIN payment_totals payment ON ((payment.service_financial_id = financial.id)))
        )
 SELECT 'service_financials'::text AS domain,
    'service_financial_amounts_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'service_financials'::text AS entity_table,
    expected.id AS entity_id,
    service.human_code,
    'Service financial materialized amounts do not match components/payments.'::text AS issue_detail,
    concat_ws(' / '::text, ('subtotal='::text || expected.expected_subtotal_amount), ('discount='::text || expected.expected_discount_amount), ('surcharge='::text || expected.expected_surcharge_amount), ('taxable='::text || expected.expected_taxable_base_amount), ('tax='::text || expected.expected_tax_amount), ('total='::text || expected.expected_total_amount), ('paid='::text || expected.expected_paid_amount), ('pending='::text || round((expected.expected_total_amount - expected.expected_paid_amount), 2))) AS expected_value,
    concat_ws(' / '::text, ('subtotal='::text || expected.subtotal_amount), ('discount='::text || expected.discount_amount), ('surcharge='::text || expected.surcharge_amount), ('taxable='::text || expected.taxable_base_amount), ('tax='::text || expected.tax_amount), ('total='::text || expected.total_amount), ('paid='::text || expected.paid_amount), ('pending='::text || expected.pending_amount)) AS actual_value
   FROM (expected
     JOIN elara_scoped.services service ON ((service.id = expected.service_id)))
  WHERE (rls_is_admin() AND ((expected.subtotal_amount <> expected.expected_subtotal_amount) OR (expected.discount_amount <> expected.expected_discount_amount) OR (expected.surcharge_amount <> expected.expected_surcharge_amount) OR (expected.taxable_base_amount <> expected.expected_taxable_base_amount) OR (expected.tax_amount <> expected.expected_tax_amount) OR (expected.total_amount <> expected.expected_total_amount) OR (expected.paid_amount <> expected.expected_paid_amount) OR (expected.pending_amount <> round((expected.expected_total_amount - expected.expected_paid_amount), 2))))
UNION ALL
 SELECT 'service_financials'::text AS domain,
    'service_financial_status_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'service_financials'::text AS entity_table,
    expected.id AS entity_id,
    service.human_code,
    'service_financials.financial_status does not match current total/paid/pending.'::text AS issue_detail,
        CASE
            WHEN (expected.pricing_status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN ((expected.expected_total_amount > (0)::numeric) AND (round((expected.expected_total_amount - expected.expected_paid_amount), 2) = (0)::numeric)) THEN 'paid'::text
            WHEN ((expected.expected_paid_amount > (0)::numeric) AND (round((expected.expected_total_amount - expected.expected_paid_amount), 2) > (0)::numeric)) THEN 'partial'::text
            ELSE 'pending'::text
        END AS expected_value,
    expected.financial_status AS actual_value
   FROM (expected
     JOIN elara_scoped.services service ON ((service.id = expected.service_id)))
  WHERE (rls_is_admin() AND (expected.financial_status IS DISTINCT FROM
        CASE
            WHEN (expected.pricing_status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN ((expected.expected_total_amount > (0)::numeric) AND (round((expected.expected_total_amount - expected.expected_paid_amount), 2) = (0)::numeric)) THEN 'paid'::text
            WHEN ((expected.expected_paid_amount > (0)::numeric) AND (round((expected.expected_total_amount - expected.expected_paid_amount), 2) > (0)::numeric)) THEN 'partial'::text
            ELSE 'pending'::text
        END))
UNION ALL
 SELECT 'service_financials'::text AS domain,
    'completed_service_without_finalized_financial'::text AS issue_type,
    'warning'::text AS severity,
    'services'::text AS entity_table,
    service.id AS entity_id,
    service.human_code,
    'Completed/no-show/not-performed service has no finalized financial row.'::text AS issue_detail,
    'finalized service_financials row'::text AS expected_value,
    COALESCE(financial.pricing_status, 'missing'::text) AS actual_value
   FROM (services service
     LEFT JOIN elara_scoped.service_financials financial ON ((financial.service_id = service.id)))
  WHERE (rls_is_admin() AND (service.operational_status = ANY (ARRAY['completed'::text, 'no_show'::text, 'not_performed'::text])) AND ((financial.id IS NULL) OR (financial.pricing_status <> 'finalized'::text)));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_service_payments'::regclass))<>'2583852c72fd0149e1d9e873dd1520ed' then raise exception '0058 view dependency drift: %','v_integrity_service_payments'; end if; end $pin$;
create or replace view v_integrity_service_payments as  SELECT 'service_payments'::text AS domain,
    'completed_payment_allocation_total_mismatch'::text AS issue_type,
    'critical'::text AS severity,
    'service_payments'::text AS entity_table,
    payment.id AS entity_id,
    payment.human_code,
    'Completed service payment amount does not equal its allocation sum.'::text AS issue_detail,
    (payment.amount)::text AS expected_value,
    (COALESCE(round(sum(allocation.allocated_amount), 2), (0)::numeric))::text AS actual_value
   FROM (service_payments payment
     LEFT JOIN elara_scoped.service_payment_allocations allocation ON ((allocation.payment_id = payment.id)))
  WHERE (rls_is_admin() AND (payment.payment_status = 'completed'::text))
  GROUP BY payment.id
 HAVING (payment.amount <> COALESCE(round(sum(allocation.allocated_amount), 2), (0)::numeric))
UNION ALL
 SELECT 'service_payments'::text AS domain,
    'payment_allocation_financial_mismatch'::text AS issue_type,
    'critical'::text AS severity,
    'service_payment_allocations'::text AS entity_table,
    allocation.id AS entity_id,
    payment.human_code,
    'Service payment allocation points to a different financial row than the payment.'::text AS issue_detail,
    (payment.service_financial_id)::text AS expected_value,
    (allocation.service_financial_id)::text AS actual_value
   FROM (service_payment_allocations allocation
     JOIN elara_scoped.service_payments payment ON ((payment.id = allocation.payment_id)))
  WHERE (rls_is_admin() AND (allocation.service_financial_id IS DISTINCT FROM payment.service_financial_id))
UNION ALL
 SELECT 'service_payments'::text AS domain,
    'service_payment_currency_mismatch'::text AS issue_type,
    'critical'::text AS severity,
    'service_payments'::text AS entity_table,
    payment.id AS entity_id,
    payment.human_code,
    'Service payment currency differs from its service financial currency.'::text AS issue_detail,
    financial.currency_code AS expected_value,
    payment.currency_code AS actual_value
   FROM (service_payments payment
     JOIN elara_scoped.service_financials financial ON ((financial.id = payment.service_financial_id)))
  WHERE (rls_is_admin() AND (payment.currency_code IS DISTINCT FROM financial.currency_code));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_services'::regclass))<>'8fa60fc01759a0982d60385e0690b71a' then raise exception '0058 view dependency drift: %','v_integrity_services'; end if; end $pin$;
create or replace view v_integrity_services as  SELECT 'services'::text AS domain,
    'final_service_missing_closure'::text AS issue_type,
    'critical'::text AS severity,
    'services'::text AS entity_table,
    service.id AS entity_id,
    service.human_code,
    'Service in completed/no_show/not_performed status has no service_closure row.'::text AS issue_detail,
    service.operational_status AS expected_value,
    'missing closure'::text AS actual_value
   FROM elara_scoped.services service
  WHERE (rls_is_admin() AND (service.operational_status = ANY (ARRAY['completed'::text, 'no_show'::text, 'not_performed'::text])) AND (NOT (EXISTS ( SELECT 1
           FROM elara_scoped.service_closures closure
          WHERE (closure.service_id = service.id)))))
UNION ALL
 SELECT 'services'::text AS domain,
    'cancelled_service_missing_cancellation'::text AS issue_type,
    'critical'::text AS severity,
    'services'::text AS entity_table,
    service.id AS entity_id,
    service.human_code,
    'Cancelled service has no service_cancellation row.'::text AS issue_detail,
    'service_cancellations row'::text AS expected_value,
    'missing'::text AS actual_value
   FROM elara_scoped.services service
  WHERE (rls_is_admin() AND (service.operational_status = 'cancelled'::text) AND (NOT (EXISTS ( SELECT 1
           FROM elara_scoped.service_cancellations cancellation
          WHERE (cancellation.service_id = service.id)))))
UNION ALL
 SELECT 'services'::text AS domain,
    'closure_type_mismatches_service_status'::text AS issue_type,
    'critical'::text AS severity,
    'service_closures'::text AS entity_table,
    closure.id AS entity_id,
    service.human_code,
    'Service closure type does not match services.operational_status.'::text AS issue_detail,
    service.operational_status AS expected_value,
    closure.closure_type AS actual_value
   FROM (service_closures closure
     JOIN elara_scoped.services service ON ((service.id = closure.service_id)))
  WHERE (rls_is_admin() AND (closure.closure_type IS DISTINCT FROM service.operational_status))
UNION ALL
 SELECT 'services'::text AS domain,
    'final_service_has_current_assignment'::text AS issue_type,
    'critical'::text AS severity,
    'service_assignments'::text AS entity_table,
    assignment.id AS entity_id,
    service.human_code,
    'Final service still has a current assignment.'::text AS issue_detail,
    'ended/rejected/cancelled assignment'::text AS expected_value,
    assignment.assignment_status AS actual_value
   FROM (service_assignments assignment
     JOIN elara_scoped.services service ON ((service.id = assignment.service_id)))
  WHERE (rls_is_admin() AND (service.operational_status = ANY (ARRAY['completed'::text, 'cancelled'::text, 'no_show'::text, 'not_performed'::text])) AND (assignment.assignment_status = ANY (ARRAY['pending_acceptance'::text, 'accepted'::text, 'reassignment_required'::text])))
UNION ALL
 SELECT 'services'::text AS domain,
    'active_progress_on_non_active_service'::text AS issue_type,
    'critical'::text AS severity,
    'service_driver_progress'::text AS entity_table,
    progress.id AS entity_id,
    service.human_code,
    'Driver progress is active while service is not in_progress.'::text AS issue_detail,
    'service in_progress while progress is active'::text AS expected_value,
    ((service.operational_status || ' / '::text) || progress.stage) AS actual_value
   FROM (service_driver_progress progress
     JOIN elara_scoped.services service ON ((service.id = progress.service_id)))
  WHERE (rls_is_admin() AND (progress.stage <> 'finished'::text) AND (service.operational_status <> 'in_progress'::text))
UNION ALL
 SELECT 'services'::text AS domain,
    'progress_assignment_driver_mismatch'::text AS issue_type,
    'critical'::text AS severity,
    'service_driver_progress'::text AS entity_table,
    progress.id AS entity_id,
    service.human_code,
    'Driver progress does not match its service assignment driver.'::text AS issue_detail,
    (assignment.driver_id)::text AS expected_value,
    (progress.driver_id)::text AS actual_value
   FROM ((service_driver_progress progress
     JOIN elara_scoped.service_assignments assignment ON ((assignment.id = progress.assignment_id)))
     JOIN elara_scoped.services service ON ((service.id = progress.service_id)))
  WHERE (rls_is_admin() AND ((assignment.service_id IS DISTINCT FROM progress.service_id) OR (assignment.driver_id IS DISTINCT FROM progress.driver_id)));

do $pin$ begin if md5(pg_get_viewdef('v_integrity_settlements'::regclass))<>'c295e494c1a81a02d0c8ef3edcd69fec' then raise exception '0058 view dependency drift: %','v_integrity_settlements'; end if; end $pin$;
create or replace view v_integrity_settlements as  WITH item_totals AS (
         SELECT item.settlement_id,
            round(COALESCE(sum(
                CASE
                    WHEN (item.item_type = ANY (ARRAY['service_income'::text, 'other'::text])) THEN item.gross_amount
                    ELSE (0)::numeric
                END), (0)::numeric), 2) AS gross_eligible_amount,
            round(COALESCE(sum(
                CASE
                    WHEN (item.item_type = ANY (ARRAY['expense_deduction'::text, 'other'::text])) THEN item.deduction_amount
                    ELSE (0)::numeric
                END), (0)::numeric), 2) AS expense_deduction_amount,
            round(COALESCE(sum(
                CASE
                    WHEN (item.item_type = ANY (ARRAY['positive_adjustment'::text, 'negative_adjustment'::text, 'other'::text])) THEN item.adjustment_amount
                    ELSE (0)::numeric
                END), (0)::numeric), 2) AS adjustment_amount,
            (count(*))::integer AS item_count
           FROM elara_scoped.settlement_items item
          GROUP BY item.settlement_id
        ), payment_totals AS (
         SELECT settlement_payments.settlement_id,
            round(COALESCE(sum(settlement_payments.amount), (0)::numeric), 2) AS paid_amount
           FROM elara_scoped.settlement_payments
          WHERE (settlement_payments.payment_status = 'completed'::text)
          GROUP BY settlement_payments.settlement_id
        ), expected AS (
         SELECT settlement.id,
            settlement.human_code,
            settlement.driver_id,
            settlement.settlement_rule_id,
            settlement.driver_type_snapshot,
            settlement.frequency_snapshot,
            settlement.calculation_method_snapshot,
            settlement.period_start,
            settlement.period_end,
            settlement.currency_code,
            settlement.gross_eligible_amount,
            settlement.expense_deduction_amount,
            settlement.adjustment_amount,
            settlement.calculation_base_amount,
            settlement.driver_percentage,
            settlement.elara_percentage,
            settlement.driver_amount,
            settlement.elara_amount,
            settlement.paid_amount,
            settlement.pending_amount,
            settlement.status,
            settlement.payment_status,
            settlement.generated_at,
            settlement.submitted_at,
            settlement.approved_at,
            settlement.approved_by,
            settlement.rejected_at,
            settlement.rejected_by,
            settlement.rejection_reason,
            settlement.cancelled_at,
            settlement.cancelled_by,
            settlement.cancellation_reason,
            settlement.notes,
            settlement.internal_notes,
            settlement.created_at,
            settlement.updated_at,
            settlement.created_by,
            settlement.updated_by,
            COALESCE(item.gross_eligible_amount, (0)::numeric) AS expected_gross_eligible_amount,
            COALESCE(item.expense_deduction_amount, (0)::numeric) AS expected_expense_deduction_amount,
            COALESCE(item.adjustment_amount, (0)::numeric) AS expected_adjustment_amount,
            COALESCE(item.item_count, 0) AS item_count,
            GREATEST(round(((COALESCE(item.gross_eligible_amount, (0)::numeric) - COALESCE(item.expense_deduction_amount, (0)::numeric)) + COALESCE(item.adjustment_amount, (0)::numeric)), 2), (0)::numeric) AS expected_calculation_base_amount,
            COALESCE(payment.paid_amount, (0)::numeric) AS expected_paid_amount
           FROM ((settlements settlement
             LEFT JOIN item_totals item ON ((item.settlement_id = settlement.id)))
             LEFT JOIN payment_totals payment ON ((payment.settlement_id = settlement.id)))
        )
 SELECT 'settlements'::text AS domain,
    'settlement_totals_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'settlements'::text AS entity_table,
    expected.id AS entity_id,
    expected.human_code,
    'Settlement materialized totals do not match settlement_items and completed payments.'::text AS issue_detail,
    concat_ws(' / '::text, ('gross='::text || expected.expected_gross_eligible_amount), ('deduction='::text || expected.expected_expense_deduction_amount), ('adjustment='::text || expected.expected_adjustment_amount), ('base='::text || expected.expected_calculation_base_amount), ('paid='::text || expected.expected_paid_amount)) AS expected_value,
    concat_ws(' / '::text, ('gross='::text || expected.gross_eligible_amount), ('deduction='::text || expected.expense_deduction_amount), ('adjustment='::text || expected.adjustment_amount), ('base='::text || expected.calculation_base_amount), ('paid='::text || expected.paid_amount)) AS actual_value
   FROM expected
  WHERE (rls_is_admin() AND ((expected.gross_eligible_amount <> expected.expected_gross_eligible_amount) OR (expected.expense_deduction_amount <> expected.expected_expense_deduction_amount) OR (expected.adjustment_amount <> expected.expected_adjustment_amount) OR (expected.calculation_base_amount <> expected.expected_calculation_base_amount) OR (expected.paid_amount <> expected.expected_paid_amount) OR (expected.pending_amount <> round((expected.driver_amount - expected.expected_paid_amount), 2))))
UNION ALL
 SELECT 'settlements'::text AS domain,
    'settlement_driver_elara_amounts_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'settlements'::text AS entity_table,
    expected.id AS entity_id,
    expected.human_code,
    'Settlement driver/elara calculated amounts do not match the configured calculation method and percentages.'::text AS issue_detail,
    concat_ws(' / '::text, ('driver='::text ||
        CASE
            WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
            ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
        END), ('elara='::text ||
        CASE
            WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)), 2)
            ELSE round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)
        END)) AS expected_value,
    concat_ws(' / '::text, ('driver='::text || expected.driver_amount), ('elara='::text || expected.elara_amount)) AS actual_value
   FROM expected
  WHERE (rls_is_admin() AND ((expected.driver_amount <>
        CASE
            WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
            ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
        END) OR (expected.elara_amount <>
        CASE
            WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)), 2)
            ELSE round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)
        END)))
UNION ALL
 SELECT 'settlements'::text AS domain,
    'settlement_payment_status_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'settlements'::text AS entity_table,
    expected.id AS entity_id,
    expected.human_code,
    'Settlement payment_status does not match completed settlement payments and expected driver amount.'::text AS issue_detail,
        CASE
            WHEN (expected.status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN (round((
            CASE
                WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
                ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
            END - expected.expected_paid_amount), 2) = (0)::numeric) THEN 'paid'::text
            WHEN ((expected.expected_paid_amount = (0)::numeric) AND (
            CASE
                WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
                ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
            END > (0)::numeric)) THEN 'unpaid'::text
            WHEN ((expected.expected_paid_amount > (0)::numeric) AND (round((
            CASE
                WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
                ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
            END - expected.expected_paid_amount), 2) > (0)::numeric)) THEN 'partial'::text
            ELSE 'unpaid'::text
        END AS expected_value,
    expected.payment_status AS actual_value
   FROM expected
  WHERE (rls_is_admin() AND (expected.payment_status IS DISTINCT FROM
        CASE
            WHEN (expected.status = 'cancelled'::text) THEN 'cancelled'::text
            WHEN (round((
            CASE
                WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
                ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
            END - expected.expected_paid_amount), 2) = (0)::numeric) THEN 'paid'::text
            WHEN ((expected.expected_paid_amount = (0)::numeric) AND (
            CASE
                WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
                ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
            END > (0)::numeric)) THEN 'unpaid'::text
            WHEN ((expected.expected_paid_amount > (0)::numeric) AND (round((
            CASE
                WHEN (expected.calculation_method_snapshot = 'driver_share'::text) THEN round(((expected.expected_calculation_base_amount * expected.driver_percentage) / (100)::numeric), 2)
                ELSE round((expected.expected_calculation_base_amount - round(((expected.expected_calculation_base_amount * expected.elara_percentage) / (100)::numeric), 2)), 2)
            END - expected.expected_paid_amount), 2) > (0)::numeric)) THEN 'partial'::text
            ELSE 'unpaid'::text
        END))
UNION ALL
 SELECT 'settlements'::text AS domain,
    'non_draft_settlement_without_items'::text AS issue_type,
    'warning'::text AS severity,
    'settlements'::text AS entity_table,
    expected.id AS entity_id,
    expected.human_code,
    'Settlement has left draft workflow without any item.'::text AS issue_detail,
    'at least one settlement_item'::text AS expected_value,
    '0'::text AS actual_value
   FROM expected
  WHERE (rls_is_admin() AND (expected.status = ANY (ARRAY['generated'::text, 'submitted'::text, 'approved'::text])) AND (expected.item_count = 0))
UNION ALL
 SELECT 'settlements'::text AS domain,
    'service_in_multiple_active_settlements'::text AS issue_type,
    'critical'::text AS severity,
    'services'::text AS entity_table,
    duplicate.service_id AS entity_id,
    NULL::text AS human_code,
    'Service is included in more than one active settlement.'::text AS issue_detail,
    'one active settlement'::text AS expected_value,
    duplicate.settlement_codes AS actual_value
   FROM ( SELECT item.service_id,
            string_agg(settlement.human_code, ', '::text ORDER BY settlement.human_code) AS settlement_codes,
            count(DISTINCT settlement.id) AS settlement_count
           FROM (settlement_items item
             JOIN elara_scoped.settlements settlement ON ((settlement.id = item.settlement_id)))
          WHERE ((item.item_type = 'service_income'::text) AND (settlement.status = ANY (ARRAY['draft'::text, 'generated'::text, 'submitted'::text, 'approved'::text])))
          GROUP BY item.service_id
         HAVING (count(DISTINCT settlement.id) > 1)) duplicate
  WHERE rls_is_admin()
UNION ALL
 SELECT 'settlements'::text AS domain,
    'expense_in_multiple_active_settlements'::text AS issue_type,
    'critical'::text AS severity,
    'expenses'::text AS entity_table,
    duplicate.expense_id AS entity_id,
    NULL::text AS human_code,
    'Expense is included in more than one active settlement.'::text AS issue_detail,
    'one active settlement'::text AS expected_value,
    duplicate.settlement_codes AS actual_value
   FROM ( SELECT item.expense_id,
            string_agg(settlement.human_code, ', '::text ORDER BY settlement.human_code) AS settlement_codes,
            count(DISTINCT settlement.id) AS settlement_count
           FROM (settlement_items item
             JOIN elara_scoped.settlements settlement ON ((settlement.id = item.settlement_id)))
          WHERE ((item.item_type = 'expense_deduction'::text) AND (settlement.status = ANY (ARRAY['draft'::text, 'generated'::text, 'submitted'::text, 'approved'::text])))
          GROUP BY item.expense_id
         HAVING (count(DISTINCT settlement.id) > 1)) duplicate
  WHERE rls_is_admin();

do $pin$ begin if md5(pg_get_viewdef('v_integrity_vehicle_assignments'::regclass))<>'24fdb959f6ef873d6a780ee4ba054e64' then raise exception '0058 view dependency drift: %','v_integrity_vehicle_assignments'; end if; end $pin$;
create or replace view v_integrity_vehicle_assignments as  SELECT 'vehicles'::text AS domain,
    'active_driver_vehicle_assignment_with_inactive_driver'::text AS issue_type,
    'critical'::text AS severity,
    'driver_vehicle_assignments'::text AS entity_table,
    assignment.id AS entity_id,
    driver.human_code,
    'Active driver-vehicle assignment points to a driver/person that is not active.'::text AS issue_detail,
    'active driver and active person'::text AS expected_value,
    ((driver.administrative_status || ' / '::text) || person.status) AS actual_value
   FROM ((driver_vehicle_assignments assignment
     JOIN elara_scoped.drivers driver ON ((driver.id = assignment.driver_id)))
     JOIN elara_scoped.persons person ON ((person.id = driver.person_id)))
  WHERE (rls_is_admin() AND (assignment.status = 'active'::text) AND ((driver.administrative_status <> 'active'::text) OR (person.status <> 'active'::text)))
UNION ALL
 SELECT 'vehicles'::text AS domain,
    'active_driver_vehicle_assignment_with_unusable_vehicle'::text AS issue_type,
    'critical'::text AS severity,
    'driver_vehicle_assignments'::text AS entity_table,
    assignment.id AS entity_id,
    vehicle.human_code,
    'Active driver-vehicle assignment points to a vehicle blocked by master status or external approval.'::text AS issue_detail,
    'active, manually available, approved/not_required'::text AS expected_value,
    ((((COALESCE((vehicle.inactive_at)::text, 'active'::text) || ' / '::text) || vehicle.manual_operational_status) || ' / '::text) || vehicle.elara_approval_status) AS actual_value
   FROM (driver_vehicle_assignments assignment
     JOIN elara_scoped.vehicles vehicle ON ((vehicle.id = assignment.vehicle_id)))
  WHERE (rls_is_admin() AND (assignment.status = 'active'::text) AND ((vehicle.inactive_at IS NOT NULL) OR (vehicle.manual_operational_status <> 'available'::text) OR (NOT ((vehicle.ownership_type = 'owned'::text) OR (vehicle.elara_approval_status = 'approved'::text)))))
UNION ALL
 SELECT 'vehicles'::text AS domain,
    'active_assignment_with_open_blocking_vehicle_incident'::text AS issue_type,
    'critical'::text AS severity,
    'driver_vehicle_assignments'::text AS entity_table,
    assignment.id AS entity_id,
    vehicle.human_code,
    'Active driver-vehicle assignment points to a vehicle with an open blocking technical incident.'::text AS issue_detail,
    'no open blocking incident'::text AS expected_value,
    incident.reason_key AS actual_value
   FROM (((driver_vehicle_assignments assignment
     JOIN elara_scoped.vehicles vehicle ON ((vehicle.id = assignment.vehicle_id)))
     JOIN elara_scoped.vehicle_technical_incidents incident ON (((incident.vehicle_id = vehicle.id) AND (incident.status = 'open'::text))))
     JOIN vehicle_status_reasons reason ON (((reason.key = incident.reason_key) AND (reason.blocks_operation = true))))
  WHERE (rls_is_admin() AND (assignment.status = 'active'::text))
UNION ALL
 SELECT 'vehicles'::text AS domain,
    'required_vehicle_document_not_current_valid'::text AS issue_type,
    'critical'::text AS severity,
    'vehicles'::text AS entity_table,
    vehicle.id AS entity_id,
    vehicle.human_code,
    'Vehicle lacks a current valid or expiring-soon required document for its ownership type.'::text AS issue_detail,
    document_type.key AS expected_value,
    COALESCE(document.status, 'missing'::text) AS actual_value
   FROM ((vehicles vehicle
     JOIN vehicle_document_types document_type ON (((document_type.is_active = true) AND (((vehicle.ownership_type = 'owned'::text) AND (document_type.required_for_owned = true)) OR ((vehicle.ownership_type = 'external'::text) AND (document_type.required_for_external = true))))))
     LEFT JOIN elara_scoped.vehicle_documents document ON (((document.vehicle_id = vehicle.id) AND (document.document_type_key = document_type.key) AND (document.replaced_at IS NULL) AND (document.status <> ALL (ARRAY['replaced'::text, 'annulled'::text])))))
  WHERE (rls_is_admin() AND (vehicle.inactive_at IS NULL) AND ((document.id IS NULL) OR (document.status <> ALL (ARRAY['valid'::text, 'expiring_soon'::text]))));

-- A historical driver identity cannot be linked to a new operational account.
create function elara_private.operation_link_guard() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin if elara_private.operation_scope_enabled() and new.status='active' and not elara_private.operation_row_visible('drivers',new.driver_id) then raise exception 'Real driver required.' using errcode='23514'; end if; return new; end $$;
revoke all on function elara_private.operation_link_guard() from public,anon,authenticated,service_role;
create trigger zz_operation_link_guard before insert or update on public.user_driver_links for each row execute function elara_private.operation_link_guard();
commit;
