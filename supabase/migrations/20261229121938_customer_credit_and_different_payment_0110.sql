-- 0110: customer credit liability and explicit different cash payment. No backfill.
begin;
set local role postgres;set local lock_timeout='3s';set local statement_timeout='8s';set local search_path=pg_catalog;
-- 0110 source: additive customer liability ledger and atomic collection receipts.
create table elara_private.customer_collection_receipts_0110(
 id uuid primary key default extensions.gen_random_uuid(),actor_id uuid not null references public.app_users(id),
 request_key text not null,service_id uuid not null references public.services(id),customer_id uuid not null references public.customers(id),
 origin text not null check(origin in('real','qa')),created_at timestamptz not null default clock_timestamp(),
 creation_xid xid8 not null default pg_current_xact_id(),payload jsonb not null,
 cash_received numeric(14,2) not null check(cash_received>=0),credit_applied numeric(14,2) not null default 0 check(credit_applied>=0),
 cash_applied numeric(14,2) not null default 0 check(cash_applied>=0),cash_account_id uuid references public.cash_accounts(id),
 result jsonb,unique(actor_id,request_key)
);
create table elara_private.customer_credit_movements_0110(
 sequence bigint generated always as identity primary key,id uuid not null unique default extensions.gen_random_uuid(),
 customer_id uuid not null references public.customers(id),origin text not null check(origin in('real','qa')),
 kind text not null check(kind in('generation','application')),amount numeric(14,2) not null check(amount>0),
 balance_after numeric(14,2) not null check(balance_after>=0),currency_code text not null check(currency_code='EUR'),
 service_id uuid not null references public.services(id),payment_id uuid not null references public.service_payments(id) deferrable initially deferred,
 receipt_id uuid not null references elara_private.customer_collection_receipts_0110(id),
 actor_id uuid not null references public.app_users(id),created_at timestamptz not null default clock_timestamp(),
 source text not null default 'service_collection_0110',unique(receipt_id,kind),unique(payment_id,kind)
);
create index customer_credit_balance_0110 on elara_private.customer_credit_movements_0110(customer_id,origin,sequence desc);
alter table elara_private.customer_collection_receipts_0110 enable row level security;
alter table elara_private.customer_credit_movements_0110 enable row level security;
revoke all on elara_private.customer_collection_receipts_0110,elara_private.customer_credit_movements_0110 from public,anon,authenticated,service_role;
revoke all on sequence elara_private.customer_credit_movements_0110_sequence_seq from public,anon,authenticated,service_role;
alter table public.service_payments add column collection_receipt_id uuid references elara_private.customer_collection_receipts_0110(id);
alter table public.service_payments add column cash_received_amount numeric(14,2);
alter table public.service_payments drop constraint service_payments_method_check;
alter table public.service_payments add constraint service_payments_method_check check(payment_method in('cash','customer_credit'));
alter table public.service_payments drop constraint service_payments_amount_positive;
alter table public.service_payments add constraint service_payments_amount_positive check(amount>0 or
 (amount=0 and payment_method='cash' and cash_received_amount>0 and collection_receipt_id is not null));
alter table public.service_payments add constraint service_payments_credit_contract_0110 check(
 (collection_receipt_id is null and cash_received_amount is null and payment_method='cash') or
 (collection_receipt_id is not null and ((payment_method='cash' and cash_received_amount>0 and cash_received_amount>=amount)
 or (payment_method='customer_credit' and cash_received_amount is null and amount>0))));
-- Preserve the existing scoped predicate and invoker security while exposing
-- only the two additive payment columns already covered by the same row RLS.
create or replace view elara_scoped.service_payments with(security_invoker=true) as
 select p.* from public.service_payments p where elara_private.operation_row_visible('service_payments',p.id);

create function elara_private.credit_balance_0110(p_customer uuid,p_origin text) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('available',coalesce(x.balance_after,0)::text,'version',p_customer::text||'/'||p_origin||'/'||coalesce(x.sequence,0)::text)
 from (values(1)) dummy(n) left join lateral (
 select balance_after,sequence from elara_private.customer_credit_movements_0110
 where customer_id=p_customer and origin=p_origin order by sequence desc limit 1) x on true
$$;

create function elara_private.guard_customer_credit_0110() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare r elara_private.customer_collection_receipts_0110%rowtype;b jsonb;expected numeric;
begin
 if tg_op<>'INSERT' then raise exception 'Customer credit history is immutable.' using errcode='23514';end if;
 select * into strict r from elara_private.customer_collection_receipts_0110 where id=new.receipt_id;
 if r.creation_xid<>pg_current_xact_id() or r.result is not null or r.actor_id is distinct from public.rls_current_app_user_id()
 or (new.customer_id,new.service_id,new.origin,new.actor_id) is distinct from (r.customer_id,r.service_id,r.origin,r.actor_id)
 then raise exception 'Credit requires the current authorized atomic collection.' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('0110/customer/'||new.customer_id||'/'||new.origin,0));
 b:=elara_private.credit_balance_0110(new.customer_id,new.origin);
 expected:=(b->>'available')::numeric+case when new.kind='generation' then new.amount else -new.amount end;
 if new.balance_after<>expected or expected<0 then raise exception 'Invalid customer credit balance.' using errcode='23514';end if;
 return new;
end $$;
create trigger customer_credit_immutable_0110 before insert or update or delete on elara_private.customer_credit_movements_0110
 for each row execute function elara_private.guard_customer_credit_0110();

create function elara_private.guard_credit_receipt_0110() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' or tg_op='UPDATE' and (old.result is not null or old.creation_xid<>pg_current_xact_id()
 or (new.id,new.actor_id,new.request_key,new.service_id,new.customer_id,new.origin,new.creation_xid,new.payload,new.cash_received,new.created_at)
 is distinct from (old.id,old.actor_id,old.request_key,old.service_id,old.customer_id,old.origin,old.creation_xid,old.payload,old.cash_received,old.created_at))
 then raise exception 'Collection receipts are immutable.' using errcode='23514';end if;
 return new;
end $$;
create trigger customer_collection_immutable_0110 before update or delete on elara_private.customer_collection_receipts_0110
 for each row execute function elara_private.guard_credit_receipt_0110();

