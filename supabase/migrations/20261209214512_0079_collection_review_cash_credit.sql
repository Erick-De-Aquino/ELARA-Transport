-- 0079: Superadmin accreditation of evidenced cash; no historical DML/backfill.
begin;
set local lock_timeout='8s';
alter table elara_private.collection_review_resolutions drop constraint collection_review_resolutions_decision_check;
alter table elara_private.collection_review_resolutions add constraint collection_review_resolutions_decision_check
 check(decision in ('confirm_debt','link_payments','no_debt','credit_cash'));
create table elara_private.collection_review_cash_evidence (
 resolution_id uuid primary key references elara_private.collection_review_resolutions(id),
 case_id uuid not null unique references elara_private.collection_review_cases(id),
 service_id uuid not null references public.services(id),
 executing_driver_id uuid not null references public.drivers(id),
 receiver_person_id uuid not null references public.persons(id),
 receiver_driver_id uuid references public.drivers(id),
 receiver_user_id uuid references public.app_users(id),
 actor_id uuid not null references public.app_users(id),
 cash_account_id uuid not null references public.cash_accounts(id),
 payment_id uuid not null unique references public.service_payments(id),
 cash_movement_id uuid not null unique references public.cash_movements(id),
 amount numeric(14,2) not null check(amount>0),
 mode text not null check(mode in ('new_cash','link_existing')),
 received_at timestamptz not null,
 precision text not null check(precision in ('exact','minute','existing_record')),
 timezone text,
 receipt_time jsonb not null,
 evidence text not null check(length(btrim(evidence)) between 10 and 1000),
 reconciliation text,
 recorded_at timestamptz not null default clock_timestamp(),
 check((mode='link_existing' and precision='existing_record') or (mode='new_cash' and precision in ('exact','minute')))
);
alter table elara_private.collection_review_cash_evidence enable row level security;
revoke all on elara_private.collection_review_cash_evidence from public,anon,authenticated,service_role;
create trigger collection_review_cash_evidence_immutable before update or delete on elara_private.collection_review_cash_evidence
 for each row execute function elara_private.prevent_service_tax_record_changes();

create function public.get_collection_review_cash_context(p_case_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare ctx jsonb; c elara_private.collection_review_cases%rowtype; accounts jsonb; payments jsonb;begin
 perform public.require_superadmin_user();ctx:=public.get_collection_review_resolution_context(p_case_id);
 select * into strict c from elara_private.collection_review_cases where id=p_case_id;
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'label',a.name,'receiver',concat_ws(' ',p.first_name,p.last_name),'driver_id',a.driver_id,'user_id',a.responsible_user_id,'person_id',p.id) order by a.id),'[]') into accounts
 from public.cash_accounts a left join public.drivers d on d.id=a.driver_id left join public.app_users u on u.id=a.responsible_user_id
 join public.persons p on p.id=case when a.account_type='driver' then d.person_id else u.person_id end
 where a.status='active' and a.currency_code=ctx->>'currency' and a.account_type in ('driver','administrative')
 and elara_private.operation_row_visible('cash_accounts',a.id)
 and (case when a.account_type='driver' then elara_private.operation_row_visible('drivers',d.id) else u.status='active' end);
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'code',p.human_code,'amount',p.amount,'paid_at',p.paid_at,'method',p.payment_method,'cash_account_id',m.cash_account_id) order by p.id),'[]') into payments
 from public.service_payments p left join public.cash_movements m on m.service_payment_id=p.id and m.movement_type='inflow' and m.movement_category='service_payment'
 where p.service_id=c.service_id and p.payment_status='completed';
 return ctx||jsonb_build_object('cash_contract','0079','executing_driver_id',c.driver_id,'executing_driver_name',(select concat_ws(' ',p.first_name,p.last_name) from public.drivers d join public.persons p on p.id=d.person_id where d.id=c.driver_id),
 'accounts',accounts,'completed_payments',payments,'can_credit_cash',ctx->>'status'='pending_review' and ctx->>'pricing_status'='finalized' and (ctx->>'pending')::numeric>0 and not (ctx->>'unsettled_payment')::boolean,
 'cash_evidence',(select jsonb_build_object('mode',mode,'received_at',received_at,'receipt_time',receipt_time,'receiver_person_id',receiver_person_id,'executing_driver_id',executing_driver_id,'actor_id',actor_id,'evidence',evidence,'reconciliation',reconciliation,'recorded_at',recorded_at,'payment_id',payment_id,'cash_movement_id',cash_movement_id) from elara_private.collection_review_cash_evidence where case_id=c.id));
