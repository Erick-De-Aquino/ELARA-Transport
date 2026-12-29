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
