-- 0111: direct customer liability / central physical cash; no backfill or tax decision.
begin;
set local role postgres;
set local lock_timeout='3s';set local statement_timeout='8s';set local search_path=pg_catalog;

create table elara_private.customer_credit_operations_0111(
 id uuid primary key default extensions.gen_random_uuid(),request_id uuid not null unique,human_code text not null unique check(human_code ~ '^SC-[0-9]{6}$'),
 actor_id uuid not null references public.app_users(id),actor_snapshot jsonb not null,
 customer_id uuid not null references public.customers(id),origin text not null check(origin='real'),
 kind text not null check(kind in('direct_deposit','refund')),amount numeric(14,2) not null check(amount>0),
 method text not null check(method='cash'),cash_account_id uuid not null references public.cash_accounts(id),
 notes text check(length(notes)<=2000),payload jsonb not null,
 created_at timestamptz not null default clock_timestamp(),creation_xid xid8 not null default pg_current_xact_id(),
 cash_movement_id uuid unique references public.cash_movements(id) deferrable initially deferred,result jsonb
);
alter table elara_private.customer_credit_operations_0111 enable row level security;
revoke all on elara_private.customer_credit_operations_0111 from public,anon,authenticated,service_role;
alter table elara_private.customer_credit_movements_0110
 add column direct_operation_id uuid references elara_private.customer_credit_operations_0111(id),
 add column actor_snapshot_0111 jsonb,
 alter column service_id drop not null,alter column payment_id drop not null,alter column receipt_id drop not null;
alter table elara_private.customer_credit_movements_0110 drop constraint customer_credit_movements_0110_kind_check;
alter table elara_private.customer_credit_movements_0110 add constraint customer_credit_movements_0110_kind_check
 check(kind in('generation','application','direct_deposit','refund'));
alter table elara_private.customer_credit_movements_0110 add constraint customer_credit_lineage_0111 check(
 (kind in('generation','application') and direct_operation_id is null and service_id is not null and payment_id is not null and receipt_id is not null and source='service_collection_0110') or
 (kind in('direct_deposit','refund') and direct_operation_id is not null and service_id is null and payment_id is null and receipt_id is null and source='direct_customer_credit_0111'));
create unique index customer_credit_direct_once_0111 on elara_private.customer_credit_movements_0110(direct_operation_id) where direct_operation_id is not null;

create function elara_private.credit_actor_0111() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('id',u.id,'reference',u.human_code,'label',concat_ws(' ',p.first_name,p.last_name),
 'context',public.current_active_context()) from public.app_users u join public.persons p on p.id=u.person_id
 where u.id=public.require_current_app_user()
$$;

-- Extend, rather than replace, the 0110 service authorization and customer lock.
create or replace function elara_private.guard_customer_credit_0110() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare r elara_private.customer_collection_receipts_0110%rowtype;d elara_private.customer_credit_operations_0111%rowtype;b jsonb;expected numeric;
begin
 if tg_op<>'INSERT' then raise exception 'Customer credit history is immutable.' using errcode='23514';end if;
 if new.kind in('generation','application') then
  select * into strict r from elara_private.customer_collection_receipts_0110 where id=new.receipt_id;
  if r.creation_xid<>pg_current_xact_id() or r.result is not null or r.actor_id is distinct from public.rls_current_app_user_id()
  or (new.customer_id,new.service_id,new.origin,new.actor_id) is distinct from (r.customer_id,r.service_id,r.origin,r.actor_id)
  then raise exception 'Credit requires the current authorized atomic collection.' using errcode='42501';end if;
 else
  perform public.require_admin_user();
  select * into strict d from elara_private.customer_credit_operations_0111 where id=new.direct_operation_id;
  if d.creation_xid<>pg_current_xact_id() or d.result is not null or d.actor_id is distinct from public.rls_current_app_user_id()
  or (new.customer_id,new.origin,new.actor_id,new.kind,new.amount) is distinct from (d.customer_id,d.origin,d.actor_id,d.kind,d.amount)
  then raise exception 'Direct credit requires the current authorized operation.' using errcode='42501';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('0110/customer/'||new.customer_id||'/'||new.origin,0));
 b:=elara_private.credit_balance_0110(new.customer_id,new.origin);
 expected:=(b->>'available')::numeric+case when new.kind in('generation','direct_deposit') then new.amount else -new.amount end;
 if new.balance_after<>expected or expected<0 then raise exception 'Invalid customer credit balance.' using errcode='23514';end if;
 new.actor_snapshot_0111:=elara_private.credit_actor_0111();
 return new;