create function elara_private.validate_credit_payment_0110(p public.service_payments) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare r elara_private.customer_collection_receipts_0110%rowtype;f public.service_financials%rowtype;
begin
 select * into strict r from elara_private.customer_collection_receipts_0110 where id=p.collection_receipt_id;
 select * into strict f from public.service_financials where id=p.service_financial_id for update;
 if r.creation_xid<>pg_current_xact_id() or r.result is not null or r.actor_id is distinct from public.rls_current_app_user_id()
 or p.created_by<>r.actor_id or p.service_id<>r.service_id or f.service_id<>r.service_id or p.currency_code<>'EUR'
 or p.payment_status<>'completed' or f.pricing_status<>'finalized'
 or not exists(select 1 from elara_scoped.services s where s.id=r.service_id and s.customer_id=r.customer_id and s.operational_status='completed')
 or not exists(select 1 from elara_private.operation_origin o where o.table_name='services' and o.row_id=r.service_id and o.origin=r.origin)
 then raise exception 'Unauthorized credit-linked payment.' using errcode='42501';end if;
 if p.payment_method='cash' then
  if p.amount<>r.cash_applied or p.cash_received_amount<>r.cash_received or p.amount>f.pending_amount then raise exception 'Cash allocation mismatch.' using errcode='23514';end if;
 else
  if p.amount<>r.credit_applied or p.amount>f.pending_amount or not exists(select 1 from elara_private.customer_credit_movements_0110 m
   where m.receipt_id=r.id and m.payment_id=p.id and m.kind='application' and m.amount=p.amount)
  then raise exception 'Credit allocation mismatch.' using errcode='23514';end if;
 end if;
end $$;

create function elara_private.close_with_credit_0110(p_service uuid,p_key text,p_account uuid,p_driver boolean) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
#variable_conflict use_variable
declare actor uuid:=public.require_current_app_user();driver uuid;acc public.cash_accounts%rowtype;s public.services%rowtype;
 f public.service_financials%rowtype;r public.receivables%rowtype;q elara_private.customer_collection_receipts_0110%rowtype;
 wallet jsonb;available numeric;applied numeric;remaining numeric;physical numeric;cash_applied numeric;excess numeric;
 initial boolean;cash_payment uuid;credit_payment uuid;allocation uuid;movement uuid;result jsonb;reason text:='customer_different_payment';
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required.' using errcode='0A000';end if;
 if p_driver then driver:=elara_private.cash_close_driver(p_service);else perform public.require_admin_user();end if;
 perform pg_advisory_xact_lock(hashtextextended('0050/request/'||p_key,0));
 select * into strict q from elara_private.customer_collection_receipts_0110 where actor_id=actor and request_key=p_key;
 if q.creation_xid<>pg_current_xact_id() or q.service_id<>p_service or q.result is not null then raise exception 'Invalid collection instruction.' using errcode='42501';end if;
 if p_driver then select * into acc from elara_scoped.cash_accounts where driver_id=driver and account_type='driver' and status='active' for no key update;
 else select * into acc from elara_scoped.cash_accounts where id=p_account for no key update;end if;
 physical:=q.cash_received;
 if physical>0 and (acc.id is null or acc.status<>'active' or acc.currency_code<>'EUR' or
 p_driver and (acc.account_type<>'driver' or acc.driver_id is distinct from driver) or
 not p_driver and acc.account_type not in('central','administrative') and not(q.payload->>'kind'='overdue' and elara_private.overdue_custody_allowed_0104(p_service,acc.id))) then raise exception 'Cash custody unavailable.' using errcode='42501';end if;
 if not p_driver and acc.account_type='driver' and q.payload->>'kind'='overdue' then driver:=acc.driver_id;end if;
 perform pg_advisory_xact_lock(hashtextextended('0110/customer/'||q.customer_id||'/'||q.origin,0));
 select * into strict s from elara_scoped.services where id=p_service for update;
 select * into strict f from elara_scoped.service_financials where service_id=p_service for update;
 if s.customer_id<>q.customer_id or s.operational_status<>'completed' or f.pricing_status<>'finalized' or f.currency_code<>'EUR'
 then raise exception 'Completed service and finalized EUR price required.' using errcode='23514';end if;
 initial:=not exists(select 1 from public.audit_logs where entity_id=s.id and metadata->>'financial_contract'='0050' and metadata->>'initial_close'='true');
 if p_driver and not initial or f.pending_amount<=0 and not(initial and f.total_amount=0 and not exists(select 1 from public.service_payments where service_id=s.id))
 then raise exception 'Collection is already satisfied.' using errcode='23514';end if;
 if (q.payload->'financial'->>'expected_pending')::numeric is distinct from f.pending_amount
 then raise exception 'Service pending amount changed; refresh and confirm again.' using errcode='40001';end if;
 wallet:=elara_private.credit_balance_0110(q.customer_id,q.origin);available:=(wallet->>'available')::numeric;
 if (q.payload->'financial'->>'use_credit')::boolean then
  if q.payload->'financial'->>'expected_credit_version' is distinct from wallet->>'version'
  then raise exception 'Customer credit changed; refresh and confirm the updated amounts.' using errcode='40001';end if;
  applied:=least(available,f.pending_amount);
 else applied:=0;end if;
 remaining:=f.pending_amount-applied;
 if (q.payload->'financial'->>'different')::boolean is false and physical<>remaining then raise exception 'Ordinary payment must match the expressly confirmed remainder.' using errcode='22023';end if;
 cash_applied:=least(physical,remaining);excess:=physical-cash_applied;
 reason:=nullif(btrim(q.payload->'financial'->>'reason_code'),'');
 if remaining>physical and (reason is null or length(reason)>2000) then raise exception 'Reason required for outstanding debt.' using errcode='22023';end if;
 if remaining<=physical and q.payload->'financial'->>'reason_code' is not null then raise exception 'Unpaid reason forbidden for a satisfied service.' using errcode='22023';end if;
 if q.payload->>'kind'='driver' and q.payload->'close'->>'p_payment_reason' is distinct from reason then raise exception 'Inconsistent collection reason.' using errcode='22023';end if;
 update elara_private.customer_collection_receipts_0110 set credit_applied=applied,cash_applied=cash_applied,cash_account_id=case when physical>0 then acc.id end where id=q.id;
 select * into r from public.receivables where service_id=s.id and status in('open','partial','overdue') for update;
 if r.id is not null and r.pending_amount<>f.pending_amount then raise exception 'Receivable does not reconcile.' using errcode='23514';end if;
 if r.id is null and applied+cash_applied<f.pending_amount then
  insert into public.receivables(service_id,service_financial_id,customer_id,status,currency_code,original_amount,pending_amount,created_by,updated_by)
  values(s.id,f.id,s.customer_id,'open','EUR',f.pending_amount,f.pending_amount,actor,actor) returning * into r;
 end if;
 update public.service_financials set updated_by=actor where id=f.id;
 if applied>0 then
  credit_payment:=extensions.gen_random_uuid();
  insert into elara_private.customer_credit_movements_0110(customer_id,origin,kind,amount,balance_after,currency_code,service_id,payment_id,receipt_id,actor_id)
  values(s.customer_id,q.origin,'application',applied,available-applied,'EUR',s.id,credit_payment,q.id,actor);
  insert into public.service_payments(id,service_id,service_financial_id,payment_method,payment_status,amount,currency_code,paid_at,idempotency_key,created_by,updated_by,collection_receipt_id)
  values(credit_payment,s.id,f.id,'customer_credit','completed',applied,'EUR',clock_timestamp(),'0110:credit:'||q.id,actor,actor,q.id);
  select id into strict allocation from public.service_payment_allocations where payment_id=credit_payment;
  if r.id is not null then insert into public.receivable_allocations(receivable_id,payment_id,service_payment_allocation_id,allocated_amount,created_by) values(r.id,credit_payment,allocation,applied,actor);end if;
 end if;
 if physical>0 then
  cash_payment:=extensions.gen_random_uuid();
  insert into public.service_payments(id,service_id,service_financial_id,payment_method,payment_status,amount,currency_code,paid_at,idempotency_key,created_by,updated_by,collection_receipt_id,cash_received_amount)
  values(cash_payment,s.id,f.id,'cash','completed',cash_applied,'EUR',clock_timestamp(),'0110:cash:'||q.id,actor,actor,q.id,physical);
  if r.id is not null and cash_applied>0 then
   select id into strict allocation from public.service_payment_allocations where payment_id=cash_payment;
   insert into public.receivable_allocations(receivable_id,payment_id,service_payment_allocation_id,allocated_amount,created_by) values(r.id,cash_payment,allocation,cash_applied,actor);
  end if;
  insert into public.cash_movements(cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,service_id,service_payment_id,source_type,source_id,idempotency_key,description,created_by,actor_driver_id)
  values(acc.id,'inflow','service_payment',physical,'EUR',clock_timestamp(),s.id,cash_payment,'service_payment',cash_payment,'0110:cash-movement:'||q.id,'Efectivo físico recibido; aplicación y saldo separados',actor,driver) returning id into movement;
  if excess>0 then insert into elara_private.customer_credit_movements_0110(customer_id,origin,kind,amount,balance_after,currency_code,service_id,payment_id,receipt_id,actor_id)
   values(s.customer_id,q.origin,'generation',excess,available-applied+excess,'EUR',s.id,cash_payment,q.id,actor);end if;
 end if;
 select * into strict f from public.service_financials where id=f.id;
 result:=jsonb_build_object('contract','0110','service_id',s.id,'receipt_id',q.id,'payment_result',case when f.total_amount=0 then 'no_charge' when f.pending_amount=0 then 'full' when f.paid_amount=0 then 'unpaid' else 'partial' end,
 'amount_received',physical,'credit_applied',applied,'credit_generated',excess,'credit_remaining',available-applied+excess,'total_amount',f.total_amount,'paid_amount',f.paid_amount,'pending_amount',f.pending_amount,
 'currency_code','EUR','payment_id',cash_payment,'credit_payment_id',credit_payment,'cash_movement_id',movement,'cash_account_id',case when physical>0 then acc.id end,'receivable_id',r.id,'financial_close','resolved');
 update elara_private.customer_collection_receipts_0110 set result=result where id=q.id;
 perform public.secure_audit('payment','services',s.id,s.human_code,null,result,reason,jsonb_build_object('financial_contract','0050','extension_contract','0110','request_key',p_key,'fingerprint',encode(extensions.digest(q.payload::text,'sha256'),'hex'),'initial_close',initial,'result',result),actor,driver);
 return result;