end $$;

create function public.credit_collection_review_cash(p_case_id uuid,p_expected_version text,p_request_key uuid,p_details jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog set timezone='UTC' as $$
<<accredit>>
declare actor uuid; c elara_private.collection_review_cases%rowtype; prior elara_private.collection_review_resolutions%rowtype;
 ctx jsonb; args jsonb:=jsonb_build_array(p_case_id,p_expected_version,p_details); acc public.cash_accounts%rowtype;
 s public.services%rowtype; f public.service_financials%rowtype; rec public.receivables%rowtype; pay public.service_payments%rowtype;
 receiver uuid; receiver_user uuid; receiver_driver uuid; closure public.service_closures%rowtype; started timestamptz;
 amount numeric; received timestamptz; prec text; zone text; mode text; evidence text; reason text; reconciliation text;
 payment uuid; movement uuid; allocation uuid; rid uuid:=extensions.gen_random_uuid(); ids uuid[]; known_ids jsonb; receipt_time jsonb; result jsonb;
begin
 actor:=public.require_superadmin_user();
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Cash resolution requires READ COMMITTED.' using errcode='0A000';end if;
 if p_request_key is null or nullif(p_expected_version,'') is null or jsonb_typeof(p_details) is distinct from 'object' then raise exception 'Request, version and evidence required.' using errcode='22023';end if;
 if exists(select 1 from jsonb_object_keys(p_details) k where k not in ('mode','amount','cash_account_id','received_at','precision','timezone','evidence','reason','reconciliation','payment_ids','existing_payment_id','receiver_person_id')) then raise exception 'Unknown cash parameters.' using errcode='22023';end if;
 mode:=p_details->>'mode';evidence:=btrim(p_details->>'evidence');reason:=btrim(p_details->>'reason');reconciliation:=nullif(btrim(p_details->>'reconciliation'),'');
 if mode is null or mode not in ('new_cash','link_existing') or length(coalesce(evidence,'')) not between 10 and 1000 or length(coalesce(reason,'')) not between 10 and 1000 then raise exception 'Decision, evidence and reason required.' using errcode='22023';end if;
 -- Share 0078 request namespace: replays cannot cross the basic/cash boundary.
 perform pg_advisory_xact_lock(hashtextextended('0078/'||actor::text||'/'||p_request_key::text,0));
 select * into c from elara_private.collection_review_cases where id=p_case_id;
 if not found or not elara_private.operation_row_visible('services',c.service_id) or c.origin is distinct from (select origin from elara_private.operation_origin where table_name='services' and row_id=c.service_id) then raise exception 'Review unavailable.' using errcode='42501';end if;
 select * into prior from elara_private.collection_review_resolutions where actor_id=actor and request_key=p_request_key;
 if found then if prior.payload<>args or prior.decision<>'credit_cash' then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;end if;
 -- Same lock order as 0050: request -> custody -> service -> financial -> CxC -> case.
 select * into acc from public.cash_accounts where id=(p_details->>'cash_account_id')::uuid for no key update;
 if not found or acc.status<>'active' or acc.account_type not in ('driver','administrative') or not elara_private.operation_row_visible('cash_accounts',acc.id) then raise exception 'Active personal custody required; central is not a receiver.' using errcode='23514';end if;
 if acc.account_type='driver' then
  receiver_driver:=acc.driver_id;select person_id into receiver from public.drivers where id=receiver_driver;
  if not elara_private.operation_row_visible('drivers',receiver_driver) then raise exception 'Receiver unavailable.' using errcode='42501';end if;
 else receiver_user:=acc.responsible_user_id;select person_id into receiver from public.app_users where id=receiver_user and status='active';end if;
 if (select origin from elara_private.operation_origin where table_name='cash_accounts' and row_id=acc.id) is distinct from c.origin then raise exception 'Custody scope mismatch.' using errcode='42501';end if;
 if receiver is null or receiver is distinct from (p_details->>'receiver_person_id')::uuid then raise exception 'Unambiguous custody owner required.' using errcode='23514';end if;
 select * into strict s from public.services where id=c.service_id for update;
 select * into strict f from public.service_financials where service_id=s.id for update;
 perform 1 from public.receivables where service_id=s.id order by id for update;
 perform 1 from elara_private.collection_review_cases where id=c.id for update;
 ctx:=public.get_collection_review_resolution_context(c.id);
 if ctx->>'status'<>'pending_review' or ctx->>'version'<>p_expected_version then raise exception 'Review changed; refresh.' using errcode='40001';end if;
 if s.operational_status<>'completed' or f.pricing_status<>'finalized' or acc.currency_code<>f.currency_code or (ctx->>'unsettled_payment')::boolean then raise exception 'Final pricing and reconciled financials required.' using errcode='23514';end if;
 if exists(select 1 from public.service_payments p where p.service_id=s.id and p.payment_status='completed' and
  ((select count(*) from public.service_payment_allocations a where a.payment_id=p.id and a.allocated_amount=p.amount)<>1 or
   (p.payment_method='cash' and (select count(*) from public.cash_movements m where m.service_payment_id=p.id and m.movement_type='inflow' and m.movement_category='service_payment' and m.amount=p.amount and m.currency_code=p.currency_code and m.service_id=p.service_id)<>1))) then
  raise exception 'Ambiguous accounted payment requires reconciliation.' using errcode='23514';end if;
 select coalesce(jsonb_agg(id order by id),'[]') into known_ids from public.service_payments where service_id=s.id and payment_status='completed';
 if jsonb_typeof(p_details->'payment_ids') is distinct from 'array' or
 (select coalesce(jsonb_agg(x order by x),'[]') from jsonb_array_elements(p_details->'payment_ids') x)<>known_ids then raise exception 'Previously accounted payments must be reconciled explicitly.' using errcode='40001';end if;
 if jsonb_array_length(known_ids)>0 and length(coalesce(reconciliation,'')) not between 10 and 1000 then raise exception 'Explain the reconciliation with existing payments.' using errcode='23514';end if;
 select * into strict closure from public.service_closures where id=c.closure_id;
 if closure.service_id<>s.id or closure.assignment_id<>c.assignment_id or closure.closed_by_driver_id<>c.driver_id or closure.closure_type<>'completed' then raise exception 'Execution history mismatch.' using errcode='23514';end if;
 if mode='link_existing' then
  select * into pay from public.service_payments where id=(p_details->>'existing_payment_id')::uuid and service_id=s.id and payment_status='completed' and payment_method='cash';
  if not found then raise exception 'Accounted cash payment unavailable.' using errcode='23514';end if;
  select id into strict movement from public.cash_movements where service_payment_id=pay.id and cash_account_id=acc.id and movement_type='inflow' and movement_category='service_payment' and public.cash_movements.amount=pay.amount;
  if p_details->>'amount' is not null or p_details->>'received_at' is not null or p_details->>'precision' is not null then raise exception 'Do not rewrite historical payment facts.' using errcode='22023';end if;
  amount:=pay.amount;received:=pay.paid_at;prec:='existing_record';payment:=pay.id;
  receipt_time:=jsonb_build_object('precision','existing_record','stored_timestamp_role','unchanged_existing_payment','payment_id',payment);
 else
  if p_details->>'existing_payment_id' is not null then raise exception 'Existing payment must be linked, not registered again.' using errcode='22023';end if;
  amount:=(p_details->>'amount')::numeric;received:=(p_details->>'received_at')::timestamptz;prec:=p_details->>'precision';zone:=p_details->>'timezone';
  if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount<>round(amount,2) or amount>f.pending_amount then raise exception 'Invalid accredited amount.' using errcode='23514';end if;
  if received is null or not isfinite(received) or received>clock_timestamp() or prec is null or prec not in ('exact','minute') or not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'Evidenced time, precision and timezone required.' using errcode='22023';end if;
  if prec='minute' and (received<>(date_trunc('minute',received at time zone 'UTC') at time zone 'UTC') or received+interval '1 minute'>clock_timestamp()) then raise exception 'Canonical fully elapsed receipt minute required.' using errcode='22023';end if;
  select min(started_at) into started from public.service_driver_progress where service_id=s.id and assignment_id=c.assignment_id;
  if started is null or closure.closed_at is null or received<closure.closed_at or received<started or f.tax_point_at is null or received<f.tax_point_at then raise exception 'Receipt chronology requires specific review; no advance can be inferred.' using errcode='23514';end if;
  if exists(select 1 from public.service_payments p join public.cash_movements m on m.service_payment_id=p.id where p.service_id=s.id and p.payment_status='completed' and p.amount=accredit.amount and m.cash_account_id=acc.id and (case when prec='minute' then p.paid_at>=received and p.paid_at<received+interval '1 minute' else p.paid_at=received end)) then raise exception 'Equivalent cash already accounted; link it.' using errcode='23505';end if;
  receipt_time:=jsonb_build_object('precision',prec,'timezone',zone,'stored_timestamp_role',case when prec='minute' then 'minute_lower_bound' else 'observed_instant' end,'lower_bound',received,'upper_bound_exclusive',case when prec='minute' then received+interval '1 minute' else null end);
 end if;
 select * into rec from public.receivables where service_id=s.id and status in ('open','overdue','partial');
 if rec.id is not null and rec.pending_amount<>f.pending_amount then raise exception 'Reconcile debt and service first.' using errcode='23514';end if;
 if mode='new_cash' then
  -- Open before payment, as 0050 does. Trigger owns payment allocation and recalculation.
  if rec.id is null then
   insert into public.receivables(service_id,service_financial_id,customer_id,status,currency_code,original_amount,pending_amount,created_by,updated_by)
   values(s.id,f.id,s.customer_id,'open',f.currency_code,f.pending_amount,f.pending_amount,actor,actor) returning * into rec;
  end if;
  update public.service_financials set updated_by=actor where id=f.id;
  insert into public.service_payments(service_id,service_financial_id,payment_method,payment_status,amount,currency_code,paid_at,idempotency_key,notes,created_by,updated_by)
  values(s.id,f.id,'cash','completed',amount,f.currency_code,received,'0079:'||actor::text||':'||p_request_key::text,jsonb_build_object('contract','0079','case_id',c.id,'receipt_time',receipt_time)::text,actor,actor) returning id into payment;
  select id into strict allocation from public.service_payment_allocations where payment_id=payment and service_financial_id=f.id and allocated_amount=amount;
  insert into public.receivable_allocations(receivable_id,payment_id,service_payment_allocation_id,allocated_amount,created_by) values(rec.id,payment,allocation,amount,actor);
  insert into public.cash_movements(cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,service_id,service_payment_id,source_type,source_id,idempotency_key,description,created_by,actor_driver_id)
  values(acc.id,'inflow','service_payment',amount,f.currency_code,received,s.id,payment,'service_payment',payment,'0079:cash:'||payment::text,'Evidenced retrospective collection',actor,receiver_driver) returning id into movement;
 end if;
 select * into strict f from public.service_financials where id=f.id;
 select coalesce(array_agg(id order by id),'{}'::uuid[]) into ids from public.service_payments where service_id=s.id and payment_status='completed';
 result:=jsonb_build_object('contract','0079','resolution_id',rid,'case_id',c.id,'service_id',s.id,'status','resolved','decision','credit_cash','mode',mode,'receivable_id',rec.id,'payment_ids',ids,'payment_id',payment,'payment_code',(select human_code from public.service_payments where id=payment),'cash_movement_id',movement,'cash_movement_code',(select human_code from public.cash_movements where id=movement),'amount',amount,'paid',f.paid_amount,'pending',f.pending_amount,'cash_account_id',acc.id,'executing_driver_id',c.driver_id,'receiver_name',(select concat_ws(' ',first_name,last_name) from public.persons where id=receiver),'cash_account_name',acc.name,'receiver_person_id',receiver,'receiver_driver_id',receiver_driver,'receiver_user_id',receiver_user,'actor_id',actor,'receipt_time',receipt_time,'recorded_at',clock_timestamp());
 insert into elara_private.collection_review_resolutions(id,case_id,actor_id,request_key,decision,reason,receivable_id,payment_ids,payload,result) values(rid,c.id,actor,p_request_key,'credit_cash',reason,rec.id,ids,args,result);
 insert into elara_private.collection_review_cash_evidence(resolution_id,case_id,service_id,executing_driver_id,receiver_person_id,receiver_driver_id,receiver_user_id,actor_id,cash_account_id,payment_id,cash_movement_id,amount,mode,received_at,precision,timezone,receipt_time,evidence,reconciliation)
 values(rid,c.id,s.id,c.driver_id,receiver,receiver_driver,receiver_user,actor,acc.id,payment,movement,amount,mode,received,prec,zone,receipt_time,evidence,reconciliation);
 perform public.secure_audit('payment','services',s.id,s.human_code,null,result,reason,jsonb_build_object('operation','collection_review_cash_accredited','financial_contract','0079','request_key',p_request_key,'receipt_time',receipt_time,'evidence',evidence,'reconciliation',reconciliation),actor,receiver_driver);
 return result;
end $$;
revoke all on function public.get_collection_review_cash_context(uuid),public.credit_collection_review_cash(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_collection_review_cash_context(uuid),public.credit_collection_review_cash(uuid,text,uuid,jsonb) to authenticated;
commit;