end $$;

create function elara_private.guard_direct_credit_receipt_0111() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' or old.result is not null or old.creation_xid<>pg_current_xact_id()
 or (to_jsonb(new)-array['result','cash_movement_id']) is distinct from (to_jsonb(old)-array['result','cash_movement_id'])
 then raise exception 'Confirmed direct operations are immutable.' using errcode='23514';end if;
 return new;
end $$;
create trigger direct_credit_receipt_immutable_0111 before update or delete on elara_private.customer_credit_operations_0111
 for each row execute function elara_private.guard_direct_credit_receipt_0111();

create function elara_private.guard_direct_credit_cash_0111() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare d elara_private.customer_credit_operations_0111%rowtype;
begin
 if tg_op<>'INSERT' then
  if old.source_type='direct_customer_credit_0111' then raise exception 'Direct credit cash is immutable.' using errcode='23514';end if;
  if tg_op='DELETE' then return old;end if;return new;
 end if;
 if new.movement_category='reversal' and exists(select 1 from public.cash_movements where id=new.original_movement_id and source_type='direct_customer_credit_0111') then
  raise exception 'Direct credit cannot be reversed through a legacy cash operation.' using errcode='23514';end if;
 if new.source_type='direct_customer_credit_0111' then
  perform public.require_admin_user();
  select * into strict d from elara_private.customer_credit_operations_0111 where id=new.source_id;
  if d.creation_xid<>pg_current_xact_id() or d.result is not null or d.actor_id is distinct from public.rls_current_app_user_id()
  or (new.cash_account_id,new.amount,new.currency_code,new.created_by,new.movement_category,new.movement_type)
  is distinct from (d.cash_account_id,d.amount,'EUR',d.actor_id,'other',case when d.kind='direct_deposit' then 'inflow' else 'outflow' end)
  or new.service_id is not null or new.service_payment_id is not null or new.actor_driver_id is not null
  then raise exception 'Invalid direct credit cash lineage.' using errcode='42501';end if;
 end if;return new;
end $$;
create trigger aa_direct_credit_cash_0111 before insert or update or delete on public.cash_movements
 for each row execute function elara_private.guard_direct_credit_cash_0111();

create function elara_private.reconcile_direct_credit_0111() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare d elara_private.customer_credit_operations_0111%rowtype;
begin
 select * into strict d from elara_private.customer_credit_operations_0111 where id=new.id;
 if d.result is null or d.cash_movement_id is null or
 (select count(*) from public.cash_movements where source_type='direct_customer_credit_0111' and source_id=d.id and id=d.cash_movement_id)<>1 or
 (select count(*) from elara_private.customer_credit_movements_0110 where direct_operation_id=d.id)<>1
 then raise exception 'Incomplete direct credit transaction.' using errcode='23514';end if;
 return null;
end $$;
create constraint trigger direct_credit_atomic_0111 after insert or update on elara_private.customer_credit_operations_0111
 deferrable initially deferred for each row execute function elara_private.reconcile_direct_credit_0111();

