-- 0080: later CASH collections. No grants to real identities and no backfill.
begin;
set local lock_timeout='8s';
create table elara_private.receivable_collector_grants (
 id uuid primary key default extensions.gen_random_uuid(),
 app_user_id uuid not null references public.app_users(id),
 receivable_id uuid not null references public.receivables(id),
 origin text not null check(origin in ('real','qa')),
 granted_by uuid not null references public.app_users(id),
 granted_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 revoked_at timestamptz, revoked_by uuid references public.app_users(id),
 reason text not null check(length(btrim(reason)) between 10 and 1000),
 unique(app_user_id,receivable_id), check(expires_at>granted_at)
);
create table elara_private.receivable_cash_receipts (
 id uuid primary key default extensions.gen_random_uuid(),
 actor_id uuid not null references public.app_users(id), request_key uuid not null,
 receivable_id uuid not null references public.receivables(id),
 service_id uuid not null references public.services(id), customer_id uuid not null references public.customers(id),
 executing_driver_id uuid not null references public.drivers(id),
 receiver_person_id uuid not null references public.persons(id), receiver_driver_id uuid references public.drivers(id),
 receiver_user_id uuid references public.app_users(id), cash_account_id uuid not null references public.cash_accounts(id),
 grant_id uuid references elara_private.receivable_collector_grants(id),
 payment_id uuid not null unique references public.service_payments(id),
 cash_movement_id uuid not null unique references public.cash_movements(id),
 origin text not null check(origin in ('real','qa')),
 received_at timestamptz not null, receipt_time jsonb not null,
 recorded_at timestamptz not null default clock_timestamp(),
 payload jsonb not null, result jsonb not null, unique(actor_id,request_key)
);
alter table elara_private.receivable_collector_grants enable row level security;
alter table elara_private.receivable_cash_receipts enable row level security;
revoke all on elara_private.receivable_collector_grants,elara_private.receivable_cash_receipts from public,anon,authenticated,service_role;
create trigger receivable_cash_receipts_immutable before update or delete on elara_private.receivable_cash_receipts
 for each row execute function elara_private.prevent_service_tax_record_changes();

create function elara_private.can_collect_receivable(p_id uuid) returns boolean
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid; driver uuid; svc uuid; org text;begin
 actor:=public.require_current_app_user();
 select r.service_id,o.origin into svc,org from public.receivables r join elara_private.operation_origin o on o.table_name='services' and o.row_id=r.service_id
 where r.id=p_id and elara_private.operation_row_visible('services',r.service_id) and elara_private.operation_row_visible('receivables',r.id);
 if svc is null then return false;end if;
 if public.rls_is_superadmin() then return true;end if;
 driver:=public.rls_current_driver_id();
 if driver is null or not exists(select 1 from public.drivers where id=driver and administrative_status='active' and inactive_at is null) then return false;end if;
 return exists(select 1 from public.service_closures c join public.service_assignments a on a.id=c.assignment_id
  where c.service_id=svc and c.closure_type='completed' and c.closed_by_driver_id=driver and a.driver_id=driver
  and a.service_id=svc and a.assignment_status='ended' and a.accepted_by_driver_id=driver and a.accepted_at is not null)
 or exists(select 1 from elara_private.receivable_collector_grants g where g.app_user_id=actor and g.receivable_id=p_id and g.origin=org and g.revoked_at is null and g.expires_at>clock_timestamp());
end $$;
revoke all on function elara_private.can_collect_receivable(uuid) from public,anon,authenticated,service_role;

