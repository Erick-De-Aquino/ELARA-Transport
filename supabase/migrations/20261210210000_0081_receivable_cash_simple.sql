-- 0081: ordinary later cash collection. Historical 0073/0079/0080 contracts remain intact.
begin;
set local lock_timeout='8s';
create function public.get_receivable_cash_now_context(p_receivable_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select public.get_receivable_cash_context(p_receivable_id) || jsonb_build_object('contract','0081','ordinary_cash',true);
$$;
create function public.collect_receivable_cash_now(p_receivable_id uuid,p_expected_version text,p_request_key uuid,p_details jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog set timezone='UTC' as $$
<<collection>>
declare actor uuid; driver uuid; org text; gid uuid; ctx jsonb; args jsonb:=jsonb_build_array('0081',p_receivable_id,p_expected_version,p_details);
 prior elara_private.receivable_cash_receipts%rowtype; r public.receivables%rowtype; s public.services%rowtype; f public.service_financials%rowtype; acc public.cash_accounts%rowtype;
 receiver uuid; receiver_driver uuid; receiver_user uuid; closure public.service_closures%rowtype; amount numeric; received timestamptz; prec text; zone text; reason text; evidence text;
 payment uuid; movement uuid; allocation uuid; ra uuid; result jsonb; receipt_time jsonb;begin
 actor:=public.require_current_app_user();driver:=public.rls_current_driver_id();
 if not public.rls_is_superadmin() and driver is null then raise exception 'Collector context required.' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required.' using errcode='0A000';end if;
 if p_request_key is null or nullif(p_expected_version,'') is null or jsonb_typeof(p_details) is distinct from 'object' then raise exception 'Version and request required.' using errcode='22023';end if;
 if exists(select 1 from jsonb_object_keys(p_details) k where k not in ('amount','cash_account_id','receiver_person_id','observation','payment_ids')) then raise exception 'Unknown parameters.' using errcode='22023';end if;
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
 amount:=(p_details->>'amount')::numeric;received:=clock_timestamp();reason:='Ordinary later cash collection recorded by authorized operator';evidence:=btrim(coalesce(p_details->>'observation',''));
 if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount<>round(amount,2) or amount>r.pending_amount then raise exception 'Invalid amount.' using errcode='23514';end if;
 if length(evidence)>1000 then raise exception 'Observation too long.' using errcode='22023';end if;
 -- Accounting time is generated by the server, never asserted as the historical receipt time.
 if closure.closed_at is null or received<closure.closed_at or f.tax_point_at is null or received<f.tax_point_at
  or not exists(select 1 from public.service_driver_progress p where p.service_id=s.id and p.assignment_id=closure.assignment_id and p.started_at is not null and received>=p.started_at)
 then raise exception 'Completed service and established tax point required.' using errcode='23514';end if;
 if jsonb_typeof(p_details->'payment_ids') is distinct from 'array' or (select coalesce(jsonb_agg(x order by x),'[]') from jsonb_array_elements(p_details->'payment_ids') x)
  is distinct from (select coalesce(jsonb_agg(p.id order by p.id),'[]') from public.service_payments p where service_id=s.id and payment_status='completed') then raise exception 'Payments changed; reconcile.' using errcode='40001';end if;
 -- Exact acknowledged payments and a locked version prevent concurrent or stale resubmission.
 -- Physical receipts with a new key and a refreshed version require the operator's explicit confirmation.
 receipt_time:=jsonb_build_object('precision','not_declared','timezone','UTC','stored_timestamp_role','accounting_timestamp','effective_receipt_at',null,'effective_receipt_time_known',false,'recorded_at',received);
 update public.service_financials set updated_by=actor where id=f.id;
 insert into public.service_payments(service_id,service_financial_id,payment_method,payment_status,amount,currency_code,paid_at,idempotency_key,notes,created_by,updated_by)
 values(s.id,f.id,'cash','completed',amount,f.currency_code,received,'0081:'||actor::text||':'||p_request_key::text,jsonb_build_object('contract','0081','receipt_time',receipt_time,'observation',evidence)::text,actor,actor) returning id into payment;
 select id into strict allocation from public.service_payment_allocations where payment_id=payment and service_financial_id=f.id and allocated_amount=amount;
 insert into public.receivable_allocations(receivable_id,payment_id,service_payment_allocation_id,allocated_amount,created_by) values(r.id,payment,allocation,amount,actor) returning id into ra;
 insert into public.cash_movements(cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,service_id,service_payment_id,source_type,source_id,idempotency_key,description,created_by,actor_driver_id)
 values(acc.id,'inflow','service_payment',amount,f.currency_code,received,s.id,payment,'service_payment',payment,'0081:cash:'||payment::text,'Later cash collection',actor,receiver_driver) returning id into movement;
 select * into strict r from public.receivables where id=r.id;
 result:=jsonb_build_object('contract','0081','status','confirmed','receivable_id',r.id,'service_id',s.id,'payment_id',payment,'payment_code',(select human_code from public.service_payments where id=payment),'cash_movement_id',movement,'cash_account_id',acc.id,'receiver_person_id',receiver,'receiver_driver_id',receiver_driver,'receiver_user_id',receiver_user,'actor_id',actor,'executing_driver_id',closure.closed_by_driver_id,'amount',amount,'pending',r.pending_amount,'receivable_status',r.status,'receipt_time',receipt_time,'recorded_at',received);
 insert into elara_private.receivable_cash_receipts(actor_id,request_key,receivable_id,service_id,customer_id,executing_driver_id,receiver_person_id,receiver_driver_id,receiver_user_id,cash_account_id,grant_id,payment_id,cash_movement_id,origin,received_at,receipt_time,payload,result)
 values(actor,p_request_key,r.id,s.id,s.customer_id,closure.closed_by_driver_id,receiver,receiver_driver,receiver_user,acc.id,gid,payment,movement,org,received,receipt_time,args,result);
 perform public.secure_audit('payment','receivables',r.id,null,null,result,reason,jsonb_build_object('financial_contract','0081','request_key',p_request_key,'observation',evidence,'receiver_person_id',receiver,'executing_driver_id',closure.closed_by_driver_id,'grant_id',gid),actor,receiver_driver);
 return result;
end $$;
revoke all on function public.get_receivable_cash_now_context(uuid),public.collect_receivable_cash_now(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_receivable_cash_now_context(uuid),public.collect_receivable_cash_now(uuid,text,uuid,jsonb) to authenticated;
commit;
