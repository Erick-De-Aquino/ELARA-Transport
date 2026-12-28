-- 0109 local candidate. No backfill or scheduler activation.
begin;set local role postgres;set local lock_timeout='3s';set local statement_timeout='90s';set local search_path=pg_catalog,public,extensions;
-- Local candidate. Reuse payment, source-allocation, cash and audit ledgers.
alter table public.settlement_payments
 add column payment_contract smallint not null default 1 check(payment_contract in(1,109)),
 add column complementary_id uuid references elara_private.monthly_complementaries_0095(id),
 add column request_key uuid,
 add column cash_amount numeric(14,2) not null default 0,
 add column offset_amount numeric(14,2) not null default 0,
 add constraint payment_parts_0109 check(payment_contract=1 or
  (request_key is not null and payment_status='completed' and cash_amount>=0 and offset_amount>=0
   and amount=cash_amount+offset_amount and currency_code='EUR'
   and payment_method=case when cash_amount>0 then 'cash' else 'other' end));
drop index public.settlement_payments_one_completed_per_settlement_idx;
create unique index settlement_payments_one_completed_per_settlement_idx on public.settlement_payments(settlement_id)
 where payment_status='completed' and payment_contract=1;
create unique index payment_request_0109 on public.settlement_payments(created_by,request_key) where payment_contract=109;
create index payment_complementary_0109 on public.settlement_payments(complementary_id,paid_at,id)
 where payment_contract=109 and complementary_id is not null;
alter table public.driver_cash_source_allocations add column settlement_payment_id uuid references public.settlement_payments(id);
create index allocation_payment_0109 on public.driver_cash_source_allocations(settlement_payment_id) where settlement_payment_id is not null;
create unique index cash_payment_0109 on public.cash_movements(source_id) where source_type='settlement_payment_0109';
create or replace view elara_scoped.settlement_payments with(security_invoker=true) as
 select * from public.settlement_payments where elara_private.operation_row_visible('settlement_payments',id);
create or replace view elara_scoped.driver_cash_source_allocations with(security_invoker=true) as
 select * from public.driver_cash_source_allocations where elara_private.operation_row_visible('driver_cash_source_allocations',id);
alter table public.settlements drop constraint monthly_settlement_invariants_0093;
alter table public.settlements add constraint monthly_settlement_invariants_0093 check(lifecycle_version=1 or
 (period_start=date_trunc('month',period_start)::date and period_end=(period_start+interval '1 month - 1 day')::date
 and cash_offset_amount=0 and (status not in('approved','paid') and paid_amount=0 and payment_status='unpaid'
 or status in('approved','paid') and (status='paid')=(pending_amount=0))
 and (status<>'in_review' or nullif(btrim(review_note),'') is not null)));
alter table elara_private.monthly_complementaries_0095 drop constraint monthly_complementaries_0095_check1;
alter table elara_private.monthly_complementaries_0095 add constraint monthly_complementaries_0095_check1
 check((status in('approved','paid'))=(approved_at is not null));

create function elara_private.payment_sum_0109(p_id uuid,p_kind text) returns numeric
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(sum(amount),0) from public.settlement_payments
 where payment_contract=109 and payment_status='completed' and
 (p_kind='ordinary' and settlement_id=p_id and complementary_id is null or p_kind='complementary' and complementary_id=p_id)
$$;