create function public.get_customer_credit_management_context_0111(p_customer_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_admin_user();c public.customers%rowtype;a public.cash_accounts%rowtype;wallet jsonb;cash numeric;v text;customer_label text;
begin
 select * into c from elara_scoped.customers where id=p_customer_id and status in('active','new');
 if c.id is null or not exists(select 1 from elara_private.operation_origin where table_name='customers' and row_id=c.id and origin='real') then raise exception 'Customer unavailable in this operational scope.' using errcode='42501';end if;
 select * into a from elara_scoped.cash_accounts where account_type='central' and status='active' and currency_code='EUR'
 and exists(select 1 from elara_private.operation_origin where table_name='cash_accounts' and row_id=cash_accounts.id and origin='real');
 if a.id is null then raise exception 'Active central cash account unavailable.' using errcode='23503';end if;
 wallet:=elara_private.credit_balance_0110(c.id,'real');cash:=public.calculate_cash_account_balance(a.id);
 select coalesce(nullif(concat_ws(' ',p.first_name,p.last_name),''),coalesce(to_jsonb(co)->>'legal_name',to_jsonb(co)->>'name'),c.human_code) into customer_label
 from (values(1)) dummy(n) left join public.persons p on p.id=c.person_id left join public.companies co on co.id=c.company_id;
 v:=encode(extensions.digest(jsonb_build_array(wallet,a,c,public.current_active_context(),
 (select coalesce(jsonb_agg(jsonb_build_array(m.id,m.movement_type,m.amount,m.currency_code) order by m.id),'[]') from public.cash_movements m where m.cash_account_id=a.id))::text,'sha256'),'hex');
 return jsonb_build_object('contract','0111','customer_id',c.id,'customer_reference',c.human_code,'customer_label',customer_label,
 'available',wallet->>'available','credit_version',wallet->>'version','version',v,'method','cash','cash_account_id',a.id,'cash_account_label','Caja central',
 'cash_available',cash::text,'currency_code','EUR','actor',elara_private.credit_actor_0111());
end $$;

create function public.get_customer_credit_operation_receipt_0111(p_request_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_admin_user();d elara_private.customer_credit_operations_0111%rowtype;
begin
 select * into d from elara_private.customer_credit_operations_0111 where request_id=p_request_id and actor_id=actor;
 if not found then return null;end if;
 if not exists(select 1 from elara_scoped.customers where id=d.customer_id) then raise exception 'Customer unavailable.' using errcode='42501';end if;
 return d.result;
end $$;

create function public.manage_customer_credit_0111(p_request_id uuid,p_customer_id uuid,p_expected_version text,p_operation jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
#variable_conflict use_variable
declare actor uuid:=public.require_admin_user();d elara_private.customer_credit_operations_0111%rowtype;ctx jsonb;a uuid;n numeric;kind text;
 payload jsonb;wallet jsonb;balance numeric;cash uuid;movement uuid;result jsonb;ref text;
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required.' using errcode='0A000';end if;
 if p_request_id is null or p_customer_id is null or p_expected_version is null or length(p_expected_version)<>64 or
 jsonb_typeof(p_operation) is distinct from 'object' or p_operation-array['kind','amount','method','cash_account_id','notes']<>'{}'::jsonb or
 jsonb_typeof(p_operation->'amount') is distinct from 'string' or jsonb_typeof(p_operation->'kind') is distinct from 'string' or
 p_operation->>'method' is distinct from 'cash' or p_operation->>'kind' is null or p_operation->>'kind' not in('direct_deposit','refund') or
 (p_operation ? 'notes' and jsonb_typeof(p_operation->'notes') not in('string','null')) or length(p_operation->>'notes')>2000
 then raise exception 'Invalid explicit direct credit instruction.' using errcode='22023';end if;
 if p_operation->>'amount' !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then raise exception 'Exact positive monetary amount required.' using errcode='22023';end if;
 n:=(p_operation->>'amount')::numeric;kind:=p_operation->>'kind';a:=(p_operation->>'cash_account_id')::uuid;
 if n<=0 or n>999999999999.99 or a is null then raise exception 'Positive bounded amount and enabled account required.' using errcode='22023';end if;
 payload:=jsonb_build_object('customer_id',p_customer_id,'expected_version',p_expected_version,'operation',p_operation);
 perform pg_advisory_xact_lock(hashtextextended('0111/request/'||p_request_id,0));
 select * into d from elara_private.customer_credit_operations_0111 where request_id=p_request_id;
 if found then
  if d.actor_id is distinct from actor or d.payload is distinct from payload then raise exception 'Request key reused with different identity or instruction.' using errcode='23505';end if;
  if not exists(select 1 from elara_scoped.customers where id=d.customer_id) or d.result is null then raise exception 'Receipt unavailable.' using errcode='42501';end if;
  return d.result;
 end if;
 -- Same order as 0110/0109: cash account, then the shared customer-wallet lock.
 perform 1 from public.cash_accounts where id=a for no key update;
 perform pg_advisory_xact_lock(hashtextextended('0110/customer/'||p_customer_id||'/real',0));
 perform 1 from public.customers where id=p_customer_id for share;
 ctx:=public.get_customer_credit_management_context_0111(p_customer_id);
 if ctx->>'cash_account_id' is distinct from a::text then raise exception 'Financial account is not enabled.' using errcode='42501';end if;
 if ctx->>'version' is distinct from p_expected_version then raise exception 'Relevant financial data changed; refresh and confirm again.' using errcode='40001';end if;
 balance:=(ctx->>'available')::numeric;
 if kind='refund' and (n>balance or n>(ctx->>'cash_available')::numeric) then raise exception 'Insufficient customer credit or physical central cash.' using errcode='23514';end if;
 if kind='direct_deposit' and balance+n>999999999999.99 then raise exception 'Customer credit exceeds monetary limit.' using errcode='22023';end if;
 balance:=balance+case when kind='direct_deposit' then n else -n end;
 -- Register lazily in the first genuine operation, not during installation.
 -- Reuse ELARA's locked, transactional central allocator; UUIDs stay untouched.
 insert into public.human_code_counters(prefix,current_value,padding,is_active) values('SC',0,6,true) on conflict(prefix) do nothing;
 ref:=public.next_human_code('SC');
 insert into elara_private.customer_credit_operations_0111(request_id,human_code,actor_id,actor_snapshot,customer_id,origin,kind,amount,method,cash_account_id,notes,payload)
 values(p_request_id,ref,actor,ctx->'actor',p_customer_id,'real',kind,n,'cash',a,nullif(btrim(p_operation->>'notes'),''),payload) returning * into d;
 insert into public.cash_movements(cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,source_type,source_id,idempotency_key,description,metadata,created_by)
 values(a,case when kind='direct_deposit' then 'inflow' else 'outflow' end,'other',n,'EUR',d.created_at,'direct_customer_credit_0111',d.id,'0111/'||p_request_id,
 case when kind='direct_deposit' then 'Ingreso directo de saldo a favor: ' else 'Devolución de saldo a favor: ' end||ref,
 jsonb_build_object('contract','0111','customer_id',p_customer_id,'operation_id',d.id,'actor',ctx->'actor'),actor) returning id into cash;
 insert into elara_private.customer_credit_movements_0110(customer_id,origin,kind,amount,balance_after,currency_code,actor_id,source,direct_operation_id)
 values(p_customer_id,'real',kind,n,balance,'EUR',actor,'direct_customer_credit_0111',d.id) returning id into movement;
 result:=jsonb_build_object('contract','0111','request_id',p_request_id,'operation_id',d.id,'reference',ref,'customer_id',p_customer_id,'kind',kind,
 'amount',n::text,'balance_before',ctx->>'available','balance_after',balance::text,'method','cash','cash_account_id',a,'cash_account_label','Caja central',
 'cash_movement_id',cash,'credit_movement_id',movement,'created_at',d.created_at,'actor',ctx->'actor','notes',d.notes,'currency_code','EUR');
 update elara_private.customer_credit_operations_0111 set cash_movement_id=cash,result=result where id=d.id;
 perform public.secure_audit('payment','customers',p_customer_id,ctx->>'customer_reference',null,result,
 case when kind='direct_deposit' then 'Ingreso directo de saldo a favor' else 'Devolución de saldo a favor' end,
 jsonb_build_object('financial_contract','0111','request_key',p_request_id,'operation_id',d.id,'actor_snapshot',ctx->'actor','result',result),actor,null);
 return result;
end $$;

create or replace function public.get_customer_credit_history_0110(p_customer_id uuid,p_before bigint default null,p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_admin_user();wallet jsonb;items jsonb;
begin
 if p_limit is null or p_limit not between 1 and 50 or p_before is not null and p_before<1 then raise exception 'Bounded cursor required.' using errcode='22023';end if;
 if not exists(select 1 from elara_scoped.customers where id=p_customer_id) then raise exception 'Customer unavailable.' using errcode='42501';end if;
 wallet:=elara_private.credit_balance_0110(p_customer_id,'real');
 select coalesce(jsonb_agg(to_jsonb(x) order by (x.sequence)::bigint desc),'[]') into items from (
 select m.sequence::text sequence,m.id::text reference,m.kind,m.amount::text amount,
 (case when m.kind in('generation','direct_deposit') then m.amount else -m.amount end)::text signed_amount,m.balance_after::text balance_after,m.currency_code,
 m.service_id,s.human_code service_reference,m.payment_id,m.receipt_id,m.created_at,m.source,m.actor_id,
 coalesce(m.actor_snapshot_0111,jsonb_build_object('id',m.actor_id,'reference',u.human_code,'label',coalesce(u.human_code,m.actor_id::text),'context',audit.active_context,'historical_label_available',false)) actor,
 coalesce(d.method,case when m.kind='generation' then 'cash' else 'customer_credit' end) method,
 coalesce(d.cash_account_id,q.cash_account_id) cash_account_id,
 case when d.id is not null then 'Caja central' else a.name end cash_account_label,
 d.notes,d.id direct_operation_id,d.human_code operation_reference,
 coalesce(d.cash_movement_id,(q.result->>'cash_movement_id')::uuid) cash_movement_id,cm.human_code cash_movement_reference
 from elara_private.customer_credit_movements_0110 m
 left join elara_scoped.services s on s.id=m.service_id left join public.app_users u on u.id=m.actor_id
 left join elara_private.customer_collection_receipts_0110 q on q.id=m.receipt_id
 left join elara_private.customer_credit_operations_0111 d on d.id=m.direct_operation_id
 left join public.cash_accounts a on a.id=q.cash_account_id
 left join public.cash_movements cm on cm.id=coalesce(d.cash_movement_id,(q.result->>'cash_movement_id')::uuid)
 left join lateral(select al.active_context from public.audit_logs al where al.actor_app_user_id=m.actor_id and al.metadata->>'extension_contract'='0110' and al.metadata->'result'->>'receipt_id'=m.receipt_id::text order by al.occurred_at limit 1) audit on true
 where m.customer_id=p_customer_id and m.origin='real' and (m.service_id is null or s.id is not null) and (p_before is null or m.sequence<p_before)
 order by m.sequence desc limit p_limit) x;
 return jsonb_build_object('contract','0110','management_contract','0111','customer_id',p_customer_id,'available',wallet->>'available','version',wallet->>'version','items',items);
end $$;

revoke all on function elara_private.credit_actor_0111(),elara_private.guard_direct_credit_receipt_0111(),elara_private.guard_direct_credit_cash_0111(),elara_private.reconcile_direct_credit_0111() from public,anon,authenticated,service_role;
revoke all on function public.get_customer_credit_management_context_0111(uuid),public.get_customer_credit_operation_receipt_0111(uuid),public.manage_customer_credit_0111(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_customer_credit_management_context_0111(uuid),public.get_customer_credit_operation_receipt_0111(uuid),public.manage_customer_credit_0111(uuid,uuid,text,jsonb) to authenticated;
comment on table elara_private.customer_credit_operations_0111 is 'Atomic direct customer liability / central cash receipts; not service revenue. Fiscal treatment of advances remains undecided. Immutable after confirmation.';
commit;
