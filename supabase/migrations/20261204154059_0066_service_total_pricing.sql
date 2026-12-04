-- 0066 LOCAL: inclusive service totals, versioned REAL VAT, optional agreed draft.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
lock table public.service_financials in share row exclusive mode;
do $pin$ begin
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope must be enabled'; end if;
 if md5((select prosrc from pg_proc where oid='public.recalculate_service_financial(uuid)'::regprocedure))<>'a6ccb625424bc56c50fb435cdff5b923' or
    md5((select prosrc from pg_proc where oid='public.prepare_service_financial()'::regprocedure))<>'41a941f92c4119da4364283b65c86cf1' then raise exception '0066 dependency drift'; end if;
 if (select md5(pg_get_triggerdef(oid)) from pg_trigger where tgrelid='public.service_financials'::regclass and tgname='prepare_service_financials') is distinct from 'b75a56e5fea9113610f769e090f3cde2' then raise exception '0066 trigger dependency drift';end if;
end $pin$;
-- New private records cannot be read or changed through the Data API.
create function elara_private.service_pricing_transaction_guard() returns void
language plpgsql set search_path=pg_catalog as $$begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Service pricing requires READ COMMITTED.' using errcode='0A000';end if;
end $$;
revoke all on function elara_private.service_pricing_transaction_guard() from public,anon,authenticated,service_role;
create table elara_private.service_tax_policies (
 id uuid primary key default extensions.gen_random_uuid(),
 operation_scope text not null default 'real' check(operation_scope='real'),
 rate numeric not null check(rate>=0 and rate<=100 and rate=round(rate,4)),
 effective_from timestamptz not null unique,
 created_at timestamptz not null default clock_timestamp(),
 created_by uuid references public.app_users(id),
 reason text not null check(length(trim(reason)) between 1 and 2000)
);
insert into elara_private.service_tax_policies(rate,effective_from,reason)
 values(10,statement_timestamp(),'Initial service VAT configuration; no historical repricing.');
create table elara_private.service_pricing_requests (
 actor_id uuid not null references public.app_users(id),request_key uuid not null,
 operation text not null,payload jsonb not null,result jsonb not null,
 created_at timestamptz not null default clock_timestamp(),primary key(actor_id,request_key)
);
alter table elara_private.service_tax_policies enable row level security;
alter table elara_private.service_pricing_requests enable row level security;
revoke all on elara_private.service_tax_policies,elara_private.service_pricing_requests from public,anon,authenticated,service_role;
-- Operational timestamps record an action, not necessarily the actual supply.
-- Never infer a tax point from the schedule, creation time or administrative closure.
create table elara_private.service_tax_reviews (
 id uuid primary key default extensions.gen_random_uuid(),
 service_id uuid not null references public.services(id),
 tax_point_at timestamptz not null check(isfinite(tax_point_at)),
 evidence text not null check(length(trim(evidence)) between 10 and 2000),
 reason text not null check(length(trim(reason)) between 10 and 2000),
 treatment text not null check(treatment='ordinary_transport_no_advance'),
 reviewed_by uuid not null references public.app_users(id),
 reviewed_at timestamptz not null default clock_timestamp()
);
alter table elara_private.service_tax_reviews enable row level security;
revoke all on elara_private.service_tax_reviews from public,anon,authenticated,service_role;
create function elara_private.prevent_service_tax_record_changes() returns trigger
language plpgsql set search_path=pg_catalog as $$begin
 raise exception 'Tax history is append-only.' using errcode='23514';
end $$;
revoke all on function elara_private.prevent_service_tax_record_changes() from public,anon,authenticated,service_role;
create trigger service_tax_policies_immutable before update or delete on elara_private.service_tax_policies
 for each row execute function elara_private.prevent_service_tax_record_changes();
create trigger service_tax_reviews_immutable before update or delete on elara_private.service_tax_reviews
 for each row execute function elara_private.prevent_service_tax_record_changes();