end $$;

create function elara_private.prepare_credit_collection_0110(p_service uuid,p_key text,p_payload jsonb) returns elara_private.customer_collection_receipts_0110
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_current_app_user();s public.services%rowtype;q elara_private.customer_collection_receipts_0110%rowtype;cash numeric;org text;fin jsonb:=p_payload->'financial';
begin
 if p_key is null or length(p_key) not between 1 and 160 or jsonb_typeof(fin)<>'object'
 or fin-array['use_credit','different','cash_received','expected_credit_version','expected_pending','reason_code']<>'{}'::jsonb
 or (fin ? 'reason_code' and jsonb_typeof(fin->'reason_code') not in('string','null'))
 or jsonb_typeof(fin->'use_credit') is distinct from 'boolean' or jsonb_typeof(fin->'different') is distinct from 'boolean'
 then raise exception 'Explicit credit and different-payment choices required.' using errcode='22023';end if;
 cash:=(fin->>'cash_received')::numeric;
 if cash is null or cash::text in('NaN','Infinity','-Infinity') or cash<0 or cash>999999999999.99 or cash<>round(cash,2)
 or fin->>'expected_pending' is null or (fin->>'expected_pending')::numeric<0 or (fin->>'expected_pending')::numeric<>round((fin->>'expected_pending')::numeric,2)
 then raise exception 'Exact nonnegative cash amount required.' using errcode='22023';end if;
 select * into strict s from elara_scoped.services where id=p_service;
 select origin into org from elara_private.operation_origin where table_name='services' and row_id=s.id;
 if org is distinct from 'real' or not exists(select 1 from elara_private.operation_origin where table_name='customers' and row_id=s.customer_id and origin=org)
 then raise exception 'REAL/QA crossing is forbidden.' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('0110/request/'||actor||'/'||p_key,0));
 select * into q from elara_private.customer_collection_receipts_0110 where actor_id=actor and request_key=p_key;
 if found then if q.payload<>p_payload or q.service_id<>p_service then raise exception 'Request key reused.' using errcode='23505';end if;return q;end if;
 insert into elara_private.customer_collection_receipts_0110(actor_id,request_key,service_id,customer_id,origin,payload,cash_received)
 values(actor,p_key,s.id,s.customer_id,org,p_payload,cash) returning * into q;
 return q;
end $$;