-- Explicit, expiring per-CxC exceptions; no UI or automatic identity selection.
create function public.set_receivable_collector_permission(p_receivable_id uuid,p_app_user_id uuid,p_expires_at timestamptz,p_revoke boolean,p_reason text) returns uuid
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare actor uuid; org text; gid uuid; prior jsonb;begin
 actor:=public.require_superadmin_user();
 if p_revoke is null or length(btrim(coalesce(p_reason,''))) not between 10 and 1000 then raise exception 'Explicit decision and reason required.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('0080/grant/'||p_app_user_id::text||'/'||p_receivable_id::text,0));
 select o.origin into org from public.receivables r join elara_private.operation_origin o on o.table_name='services' and o.row_id=r.service_id
 where r.id=p_receivable_id and elara_private.operation_row_visible('services',r.service_id) and elara_private.operation_row_visible('receivables',r.id);
 if org is null then raise exception 'Debt unavailable.' using errcode='42501';end if;
 if not p_revoke and (p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=clock_timestamp() or p_expires_at>clock_timestamp()+interval '90 days'
  or not exists(select 1 from public.app_users u join public.drivers d on d.person_id=u.person_id where u.id=p_app_user_id and u.status='active'
    and d.administrative_status='active' and d.inactive_at is null and public.user_has_active_role(u.id,'conductor') and elara_private.operation_row_visible('drivers',d.id))) then
  raise exception 'Active linked conductor and bounded expiry required.' using errcode='23514';end if;
 select to_jsonb(g) into prior from elara_private.receivable_collector_grants g where app_user_id=p_app_user_id and receivable_id=p_receivable_id for update;
 if p_revoke then
  update elara_private.receivable_collector_grants set revoked_at=coalesce(revoked_at,clock_timestamp()),revoked_by=actor,reason=btrim(p_reason)
   where app_user_id=p_app_user_id and receivable_id=p_receivable_id returning id into gid;
  if gid is null then raise exception 'Permission unavailable.' using errcode='23503';end if;
 else
  insert into elara_private.receivable_collector_grants(app_user_id,receivable_id,origin,granted_by,expires_at,reason)
   values(p_app_user_id,p_receivable_id,org,actor,p_expires_at,btrim(p_reason))
   on conflict(app_user_id,receivable_id) do update set origin=excluded.origin,granted_by=actor,granted_at=clock_timestamp(),expires_at=excluded.expires_at,revoked_at=null,revoked_by=null,reason=excluded.reason returning id into gid;
 end if;
 perform public.secure_audit('update','receivable_collector_grants',gid,null,prior,(select to_jsonb(g) from elara_private.receivable_collector_grants g where id=gid),btrim(p_reason),jsonb_build_object('financial_contract','0080','permission_only',true),actor,null);
 return gid;
end $$;

