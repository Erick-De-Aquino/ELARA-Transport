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