create function public.driver_complete_service_credit_0110(p_close jsonb,p_financial jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_current_app_user();s uuid:=(p_close->>'p_service_id')::uuid;k uuid:=(p_close->>'p_request_key')::uuid;
 d uuid;q elara_private.customer_collection_receipts_0110%rowtype;r jsonb;
begin
 d:=elara_private.authorize_service_price_lifecycle(s);
 if d is null or d is distinct from public.rls_current_driver_id() or k is null then raise exception 'Executing driver required.' using errcode='42501';end if;
 if p_close->>'p_mode' is distinct from 'full' or (p_close->>'p_received')::numeric is distinct from (p_financial->>'cash_received')::numeric
 then raise exception 'Collection payload mismatch.' using errcode='22023';end if;
 q:=elara_private.prepare_credit_collection_0110(s,'0071:'||k,jsonb_build_object('kind','driver','close',p_close,'financial',p_financial));
 r:=public.driver_complete_service_ordinary(p_close);
 if r->'cash'->>'contract' is distinct from '0110' then raise exception 'Incompatible legacy request; reconcile.' using errcode='23505';end if;
 return r||jsonb_build_object('validation_contract','0110');
end $$;

create function public.close_driver_service_credit_0110(p_service_id uuid,p_request_key uuid,p_financial jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_current_app_user();q elara_private.customer_collection_receipts_0110%rowtype;
begin
 perform elara_private.cash_close_driver(p_service_id);
 if p_request_key is null then raise exception 'Request key required.' using errcode='22023';end if;
 q:=elara_private.prepare_credit_collection_0110(p_service_id,'0110:'||p_request_key,jsonb_build_object('kind','driver_financial','financial',p_financial));
 if q.result is not null then return q.result;end if;
 return public.close_driver_service_financial(p_service_id,'full',q.cash_received,q.request_key,null,null);
end $$;

create function public.close_admin_service_credit_0110(p_service_id uuid,p_request_key uuid,p_cash_account_id uuid,p_financial jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_admin_user();q elara_private.customer_collection_receipts_0110%rowtype;r jsonb;
begin
 if p_request_key is null then raise exception 'Request key required.' using errcode='22023';end if;
 q:=elara_private.prepare_credit_collection_0110(p_service_id,'0110:'||p_request_key,jsonb_build_object('kind','admin','account',p_cash_account_id,'financial',p_financial));
 if q.result is not null then return q.result;end if;
 r:=public.close_admin_service_financial(p_service_id,'full',q.cash_received,p_cash_account_id,q.request_key,null,null);
 return r;
end $$;

create function public.resolve_overdue_service_credit_0110(p_request_key uuid,p_service_id uuid,p_expected_version text,p_resolution jsonb,p_financial jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_admin_user();q elara_private.customer_collection_receipts_0110%rowtype;r jsonb;
begin
 if p_request_key is null or p_resolution->>'outcome' is distinct from 'performed'
 or (p_resolution->>'received')::numeric is distinct from (p_financial->>'cash_received')::numeric
 then raise exception 'Performed collection and matching cash required.' using errcode='22023';end if;
 q:=elara_private.prepare_credit_collection_0110(p_service_id,'0104:'||p_request_key,jsonb_build_object('kind','overdue','version',p_expected_version,'resolution',p_resolution,'financial',p_financial));
 r:=public.resolve_overdue_service(p_request_key,p_service_id,p_expected_version,p_resolution);
 return r||jsonb_build_object('validation_contract','0110');
end $$;

create function public.get_customer_collection_receipt_0110(p_service_id uuid,p_request_key uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_current_app_user();q elara_private.customer_collection_receipts_0110%rowtype;r jsonb;
begin
 perform elara_private.authorize_service_price_lifecycle(p_service_id);
 select * into q from elara_private.customer_collection_receipts_0110 where actor_id=actor and service_id=p_service_id
 and request_key in('0071:'||p_request_key,'0110:'||p_request_key,'0104:'||p_request_key);
 if not found or q.result is null then return jsonb_build_object('status','not_found');end if;
 if q.payload->>'kind'='driver' then
  r:=public.get_driver_collection_close_receipt(p_service_id,p_request_key);
  return jsonb_build_object('status','confirmed','result',(r->'result')||jsonb_build_object('validation_contract','0110'));
 end if;
 return jsonb_build_object('status','confirmed','result',q.result);
end $$;

create function public.get_customer_credit_history_0110(p_customer_id uuid,p_before bigint default null,p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_admin_user();wallet jsonb;items jsonb;
begin
 if p_limit is null or p_limit not between 1 and 50 or p_before is not null and p_before<1 then raise exception 'Bounded cursor required.' using errcode='22023';end if;
 if not exists(select 1 from elara_scoped.customers where id=p_customer_id) then raise exception 'Customer unavailable.' using errcode='42501';end if;
 wallet:=elara_private.credit_balance_0110(p_customer_id,'real');
 select coalesce(jsonb_agg(to_jsonb(x) order by (x.sequence)::bigint desc),'[]') into items from (
 select m.sequence::text sequence,m.id::text reference,m.kind,m.amount::text amount,m.balance_after::text balance_after,m.currency_code,
 m.service_id,s.human_code service_reference,m.payment_id,m.receipt_id,m.created_at,m.source
 from elara_private.customer_credit_movements_0110 m join elara_scoped.services s on s.id=m.service_id
 where m.customer_id=p_customer_id and m.origin='real' and (p_before is null or m.sequence<p_before) order by m.sequence desc limit p_limit) x;
 return jsonb_build_object('contract','0110','customer_id',p_customer_id,'available',wallet->>'available','version',wallet->>'version','items',items);
end $$;

create function elara_private.protect_credit_economics_0110() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_table_name='service_payments' then
  if old.collection_receipt_id is not null or (new.collection_receipt_id,new.cash_received_amount) is distinct from (old.collection_receipt_id,old.cash_received_amount)
  then raise exception 'Credit-linked collection requires a dedicated audited correction; legacy reversal is incompatible.' using errcode='23514';end if;
 elsif new.movement_category='reversal' and exists(select 1 from public.cash_movements m join public.service_payments p on p.id=m.service_payment_id where m.id=new.original_movement_id and p.collection_receipt_id is not null)
 then raise exception 'Credit-linked cash cannot be refunded or reversed through legacy contracts.' using errcode='23514';end if;
 return new;
end $$;
create trigger aa_credit_payment_immutable_0110 before update on public.service_payments for each row execute function elara_private.protect_credit_economics_0110();
create trigger aa_credit_cash_reversal_0110 before insert on public.cash_movements for each row execute function elara_private.protect_credit_economics_0110();


do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='elara_private.cash_service_close(uuid,text,numeric,text,text,text,uuid,boolean,timestamp with time zone,text,uuid)'::regprocedure) is distinct from '11d62ea771efc5e21bbaa936c4cb1b6765a32ea8f9239e481d480ebd444c9666' then raise exception '0110 dependency changed: cash_service_close';end if;end $pin$;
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
 if exists(select 1 from elara_private.customer_collection_receipts_0110 q where q.actor_id=public.rls_current_app_user_id() and q.request_key=p_key and q.service_id=p_service and q.creation_xid=pg_current_xact_id() and q.result is null) then
 return elara_private.close_with_credit_0110(p_service,p_key,p_account,p_driver_mode);end if;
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

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='elara_private.cash_close_overdue_0104(uuid,text,numeric,text,text,text,uuid,boolean,timestamp with time zone,text,uuid)'::regprocedure) is distinct from '6b9cbf059f33270553060b677cb67a00ded85b8c13a61190f21e8fa16e3e92b5' then raise exception '0110 dependency changed: cash_close_overdue_0104';end if;end $pin$;
CREATE OR REPLACE FUNCTION elara_private.cash_close_overdue_0104(p_service uuid, p_result text, p_amount numeric, p_key text, p_reason text, p_notes text, p_account uuid, p_driver_mode boolean, p_paid_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_reference text DEFAULT NULL::text, p_receivable uuid DEFAULT NULL::uuid)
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
 if exists(select 1 from elara_private.customer_collection_receipts_0110 q where q.actor_id=public.rls_current_app_user_id() and q.request_key=p_key and q.service_id=p_service and q.creation_xid=pg_current_xact_id() and q.result is null) then
 return elara_private.close_with_credit_0110(p_service,p_key,p_account,p_driver_mode);end if;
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
   (not p_driver_mode and not elara_private.overdue_custody_allowed_0104(p_service,p_account)) or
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

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.validate_service_payment_integrity()'::regprocedure) is distinct from '3308531aa0910436363e869ba914816b37faa5696a57f074c9f8460c3e8cf146' then raise exception '0110 dependency changed: validate_service_payment_integrity';end if;end $pin$;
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
 if tg_op='INSERT' and new.collection_receipt_id is not null then perform elara_private.validate_credit_payment_0110(new);return new;end if;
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

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.validate_cash_movement_integrity()'::regprocedure) is distinct from 'd1711cfa0c899ca11e88671da2860814f6fb92a664ab6a176dd2777af0cb0593' then raise exception '0110 dependency changed: validate_cash_movement_integrity';end if;end $pin$;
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

    if coalesce(v_service_payment.cash_received_amount,v_service_payment.amount) <> new.amount or v_service_payment.currency_code <> new.currency_code then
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

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.ensure_completed_service_payment_allocation()'::regprocedure) is distinct from '5bac82a6f451ff01ec6e5034f3e8434f1df518f54d28a156139f8f3574c78b90' then raise exception '0110 dependency changed: ensure_completed_service_payment_allocation';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.ensure_completed_service_payment_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.payment_status = 'completed' and new.amount>0 then
    insert into public.service_payment_allocations (
      payment_id,
      service_financial_id,
      allocated_amount,
      created_by
    )
    values (
      new.id,
      new.service_financial_id,
      new.amount,
      new.created_by
    )
    on conflict (payment_id, service_financial_id) do nothing;
  end if;

  return new;
end;
$function$
;

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.get_service_price_lifecycle(uuid)'::regprocedure) is distinct from '35ef27e0e4f323d0da0a76edc84a57c0c83542b48da97d69ae20829a14de24c4' then raise exception '0110 dependency changed: get_service_price_lifecycle';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.get_service_price_lifecycle(p_service_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare f public.service_financials%rowtype;e elara_private.service_original_estimates%rowtype;c elara_private.driver_price_confirmations%rowtype;begin
 perform elara_private.authorize_service_price_lifecycle(p_service_id);
 select * into strict f from public.service_financials where service_id=p_service_id;
 select * into e from elara_private.service_original_estimates where service_id=p_service_id;
 select * into c from elara_private.driver_price_confirmations where service_id=p_service_id;
 return jsonb_build_object('customer_credit',elara_private.credit_balance_0110((select customer_id from elara_scoped.services where id=p_service_id),'real'),'service_id',p_service_id,'operational_status',(select operational_status from public.services where id=p_service_id),
  'pricing_status',f.pricing_status,'currency_code',f.currency_code,'planned_total',case when f.pricing_status='draft' then f.agreed_total_amount else coalesce(c.planned_total,e.total) end,
  'original_planned_total',e.total,'final_total',case when f.pricing_status='finalized' then f.total_amount end,
  'difference',case when f.pricing_status='finalized' and e.total is not null then f.total_amount-e.total end,
  'change_reason',c.reason,'confirmed_by_driver',c.driver_id,'confirmed_at',c.confirmed_at,'tax_point_at',f.tax_point_at,
  'base',case when f.pricing_status='finalized' then f.taxable_base_amount end,'tax',case when f.pricing_status='finalized' then f.tax_amount end,
  'rate',case when f.pricing_status='finalized' then f.tax_rate end,
  'blocked_reason',case when exists(select 1 from public.service_payments where service_id=p_service_id) then 'Existen pagos: requiere revisión fiscal específica.'
    when exists(select 1 from elara_private.service_tax_reviews where service_id=p_service_id) and f.pricing_status='draft' then 'Existe una revisión fiscal previa: requiere conciliación administrativa.' end);
end $function$
;

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.get_service_financial_close_context(uuid)'::regprocedure) is distinct from 'fd99522719af5913e959805d5504b2f9942b17760fd95a5984368abc31324d5a' then raise exception '0110 dependency changed: get_service_financial_close_context';end if;end $pin$;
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
 return jsonb_build_object('collection_summary',(select jsonb_build_object('cash_received',coalesce(sum(coalesce(p.cash_received_amount,p.amount)) filter(where p.payment_method='cash'),0),'credit_applied',coalesce(sum(p.amount) filter(where p.payment_method='customer_credit'),0),'credit_generated',coalesce(sum(coalesce(p.cash_received_amount,p.amount)-p.amount) filter(where p.payment_method='cash' and p.collection_receipt_id is not null),0)) from elara_scoped.service_payments p where p.service_id=p_service_id and p.payment_status='completed'),'customer_credit',elara_private.credit_balance_0110((select customer_id from elara_scoped.services where id=p_service_id),'real'),'service_id',p_service_id,'operational_status',v_service.operational_status,'pricing_status',v_fin.pricing_status,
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

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.resolve_overdue_service(uuid,uuid,text,jsonb)'::regprocedure) is distinct from '97b68157904736dac86d301e57ae7e97231049f0f776275f730fb3dc90c27f83' then raise exception '0110 dependency changed: resolve_overdue_service';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.resolve_overdue_service(p_request_key uuid, p_service_id uuid, p_expected_version text, p_resolution jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=public.require_admin_user();ctx jsonb;s public.services%rowtype;a public.service_assignments%rowtype;
 prior elara_private.overdue_service_resolutions_0104%rowtype;args jsonb;outcome text;why text;started timestamptz;finished timestamptz;
 total numeric;received numeric;stops integer;account uuid;review jsonb;price jsonb;cash jsonb;policy uuid;mode text;result jsonb;closure uuid;
begin
 perform elara_private.service_pricing_transaction_guard();
 if p_request_key is null or p_resolution is null or jsonb_typeof(p_resolution)<>'object'
 or p_resolution-array['outcome','reason','started_at','finished_at','service_date','start_estimated','finish_estimated','estimate_reason','stop_count','total','received','custody_account_id','ordinary_no_advance','confirmed']<>'{}'::jsonb then
 raise exception 'Invalid resolution payload.' using errcode='22023';end if;
 outcome:=p_resolution->>'outcome';why:=btrim(p_resolution->>'reason');
 if outcome is null or outcome not in('performed','not_performed','no_show','cancelled') or length(coalesce(why,'')) not between 10 and 2000
 or p_resolution->'confirmed' is distinct from 'true'::jsonb then raise exception 'Explicit confirmation and reason required.' using errcode='22023';end if;
 args:=jsonb_build_array(p_service_id,p_expected_version,p_resolution);
 perform pg_advisory_xact_lock(660066,1);perform elara_private.vehicle_operation_gate();
 perform pg_advisory_xact_lock(hashtextextended('0104/'||actor::text||'/'||p_request_key::text,0));
 select * into prior from elara_private.overdue_service_resolutions_0104 where actor_id=actor and request_key=p_request_key;
 if found then if prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;end if;
 -- Same financial request -> account -> service -> finance order as 0050/0090.
 perform pg_advisory_xact_lock(hashtextextended('0050/request/'||'0104:'||p_request_key::text,0));
 account:=nullif(p_resolution->>'custody_account_id','')::uuid;
 if account is not null then
 perform 1 from public.app_users u where u.id=actor or u.person_id in(select person_id from public.drivers where id=(select driver_id from public.cash_accounts where id=account)) or u.id=(select responsible_user_id from public.cash_accounts where id=account) order by u.id for share nowait;
 perform 1 from public.user_roles where user_id in(select u.id from public.app_users u where u.id=actor or u.id=(select responsible_user_id from public.cash_accounts where id=account) or u.person_id in(select person_id from public.drivers where id=(select driver_id from public.cash_accounts where id=account))) order by id for share nowait;
 perform 1 from public.drivers where id=(select driver_id from public.cash_accounts where id=account) order by id for share nowait;
 perform 1 from public.cash_accounts where id=account for no key update;
 end if;
 select * into s from elara_scoped.services where id=p_service_id for update;
 if not found then raise exception 'Service not found.' using errcode='23503';end if;
 perform 1 from public.service_assignments where service_id=s.id order by id for update;
 perform 1 from public.service_financials where service_id=s.id for update;
 ctx:=public.get_overdue_service_resolution_context(s.id);
 if ctx->>'version' is distinct from p_expected_version then raise exception 'Service changed; refresh.' using errcode='40001';end if;
 if (ctx->'capabilities'->>'not_performed')::boolean is distinct from true then raise exception '%',ctx->>'blocker' using errcode='23514';end if;
 if outcome='performed' then
 if (ctx->'capabilities'->>'performed')::boolean is distinct from true then raise exception '%',ctx->>'execution_blocker' using errcode='23514';end if;
 select * into strict a from public.service_assignments where id=(ctx->'assignment'->>'id')::uuid;
 started:=(p_resolution->>'started_at')::timestamptz;finished:=(p_resolution->>'finished_at')::timestamptz;
 total:=(p_resolution->>'total')::numeric;received:=(p_resolution->>'received')::numeric;stops:=(p_resolution->>'stop_count')::integer;
 if started is null or finished is null or not isfinite(started) or not isfinite(finished) or started>finished or finished>clock_timestamp()
 or a.accepted_at>started or a.assigned_at>started or (started at time zone 'Europe/Madrid')::date is distinct from (p_resolution->>'service_date')::date
 or p_resolution->'start_estimated' not in('true'::jsonb,'false'::jsonb) or p_resolution->'finish_estimated' not in('true'::jsonb,'false'::jsonb)
 or p_resolution->'start_estimated' is null or p_resolution->'finish_estimated' is null
 or (p_resolution->'start_estimated'='true'::jsonb or p_resolution->'finish_estimated'='true'::jsonb) and length(btrim(coalesce(p_resolution->>'estimate_reason',''))) not between 10 and 2000
 then raise exception 'Coherent performance times, precision and evidence required.' using errcode='22023';end if;
 if total is null or received is null or total::text in('NaN','Infinity','-Infinity') or received::text in('NaN','Infinity','-Infinity')
 or total<0 or total>999999999999.99 or total<>round(total,2) or received<0 or (received>total and not exists(select 1 from elara_private.customer_collection_receipts_0110 q where q.actor_id=actor and q.request_key='0104:'||p_request_key and q.creation_xid=pg_current_xact_id() and q.result is null)) or received<>round(received,2)
 or stops is null or stops<0 or stops>100 or p_resolution->'ordinary_no_advance' is distinct from 'true'::jsonb then raise exception 'Exact amounts, stops and ordinary/no-advance confirmation required.' using errcode='22023';end if;
 if received>0 and (account is null or not elara_private.overdue_custody_allowed_0104(s.id,account)) then raise exception 'Custodian is not authorized.' using errcode='42501';end if;
 if received=0 and account is not null then raise exception 'No cash means no custody.' using errcode='22023';end if;
 if s.service_type not in('transfer','point_to_point','airport','long_distance','pets') then raise exception 'Special fiscal treatment requires review.' using errcode='23514';end if;
 closure:=extensions.gen_random_uuid();
 update public.services set operational_status='completed',updated_by=actor where id=s.id;
 update public.service_assignments set assignment_status='ended',ended_at=finished,ended_by=actor where id=a.id;
 insert into public.service_closures(id,service_id,assignment_id,closure_type,closed_at,closed_by_user_id,reason_code,reason_details,created_by)
 values(closure,s.id,a.id,'completed',finished,actor,'administrative_regularization',why,actor);
 review:=elara_private.review_overdue_tax_0104(extensions.gen_random_uuid(),s.id,finished,why,
 '0104 administrative attestation; request='||p_request_key||'; closure='||closure||'; actual/estimated precision recorded in immutable resolution',true,null);
 select id into policy from elara_private.service_tax_policies where effective_from<=finished order by effective_from desc limit 1;
 if policy is null then raise exception 'No documented VAT covers the performance.' using errcode='23514';end if;
 price:=public.admin_finalize_service_total(extensions.gen_random_uuid(),s.id,total,policy,why,(review->>'id')::uuid);
 mode:=case when total=0 then 'no_charge' when received=total then 'full' when received=0 then 'unpaid' else 'partial' end;
 cash:=elara_private.cash_close_overdue_0104(s.id,mode,received,'0104:'||p_request_key::text,'administrative_regularization',why,account,false,null,null,null);
 -- Verify the unchanged dated v3/v4 entitlement; no settlement is generated.
 if total>0 and elara_private.execution_entitlement_0089(s.id,a.driver_id) is null then raise exception 'Economic entitlement unavailable.' using errcode='23514';end if;
 else
 if p_resolution-array['outcome','reason','confirmed']<>'{}'::jsonb then raise exception 'No financial or performance fields for non-performance.' using errcode='22023';end if;
 if outcome='cancelled' then perform public.cancel_service(s.id,'administrative_regularization',why);
 else
 update public.services set operational_status=outcome,updated_by=actor where id=s.id;
 insert into public.service_closures(service_id,assignment_id,closure_type,closed_at,closed_by_user_id,reason_code,reason_details,created_by)
 values(s.id,(ctx->'assignment'->>'id')::uuid,outcome,clock_timestamp(),actor,'administrative_regularization',why,actor);
 update public.service_assignments set assignment_status='cancelled',ended_at=clock_timestamp(),ended_by=actor where service_id=s.id and ended_at is null and assignment_status in('pending_acceptance','accepted','reassignment_required');
 end if;
 end if;
 result:=jsonb_build_object('contract','0104','persisted',true,'service_id',s.id,'request_key',p_request_key,'outcome',outcome,
 'operational_status',case when outcome='performed' then 'completed' else outcome end,'recorded_at',clock_timestamp(),'performance',case when outcome='performed' then p_resolution end,'price',price,'cash',cash);
 insert into elara_private.overdue_service_resolutions_0104(service_id,actor_id,request_key,payload,previous_state,result) values(s.id,actor,p_request_key,args,ctx,result);
 perform public.secure_audit('update','services',s.id,s.human_code,to_jsonb(s),result,why,
 jsonb_build_object('operation','overdue_service_resolution_0104','request_key',p_request_key,'original_schedule',s.scheduled_start_at,'recorded_separately',true),actor,null);
 return result;
end $function$
;

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.get_receivable_cash_context(uuid)'::regprocedure) is distinct from '94f54963c207274bbf8c3ffe4ac3119fa9ba546614eeeef7fe758b7eadb15f5d' then raise exception '0110 dependency changed: get_receivable_cash_context';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.get_receivable_cash_context(p_receivable_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare r public.receivables%rowtype; f public.service_financials%rowtype; s public.services%rowtype; accounts jsonb; payments jsonb; execution jsonb; valid boolean;begin
 if not elara_private.can_collect_receivable(p_receivable_id) then raise exception 'Debt unavailable.' using errcode='42501';end if;
 select * into strict r from public.receivables where id=p_receivable_id;
 select * into strict s from public.services where id=r.service_id;
 select * into strict f from public.service_financials where id=r.service_financial_id and service_id=s.id;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'code',p.human_code,'amount',p.amount,'status',p.payment_status,'paid_at',p.paid_at) order by p.id),'[]') into payments from public.service_payments p where service_id=s.id;
 select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') into execution from public.service_closures c where service_id=s.id and closure_type='completed';
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'label',a.name,'person_id',p.id,'receiver',concat_ws(' ',p.first_name,p.last_name)) order by a.id),'[]') into accounts
 from public.cash_accounts a left join public.drivers d on d.id=a.driver_id left join public.app_users u on u.id=a.responsible_user_id
 join public.persons p on p.id=case when a.account_type='driver' then d.person_id else u.person_id end
 where a.status='active' and a.account_type in ('driver','administrative') and a.currency_code=f.currency_code
 and elara_private.operation_row_visible('cash_accounts',a.id)
 and (select origin from elara_private.operation_origin where table_name='cash_accounts' and row_id=a.id)=(select origin from elara_private.operation_origin where table_name='services' and row_id=s.id)
 and elara_private.can_receive_receivable_cash(p_receivable_id,a.id);
 valid:=s.operational_status='completed' and s.deleted_at is null and f.pricing_status='finalized' and r.status in ('open','overdue','partial')
  and r.customer_id=s.customer_id and r.pending_amount=f.pending_amount and r.pending_amount>0 and r.currency_code=f.currency_code and jsonb_array_length(execution)=1
  and not exists(select 1 from public.service_payments p where service_id=s.id and (p.payment_status='pending' or (p.payment_status='completed' and
   ((select count(*) from public.service_payment_allocations a where a.payment_id=p.id and a.allocated_amount=p.amount)<>1 or
    (p.payment_method='cash' and (select count(*) from public.cash_movements m where m.service_payment_id=p.id and m.movement_type='inflow' and m.movement_category='service_payment' and m.amount=coalesce(p.cash_received_amount,p.amount) and m.service_id=s.id and m.currency_code=f.currency_code)<>1)))))
  and exists(select 1 from public.service_closures c join public.service_assignments a on a.id=c.assignment_id
   where c.service_id=s.id and c.closure_type='completed' and a.service_id=s.id and a.driver_id=c.closed_by_driver_id
   and a.assignment_status='ended' and a.accepted_at is not null and a.accepted_by_driver_id=c.closed_by_driver_id and a.ended_at is not null)
  and not exists(select 1 from public.receivables x where x.service_id=s.id and x.id<>r.id and x.status in ('open','partial','overdue'));
 return jsonb_build_object('contract','0080','receivable_id',r.id,'code',r.human_code,'service_id',s.id,'service_code',s.human_code,'customer_id',s.customer_id,
 'customer',coalesce((select concat_ws(' ',p.first_name,p.last_name) from public.customers c join public.persons p on p.id=c.person_id where c.id=s.customer_id),(select co.legal_name from public.customers c join public.companies co on co.id=c.company_id where c.id=s.customer_id)),
 'custody_contract','0083','status',r.status,'total',f.total_amount,'paid',f.paid_amount,'pending',r.pending_amount,'currency',f.currency_code,'pricing_status',f.pricing_status,
 'payments',payments,'accounts',accounts,'can_collect',valid and jsonb_array_length(accounts)>0,
 'version',md5(jsonb_build_array(to_jsonb(r),to_jsonb(f),payments,execution)::text));