create function public.get_receivable_cash_context(p_receivable_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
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
 and ((a.account_type='driver' and d.administrative_status='active' and d.inactive_at is null and elara_private.operation_row_visible('drivers',d.id)
  and (exists(select 1 from public.service_closures cl join public.service_assignments sa on sa.id=cl.assignment_id
    where cl.service_id=s.id and cl.closure_type='completed' and cl.closed_by_driver_id=d.id and sa.driver_id=d.id and sa.service_id=s.id and sa.assignment_status='ended' and sa.accepted_at is not null and sa.accepted_by_driver_id=d.id)
   or exists(select 1 from elara_private.receivable_collector_grants g join public.app_users gu on gu.id=g.app_user_id and gu.person_id=d.person_id
    where g.receivable_id=r.id and gu.status='active' and public.user_has_active_role(gu.id,'conductor') and g.revoked_at is null and g.expires_at>clock_timestamp()
    and g.origin=(select origin from elara_private.operation_origin where table_name='services' and row_id=s.id))))
  or (a.account_type='administrative' and u.status='active' and (public.user_has_active_role(u.id,'administrativo') or public.user_has_active_role(u.id,'superadmin'))))
 and (public.rls_is_superadmin() or (a.account_type='driver' and a.driver_id=public.rls_current_driver_id()));
 valid:=s.operational_status='completed' and s.deleted_at is null and f.pricing_status='finalized' and r.status in ('open','overdue','partial')
  and r.customer_id=s.customer_id and r.pending_amount=f.pending_amount and r.pending_amount>0 and r.currency_code=f.currency_code and jsonb_array_length(execution)=1
  and not exists(select 1 from public.service_payments p where service_id=s.id and (p.payment_status='pending' or (p.payment_status='completed' and
   ((select count(*) from public.service_payment_allocations a where a.payment_id=p.id and a.allocated_amount=p.amount)<>1 or
    (p.payment_method='cash' and (select count(*) from public.cash_movements m where m.service_payment_id=p.id and m.movement_type='inflow' and m.movement_category='service_payment' and m.amount=p.amount and m.service_id=s.id and m.currency_code=f.currency_code)<>1)))))
  and exists(select 1 from public.service_closures c join public.service_assignments a on a.id=c.assignment_id
   where c.service_id=s.id and c.closure_type='completed' and a.service_id=s.id and a.driver_id=c.closed_by_driver_id
   and a.assignment_status='ended' and a.accepted_at is not null and a.accepted_by_driver_id=c.closed_by_driver_id and a.ended_at is not null)
  and not exists(select 1 from public.receivables x where x.service_id=s.id and x.id<>r.id and x.status in ('open','partial','overdue'));
 return jsonb_build_object('contract','0080','receivable_id',r.id,'code',r.human_code,'service_id',s.id,'service_code',s.human_code,'customer_id',s.customer_id,
 'customer',coalesce((select concat_ws(' ',p.first_name,p.last_name) from public.customers c join public.persons p on p.id=c.person_id where c.id=s.customer_id),(select co.legal_name from public.customers c join public.companies co on co.id=c.company_id where c.id=s.customer_id)),
 'status',r.status,'total',f.total_amount,'paid',f.paid_amount,'pending',r.pending_amount,'currency',f.currency_code,'pricing_status',f.pricing_status,
 'payments',payments,'accounts',accounts,'can_collect',valid and jsonb_array_length(accounts)>0,
 'version',md5(jsonb_build_array(to_jsonb(r),to_jsonb(f),payments,execution)::text));
end $$;

create function public.list_receivable_cash_collections(p_before uuid default null,p_limit integer default 30,p_paid boolean default false) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare rows jsonb;begin
 perform public.require_current_app_user();
 if not public.rls_is_superadmin() and public.rls_current_driver_id() is null then raise exception 'Collector context required.' using errcode='42501';end if;
 if p_limit is null or p_limit<1 or p_limit>100 or p_paid is null then raise exception 'Invalid page.' using errcode='22023';end if;
 select coalesce(jsonb_agg(x.ctx order by x.id),'[]') into rows from (
 select r.id,public.get_receivable_cash_context(r.id) ctx from public.receivables r
 where (p_before is null or r.id>p_before) and ((not p_paid and r.status in ('open','partial','overdue') and r.pending_amount>0) or (p_paid and r.status='paid'))
 and elara_private.can_collect_receivable(r.id) order by r.id limit p_limit) x;
 return jsonb_build_object('contract','0080','rows',rows,'next_after',case when jsonb_array_length(rows)=p_limit then rows->(p_limit-1)->>'receivable_id' else null end);
end $$;

create function public.get_receivable_cash_receipt(p_request_key uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid; r elara_private.receivable_cash_receipts%rowtype;begin
 actor:=public.require_current_app_user();
 select * into r from elara_private.receivable_cash_receipts where actor_id=actor and request_key=p_request_key;
 if not found then return jsonb_build_object('contract','0080','status','not_found');end if;
 if not elara_private.operation_row_visible('services',r.service_id) then raise exception 'Receipt unavailable.' using errcode='42501';end if;
 return jsonb_build_object('contract','0080','status','confirmed','result',r.result);
end $$;

create function public.collect_receivable_cash_later(p_receivable_id uuid,p_expected_version text,p_request_key uuid,p_details jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog set timezone='UTC' as $$
<<collection>>
declare actor uuid; driver uuid; org text; gid uuid; ctx jsonb; args jsonb:=jsonb_build_array(p_receivable_id,p_expected_version,p_details);
 prior elara_private.receivable_cash_receipts%rowtype; r public.receivables%rowtype; s public.services%rowtype; f public.service_financials%rowtype; acc public.cash_accounts%rowtype;
 receiver uuid; receiver_driver uuid; receiver_user uuid; closure public.service_closures%rowtype; amount numeric; received timestamptz; prec text; zone text; reason text; evidence text;
 payment uuid; movement uuid; allocation uuid; ra uuid; result jsonb; receipt_time jsonb;begin
 actor:=public.require_current_app_user();driver:=public.rls_current_driver_id();
 if not public.rls_is_superadmin() and driver is null then raise exception 'Collector context required.' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required.' using errcode='0A000';end if;
 if p_request_key is null or nullif(p_expected_version,'') is null or jsonb_typeof(p_details) is distinct from 'object' then raise exception 'Version and request required.' using errcode='22023';end if;
 if exists(select 1 from jsonb_object_keys(p_details) k where k not in ('amount','cash_account_id','receiver_person_id','received_at','precision','timezone','evidence','reason','payment_ids')) then raise exception 'Unknown parameters.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('0080/request/'||actor::text||'/'||p_request_key::text,0));
 select * into prior from elara_private.receivable_cash_receipts where actor_id=actor and request_key=p_request_key;
 if found then
  if prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;
  if not elara_private.operation_row_visible('services',prior.service_id) then raise exception 'Receipt unavailable.' using errcode='42501';end if;
  return prior.result;
 end if;
 -- All existing per-debt grants locked in one order: actor and third-party
 -- recipient revocation serialize with the collection, without account inversion.
 perform 1 from elara_private.receivable_collector_grants where receivable_id=p_receivable_id order by id for share;
 select id into gid from elara_private.receivable_collector_grants where app_user_id=actor and receivable_id=p_receivable_id for share;
 if not elara_private.can_collect_receivable(p_receivable_id) then raise exception 'Debt unavailable.' using errcode='42501';end if;
 ctx:=public.get_receivable_cash_context(p_receivable_id);
 if not public.rls_is_superadmin() then
  if jsonb_array_length(ctx->'accounts')<>1 then raise exception 'Unambiguous own custody required.' using errcode='23514';end if;
  select * into acc from public.cash_accounts where id=(ctx->'accounts'->0->>'id')::uuid for no key update;
  if p_details->>'cash_account_id' is not null and (p_details->>'cash_account_id')::uuid<>acc.id then raise exception 'Own custody only.' using errcode='42501';end if;
 else select * into acc from public.cash_accounts where id=(p_details->>'cash_account_id')::uuid for no key update;end if;
 if acc.id is null or not exists(select 1 from jsonb_array_elements(ctx->'accounts') a where a->>'id'=acc.id::text) then raise exception 'Custody unavailable.' using errcode='23514';end if;
 select * into strict s from public.services where id=(ctx->>'service_id')::uuid for update;
 select * into strict f from public.service_financials where service_id=s.id for update;
 perform 1 from public.receivables where service_id=s.id order by id for update;
 select * into strict r from public.receivables where id=p_receivable_id;
 ctx:=public.get_receivable_cash_context(r.id);
 if ctx->>'version'<>p_expected_version then raise exception 'Debt changed; refresh.' using errcode='40001';end if;
 if not (ctx->>'can_collect')::boolean then raise exception 'Finalized price and reconciled balance required.' using errcode='23514';end if;
 if acc.account_type='driver' then receiver_driver:=acc.driver_id;select person_id into receiver from public.drivers where id=receiver_driver;
 else receiver_user:=acc.responsible_user_id;select person_id into receiver from public.app_users where id=receiver_user and status='active';end if;
 if receiver is null or receiver is distinct from (p_details->>'receiver_person_id')::uuid then raise exception 'Receiver identity changed.' using errcode='23514';end if;
 if receiver_driver is not null then
  select g.id into gid from elara_private.receivable_collector_grants g join public.app_users gu on gu.id=g.app_user_id and gu.person_id=receiver
   where g.receivable_id=r.id and gu.status='active' and public.user_has_active_role(gu.id,'conductor') and g.revoked_at is null and g.expires_at>clock_timestamp()
   and g.origin=(select origin from elara_private.operation_origin where table_name='services' and row_id=s.id) order by g.id limit 1;
 end if;
 select * into strict closure from public.service_closures where service_id=s.id and closure_type='completed';
 select origin into org from elara_private.operation_origin where table_name='services' and row_id=s.id;
 amount:=(p_details->>'amount')::numeric;received:=(p_details->>'received_at')::timestamptz;prec:=p_details->>'precision';zone:=p_details->>'timezone';reason:=btrim(p_details->>'reason');evidence:=btrim(p_details->>'evidence');
 if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount<>round(amount,2) or amount>r.pending_amount then raise exception 'Invalid amount.' using errcode='23514';end if;
 if length(coalesce(reason,'')) not between 10 and 1000 or length(coalesce(evidence,'')) not between 10 and 1000 then raise exception 'Evidence and reason required.' using errcode='22023';end if;
 if received is null or not isfinite(received) or received>clock_timestamp() or prec is null or prec not in ('exact','minute') or not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'Receipt time required.' using errcode='22023';end if;
 if prec='minute' and (received<>(date_trunc('minute',received at time zone 'UTC') at time zone 'UTC') or received+interval '1 minute'>clock_timestamp()) then raise exception 'Fully elapsed declared minute required.' using errcode='22023';end if;
 if closure.closed_at is null or received<closure.closed_at or f.tax_point_at is null or received<f.tax_point_at
  or not exists(select 1 from public.service_driver_progress p where p.service_id=s.id and p.assignment_id=closure.assignment_id and p.started_at is not null and received>=p.started_at)
 then raise exception 'Chronology requires review.' using errcode='23514';end if;
 if jsonb_typeof(p_details->'payment_ids') is distinct from 'array' or (select coalesce(jsonb_agg(x order by x),'[]') from jsonb_array_elements(p_details->'payment_ids') x)
  is distinct from (select coalesce(jsonb_agg(p.id order by p.id),'[]') from public.service_payments p where service_id=s.id and payment_status='completed') then raise exception 'Payments changed; reconcile.' using errcode='40001';end if;
 -- An alternative custodian does not make the same reception new money.
 -- Also compare a declared minute with an exact time inside that interval.
 if exists(select 1 from public.service_payments p where p.service_id=s.id and p.payment_status='completed' and p.payment_method='cash' and p.amount=collection.amount
 and ((case when prec='minute' then p.paid_at>=received and p.paid_at<received+interval '1 minute' else p.paid_at=received end)
 or (received>=p.paid_at and received<p.paid_at+interval '1 minute' and (
  exists(select 1 from elara_private.receivable_cash_receipts cr where cr.payment_id=p.id and cr.receipt_time->>'precision'='minute')
  or exists(select 1 from elara_private.collection_review_cash_evidence ce where ce.payment_id=p.id and ce.precision='minute')
  or exists(select 1 from public.audit_logs al where al.metadata->>'financial_contract'='0073' and al.metadata->>'payment_id'=p.id::text and al.metadata->'receipt_time'->>'precision'='minute')))))
 then raise exception 'Equivalent payment already recorded; reconcile.' using errcode='23505';end if;
 receipt_time:=jsonb_build_object('precision',prec,'timezone',zone,'stored_timestamp_role',case when prec='minute' then 'minute_lower_bound' else 'observed_instant' end,'lower_bound',received,'upper_bound_exclusive',case when prec='minute' then received+interval '1 minute' else null end);
 update public.service_financials set updated_by=actor where id=f.id;
 insert into public.service_payments(service_id,service_financial_id,payment_method,payment_status,amount,currency_code,paid_at,idempotency_key,notes,created_by,updated_by)
 values(s.id,f.id,'cash','completed',amount,f.currency_code,received,'0080:'||actor::text||':'||p_request_key::text,jsonb_build_object('contract','0080','receipt_time',receipt_time,'evidence',evidence)::text,actor,actor) returning id into payment;
 select id into strict allocation from public.service_payment_allocations where payment_id=payment and service_financial_id=f.id and allocated_amount=amount;
 insert into public.receivable_allocations(receivable_id,payment_id,service_payment_allocation_id,allocated_amount,created_by) values(r.id,payment,allocation,amount,actor) returning id into ra;
 insert into public.cash_movements(cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,service_id,service_payment_id,source_type,source_id,idempotency_key,description,created_by,actor_driver_id)
 values(acc.id,'inflow','service_payment',amount,f.currency_code,received,s.id,payment,'service_payment',payment,'0080:cash:'||payment::text,'Later cash collection',actor,receiver_driver) returning id into movement;
 select * into strict r from public.receivables where id=r.id;
 result:=jsonb_build_object('contract','0080','status','confirmed','receivable_id',r.id,'service_id',s.id,'payment_id',payment,'payment_code',(select human_code from public.service_payments where id=payment),'cash_movement_id',movement,'cash_account_id',acc.id,'receiver_person_id',receiver,'receiver_driver_id',receiver_driver,'receiver_user_id',receiver_user,'actor_id',actor,'executing_driver_id',closure.closed_by_driver_id,'amount',amount,'pending',r.pending_amount,'receivable_status',r.status,'receipt_time',receipt_time,'recorded_at',clock_timestamp());
 insert into elara_private.receivable_cash_receipts(actor_id,request_key,receivable_id,service_id,customer_id,executing_driver_id,receiver_person_id,receiver_driver_id,receiver_user_id,cash_account_id,grant_id,payment_id,cash_movement_id,origin,received_at,receipt_time,payload,result)
 values(actor,p_request_key,r.id,s.id,s.customer_id,closure.closed_by_driver_id,receiver,receiver_driver,receiver_user,acc.id,gid,payment,movement,org,received,receipt_time,args,result);
 perform public.secure_audit('payment','receivables',r.id,null,null,result,reason,jsonb_build_object('financial_contract','0080','request_key',p_request_key,'evidence',evidence,'receiver_person_id',receiver,'executing_driver_id',closure.closed_by_driver_id,'grant_id',gid),actor,receiver_driver);
 return result;
end $$;
revoke all on function public.set_receivable_collector_permission(uuid,uuid,timestamptz,boolean,text),public.get_receivable_cash_context(uuid),public.list_receivable_cash_collections(uuid,integer,boolean),public.get_receivable_cash_receipt(uuid),public.collect_receivable_cash_later(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.set_receivable_collector_permission(uuid,uuid,timestamptz,boolean,text),public.get_receivable_cash_context(uuid),public.list_receivable_cash_collections(uuid,integer,boolean),public.get_receivable_cash_receipt(uuid),public.collect_receivable_cash_later(uuid,text,uuid,jsonb) to authenticated;
commit;