alter table public.service_financials
 add column agreed_total_amount numeric check(agreed_total_amount>=0 and agreed_total_amount<=999999999999.99 and agreed_total_amount=round(agreed_total_amount,2)),
 add column price_input_mode text not null default 'exclusive' check(price_input_mode in('exclusive','inclusive')),
 add column inclusive_total_amount numeric(14,2),
 add column tax_policy_id uuid references elara_private.service_tax_policies(id),
 add column tax_review_id uuid references elara_private.service_tax_reviews(id),
 add column tax_point_at timestamptz,
 drop constraint service_financials_tax_formula,
 add constraint service_financials_tax_formula check(
  (price_input_mode='exclusive' and inclusive_total_amount is null and tax_policy_id is null and tax_review_id is null and tax_point_at is null and tax_amount=round(taxable_base_amount*tax_rate/100,2)) or
  (price_input_mode='inclusive' and inclusive_total_amount is not null and tax_policy_id is not null and tax_review_id is not null and tax_point_at is not null and isfinite(tax_point_at) and
   inclusive_total_amount=total_amount and taxable_base_amount=round(inclusive_total_amount/(1+tax_rate/100),2) and tax_amount=inclusive_total_amount-taxable_base_amount)
 );
-- SELECT * views have a fixed row descriptor: append the new fields explicitly.
create or replace view elara_scoped.service_financials with(security_invoker=true) as
 select * from public.service_financials where elara_private.operation_row_visible('service_financials',id);

create function public.get_service_tax_configuration() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare current_policy elara_private.service_tax_policies%rowtype; history jsonb;
begin
 perform public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501'; end if;
 select * into strict current_policy from elara_private.service_tax_policies where effective_from<=statement_timestamp() order by effective_from desc limit 1;
 select jsonb_agg(jsonb_build_object('id',id,'rate',rate::text,'effective_from',effective_from,'reason',reason,'created_at',created_at) order by effective_from desc) into history from elara_private.service_tax_policies;
 return jsonb_build_object('id',current_policy.id,'rate',current_policy.rate::text,'effective_from',current_policy.effective_from,'history',history,'application','tax_point');
end $$;