end $function$
;

do $pin$ begin if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') from pg_proc where oid='public.get_overdue_service_resolution_context(uuid)'::regprocedure) is distinct from '1add605162edf4abebf5f006278e01694cfef4721c10541a684c61f697ef2a9b' then raise exception '0110 dependency changed: get_overdue_service_resolution_context';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.get_overdue_service_resolution_context(p_service_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=public.require_admin_user();s public.services%rowtype;a public.service_assignments%rowtype;
 f public.service_financials%rowtype;reason text;version text;prior jsonb;assignment_count integer;
begin
 select x.* into s from elara_scoped.services x join elara_private.operation_origin o
 on o.table_name='services' and o.row_id=x.id and o.origin='real' where x.id=p_service_id and x.deleted_at is null;
 if not found then raise exception 'REAL service not found.' using errcode='23503';end if;
 select * into strict f from public.service_financials where service_id=s.id;
 select count(*) into assignment_count from public.service_assignments where service_id=s.id and ended_at is null and assignment_status in('accepted','pending_acceptance','reassignment_required');
 select * into a from public.service_assignments where service_id=s.id and ended_at is null and assignment_status in('accepted','pending_acceptance','reassignment_required') order by assigned_at desc,id desc limit 1;
 if s.operational_status not in('pending','confirmed') or s.scheduled_start_at>=statement_timestamp()
 or exists(select 1 from public.service_driver_progress where service_id=s.id and (started_at is not null or stage<>'not_started'))
 or exists(select 1 from public.service_events where service_id=s.id and event_type in('service_started','service_completed')) then reason:='Servicio iniciado, finalizado o todavía no vencido.';
 elsif exists(select 1 from public.service_payments where service_id=s.id)
 or exists(select 1 from public.cash_movements where service_id=s.id)
 or exists(select 1 from public.receivables where service_id=s.id)
 or exists(select 1 from public.service_closures where service_id=s.id)
 or exists(select 1 from public.service_cancellations where service_id=s.id)
 or exists(select 1 from public.settlement_items where service_id=s.id)
 or exists(select 1 from elara_private.service_tax_reviews where service_id=s.id)
 or exists(select 1 from elara_private.collection_review_cases where service_id=s.id)
 or exists(select 1 from elara_private.driver_quick_close_receipts where service_id=s.id)
 or exists(select 1 from elara_private.driver_collection_close_receipts where service_id=s.id)
 or exists(select 1 from elara_private.driver_price_confirmations where service_id=s.id)
 or exists(select 1 from public.audit_logs where entity_id=s.id and metadata->>'financial_contract'='0050')
 or f.pricing_status<>'draft' or f.paid_amount<>0 then reason:='Existen registros económicos o fiscales: requiere conciliación previa.';
 end if;
 select result into prior from elara_private.overdue_service_resolutions_0104 where service_id=s.id;
 if prior is not null then reason:='El servicio ya tiene una resolución administrativa.';end if;
 version:=encode(extensions.digest(jsonb_build_array(public.get_service_edit_context(s.id)->>'version',to_jsonb(f),
 (select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from public.service_driver_progress x where service_id=s.id),
 (select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from public.service_assignments x where service_id=s.id),prior)::text,'sha256'),'hex');
 return jsonb_build_object('customer_credit',elara_private.credit_balance_0110(s.customer_id,'real'),'contract','0104','service',to_jsonb(s),'version',version,'as_of',statement_timestamp(),
 'route',elara_private.service_route_snapshot_0102(s.id),'planned_total',f.agreed_total_amount::text,'assignment',to_jsonb(a),
 'customer',(select jsonb_build_object('reference',c.human_code,'name',coalesce(co.legal_name,btrim(concat_ws(' ',p.first_name,p.last_name)))) from public.customers c left join public.companies co on co.id=c.company_id left join public.persons p on p.id=c.person_id where c.id=s.customer_id),
 'driver',(select jsonb_build_object('reference',d.human_code,'name',btrim(concat_ws(' ',p.first_name,p.last_name)),'type',d.driver_type) from public.drivers d join public.persons p on p.id=d.person_id where d.id=a.driver_id),
 'vehicle',(select jsonb_build_object('reference',v.human_code,'plate',v.plate_normalized) from public.vehicles v where v.id=a.vehicle_id),
 'custodians',case when reason is null then elara_private.overdue_custodians_0104(s.id) else '[]'::jsonb end,
 'capabilities',jsonb_build_object('not_performed',reason is null,'performed',reason is null and assignment_count=1 and a.assignment_status='accepted' and a.accepted_at is not null),
 'blocker',reason,'execution_blocker',case when assignment_count<>1 or a.assignment_status is distinct from 'accepted' or a.accepted_at is null then 'Se requiere una asignación efectiva aceptada e inequívoca; no se fabricará una aceptación.' end,'resolution',prior);