create function public.get_settlement_payment_context_0109(p_id uuid,p_document_type text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare d jsonb;s public.settlements%rowtype;a public.cash_accounts%rowtype;driver_account uuid;
 custody numeric:=0;cash numeric:=0;pending numeric;history jsonb;sources jsonb;origin text;version text;
begin
 perform public.require_admin_user();
 d:=public.get_settlement_detail_0096(p_id,p_document_type)->'settlement';
 select * into strict s from elara_scoped.settlements where id=(d->>'ordinary_id')::uuid;
 if s.lifecycle_version<>2 or d->>'status'<>'approved' or (d->>'payable_amount')::numeric<=0 then
  raise exception 'Approved payable monthly document required.' using errcode='23514';end if;
 select o.origin into strict origin from elara_private.operation_origin o where table_name='settlements' and row_id=s.id;
 pending:=(d->>'payable_amount')::numeric-elara_private.payment_sum_0109(p_id,p_document_type);
 if pending<=0 then raise exception 'No pending obligation.' using errcode='23514';end if;
 select id into driver_account from elara_scoped.cash_accounts where driver_id=s.driver_id and account_type='driver' and status='active' and currency_code='EUR';
 select * into a from elara_scoped.cash_accounts where account_type='central' and status='active' and currency_code='EUR';
 if a.id is not null then cash:=greatest(public.calculate_cash_account_balance(a.id),0);end if;
 select coalesce(sum(available_amount),0),coalesce(jsonb_agg(jsonb_build_array(cash_movement_id,available_amount) order by occurred_at,cash_movement_id),'[]')
 into custody,sources from elara_private.driver_cash_available where cash_account_id=driver_account and available_amount>0;
 -- The shared source ledger remains authoritative; book coverage additionally caps eligibility.
 custody:=least(custody,greatest(coalesce((select book_balance-committed_amount from elara_private.driver_cash_coverage where cash_account_id=driver_account),0),0));
 version:=encode(extensions.digest(convert_to(jsonb_build_array(d->'row_version',s.row_version,pending,custody,cash,a.id,driver_account,sources,
  (select coalesce(jsonb_agg(to_jsonb(e) order by id),'[]') from elara_private.monthly_events_0095 e where ordinary_id=s.id),
  (select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]') from elara_private.monthly_complementaries_0095 c where ordinary_id=s.id),origin)::text,'UTF8'),'sha256'),'hex');
 return jsonb_build_object('contract','0109','id',p_id,'document_type',p_document_type,'reference',d->>'human_code',
  'driver_id',s.driver_id,'driver_name',d->>'driver_name','period',s.period_start,'currency','EUR','row_version',d->'row_version',
  'pending',pending::text,'custody',custody::text,'cash_available',cash::text,'cash_account_id',a.id,'driver_cash_account_id',driver_account,
  'suggested_offset',least(pending,custody)::text,'suggested_cash',least(greatest(pending-custody,0),cash)::text,'version',version,'origin',origin);
end $$;

create function public.pay_settlement_cash_0109(p_id uuid,p_document_type text,p_expected_version text,
 p_use_custody boolean,p_cash numeric,p_request_key uuid,p_confirm boolean) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare actor uuid;ctx jsonb;payload jsonb;prior elara_private.monthly_settlement_requests%rowtype;s public.settlements%rowtype;
 doc jsonb;account uuid;driver_account uuid;offset_amount numeric;remaining numeric;piece numeric;src record;
 payment uuid;movement uuid;result jsonb;origin text;ref text;note text;
begin
 actor:=public.require_admin_user();
 if p_request_key is null or p_confirm is distinct from true or p_use_custody is null or p_cash is null or p_cash::text in('NaN','Infinity','-Infinity')
 or p_cash<0 or p_cash<>round(p_cash,2) or p_cash>999999999999.99 or p_document_type not in('ordinary','complementary') then
 raise exception 'Confirmed exact nonnegative cents and request required.' using errcode='22023';end if;
 perform pg_advisory_xact_lock_shared(580058,1);
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_key::text,93));
 payload:=jsonb_build_array(p_id,p_document_type,p_expected_version,p_use_custody,p_cash);
 select * into prior from elara_private.monthly_settlement_requests where actor_id=actor and request_key=p_request_key;
 if found then
  if prior.operation<>'pay_0109' or prior.payload<>payload then raise exception 'Request key reused.' using errcode='23505';end if;
  -- Recheck scope and current identity even on replay; no stale JWT authorization.
  if not exists(select 1 from elara_scoped.settlements where id=(prior.result->>'ordinary_id')::uuid) then raise exception 'Unavailable.' using errcode='42501';end if;
  return prior.result;
 end if;
 doc:=public.get_settlement_detail_0096(p_id,p_document_type)->'settlement';
 select * into strict s from elara_scoped.settlements where id=(doc->>'ordinary_id')::uuid;
 -- Shared custody/remittance ordering: driver account, central account, driver, parent, complementary.
 select id into driver_account from elara_scoped.cash_accounts where driver_id=s.driver_id and account_type='driver' and status='active' and currency_code='EUR';
 if driver_account is not null then perform 1 from public.cash_accounts where id=driver_account for no key update;end if;
 select id into account from elara_scoped.cash_accounts where account_type='central' and status='active' and currency_code='EUR';
 if account is not null then perform 1 from public.cash_accounts where id=account for no key update;end if;
 perform 1 from public.drivers where id=s.driver_id for update;
 perform 1 from public.settlements where id=s.id for update;
 if p_document_type='complementary' then perform 1 from elara_private.monthly_complementaries_0095 where id=p_id for update;end if;
 ctx:=public.get_settlement_payment_context_0109(p_id,p_document_type);
 if p_expected_version is distinct from ctx->>'version' then
 raise exception 'Balances changed. Review updated amounts and confirm again.' using errcode='40001',detail=ctx::text;end if;
 offset_amount:=case when p_use_custody then least((ctx->>'pending')::numeric,(ctx->>'custody')::numeric) else 0 end;
 if offset_amount+p_cash<=0 or p_cash>(ctx->>'cash_available')::numeric or offset_amount+p_cash>(ctx->>'pending')::numeric then
 raise exception 'Amount outside current balances.' using errcode='22023';end if;
 if public.require_admin_user() is distinct from actor then raise exception 'Live actor changed.' using errcode='42501';end if;
 ref:=ctx->>'reference';origin:=ctx->>'origin';note:=case when offset_amount>0 then 'Compensación aplicada al pago de ' else 'Pago en efectivo de ' end||ref;
 insert into public.settlement_payments(settlement_id,complementary_id,payment_contract,request_key,payment_method,payment_status,amount,cash_amount,offset_amount,
 currency_code,cash_account_id,paid_at,notes,created_by,updated_by)
 values(s.id,case when p_document_type='complementary' then p_id end,109,p_request_key,case when p_cash>0 then 'cash' else 'other' end,
 'completed',offset_amount+p_cash,p_cash,offset_amount,'EUR',case when p_cash>0 then account end,clock_timestamp(),note,actor,actor) returning id into payment;
 remaining:=offset_amount;
 for src in select * from elara_private.driver_cash_available where cash_account_id=driver_account and available_amount>0 order by occurred_at,cash_movement_id loop
  exit when remaining=0;piece:=least(remaining,src.available_amount);
  insert into public.driver_cash_source_allocations(cash_movement_id,driver_id,cash_account_id,currency_code,allocation_type,settlement_id,settlement_payment_id,amount,status,created_by,updated_by)
  values(src.cash_movement_id,s.driver_id,driver_account,'EUR','settlement_offset',s.id,payment,piece,'applied',actor,actor);
  remaining:=remaining-piece;
 end loop;
 if remaining<>0 then raise exception 'Custody changed.' using errcode='40001';end if;
 if p_cash>0 then
 insert into public.cash_movements(cash_account_id,movement_type,movement_category,amount,currency_code,occurred_at,source_type,source_id,idempotency_key,description,metadata,created_by)
 values(account,'outflow','other',p_cash,'EUR',clock_timestamp(),'settlement_payment_0109',payment,'0109/'||payment::text,
 'Pago en efectivo de '||ref,jsonb_build_object('contract','0109','payment_id',payment,'settlement_id',p_id,'document_type',p_document_type),actor) returning id into movement;
 end if;
 result:=jsonb_build_object('contract','0109','id',p_id,'ordinary_id',s.id,'document_type',p_document_type,'request_key',p_request_key,
 'payment_id',payment,'reference',ref,'cash_movement_id',movement,'cash',p_cash::text,'offset',offset_amount::text,'total',(p_cash+offset_amount)::text,
 'pending',((ctx->>'pending')::numeric-p_cash-offset_amount)::text,'status',case when (ctx->>'pending')::numeric=p_cash+offset_amount then 'paid' else 'approved' end);
 if public.require_admin_user() is distinct from actor then raise exception 'Live actor changed.' using errcode='42501';end if;
 perform public.secure_audit('payment','settlement_payments',payment,null,null,result,note,jsonb_build_object('contract','0109','origin',origin),actor,s.driver_id);
 insert into elara_private.monthly_history_0095(ordinary_id,complementary_id,actor,operation,reason,before_data,after_data)
 values(s.id,case when p_document_type='complementary' then p_id end,actor,'pay_0109',note,doc,result);
 insert into elara_private.monthly_settlement_requests values(actor,p_request_key,'pay_0109',payload,result,clock_timestamp());
 return result;
end $$;

create function elara_private.validate_payment_0109(n public.settlement_payments,op text) returns public.settlement_payments
language plpgsql security definer set search_path=pg_catalog as $$
declare s public.settlements%rowtype;c elara_private.monthly_complementaries_0095%rowtype;pending numeric;
begin
 if op<>'INSERT' then raise exception 'Payments 0109 are immutable.' using errcode='23514';end if;
 if public.require_admin_user() is distinct from n.created_by then raise exception 'Actor mismatch.' using errcode='42501';end if;
 select * into s from elara_scoped.settlements where id=n.settlement_id;
 if s.id is null or s.lifecycle_version<>2 or s.currency_code<>'EUR' then raise exception 'Monthly scope required.' using errcode='42501';end if;
 if n.complementary_id is null then
  if s.status<>'approved' then raise exception 'Approved document required.' using errcode='23514';end if;
  pending:=s.payable_amount-elara_private.payment_sum_0109(s.id,'ordinary');
 else
  select * into c from elara_private.monthly_complementaries_0095 where id=n.complementary_id;
  if c.id is null or c.ordinary_id<>s.id or c.driver_id<>s.driver_id or c.status<>'approved' or c.net_amount<=0
   or not exists(select 1 from elara_private.operation_origin where table_name='settlements' and row_id=s.id and origin=c.origin) then
  raise exception 'Approved complementary scope required.' using errcode='23514';end if;
  pending:=c.payable_amount-elara_private.payment_sum_0109(c.id,'complementary');
 end if;
 if n.amount>pending or pending<=0 then raise exception 'Overpayment.' using errcode='23514';end if;
 if n.cash_amount>0 and not exists(select 1 from elara_scoped.cash_accounts where id=n.cash_account_id and account_type='central' and status='active' and currency_code='EUR') then
 raise exception 'Central cash required.' using errcode='42501';end if;
 return n;
end $$;

create function elara_private.apply_payment_0109(n public.settlement_payments) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare total numeric;previous_marker text;
begin
 if n.complementary_id is null then
 total:=elara_private.payment_sum_0109(n.settlement_id,'ordinary');
 previous_marker:=current_setting('elara.settlement_recalculate',true);
 perform set_config('elara.settlement_recalculate',n.settlement_id::text,true);
 update public.settlements set paid_amount=total,pending_amount=payable_amount-total,
 payment_status=case when total=payable_amount then 'paid' else 'partial' end,
 status=case when total=payable_amount then 'paid' else 'approved' end where id=n.settlement_id;
 perform set_config('elara.settlement_recalculate',coalesce(previous_marker,''),true);
 else
 total:=elara_private.payment_sum_0109(n.complementary_id,'complementary');
 update elara_private.monthly_complementaries_0095 set status=case when total=payable_amount then 'paid' else 'approved' end where id=n.complementary_id;
 end if;
end $$;

create function elara_private.payment_reconcile_0109() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare p public.settlement_payments%rowtype;alloc numeric;cash numeric;count_cash integer;
begin
 if tg_table_name='settlement_payments' then p:=new;
 else select * into p from public.settlement_payments where id=new.settlement_payment_id;end if;
 if p.payment_contract<>109 or p.id is null then return null;end if;
 select coalesce(sum(amount),0) into alloc from public.driver_cash_source_allocations where settlement_payment_id=p.id and status='applied';
 select coalesce(sum(amount),0),count(*) into cash,count_cash from public.cash_movements where source_type='settlement_payment_0109' and source_id=p.id
 and movement_type='outflow' and cash_account_id=p.cash_account_id;
 if alloc<>p.offset_amount or cash<>p.cash_amount or count_cash<>(case when p.cash_amount>0 then 1 else 0 end) then
 raise exception 'Payment, custody and central cash do not reconcile.' using errcode='23514';end if;
 return null;
end $$;
create constraint trigger reconcile_payment_0109 after insert on public.settlement_payments deferrable initially deferred for each row execute function elara_private.payment_reconcile_0109();
create constraint trigger reconcile_payment_allocation_0109 after insert on public.driver_cash_source_allocations deferrable initially deferred for each row execute function elara_private.payment_reconcile_0109();

create function elara_private.guard_central_balance_0109() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.movement_category='reversal' and exists(select 1 from public.cash_movements where id=new.original_movement_id and source_type='settlement_payment_0109') then
 raise exception 'Settlement cash payment reversal requires a separate authorized contract.' using errcode='23514';end if;
 if new.movement_type='outflow' and exists(select 1 from public.cash_accounts where id=new.cash_account_id and account_type='central') then
 perform 1 from public.cash_accounts where id=new.cash_account_id for no key update;
 if public.calculate_cash_account_balance(new.cash_account_id)<new.amount then raise exception 'Central cash cannot be negative.' using errcode='23514';end if;
 end if;return new;
end $$;

create function public.get_driver_settlement_payment_history_0109() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare d uuid;result jsonb;
begin
 d:=public.rls_current_driver_id();if d is null then raise exception 'Driver context required.' using errcode='42501';end if;
 select coalesce(jsonb_agg(j order by paid_at desc,id),'[]') into result from (
 select p.id,p.paid_at,jsonb_build_object('id',p.id,'reference',p.human_code,'date',p.paid_at,'document_reference',
 case when p.complementary_id is null then s.human_code else 'COM-'||p.complementary_id::text end,
 'document_id',coalesce(p.complementary_id,s.id),'document_type',case when p.complementary_id is null then 'ordinary' else 'complementary' end,
 'cash',p.cash_amount::text,'offset',p.offset_amount::text,'total',p.amount::text,'currency',p.currency_code,'notes',p.notes) j
 from public.settlement_payments p join elara_scoped.settlements s on s.id=p.settlement_id
 where s.driver_id=d and p.payment_contract=109 and p.payment_status='completed' and s.status in('approved','paid')
 and exists(select 1 from elara_private.operation_origin where table_name='settlements' and row_id=s.id and origin='real')
 order by p.paid_at desc,p.id limit 100) q;
 return jsonb_build_object('contract','0109','payments',result);
end $$;
create trigger aa_central_balance_0109 before insert on public.cash_movements for each row execute function elara_private.guard_central_balance_0109();

create function public.get_settlement_payments_0109(p_id uuid,p_document_type text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare d jsonb;result jsonb;
begin
 d:=public.get_settlement_detail_0096(p_id,p_document_type);
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'reference',p.human_code,'date',p.paid_at,
 'cash',p.cash_amount::text,'offset',p.offset_amount::text,'total',p.amount::text,'notes',p.notes,
 'sources',(select coalesce(jsonb_agg(jsonb_build_object('reference',m.human_code,'amount',a.amount::text) order by m.human_code),'[]')
 from public.driver_cash_source_allocations a join public.cash_movements m on m.id=a.cash_movement_id where a.settlement_payment_id=p.id)) order by p.paid_at,p.id),'[]')
 into result from public.settlement_payments p where payment_contract=109 and
 (p_document_type='ordinary' and p.settlement_id=p_id and p.complementary_id is null or p_document_type='complementary' and p.complementary_id=p_id);
 return jsonb_build_object('contract','0109','id',p_id,'payments',result);
end $$;

revoke all on function public.get_settlement_payment_context_0109(uuid,text),public.pay_settlement_cash_0109(uuid,text,text,boolean,numeric,uuid,boolean),public.get_settlement_payments_0109(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.get_settlement_payment_context_0109(uuid,text),public.pay_settlement_cash_0109(uuid,text,text,boolean,numeric,uuid,boolean),public.get_settlement_payments_0109(uuid,text) to authenticated;
revoke all on function public.get_driver_settlement_payment_history_0109() from public,anon,authenticated,service_role;
grant execute on function public.get_driver_settlement_payment_history_0109() to authenticated;
revoke all on function elara_private.payment_sum_0109(uuid,text),elara_private.validate_payment_0109(public.settlement_payments,text),elara_private.apply_payment_0109(public.settlement_payments),elara_private.payment_reconcile_0109(),elara_private.guard_central_balance_0109() from public,anon,authenticated,service_role;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='elara_private.prepare_monthly_0093(settlements,settlements,text)'::regprocedure)<>'ac7ec386b20794aa1cc4b5e801bc569b' then raise exception '0109 dependency drift: prepare_monthly_0093';end if;
 select pg_get_functiondef('elara_private.prepare_monthly_0093(settlements,settlements,text)'::regprocedure) into f;
 f:=replace(f,$needle$if o.status in('approved','paid') then raise exception 'Approved monthly settlement is immutable.' using errcode='23514';end if;$needle$,$replacement$if o.status in('approved','paid') then
   if o.status<>'approved' or (to_jsonb(n)-array['paid_amount','pending_amount','payment_status','status','row_version','updated_at','updated_by','payable_amount'])
    is distinct from (to_jsonb(o)-array['paid_amount','pending_amount','payment_status','status','row_version','updated_at','updated_by','payable_amount'])
    or n.paid_amount<>elara_private.payment_sum_0109(o.id,'ordinary') or n.paid_amount<=o.paid_amount
    or n.pending_amount<>o.payable_amount-n.paid_amount or n.status<>(case when n.pending_amount=0 then 'paid' else 'approved' end)
    or n.payment_status<>(case when n.pending_amount=0 then 'paid' else 'partial' end) then
    raise exception 'Approved monthly economics are immutable.' using errcode='23514';end if;
   n.row_version:=o.row_version+1;n.updated_by:=actor;return n;
  end if;$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='elara_private.guard_monthly_complementary_0095()'::regprocedure)<>'1768bbaf1a876a96d3052b3986dff4bf' then raise exception '0109 dependency drift: guard_monthly_complementary_0095';end if;
 select pg_get_functiondef('elara_private.guard_monthly_complementary_0095()'::regprocedure) into f;
 f:=replace(f,$needle$if old.status in('approved','paid') then raise exception 'Approved complementary is immutable.' using errcode='23514';end if;$needle$,$replacement$if old.status in('approved','paid') then
   if old.status<>'approved' or (to_jsonb(new)-array['status','row_version','updated_at','payable_amount','is_payable']) is distinct from (to_jsonb(old)-array['status','row_version','updated_at','payable_amount','is_payable'])
    or elara_private.payment_sum_0109(old.id,'complementary')<=0 or elara_private.payment_sum_0109(old.id,'complementary')>old.payable_amount
    or new.status<>(case when elara_private.payment_sum_0109(old.id,'complementary')=old.payable_amount then 'paid' else 'approved' end) then
   raise exception 'Approved complementary economics are immutable.' using errcode='23514';end if;
   new.row_version:=old.row_version+1;new.updated_at:=clock_timestamp();return new;
  end if;$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='prepare_settlement_payment()'::regprocedure)<>'dbc900e0e6ddebb2ac873407af392272' then raise exception '0109 dependency drift: prepare_settlement_payment';end if;
 select pg_get_functiondef('prepare_settlement_payment()'::regprocedure) into f;
 f:=replace(f,$needle$begin
$needle$,$replacement$begin
 if (TG_OP<>'INSERT' and old.payment_contract=109) or (TG_OP<>'DELETE' and new.payment_contract=109) then return elara_private.validate_payment_0109(case when TG_OP='DELETE' then old else new end,TG_OP);end if;
$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='recalculate_settlement_from_payment()'::regprocedure)<>'e4cee289940dd4e20282ae6ae30bf07b' then raise exception '0109 dependency drift: recalculate_settlement_from_payment';end if;
 select pg_get_functiondef('recalculate_settlement_from_payment()'::regprocedure) into f;
 f:=replace(f,$needle$begin
$needle$,$replacement$begin
 if new.payment_contract=109 then perform elara_private.apply_payment_0109(new);return new;end if;
$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='elara_private.block_monthly_financial_write_0093()'::regprocedure)<>'cf9926ee7c14bf2f4556f9fab5217e87' then raise exception '0109 dependency drift: block_monthly_financial_write_0093';end if;
 select pg_get_functiondef('elara_private.block_monthly_financial_write_0093()'::regprocedure) into f;
 f:=replace(f,$needle$begin
$needle$,$replacement$begin
 if tg_table_name='settlement_payments' and (to_jsonb(new)->>'payment_contract')::int=109 then return new;end if;
 if tg_table_name='driver_cash_source_allocations' and exists(select 1 from public.settlement_payments p where p.id=(to_jsonb(new)->>'settlement_payment_id')::uuid and p.payment_contract=109 and p.settlement_id=new.settlement_id) then return new;end if;
$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='elara_private.guard_cash_allocation()'::regprocedure)<>'704e5db0f53e3ee0c115e6d66b3b3494' then raise exception '0109 dependency drift: guard_cash_allocation';end if;
 select pg_get_functiondef('elara_private.guard_cash_allocation()'::regprocedure) into f;
 f:=replace(f,$needle$or v_owner.status<>'draft'$needle$,$replacement$or not (v_owner.status='draft' and new.settlement_payment_id is null or
    v_owner.lifecycle_version=2 and v_owner.status in('approved','paid') and tg_op='INSERT' and new.status='applied' and
    exists(select 1 from public.settlement_payments p where p.id=new.settlement_payment_id and p.payment_contract=109 and p.settlement_id=v_owner.id
      and p.created_by=new.created_by and p.offset_amount>=new.amount+coalesce((select sum(amount) from public.driver_cash_source_allocations where settlement_payment_id=p.id),0)))$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='elara_private.monthly_capabilities_0096(text,text,integer,numeric,boolean,boolean)'::regprocedure)<>'78949ef1286b011a159df9da7b298a10' then raise exception '0109 dependency drift: monthly_capabilities_0096';end if;
 select pg_get_functiondef('elara_private.monthly_capabilities_0096(text,text,integer,numeric,boolean,boolean)'::regprocedure) into f;
 f:=replace(f,$needle$'rectify_partial',false,'pay',false)$needle$,$replacement$'rectify_partial',false,'pay',p_admin and p_lifecycle=2 and p_state='approved' and p_amount>0)$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='elara_private.monthly_read_rows_0096(date)'::regprocedure)<>'ee6f5072e14a37079a89907ba15226f1' then raise exception '0109 dependency drift: monthly_read_rows_0096';end if;
 select pg_get_functiondef('elara_private.monthly_read_rows_0096(date)'::regprocedure) into f;
 f:=replace(f,$needle$with access_context as materialized(
  select public.rls_is_admin() admin_read,public.rls_is_superadmin() super_read,public.rls_current_driver_id() driver_read
 ),parents as materialized(
  select s.*,d.driver_type current_driver_type,concat_ws(' ',p.first_name,p.last_name) driver_name,d.human_code driver_code,a.admin_read,a.super_read
  from public.settlements s join public.drivers d on d.id=s.driver_id join public.persons p on p.id=d.person_id cross join access_context a
  where s.period_start>=p_period and s.period_start<(p_period+interval '1 month')::date
   and elara_private.operation_row_visible('settlements',s.id)
   and elara_private.operation_row_visible('drivers',d.id) and elara_private.operation_row_visible('persons',p.id)
   and (a.admin_read or (s.driver_id=a.driver_read and exists(
    select 1 from elara_private.operation_origin o where o.table_name='settlements' and o.row_id=s.id and o.origin='real')))
 ), ordinary as(
  select jsonb_build_object('id',s.id,'settlement_id',s.id,'document_type','ordinary','human_code',s.human_code,
   'ordinary_id',s.id,'ordinary_reference',s.human_code,'ordinary_version',s.row_version,
   'driver_id',s.driver_id,'driver_name',s.driver_name,'driver_human_code',s.driver_code,
   'driver_type_snapshot',s.driver_type_snapshot,'period_start',s.period_start,'period_end',s.period_end,
   'currency_code',s.currency_code,'lifecycle_version',s.lifecycle_version,'calculation_version',s.calculation_version,
   'status',s.status,'payment_status',s.payment_status,'row_version',s.row_version,
   'created_at',s.created_at,'approved_at',s.approved_at,'updated_at',s.updated_at,
   'driver_amount',s.driver_amount::text,'payable_amount',s.payable_amount::text,'paid_amount',s.paid_amount::text,
   'pending_amount',s.pending_amount::text,'approved_amount',(case when s.status in('approved','paid') then s.driver_amount else 0 end)::text,
   'cash_offset_amount',s.cash_offset_amount::text,'gross_eligible_amount',s.gross_eligible_amount::text,
   'economic_base_amount',(case when s.calculation_version in(3,4) then (s.economic_snapshot->>'taxable_base')::numeric else s.calculation_base_amount end)::text,
   'service_count',i.services,'percentages',i.rates,'variable_percentage',i.rate_count>1,
   'driver_percentage',case when i.rate_count=1 then i.rate else s.driver_percentage end,
   'regularization_reason',null,'is_payable',s.payable_amount>0,
   'actions',elara_private.monthly_capabilities_0096('ordinary',s.status,s.lifecycle_version,s.payable_amount,s.admin_read,s.super_read)) j
  from parents s left join lateral(
   select count(*) filter(where item_type='service_income' and gross_amount>0)::int services,
    count(distinct driver_percentage_snapshot) filter(where item_type='service_income') rate_count,
    min(driver_percentage_snapshot) filter(where item_type='service_income') rate,
    coalesce(jsonb_agg(distinct driver_percentage_snapshot) filter(where item_type='service_income'),'[]') rates
   from elara_private.regularized_items_0095 where settlement_id=s.id
  ) i on true where s.admin_read or s.status in('approved','paid')
 ), complementary as(
  select jsonb_build_object('id',c.id,'settlement_id',c.id,'document_type','complementary',
   'human_code','COM-'||c.id::text,'ordinary_id',s.id,'ordinary_reference',s.human_code,'ordinary_version',s.row_version,
   'driver_id',s.driver_id,'driver_name',s.driver_name,'driver_human_code',s.driver_code,'driver_type_snapshot',s.driver_type_snapshot,
   'period_start',c.period,'period_end',(c.period+interval '1 month - 1 day')::date,'currency_code',c.currency,
   'lifecycle_version',2,'calculation_version',s.calculation_version,'status',c.status,
   'payment_status',case when c.status='paid' then 'paid' when c.net_amount<=0 then 'not_payable' else 'unpaid' end,
   'row_version',c.row_version,'created_at',c.created_at,'approved_at',c.approved_at,'updated_at',c.updated_at,
   'driver_amount',c.net_amount::text,'payable_amount',c.payable_amount::text,
   'paid_amount',(case when c.status='paid' then c.payable_amount else 0 end)::text,
   'pending_amount',(case when c.status='paid' then 0 else c.payable_amount end)::text,
   'approved_amount',(case when c.status in('approved','paid') then c.net_amount else 0 end)::text,
   'cash_offset_amount','0.00','gross_eligible_amount',i.gross::text,'economic_base_amount',i.base::text,
   'service_count',i.services,'percentages',i.rates,'variable_percentage',i.rate_count>1,'driver_percentage',i.rate,
   'regularization_reason',i.reasons,'is_payable',c.is_payable,
   'actions',elara_private.monthly_capabilities_0096('complementary',c.status,2,c.net_amount,s.admin_read,s.super_read)) j
  from parents s join elara_private.monthly_complementaries_0095 c on c.ordinary_id=s.id
  join elara_private.operation_origin o on o.table_name='settlements' and o.row_id=s.id and o.origin=c.origin
  left join lateral(
   select count(distinct e.service_id)::int services,count(distinct e.snapshot->'item'->>'driver_percentage_snapshot') rate_count,
    min((e.snapshot->'item'->>'driver_percentage_snapshot')::numeric) rate,
    coalesce(jsonb_agg(distinct e.snapshot->'item'->'driver_percentage_snapshot'),'[]') rates,
    coalesce(sum((case when e.kind='full_reversal' then -1 else 1 end)*(e.snapshot->'item'->>'gross_amount')::numeric),0) gross,
    coalesce(sum((case when e.kind='full_reversal' then -1 else 1 end)*coalesce((e.snapshot->'item'->'economic_snapshot'->>'taxable_base')::numeric,(e.snapshot->'item'->>'eligible_amount')::numeric)),0) base,
    string_agg(distinct case when s.admin_read then e.reason when e.kind='full_reversal' then 'Reversión total' else 'Devengo tardío' end,' · ' order by case when s.admin_read then e.reason when e.kind='full_reversal' then 'Reversión total' else 'Devengo tardío' end) reasons
   from elara_private.monthly_assignments_0095 a join elara_private.monthly_events_0095 e on e.id=a.event_id
   where a.complementary_id=c.id and e.origin=c.origin
  ) i on true where c.driver_id=s.driver_id and c.period=s.period_start
   and (s.admin_read or c.status in('approved','paid'))
 ) select j from ordinary union all select j from complementary$needle$,$replacement$with access_context as materialized(
  select public.rls_is_admin() admin_read,public.rls_is_superadmin() super_read,public.rls_current_driver_id() driver_read
 ),parents as materialized(
  select s.*,d.driver_type current_driver_type,concat_ws(' ',p.first_name,p.last_name) driver_name,d.human_code driver_code,a.admin_read,a.super_read
  from public.settlements s join public.drivers d on d.id=s.driver_id join public.persons p on p.id=d.person_id cross join access_context a
  where s.period_start>=p_period and s.period_start<(p_period+interval '1 month')::date
   and elara_private.operation_row_visible('settlements',s.id)
   and elara_private.operation_row_visible('drivers',d.id) and elara_private.operation_row_visible('persons',p.id)
   and (a.admin_read or (s.driver_id=a.driver_read and exists(
    select 1 from elara_private.operation_origin o where o.table_name='settlements' and o.row_id=s.id and o.origin='real')))
 ), ordinary as(
  select jsonb_build_object('payment_contract','0109','id',s.id,'settlement_id',s.id,'document_type','ordinary','human_code',s.human_code,
   'ordinary_id',s.id,'ordinary_reference',s.human_code,'ordinary_version',s.row_version,
   'driver_id',s.driver_id,'driver_name',s.driver_name,'driver_human_code',s.driver_code,
   'driver_type_snapshot',s.driver_type_snapshot,'period_start',s.period_start,'period_end',s.period_end,
   'currency_code',s.currency_code,'lifecycle_version',s.lifecycle_version,'calculation_version',s.calculation_version,
   'status',s.status,'payment_status',s.payment_status,'row_version',s.row_version,
   'created_at',s.created_at,'approved_at',s.approved_at,'updated_at',s.updated_at,
   'driver_amount',s.driver_amount::text,'payable_amount',s.payable_amount::text,'paid_amount',s.paid_amount::text,
   'pending_amount',s.pending_amount::text,'approved_amount',(case when s.status in('approved','paid') then s.driver_amount else 0 end)::text,
   'cash_offset_amount',s.cash_offset_amount::text,'gross_eligible_amount',s.gross_eligible_amount::text,
   'economic_base_amount',(case when s.calculation_version in(3,4) then (s.economic_snapshot->>'taxable_base')::numeric else s.calculation_base_amount end)::text,
   'service_count',i.services,'percentages',i.rates,'variable_percentage',i.rate_count>1,
   'driver_percentage',case when i.rate_count=1 then i.rate else s.driver_percentage end,
   'regularization_reason',null,'is_payable',s.payable_amount>0,
   'actions',elara_private.monthly_capabilities_0096('ordinary',s.status,s.lifecycle_version,s.payable_amount,s.admin_read,s.super_read)) j
  from parents s left join lateral(
   select count(*) filter(where item_type='service_income' and gross_amount>0)::int services,
    count(distinct driver_percentage_snapshot) filter(where item_type='service_income') rate_count,
    min(driver_percentage_snapshot) filter(where item_type='service_income') rate,
    coalesce(jsonb_agg(distinct driver_percentage_snapshot) filter(where item_type='service_income'),'[]') rates
   from elara_private.regularized_items_0095 where settlement_id=s.id
  ) i on true where s.admin_read or s.status in('approved','paid')
 ), complementary as(
  select jsonb_build_object('payment_contract','0109','id',c.id,'settlement_id',c.id,'document_type','complementary',
   'human_code','COM-'||c.id::text,'ordinary_id',s.id,'ordinary_reference',s.human_code,'ordinary_version',s.row_version,
   'driver_id',s.driver_id,'driver_name',s.driver_name,'driver_human_code',s.driver_code,'driver_type_snapshot',s.driver_type_snapshot,
   'period_start',c.period,'period_end',(c.period+interval '1 month - 1 day')::date,'currency_code',c.currency,
   'lifecycle_version',2,'calculation_version',s.calculation_version,'status',c.status,
   'payment_status',case when c.status='paid' then 'paid' when c.net_amount<=0 then 'not_payable' when elara_private.payment_sum_0109(c.id,'complementary')>0 then 'partial' else 'unpaid' end,
   'row_version',c.row_version,'created_at',c.created_at,'approved_at',c.approved_at,'updated_at',c.updated_at,
   'driver_amount',c.net_amount::text,'payable_amount',c.payable_amount::text,
   'paid_amount',elara_private.payment_sum_0109(c.id,'complementary')::text,
   'pending_amount',(c.payable_amount-elara_private.payment_sum_0109(c.id,'complementary'))::text,
   'approved_amount',(case when c.status in('approved','paid') then c.net_amount else 0 end)::text,
   'cash_offset_amount','0.00','gross_eligible_amount',i.gross::text,'economic_base_amount',i.base::text,
   'service_count',i.services,'percentages',i.rates,'variable_percentage',i.rate_count>1,'driver_percentage',i.rate,
   'regularization_reason',i.reasons,'is_payable',c.is_payable,
   'actions',elara_private.monthly_capabilities_0096('complementary',c.status,2,c.net_amount,s.admin_read,s.super_read)) j
  from parents s join elara_private.monthly_complementaries_0095 c on c.ordinary_id=s.id
  join elara_private.operation_origin o on o.table_name='settlements' and o.row_id=s.id and o.origin=c.origin
  left join lateral(
   select count(distinct e.service_id)::int services,count(distinct e.snapshot->'item'->>'driver_percentage_snapshot') rate_count,
    min((e.snapshot->'item'->>'driver_percentage_snapshot')::numeric) rate,
    coalesce(jsonb_agg(distinct e.snapshot->'item'->'driver_percentage_snapshot'),'[]') rates,
    coalesce(sum((case when e.kind='full_reversal' then -1 else 1 end)*(e.snapshot->'item'->>'gross_amount')::numeric),0) gross,
    coalesce(sum((case when e.kind='full_reversal' then -1 else 1 end)*coalesce((e.snapshot->'item'->'economic_snapshot'->>'taxable_base')::numeric,(e.snapshot->'item'->>'eligible_amount')::numeric)),0) base,
    string_agg(distinct case when s.admin_read then e.reason when e.kind='full_reversal' then 'Reversión total' else 'Devengo tardío' end,' · ' order by case when s.admin_read then e.reason when e.kind='full_reversal' then 'Reversión total' else 'Devengo tardío' end) reasons
   from elara_private.monthly_assignments_0095 a join elara_private.monthly_events_0095 e on e.id=a.event_id
   where a.complementary_id=c.id and e.origin=c.origin
  ) i on true where c.driver_id=s.driver_id and c.period=s.period_start
   and (s.admin_read or c.status in('approved','paid'))
 ) select j from ordinary union all select j from complementary$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='get_driver_cash_finance_summary()'::regprocedure)<>'175c0b661f514706c8adbb8b163b674f' then raise exception '0109 dependency drift: get_driver_cash_finance_summary';end if;
 select pg_get_functiondef('get_driver_cash_finance_summary()'::regprocedure) into f;
 f:=replace(f,$needle$  remitted_amount := v_remitted_amount;$needle$,$replacement$  remitted_amount := v_remitted_amount+coalesce((select sum(p.offset_amount) from public.settlement_payments p join elara_scoped.settlements s on s.id=p.settlement_id where p.payment_contract=109 and p.payment_status='completed' and s.driver_id=v_driver_id),0);$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='elara_private.check_settlement_economics()'::regprocedure)<>'7c187f7da3148e5021b05fdddff93eae' then raise exception '0109 dependency drift: check_settlement_economics';end if;
 select pg_get_functiondef('elara_private.check_settlement_economics()'::regprocedure) into f;
 f:=replace(f,$needle$where settlement_id=v_id and status<>'released'$needle$,$replacement$where settlement_id=v_id and status<>'released' and settlement_payment_id is null$replacement$);execute f;
end $patch$;

do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='get_cash_custody_holders(uuid[])'::regprocedure)<>'c6f6b60d9d1838db050b67ef1a5d12e9' then raise exception '0109 dependency drift: get_cash_custody_holders';end if;
 select pg_get_functiondef('get_cash_custody_holders(uuid[])'::regprocedure) into f;
 f:=replace(f,$needle$'holder',nullif$needle$,$replacement$'pending_remittance',case when a.account_type='driver' then coalesce((select sum(available_amount) from elara_private.driver_cash_available where cash_account_id=a.id),0)::text end,
  'payment_offset',case when a.account_type='driver' then coalesce((select sum(x.amount) from public.driver_cash_source_allocations x where x.cash_account_id=a.id and x.settlement_payment_id is not null and x.status='applied'),0)::text end,
  'holder',nullif$replacement$);execute f;
end $patch$;

commit;
