-- LOCAL proposal. No changes to historical financial rows or 0050/0063/0066 functions.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
create table elara_private.service_original_estimates(
 service_id uuid primary key references public.services(id),
 total numeric not null check(total>=0 and total<=999999999999.99 and total=round(total,2)),
 recorded_by uuid not null references public.app_users(id),recorded_at timestamptz not null,
 source text not null check(source in('0066_receipt','draft_capture'))
);
create table elara_private.driver_price_confirmations(
 service_id uuid primary key references public.services(id),actor_id uuid not null references public.app_users(id),
 driver_id uuid not null references public.drivers(id),request_key uuid not null,
 planned_total numeric,final_total numeric not null,changed boolean not null,reason text,
 tax_review_id uuid not null references elara_private.service_tax_reviews(id),
 confirmed_at timestamptz not null default clock_timestamp(),payload jsonb not null,result jsonb not null,
 unique(actor_id,request_key)
);
alter table elara_private.service_original_estimates enable row level security;
alter table elara_private.driver_price_confirmations enable row level security;
revoke all on elara_private.service_original_estimates,elara_private.driver_price_confirmations from public,anon,authenticated,service_role;
create function elara_private.capture_original_service_estimate() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$begin
 if new.pricing_status='draft' and new.agreed_total_amount is not null and exists(
  select 1 from elara_private.operation_origin where table_name='services' and row_id=new.service_id and origin='real') then
  insert into elara_private.service_original_estimates values(new.service_id,new.agreed_total_amount,new.updated_by,clock_timestamp(),'draft_capture') on conflict do nothing;
 end if;return new;
end $$;
revoke all on function elara_private.capture_original_service_estimate() from public,anon,authenticated,service_role;
create trigger capture_original_service_estimate after update of agreed_total_amount on public.service_financials
 for each row execute function elara_private.capture_original_service_estimate();
-- Recover only proven original inputs, not the current finalized total or a guessed price.
insert into elara_private.service_original_estimates
 select distinct on (f.service_id) f.service_id,(r.payload->>'total')::numeric,r.actor_id,r.created_at,'0066_receipt'
 from elara_private.service_pricing_requests r join public.service_financials f on f.service_id=(r.result->>'service_id')::uuid
 join elara_private.operation_origin o on o.table_name='services' and o.row_id=f.service_id and o.origin='real'
 where r.operation='agreed' and r.payload->>'total' is not null
 order by f.service_id,r.created_at,r.request_key;
create trigger original_service_estimates_immutable before update or delete on elara_private.service_original_estimates
 for each row execute function elara_private.prevent_service_tax_record_changes();
create trigger driver_price_confirmations_immutable before update or delete on elara_private.driver_price_confirmations
 for each row execute function elara_private.prevent_service_tax_record_changes();

create function elara_private.authorize_service_price_lifecycle(p_service uuid) returns uuid
language plpgsql stable security definer set search_path=pg_catalog as $$
declare d uuid; state text;begin
 perform public.require_current_app_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501';end if;
 select s.operational_status into state from public.services s join elara_private.operation_origin o
 on o.table_name='services' and o.row_id=s.id and o.origin='real' where s.id=p_service and s.deleted_at is null;
 if not found then raise exception 'REAL service not found.' using errcode='23503';end if;
 if public.rls_is_admin() then return null;end if;
 d:=public.rls_current_driver_id();
 if d is null then raise exception 'Conductor context required.' using errcode='42501';end if;
 if state='completed' then return elara_private.cash_close_driver(p_service);end if;
 if not exists(select 1 from elara_scoped.service_assignments a where a.service_id=p_service and a.driver_id=d
  and a.ended_at is null and a.assignment_status in('pending_acceptance','accepted','reassignment_required')) then
  raise exception 'Own current assignment required.' using errcode='42501';end if;
 return d;