end $function$
;

set local search_path=pg_catalog,public,extensions;
do $view_pin$ begin if (select encode(sha256(convert_to(pg_get_viewdef('public.v_integrity_cash_movements'::regclass,false),'UTF8')),'hex')) is distinct from '706c03cbd6d5dd10e0ca8dc94df52989c131bedd56a9972e02edbac445549b32' then raise exception '0110 view dependency changed';end if;end $view_pin$;
create or replace view public.v_integrity_cash_movements as  SELECT 'cash'::text AS domain,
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
    concat_ws(' / '::text, (payment.service_id)::text, (coalesce(payment.cash_received_amount,payment.amount))::text, payment.currency_code) AS expected_value,
    concat_ws(' / '::text, (movement.service_id)::text, (movement.amount)::text, movement.currency_code) AS actual_value
   FROM (cash_movements movement
     JOIN elara_scoped.service_payments payment ON ((payment.id = movement.service_payment_id)))
  WHERE (rls_is_admin() AND (movement.movement_category = 'service_payment'::text) AND ((movement.service_id IS DISTINCT FROM payment.service_id) OR (movement.amount IS DISTINCT FROM coalesce(payment.cash_received_amount,payment.amount)) OR (movement.currency_code IS DISTINCT FROM payment.currency_code)));
set local search_path=pg_catalog;

do $acl$ declare r record;begin
 for r in select p.oid::regprocedure signature,n.nspname schema from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','elara_private') and p.proname in('credit_balance_0110','guard_customer_credit_0110','guard_credit_receipt_0110','validate_credit_payment_0110','close_with_credit_0110','prepare_credit_collection_0110','driver_complete_service_credit_0110','close_admin_service_credit_0110','close_driver_service_credit_0110','resolve_overdue_service_credit_0110','get_customer_collection_receipt_0110','get_customer_credit_history_0110','protect_credit_economics_0110') loop
 execute format('alter function %s owner to postgres',r.signature);execute format('revoke all on function %s from public,anon,authenticated,service_role',r.signature);
 if r.schema='public' then execute format('grant execute on function %s to authenticated',r.signature);end if;
 end loop;
end $acl$;
commit;