create function public.admin_set_service_tax_rate(p_request_key uuid,p_rate numeric,p_effective_from timestamptz,p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; args jsonb; prior elara_private.service_pricing_requests%rowtype; policy elara_private.service_tax_policies%rowtype; result jsonb;
begin
 a:=public.require_superadmin_user();
 perform elara_private.service_pricing_transaction_guard();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501'; end if;
 if p_request_key is null or p_rate is null or p_rate<0 or p_rate>100 or p_rate<>round(p_rate,4) or (p_effective_from is not null and not isfinite(p_effective_from)) or length(trim(coalesce(p_reason,''))) not between 1 and 2000 then raise exception 'Invalid VAT rate or reason.' using errcode='22023'; end if;
 args:=jsonb_build_object('rate',p_rate,'effective_from',p_effective_from,'reason',trim(p_reason));
 perform pg_advisory_xact_lock(660066,1);
 select * into prior from elara_private.service_pricing_requests where actor_id=a and request_key=p_request_key;
 if found then if prior.operation<>'tax' or prior.payload<>args then raise exception 'Request key reused.' using errcode='23505'; end if; return prior.result; end if;
 if coalesce(p_effective_from,clock_timestamp())<statement_timestamp() or coalesce(p_effective_from,clock_timestamp())<=(select max(effective_from) from elara_private.service_tax_policies) then raise exception 'VAT effective time must be new and not retrospective.' using errcode='22023'; end if;
 insert into elara_private.service_tax_policies(rate,effective_from,created_by,reason) values(p_rate,coalesce(p_effective_from,clock_timestamp()),a,trim(p_reason)) returning * into policy;
 result:=jsonb_build_object('id',policy.id,'rate',policy.rate::text,'effective_from',policy.effective_from);
 perform public.secure_audit('insert','app_settings',policy.id,null,null,result,p_reason,jsonb_build_object('operation','service_tax_policy','scope','real','request_key',p_request_key),a,null);
 insert into elara_private.service_pricing_requests values(a,p_request_key,'tax',args,result,clock_timestamp());
 return result;
end $$;

-- Backfill only previously uncovered history, with documentary basis. Never
-- rewrite a configured interval or a finalized snapshot.
create function public.admin_register_service_tax_history(p_request_key uuid,p_rate numeric,p_effective_from timestamptz,p_reason text,p_evidence text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; args jsonb; prior elara_private.service_pricing_requests%rowtype; policy elara_private.service_tax_policies%rowtype; result jsonb;
begin
 a:=public.require_superadmin_user();perform elara_private.service_pricing_transaction_guard();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501';end if;
 if p_request_key is null or p_rate is null or p_rate<0 or p_rate>100 or p_rate<>round(p_rate,4) or
    p_effective_from is null or not isfinite(p_effective_from) or length(trim(coalesce(p_reason,''))) not between 10 and 1000 or
    length(trim(coalesce(p_evidence,''))) not between 10 and 900 then raise exception 'Historical legal basis and evidence required.' using errcode='22023';end if;
 args:=jsonb_build_array(p_rate,p_effective_from,trim(p_reason),trim(p_evidence));
 perform pg_advisory_xact_lock(660066,1);
 select * into prior from elara_private.service_pricing_requests where actor_id=a and request_key=p_request_key;
 if found then if prior.operation<>'tax_history' or prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;end if;
 if p_effective_from>clock_timestamp() or p_effective_from>=(select min(effective_from) from elara_private.service_tax_policies) or
    exists(select 1 from public.service_financials where price_input_mode='inclusive' and tax_point_at>=p_effective_from and tax_point_at<(select min(effective_from) from elara_private.service_tax_policies)) then
  raise exception 'Only uncovered historical periods may be documented.' using errcode='23514';end if;
 insert into elara_private.service_tax_policies(rate,effective_from,created_by,reason)
 values(p_rate,p_effective_from,a,trim(p_reason)||' | Evidence: '||trim(p_evidence)) returning * into policy;
 result:=jsonb_build_object('id',policy.id,'rate',policy.rate::text,'effective_from',policy.effective_from);
 perform public.secure_audit('insert','app_settings',policy.id,null,null,result,p_reason,jsonb_build_object('operation','service_tax_history','evidence',p_evidence,'scope','real','request_key',p_request_key),a,null);
 insert into elara_private.service_pricing_requests values(a,p_request_key,'tax_history',args,result,clock_timestamp());return result;
end $$;

create function public.admin_review_service_tax_point(p_request_key uuid,p_service_id uuid,p_tax_point_at timestamptz,p_reason text,p_evidence text,p_ordinary_no_advance boolean,p_expected_review_id uuid default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; args jsonb; prior elara_private.service_pricing_requests%rowtype; review elara_private.service_tax_reviews%rowtype; result jsonb; current_review uuid;
begin
 a:=public.require_superadmin_user();perform elara_private.service_pricing_transaction_guard();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501';end if;
 if p_request_key is null or p_tax_point_at is null or not isfinite(p_tax_point_at) or p_tax_point_at>clock_timestamp() or p_ordinary_no_advance is distinct from true or
    length(trim(coalesce(p_reason,''))) not between 10 and 2000 or length(trim(coalesce(p_evidence,''))) not between 10 and 2000 then
  raise exception 'Reliable supply time, evidence and ordinary/no-advance confirmation required; special cases need fiscal review.' using errcode='22023';end if;
 args:=jsonb_build_array(p_service_id,p_tax_point_at,trim(p_reason),trim(p_evidence),p_ordinary_no_advance,p_expected_review_id);
 perform pg_advisory_xact_lock(660066,1);
 select * into prior from elara_private.service_pricing_requests where actor_id=a and request_key=p_request_key;
 if found then if prior.operation<>'tax_review' or prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;end if;
 perform 1 from elara_scoped.services s join elara_private.operation_origin o on o.table_name='services' and o.row_id=s.id and o.origin='real' where s.id=p_service_id and s.operational_status='completed' for update of s;
 if not found then raise exception 'Completed REAL service required.' using errcode='23514';end if;
 perform 1 from public.service_financials where service_id=p_service_id and pricing_status='draft' for update;
 if not found then raise exception 'Draft price required.' using errcode='23514';end if;
 if exists(select 1 from public.service_payments where service_id=p_service_id and payment_status in('completed','reversed')) then raise exception 'Payments require special fiscal review.' using errcode='23514';end if;
 select id into current_review from elara_private.service_tax_reviews where service_id=p_service_id order by reviewed_at desc,id desc limit 1;
 if current_review is distinct from p_expected_review_id then raise exception 'Tax review changed; reread.' using errcode='40001';end if;
 insert into elara_private.service_tax_reviews(service_id,tax_point_at,evidence,reason,treatment,reviewed_by)
 values(p_service_id,p_tax_point_at,trim(p_evidence),trim(p_reason),'ordinary_transport_no_advance',a) returning * into review;
 result:=to_jsonb(review);
 perform public.secure_audit('update','service_financials',(select id from public.service_financials where service_id=p_service_id),null,null,result,p_reason,jsonb_build_object('operation','service_tax_review','scope','real','request_key',p_request_key),a,null);
 insert into elara_private.service_pricing_requests values(a,p_request_key,'tax_review',args,result,clock_timestamp());return result;
end $$;

create function public.get_service_pricing_context(p_service_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare f public.service_financials%rowtype; state text; policy jsonb; review elara_private.service_tax_reviews%rowtype; configuration jsonb; observations jsonb;
begin
 perform public.require_admin_user();configuration:=public.get_service_tax_configuration();
 select s.operational_status into state from elara_scoped.services s join elara_private.operation_origin o on o.table_name='services' and o.row_id=s.id and o.origin='real' where s.id=p_service_id;
 if not found then raise exception 'REAL service not found.' using errcode='23503'; end if;
 select * into strict f from elara_scoped.service_financials where service_id=p_service_id;
 if f.tax_review_id is not null then select * into review from elara_private.service_tax_reviews where id=f.tax_review_id;
 else select * into review from elara_private.service_tax_reviews where service_id=p_service_id order by reviewed_at desc,id desc limit 1;end if;
 if review.id is not null then
  select jsonb_build_object('id',id,'rate',rate::text,'effective_from',effective_from) into policy from elara_private.service_tax_policies where effective_from<=review.tax_point_at order by effective_from desc limit 1;
 end if;
 select jsonb_build_object('scheduled_start_at',s.scheduled_start_at,'created_at',s.created_at,
  'driver_progress',(select jsonb_agg(jsonb_build_object('started_at',p.started_at,'finished_at',p.finished_at,'stage',p.stage)) from elara_scoped.service_driver_progress p where p.service_id=s.id),
  'closure',(select jsonb_agg(jsonb_build_object('closed_at',c.closed_at,'closure_type',c.closure_type)) from elara_scoped.service_closures c where c.service_id=s.id),
  'price_finalized_at',f.finalized_at) into observations from elara_scoped.services s where s.id=p_service_id;
 return jsonb_build_object('service_id',p_service_id,'operational_status',state,'pricing_status',f.pricing_status,'agreed_total',f.agreed_total_amount::text,'total',f.total_amount::text,'base',f.taxable_base_amount::text,'tax',f.tax_amount::text,'rate',f.tax_rate::text,'policy',policy,'tax_review',case when review.id is not null then to_jsonb(review) end,'tax_point_at',f.tax_point_at,'observed_dates',observations,'configuration',configuration,'currency',f.currency_code);
end $$;

create function public.admin_set_service_agreed_price(p_request_key uuid,p_service_id uuid,p_total numeric,p_expected_total numeric) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; f public.service_financials%rowtype; prior elara_private.service_pricing_requests%rowtype; args jsonb; result jsonb;
begin
 a:=public.require_admin_user();perform public.get_service_pricing_context(p_service_id);
 perform elara_private.service_pricing_transaction_guard();
 if p_request_key is null or p_total is not null and (p_total<0 or p_total>999999999999.99 or p_total<>round(p_total,2)) then raise exception 'Invalid agreed total.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('0066/'||a::text||'/'||p_request_key::text,0));
 args:=jsonb_build_object('service',p_service_id,'total',p_total,'expected',p_expected_total);
 select * into prior from elara_private.service_pricing_requests where actor_id=a and request_key=p_request_key;
 if found then if prior.operation<>'agreed' or prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;end if;
 perform 1 from public.services where id=p_service_id for update;
 select * into strict f from elara_scoped.service_financials where service_id=p_service_id for update;
 if f.pricing_status<>'draft' or f.agreed_total_amount is distinct from p_expected_total then raise exception 'Draft changed; reread before saving.' using errcode='40001'; end if;
 if exists(select 1 from public.services where id=p_service_id and operational_status in('cancelled','no_show','not_performed')) then raise exception 'Service state forbids pricing.' using errcode='23514';end if;
 perform set_config('elara.total_pricing',f.id::text,true);
 update public.service_financials set agreed_total_amount=p_total,updated_by=a where id=f.id;
 perform set_config('elara.total_pricing','',true);
 result:=jsonb_build_object('service_id',p_service_id,'agreed_total',p_total::text);
 perform public.secure_audit('update','service_financials',f.id,null,jsonb_build_object('agreed_total',f.agreed_total_amount),result,'Agreed price draft; no payment.',jsonb_build_object('operation','service_agreed_price','request_key',p_request_key),a,null);
 insert into elara_private.service_pricing_requests values(a,p_request_key,'agreed',args,result,clock_timestamp());return result;
end $$;

create function public.admin_finalize_service_total(p_request_key uuid,p_service_id uuid,p_total numeric,p_policy_id uuid,p_notes text default null,p_review_id uuid default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; f public.service_financials%rowtype; policy elara_private.service_tax_policies%rowtype; review elara_private.service_tax_reviews%rowtype; prior elara_private.service_pricing_requests%rowtype; args jsonb; result jsonb; base numeric; tax numeric;
begin
 a:=public.require_admin_user();perform public.get_service_pricing_context(p_service_id);
 perform elara_private.service_pricing_transaction_guard();
 if p_request_key is null or p_policy_id is null or p_total is null or p_total<0 or p_total>999999999999.99 or p_total<>round(p_total,2) or length(coalesce(p_notes,''))>10000 then raise exception 'Invalid total.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('0066/'||a::text||'/'||p_request_key::text,0));
 args:=jsonb_build_object('service',p_service_id,'total',p_total,'policy',p_policy_id,'notes',p_notes,'review',p_review_id);
 select * into prior from elara_private.service_pricing_requests where actor_id=a and request_key=p_request_key;
 if found then if prior.operation<>'finalize' or prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;end if;
 -- Same order everywhere: policy gate, service, finance. VAT changes cannot race confirmation.
 perform pg_advisory_xact_lock(660066,1);
 perform 1 from public.services where id=p_service_id for update;
 select * into strict f from elara_scoped.service_financials where service_id=p_service_id for update;
 if f.pricing_status<>'draft' or f.currency_code<>'EUR' or exists(select 1 from public.services where id=p_service_id and operational_status in('cancelled','no_show','not_performed')) then raise exception 'Service state forbids pricing.' using errcode='23514';end if;
 if exists(select 1 from elara_scoped.service_payments where service_financial_id=f.id and payment_status='completed') then raise exception 'Existing payment forbids repricing.' using errcode='23514';end if;
 select * into review from elara_private.service_tax_reviews where service_id=p_service_id order by reviewed_at desc,id desc limit 1;
 if review.id is null or p_review_id is distinct from review.id then raise exception 'Explicit current tax review required.' using errcode='40001';end if;
 if not exists(select 1 from public.services where id=p_service_id and operational_status='completed') or
    exists(select 1 from public.service_payments where service_id=p_service_id and payment_status in('completed','reversed')) then raise exception 'Ordinary completed transport without advances required.' using errcode='23514';end if;
 select * into policy from elara_private.service_tax_policies where effective_from<=review.tax_point_at order by effective_from desc limit 1;
 if policy.id is null then raise exception 'No documented VAT policy covers the tax point.' using errcode='23514';end if;
 if policy.id<>p_policy_id then raise exception 'VAT at tax point changed; review the breakdown.' using errcode='40001';end if;
 base:=round(p_total/(1+policy.rate/100),2);tax:=p_total-base;
 -- An exclusive cents-only base cannot express every inclusive total. Persist the
 -- complete inclusive row atomically, before immediate CHECKs and AFTER recalculation.
 delete from elara_scoped.service_price_components where service_financial_id=f.id;
 insert into public.service_price_components(service_financial_id,component_type,label,quantity,unit_amount,line_amount,sort_order,created_by,updated_by)
 values(f.id,'base_fare','Base service price',1,base,base,0,a,a);
 perform set_config('elara.total_pricing',f.id::text,true);
 perform set_config('elara.service_financial_recalculate',f.id::text,true);
 update public.service_financials set price_input_mode='inclusive',inclusive_total_amount=p_total,tax_policy_id=policy.id,tax_review_id=review.id,tax_point_at=review.tax_point_at,
   tax_rate=policy.rate,tax_amount=tax,total_amount=p_total,pending_amount=p_total-paid_amount,agreed_total_amount=p_total,
   pricing_status='finalized',finalized_at=clock_timestamp(),finalized_by=a,notes=coalesce(p_notes,notes),updated_by=a where id=f.id;
 perform set_config('elara.total_pricing','',true);
 perform set_config('elara.service_financial_recalculate','',true);
 perform public.recalculate_service_financial(f.id);
 result:=jsonb_build_object('service_id',p_service_id,'financial_id',f.id,'total',p_total::text,'base',base::text,'tax',tax::text,'rate',policy.rate::text,'policy_id',policy.id,'tax_review_id',review.id,'tax_point_at',review.tax_point_at);
 perform public.secure_audit('update','service_financials',f.id,null,to_jsonb(f),result,'Inclusive service price finalized; no payment.',jsonb_build_object('operation','service_total_finalize','request_key',p_request_key),a,null);
 insert into elara_private.service_pricing_requests values(a,p_request_key,'finalize',args,result,clock_timestamp());return result;
end $$;

create function public.admin_create_service_with_agreed_price(p_request_key uuid,p_customer_id uuid,p_service_type text,p_scheduled_start_at timestamptz,p_itinerary jsonb,p_passenger_display_name text default null,p_passenger_phone text default null,p_notes text default null,p_agreed_total numeric default null)
returns table(service_id uuid,human_code text) language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; prior elara_private.service_pricing_requests%rowtype; args jsonb; created record; result jsonb;
begin
 a:=public.require_admin_user();
 perform elara_private.service_pricing_transaction_guard();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501'; end if;
 if p_request_key is null or p_agreed_total is not null and (p_agreed_total<0 or p_agreed_total>999999999999.99 or p_agreed_total<>round(p_agreed_total,2)) then raise exception 'Invalid agreed total.' using errcode='22023';end if;
 args:=jsonb_build_array(p_customer_id,p_service_type,p_scheduled_start_at,p_itinerary,p_passenger_display_name,p_passenger_phone,p_notes,p_agreed_total);
 perform pg_advisory_xact_lock(hashtextextended('0066/'||a::text||'/'||p_request_key::text,0));
 select * into prior from elara_private.service_pricing_requests where actor_id=a and request_key=p_request_key;
 if found then if prior.operation<>'create' or prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;
 return query select (prior.result->>'service_id')::uuid,prior.result->>'human_code';return;end if;
 -- Do not attach a new price to a historical 0062 receipt implicitly.
 perform pg_advisory_xact_lock(hashtextextended('0062/'||a::text||'/'||p_request_key::text,0));
 if exists(select 1 from elara_private.service_itinerary_requests where actor_id=a and request_key=p_request_key) then raise exception 'Existing itinerary request; review service.' using errcode='23505';end if;
 select * into strict created from public.admin_create_service_with_itinerary(p_request_key,p_customer_id,p_service_type,p_scheduled_start_at,p_itinerary,p_passenger_display_name,p_passenger_phone,p_notes);
 if p_agreed_total is not null then perform public.admin_set_service_agreed_price(extensions.gen_random_uuid(),created.service_id,p_agreed_total,null);end if;
 result:=jsonb_build_object('service_id',created.service_id,'human_code',created.human_code);
 insert into elara_private.service_pricing_requests values(a,p_request_key,'create',args,result,clock_timestamp());return query select created.service_id,created.human_code;
end $$;

revoke all on function public.admin_review_service_tax_point(uuid,uuid,timestamptz,text,text,boolean,uuid),public.admin_register_service_tax_history(uuid,numeric,timestamptz,text,text),public.get_service_tax_configuration(),public.admin_set_service_tax_rate(uuid,numeric,timestamptz,text),public.get_service_pricing_context(uuid),public.admin_set_service_agreed_price(uuid,uuid,numeric,numeric),public.admin_finalize_service_total(uuid,uuid,numeric,uuid,text,uuid),public.admin_create_service_with_agreed_price(uuid,uuid,text,timestamptz,jsonb,text,text,text,numeric) from public,anon,authenticated,service_role;
grant execute on function public.admin_review_service_tax_point(uuid,uuid,timestamptz,text,text,boolean,uuid),public.admin_register_service_tax_history(uuid,numeric,timestamptz,text,text),public.get_service_tax_configuration(),public.admin_set_service_tax_rate(uuid,numeric,timestamptz,text),public.get_service_pricing_context(uuid),public.admin_set_service_agreed_price(uuid,uuid,numeric,numeric),public.admin_finalize_service_total(uuid,uuid,numeric,uuid,text,uuid),public.admin_create_service_with_agreed_price(uuid,uuid,text,timestamptz,jsonb,text,text,text,numeric) to authenticated;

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

  if tg_op='INSERT' and (new.price_input_mode<>'exclusive' or new.agreed_total_amount is not null or new.tax_policy_id is not null or new.tax_point_at is not null or new.tax_review_id is not null) then
    raise exception 'Use administrative pricing contracts.' using errcode='42501';
  end if;
  if tg_op='UPDATE' and (new.price_input_mode is distinct from old.price_input_mode or
    new.inclusive_total_amount is distinct from old.inclusive_total_amount or new.tax_policy_id is distinct from old.tax_policy_id or
    new.agreed_total_amount is distinct from old.agreed_total_amount or new.tax_review_id is distinct from old.tax_review_id or new.tax_point_at is distinct from old.tax_point_at) then
    if current_setting('elara.total_pricing',true) is distinct from new.id::text then
      raise exception 'Use administrative pricing contracts.' using errcode='42501';
    end if;
    if old.pricing_status<>'draft' then raise exception 'Finalized price is immutable.' using errcode='23514'; end if;
  end if;
  if tg_op='UPDATE' and old.price_input_mode='inclusive' and
    (new.tax_rate is distinct from old.tax_rate or new.currency_code is distinct from old.currency_code) then
    raise exception 'Inclusive VAT snapshot is immutable.' using errcode='23514';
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
drop trigger prepare_service_financials on public.service_financials;
CREATE TRIGGER prepare_service_financials BEFORE INSERT OR UPDATE OF currency_code, tax_rate, pricing_status, finalized_at, finalized_by, notes, internal_notes, agreed_total_amount, price_input_mode, inclusive_total_amount, tax_policy_id, tax_review_id, tax_point_at ON public.service_financials FOR EACH ROW EXECUTE FUNCTION prepare_service_financial();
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

  if v_financial.price_input_mode='inclusive' then
    if v_taxable<>round(v_financial.inclusive_total_amount/(1+v_financial.tax_rate/100),2) then
      raise exception 'Inclusive price components do not match agreed total.' using errcode='23514';
    end if;
    v_tax := v_financial.inclusive_total_amount-v_taxable;
  else
    v_tax := round(v_taxable * v_financial.tax_rate / 100, 2);
  end if;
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
create or replace view public.v_integrity_service_financials as
 WITH component_totals AS (
         SELECT component.service_financial_id,
            COALESCE(round(sum(component.line_amount) FILTER (WHERE component.is_active AND (component.component_type <> ALL (ARRAY['discount'::text, 'night_surcharge'::text, 'holiday_surcharge'::text, 'airport_fee'::text, 'toll'::text, 'parking'::text]))), 2), 0::numeric) AS subtotal_amount,
            COALESCE(round(sum(component.line_amount) FILTER (WHERE component.is_active AND component.component_type = 'discount'::text), 2), 0::numeric) AS discount_amount,
            COALESCE(round(sum(component.line_amount) FILTER (WHERE component.is_active AND (component.component_type = ANY (ARRAY['night_surcharge'::text, 'holiday_surcharge'::text, 'airport_fee'::text, 'toll'::text, 'parking'::text]))), 2), 0::numeric) AS surcharge_amount
           FROM elara_scoped.service_price_components component
          GROUP BY component.service_financial_id
        ), payment_totals AS (
         SELECT payment.service_financial_id,
            COALESCE(round(sum(payment.amount), 2), 0::numeric) AS paid_amount
           FROM elara_scoped.service_payments payment
          WHERE payment.payment_status = 'completed'::text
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
            COALESCE(component.subtotal_amount, 0::numeric) AS expected_subtotal_amount,
            COALESCE(component.discount_amount, 0::numeric) AS expected_discount_amount,
            COALESCE(component.surcharge_amount, 0::numeric) AS expected_surcharge_amount,
            round(COALESCE(component.subtotal_amount, 0::numeric) + COALESCE(component.surcharge_amount, 0::numeric) - COALESCE(component.discount_amount, 0::numeric), 2) AS expected_taxable_base_amount,
            (CASE WHEN financial.price_input_mode='inclusive' THEN financial.inclusive_total_amount-round(financial.inclusive_total_amount/(1+financial.tax_rate/100),2) ELSE round(round(COALESCE(component.subtotal_amount, 0::numeric) + COALESCE(component.surcharge_amount, 0::numeric) - COALESCE(component.discount_amount, 0::numeric), 2) * financial.tax_rate / 100::numeric, 2) END) AS expected_tax_amount,
            round(round(COALESCE(component.subtotal_amount, 0::numeric) + COALESCE(component.surcharge_amount, 0::numeric) - COALESCE(component.discount_amount, 0::numeric), 2) + (CASE WHEN financial.price_input_mode='inclusive' THEN financial.inclusive_total_amount-round(financial.inclusive_total_amount/(1+financial.tax_rate/100),2) ELSE round(round(COALESCE(component.subtotal_amount, 0::numeric) + COALESCE(component.surcharge_amount, 0::numeric) - COALESCE(component.discount_amount, 0::numeric), 2) * financial.tax_rate / 100::numeric, 2) END), 2) AS expected_total_amount,
            COALESCE(payment.paid_amount, 0::numeric) AS expected_paid_amount
           FROM service_financials financial
             LEFT JOIN component_totals component ON component.service_financial_id = financial.id
             LEFT JOIN payment_totals payment ON payment.service_financial_id = financial.id
        )
 SELECT 'service_financials'::text AS domain,
    'service_financial_amounts_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'service_financials'::text AS entity_table,
    expected.id AS entity_id,
    service.human_code,
    'Service financial materialized amounts do not match components/payments.'::text AS issue_detail,
    concat_ws(' / '::text, 'subtotal='::text || expected.expected_subtotal_amount, 'discount='::text || expected.expected_discount_amount, 'surcharge='::text || expected.expected_surcharge_amount, 'taxable='::text || expected.expected_taxable_base_amount, 'tax='::text || expected.expected_tax_amount, 'total='::text || expected.expected_total_amount, 'paid='::text || expected.expected_paid_amount, 'pending='::text || round(expected.expected_total_amount - expected.expected_paid_amount, 2)) AS expected_value,
    concat_ws(' / '::text, 'subtotal='::text || expected.subtotal_amount, 'discount='::text || expected.discount_amount, 'surcharge='::text || expected.surcharge_amount, 'taxable='::text || expected.taxable_base_amount, 'tax='::text || expected.tax_amount, 'total='::text || expected.total_amount, 'paid='::text || expected.paid_amount, 'pending='::text || expected.pending_amount) AS actual_value
   FROM expected
     JOIN elara_scoped.services service ON service.id = expected.service_id
  WHERE rls_is_admin() AND (expected.subtotal_amount <> expected.expected_subtotal_amount OR expected.discount_amount <> expected.expected_discount_amount OR expected.surcharge_amount <> expected.expected_surcharge_amount OR expected.taxable_base_amount <> expected.expected_taxable_base_amount OR expected.tax_amount <> expected.expected_tax_amount OR expected.total_amount <> expected.expected_total_amount OR expected.paid_amount <> expected.expected_paid_amount OR expected.pending_amount <> round(expected.expected_total_amount - expected.expected_paid_amount, 2))
UNION ALL
 SELECT 'service_financials'::text AS domain,
    'service_financial_status_out_of_sync'::text AS issue_type,
    'critical'::text AS severity,
    'service_financials'::text AS entity_table,
    expected.id AS entity_id,
    service.human_code,
    'service_financials.financial_status does not match current total/paid/pending.'::text AS issue_detail,
        CASE
            WHEN expected.pricing_status = 'cancelled'::text THEN 'cancelled'::text
            WHEN expected.expected_total_amount > 0::numeric AND round(expected.expected_total_amount - expected.expected_paid_amount, 2) = 0::numeric THEN 'paid'::text
            WHEN expected.expected_paid_amount > 0::numeric AND round(expected.expected_total_amount - expected.expected_paid_amount, 2) > 0::numeric THEN 'partial'::text
            ELSE 'pending'::text
        END AS expected_value,
    expected.financial_status AS actual_value
   FROM expected
     JOIN elara_scoped.services service ON service.id = expected.service_id
  WHERE rls_is_admin() AND expected.financial_status IS DISTINCT FROM
        CASE
            WHEN expected.pricing_status = 'cancelled'::text THEN 'cancelled'::text
            WHEN expected.expected_total_amount > 0::numeric AND round(expected.expected_total_amount - expected.expected_paid_amount, 2) = 0::numeric THEN 'paid'::text
            WHEN expected.expected_paid_amount > 0::numeric AND round(expected.expected_total_amount - expected.expected_paid_amount, 2) > 0::numeric THEN 'partial'::text
            ELSE 'pending'::text
        END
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
   FROM services service
     LEFT JOIN elara_scoped.service_financials financial ON financial.service_id = service.id
  WHERE rls_is_admin() AND (service.operational_status = ANY (ARRAY['completed'::text, 'no_show'::text, 'not_performed'::text])) AND (financial.id IS NULL OR financial.pricing_status <> 'finalized'::text);
commit;