end $$;
revoke all on function elara_private.authorize_service_price_lifecycle(uuid) from public,anon,authenticated,service_role;
create function public.get_service_price_lifecycle(p_service_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare f public.service_financials%rowtype;e elara_private.service_original_estimates%rowtype;c elara_private.driver_price_confirmations%rowtype;begin
 perform elara_private.authorize_service_price_lifecycle(p_service_id);
 select * into strict f from public.service_financials where service_id=p_service_id;
 select * into e from elara_private.service_original_estimates where service_id=p_service_id;
 select * into c from elara_private.driver_price_confirmations where service_id=p_service_id;
 return jsonb_build_object('service_id',p_service_id,'operational_status',(select operational_status from public.services where id=p_service_id),
  'pricing_status',f.pricing_status,'currency_code',f.currency_code,'planned_total',case when f.pricing_status='draft' then f.agreed_total_amount else coalesce(c.planned_total,e.total) end,
  'original_planned_total',e.total,'final_total',case when f.pricing_status='finalized' then f.total_amount end,
  'difference',case when f.pricing_status='finalized' and e.total is not null then f.total_amount-e.total end,
  'change_reason',c.reason,'confirmed_by_driver',c.driver_id,'confirmed_at',c.confirmed_at,'tax_point_at',f.tax_point_at,
  'base',case when f.pricing_status='finalized' then f.taxable_base_amount end,'tax',case when f.pricing_status='finalized' then f.tax_amount end,
  'rate',case when f.pricing_status='finalized' then f.tax_rate end,
  'blocked_reason',case when exists(select 1 from public.service_payments where service_id=p_service_id) then 'Existen pagos: requiere revisión fiscal específica.'
    when exists(select 1 from elara_private.service_tax_reviews where service_id=p_service_id) and f.pricing_status='draft' then 'Existe una revisión fiscal previa: requiere conciliación administrativa.' end);
end $$;

create function public.driver_finalize_service_price(p_request_key uuid,p_service_id uuid,p_changed boolean,p_total numeric,
 p_reason text,p_expected_planned numeric,p_tax_point_at timestamptz,p_evidence text,p_ordinary_no_advance boolean) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;d uuid;f public.service_financials%rowtype;c elara_private.driver_price_confirmations%rowtype;
 policy elara_private.service_tax_policies%rowtype;review_id uuid;args jsonb;result jsonb;amount numeric;base numeric;tax numeric;begin
 a:=public.require_current_app_user();d:=elara_private.authorize_service_price_lifecycle(p_service_id);
 if d is null or d is distinct from public.rls_current_driver_id() then raise exception 'Conductor context required.' using errcode='42501';end if;
 perform elara_private.service_pricing_transaction_guard();
 if p_request_key is null or p_changed is null or p_tax_point_at is null or not isfinite(p_tax_point_at) or p_tax_point_at>clock_timestamp()
  or p_ordinary_no_advance is distinct from true or length(trim(coalesce(p_evidence,''))) not between 10 and 2000
  or p_changed and length(trim(coalesce(p_reason,''))) not between 10 and 2000 then
  raise exception 'Actual supply time, evidence, ordinary/no-advance confirmation and change reason required.' using errcode='22023';end if;
 args:=jsonb_build_array(p_service_id,p_changed,p_total,p_reason,p_expected_planned,p_tax_point_at,p_evidence,p_ordinary_no_advance);
 perform pg_advisory_xact_lock(hashtextextended('0067/'||a::text||'/'||p_request_key::text,0));
 select * into c from elara_private.driver_price_confirmations where actor_id=a and request_key=p_request_key;
 if found then if c.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return c.result;end if;
 -- Same fiscal gate and service/financial lock order as 0066. No cash account is touched.
 perform pg_advisory_xact_lock(660066,1);
 perform 1 from public.services where id=p_service_id and operational_status='completed' for update;
 if not found then raise exception 'Complete the actual service first.' using errcode='23514';end if;
 perform elara_private.cash_close_driver(p_service_id);
 select * into strict f from public.service_financials where service_id=p_service_id for update;
 if f.pricing_status<>'draft' or f.currency_code<>'EUR' then raise exception 'Draft EUR price required; finalized history is immutable.' using errcode='23514';end if;
 if f.agreed_total_amount is distinct from p_expected_planned then raise exception 'Planned price changed; reread.' using errcode='40001';end if;
 if exists(select 1 from public.service_payments where service_id=p_service_id) or exists(select 1 from public.receivables where service_id=p_service_id)
  or exists(select 1 from elara_private.service_tax_reviews where service_id=p_service_id) then
  raise exception 'Existing payments, debt or fiscal review require specific reconciliation.' using errcode='23514';end if;
 amount:=case when p_changed then p_total else f.agreed_total_amount end;
 if amount is null or amount<0 or amount>999999999999.99 or amount<>round(amount,2) or not p_changed and p_total is not null then
  raise exception 'Valid planned price or explicit changed total required.' using errcode='22023';end if;
 -- This is an explicit evidence-backed attestation, never a schedule/administrative timestamp inference.
 select * into policy from elara_private.service_tax_policies where effective_from<=p_tax_point_at order by effective_from desc limit 1;
 if policy.id is null then raise exception 'No documented VAT rate covers the actual supply time.' using errcode='23514';end if;
 insert into elara_private.service_tax_reviews(service_id,tax_point_at,evidence,reason,treatment,reviewed_by)
 values(p_service_id,p_tax_point_at,trim(p_evidence),case when p_changed then trim(p_reason) else 'Driver attests completed ordinary transport without changes.' end,'ordinary_transport_no_advance',a) returning id into review_id;
 base:=round(amount/(1+policy.rate/100),2);tax:=amount-base;
 delete from elara_scoped.service_price_components where service_financial_id=f.id;
 insert into public.service_price_components(service_financial_id,component_type,label,quantity,unit_amount,line_amount,sort_order,created_by,updated_by)
 values(f.id,'base_fare','Base service price',1,base,base,0,a,a);
 perform set_config('elara.total_pricing',f.id::text,true);perform set_config('elara.service_financial_recalculate',f.id::text,true);
 update public.service_financials set price_input_mode='inclusive',inclusive_total_amount=amount,tax_policy_id=policy.id,tax_review_id=review_id,tax_point_at=p_tax_point_at,
  tax_rate=policy.rate,tax_amount=tax,total_amount=amount,pending_amount=amount-paid_amount,pricing_status='finalized',
  finalized_at=clock_timestamp(),finalized_by=a,updated_by=a where id=f.id;
 perform set_config('elara.total_pricing','',true);perform set_config('elara.service_financial_recalculate','',true);
 perform public.recalculate_service_financial(f.id);
 result:=jsonb_build_object('service_id',p_service_id,'final_total',amount,'planned_total',f.agreed_total_amount,
  'base',base,'tax',tax,'rate',policy.rate,'tax_point_at',p_tax_point_at,'pricing_status','finalized');
 insert into elara_private.driver_price_confirmations(service_id,actor_id,driver_id,request_key,planned_total,final_total,changed,reason,tax_review_id,payload,result)
 values(p_service_id,a,d,p_request_key,f.agreed_total_amount,amount,p_changed,nullif(trim(p_reason),''),review_id,args,result);
 perform public.secure_audit('update','service_financials',f.id,null,to_jsonb(f),result,p_reason,
  jsonb_build_object('operation','driver_price_confirmation','request_key',p_request_key,'changed',p_changed,'evidence',trim(p_evidence),'tax_review_id',review_id,'original_planned_total',(select total from elara_private.service_original_estimates where service_id=p_service_id)),a,d);
 return result;
end $$;
revoke all on function public.get_service_price_lifecycle(uuid),public.driver_finalize_service_price(uuid,uuid,boolean,numeric,text,numeric,timestamptz,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.get_service_price_lifecycle(uuid),public.driver_finalize_service_price(uuid,uuid,boolean,numeric,text,numeric,timestamptz,text,boolean) to authenticated;
commit;
