-- 0089: explicitly authorized retrospective model; original entitlements/payments stay immutable.
begin;
set local lock_timeout='5s';
set local statement_timeout='90s';

alter table public.settlement_rules
 add column net_driver_percentage numeric(7,4) check(net_driver_percentage between 0 and 100),
 add column net_output_vat_percentage numeric(7,4) check(net_output_vat_percentage between 0 and 100),
 add column net_input_vat_percentage numeric(7,4) check(net_input_vat_percentage between 0 and 100),
 add column net_minimum_margin_percentage numeric(7,4) check(net_minimum_margin_percentage between 10 and 100);
comment on column public.settlement_rules.net_driver_percentage is
 '0089 net model only. NULL uses the versioned 35 internal / 90 external defaults; legacy driver_percentage retains its meaning.';

create function elara_private.net_remuneration_terms(p_service uuid,p_driver uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare f public.service_financials%rowtype;kind text;point timestamptz;day date;p jsonb;r public.settlement_rules%rowtype;frozen public.settlement_items%rowtype;percentage numeric;n integer;
begin
 if not elara_private.operation_scope_enabled() then raise exception 'Operational isolation required.' using errcode='42501';end if;
 select sf.* into f
 from elara_scoped.service_financials sf join elara_scoped.services s on s.id=sf.service_id
 join elara_scoped.service_closures c on c.service_id=s.id and c.closure_type='completed'
 join elara_scoped.service_assignments a on a.id=c.assignment_id and a.service_id=s.id and a.driver_id=p_driver
 where s.id=p_service and s.operational_status='completed' and s.deleted_at is null and sf.pricing_status='finalized';
 if not found then raise exception 'Completed authorized service with final price required.' using errcode='23514';end if;
 select coalesce(f.tax_point_at,c.closed_at) into point from elara_scoped.service_closures c where c.service_id=p_service and c.closure_type='completed';
 select coalesce((select st.driver_type_snapshot from elara_scoped.settlement_items i join elara_scoped.settlements st on st.id=i.settlement_id and st.driver_id=p_driver
  where i.service_id=p_service and i.item_type='service_income'),d.driver_type) into kind from elara_scoped.drivers d where d.id=p_driver;
 if kind not in('internal_driver','external_collaborator') or kind is null then raise exception 'Authorized economic driver required.' using errcode='42501';end if;
 day:=(point at time zone 'Europe/Madrid')::date;
 select count(*) into n from public.settlement_rules where driver_type=kind and currency_code=f.currency_code and is_active and effective_from<=day and (effective_until is null or effective_until>=day);
 if n<>1 then raise exception 'Unique dated general rule required.' using errcode='23514';end if;
 select * into r from public.settlement_rules where driver_type=kind and currency_code=f.currency_code and is_active and effective_from<=day and (effective_until is null or effective_until>=day);
 p:=elara_private.service_percentage(p_driver,day,f.currency_code);
 if p is null or p ? 'blocker' then raise exception 'Unambiguous dated percentage required.' using errcode='23514';end if;
 -- Preserve a valid individually frozen exception even after its validity has ended.
 select i.* into frozen from elara_scoped.settlement_items i join elara_scoped.settlements st on st.id=i.settlement_id and st.driver_id=p_driver
 where i.service_id=p_service and i.item_type='service_income';
 if found and frozen.settlement_override_id is not null then
  if not exists(select 1 from public.driver_settlement_overrides o where o.id=frozen.settlement_override_id and o.driver_id=p_driver and o.currency_code=f.currency_code
   and o.effective_from<=day and (o.effective_to is null or o.effective_to>=day)) then raise exception 'Frozen exception and accrual mismatch.' using errcode='23514';end if;
  p:=jsonb_build_object('source','driver_override','override_id',frozen.settlement_override_id,'driver_percentage',frozen.driver_percentage_snapshot,'elara_percentage',frozen.elara_percentage_snapshot);
 end if;
 percentage:=case when p->>'source'='driver_override' then (p->>'driver_percentage')::numeric
  else coalesce(r.net_driver_percentage,case when kind='internal_driver' then 35 else 90 end) end;
 p:=p||jsonb_build_object('driver_percentage',percentage,'elara_percentage',100-percentage);
 if p->>'source'='driver_override' then p:=p-'rule_id';end if;
 return jsonb_build_object('id',null,'driver_id',p_driver,'driver_type',kind,'selection_version',2,'net_model_version',1,
  'policy_rule_id',r.id,'selection_source',p->'source','rule_id',p->'rule_id','override_id',p->'override_id',
  'resolution_date',day,'percentage_effective_at',point,'driver_percentage',percentage,'collaborator_percentage',percentage,
  'output_vat_percentage',coalesce(r.net_output_vat_percentage,10),'input_vat_percentage',coalesce(r.net_input_vat_percentage,10),
  'minimum_margin_percentage',coalesce(r.net_minimum_margin_percentage,10),'percentage',p);
end $$;

create function elara_private.net_remuneration_economics(p_service uuid,p_driver uuid,g jsonb) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare f public.service_financials%rowtype;kind text;b numeric;tax numeric;rate numeric;e jsonb;prior_g jsonb;prior_p jsonb;prior_e jsonb;prior_amount numeric;prior_version integer;closed_day date;
begin
 select * into f from elara_scoped.service_financials where service_id=p_service and pricing_status='finalized';
 select driver_type into kind from elara_scoped.drivers where id=p_driver;
 if g->>'net_model_version'='1' then kind:=g->>'driver_type';end if;
 if f.id is null or g is null or kind not in('internal_driver','external_collaborator') then raise exception 'Authorized final-price economics required.' using errcode='23514';end if;
 if g->>'net_model_version'='1' then
  rate:=(g->>'output_vat_percentage')::numeric;b:=round(f.total_amount/(1+rate/100),2);tax:=f.total_amount-b;
 else rate:=f.tax_rate;b:=f.taxable_base_amount;tax:=f.tax_amount;end if;
 if kind='internal_driver' then e:=elara_private.internal_net_economics(f.total_amount,b,tax,rate,(g->>'driver_percentage')::numeric);
 else e:=elara_private.external_net_economics(f.total_amount,b,tax,rate,(g->>'collaborator_percentage')::numeric,(g->>'minimum_margin_percentage')::numeric,(g->>'input_vat_percentage')::numeric);end if;
 if g->>'net_model_version'='1' then
  select i.driver_amount_snapshot,st.calculation_version into prior_amount,prior_version
   from elara_scoped.settlement_items i join elara_scoped.settlements st on st.id=i.settlement_id and st.driver_id=p_driver
   where i.service_id=p_service and i.item_type='service_income';
  if not found then
   select (c.closed_at at time zone 'Europe/Madrid')::date into closed_day from elara_scoped.service_closures c where c.service_id=p_service;
   if kind='internal_driver' then prior_g:=elara_private.internal_agreement_for_service_0089_original(p_service,p_driver);
   else prior_g:=elara_private.external_agreement_for_service_0089_original(p_service,p_driver);end if;
   if prior_g is null then
    prior_p:=elara_private.dated_service_percentage_0089_original(p_service,p_driver,closed_day,f.currency_code);
    if prior_p is null or prior_p ? 'blocker' then raise exception 'Original economic reference unavailable.' using errcode='23514';end if;
    prior_version:=2;prior_amount:=round(f.total_amount*(prior_p->>'driver_percentage')::numeric/100,2);
   elsif kind='internal_driver' then
    prior_e:=elara_private.internal_net_economics(f.total_amount,f.taxable_base_amount,f.tax_amount,f.tax_rate,(prior_g->>'driver_percentage')::numeric);
    prior_version:=4;prior_amount:=(prior_e->>'driver_payable')::numeric;
   else
    prior_e:=elara_private.external_net_economics(f.total_amount,f.taxable_base_amount,f.tax_amount,f.tax_rate,(prior_g->>'collaborator_percentage')::numeric,(prior_g->>'minimum_margin_percentage')::numeric,(prior_g->>'input_vat_percentage')::numeric);
    prior_version:=3;prior_amount:=(prior_e->>'collaborator_payable')::numeric;
   end if;
  end if;
  e:=e||jsonb_build_object('original_calculation_version',prior_version,'original_economic_amount',prior_amount,
   'economic_adjustment_amount',coalesce((e->>'driver_payable')::numeric,(e->>'collaborator_payable')::numeric)-prior_amount);
 end if;
 return e;
end $$;

alter function elara_private.dated_service_percentage(uuid,uuid,date,text) rename to dated_service_percentage_0089_original;
create function elara_private.dated_service_percentage(p_service uuid,p_driver uuid,p_date date,p_currency text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare g jsonb;
begin
 if exists(select 1 from elara_scoped.settlement_items where service_id=p_service and item_type='service_income') then
  return elara_private.dated_service_percentage_0089_original(p_service,p_driver,p_date,p_currency);end if;
 g:=elara_private.net_remuneration_terms(p_service,p_driver);return g->'percentage';
end $$;
alter function elara_private.internal_agreement_for_service(uuid,uuid) rename to internal_agreement_for_service_0089_original;
alter function elara_private.external_agreement_for_service(uuid,uuid) rename to external_agreement_for_service_0089_original;
-- Preserve the pre-policy resolver's dependency binding too; do not let an
-- archived original amount accidentally use the new default percentages.
do $original_resolver$ declare f text;sig text;old text;begin
 select pg_get_functiondef('elara_private.resolve_service_agreement(uuid,uuid,boolean)'::regprocedure) into f;
 f:=replace(f,'elara_private.resolve_service_agreement(','elara_private.resolve_service_agreement_0089_original(');
 old:='elara_private.dated_service_percentage(';
 if (length(f)-length(replace(f,old,'')))/length(old)<>1 then raise exception '0089 original resolver dependency mismatch';end if;
 f:=replace(f,old,'elara_private.dated_service_percentage_0089_original(');execute f;
 foreach sig in array array['elara_private.internal_agreement_for_service_0089_original(uuid,uuid)','elara_private.external_agreement_for_service_0089_original(uuid,uuid)'] loop
  select pg_get_functiondef(sig::regprocedure) into f;
  if strpos(f,'elara_private.resolve_service_agreement(')=0 then raise exception '0089 archived agreement dependency mismatch';end if;
  f:=replace(f,'elara_private.resolve_service_agreement(','elara_private.resolve_service_agreement_0089_original(');execute f;
 end loop;
end $original_resolver$;
create function elara_private.internal_agreement_for_service(p_service uuid,p_driver uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if exists(select 1 from elara_scoped.settlement_items where service_id=p_service and item_type='service_income') then
  return elara_private.internal_agreement_for_service_0089_original(p_service,p_driver);end if;
 return elara_private.net_remuneration_terms(p_service,p_driver);
end $$;
create function elara_private.external_agreement_for_service(p_service uuid,p_driver uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if exists(select 1 from elara_scoped.settlement_items where service_id=p_service and item_type='service_income') then
  return elara_private.external_agreement_for_service_0089_original(p_service,p_driver);end if;
 return elara_private.net_remuneration_terms(p_service,p_driver);
end $$;

alter function elara_private.agreement_selection_snapshot(jsonb) rename to agreement_selection_snapshot_0089_original;
create function elara_private.agreement_selection_snapshot(g jsonb) returns jsonb
language sql immutable set search_path=pg_catalog as $$
 select elara_private.agreement_selection_snapshot_0089_original(g)||case when g->>'net_model_version'='1'
 then jsonb_build_object('net_model_version',1,'policy_rule_id',g->'policy_rule_id','economic_basis','final_price_inclusive') else '{}'::jsonb end
$$;

-- Reuse the v2 eligibility/locks/cash reservations and the existing v3/v4 monetary primitives.
-- Reuse 0088's exact closure/assignment proof internally for Admin preview and
-- generation too. This helper has no client ACL; public callers retain theirs.
do $execution$ declare f text;old text;begin
 select pg_get_functiondef('elara_private.own_billing_reassigned_entitlement(uuid,uuid)'::regprocedure) into f;
 f:=replace(f,'elara_private.own_billing_reassigned_entitlement(','elara_private.execution_entitlement_0089(');
 old:='if p_driver is distinct from public.rls_current_driver_id() or p_driver is null then';
 if strpos(f,old)=0 then raise exception '0089 execution proof dependency mismatch';end if;
 f:=replace(f,old,'if p_driver is null or not elara_private.operation_scope_enabled() or not exists(select 1 from elara_scoped.drivers where id=p_driver) then');
 execute f;
end $execution$;
do $plans$ declare kind text;v integer;sig text;body text;begin
 foreach kind in array array['internal','external'] loop
 v:=case when kind='internal' then 4 else 3 end;
 body:=format($fn$
 create or replace function elara_private.settlement_plan_v%s(p_driver uuid,p_start date,p_end date) returns jsonb
 language plpgsql stable security definer set search_path=pg_catalog as $body$
 declare p jsonb;i jsonb;g jsonb;e jsonb;proof jsonb;blocker jsonb;pending jsonb:='[]';items jsonb:='[]';earnings numeric:=0;retained numeric:=0;gross numeric:=0;cash numeric;off numeric;
 begin
  p:=elara_private.settlement_plan_v2_0084(p_driver,p_start,p_end);
  if p->'driver'->>'type'<>%L then raise exception 'Economic driver type mismatch.' using errcode='23514';end if;
  for blocker in select value from jsonb_array_elements(p->'blockers') loop
   if jsonb_typeof(blocker)='object' and blocker->>'reason'='ambiguous_or_invalid_economic_assignment' then
    proof:=elara_private.execution_entitlement_0089((blocker->>'service_id')::uuid,p_driver);
    if proof is not null then
     if exists(select 1 from jsonb_array_elements(p->'eligible_services') x where x->>'service_id'=blocker->>'service_id') then raise exception 'Duplicate execution entitlement.' using errcode='23514';end if;
     select jsonb_build_object('service_id',s.id,'assignment_id',a.id,'financial_id',f.id,'human_code',s.human_code,'currency_code',f.currency_code,
      'economic_date',(c.closed_at at time zone 'Europe/Madrid')::date,'service_price',f.total_amount)
      into i from elara_scoped.services s join elara_scoped.service_closures c on c.service_id=s.id
      join elara_scoped.service_assignments a on a.id=c.assignment_id and a.driver_id=p_driver
      join elara_scoped.service_financials f on f.service_id=s.id where s.id=(blocker->>'service_id')::uuid;
     if i is null then raise exception 'Validated execution context missing.' using errcode='23514';end if;
     p:=jsonb_set(p,'{eligible_services}',(p->'eligible_services')||jsonb_build_array(i));
    end if;
    p:=jsonb_set(p,'{excluded_services}',coalesce((select jsonb_agg(x) from jsonb_array_elements(p->'excluded_services') x where x->>'service_id' is distinct from blocker->>'service_id'),'[]'::jsonb));
   else pending:=pending||jsonb_build_array(blocker);end if;
  end loop;
  p:=jsonb_set(p,'{blockers}',pending);
  for i in select value from jsonb_array_elements(p->'eligible_services') loop
   if not exists(select 1 from public.audit_logs l where l.entity_id=(i->>'service_id')::uuid and l.metadata->>'financial_contract'='0050' and l.metadata->>'initial_close'='true') then
    p:=jsonb_set(p,'{excluded_services}',(p->'excluded_services')||jsonb_build_array(jsonb_build_object('service_id',i->'service_id','human_code',i->'human_code','reason','confirmed_economic_close_required')));continue;
   end if;
   g:=elara_private.net_remuneration_terms((i->>'service_id')::uuid,p_driver);
   e:=elara_private.net_remuneration_economics((i->>'service_id')::uuid,p_driver,g)||jsonb_build_object('agreement_id',null)||elara_private.agreement_selection_snapshot(g);
   i:=i||jsonb_build_object('percentage',g->'percentage','economic_snapshot',e,'driver_amount',e->%L,'elara_amount',e->'gross_retained');
   earnings:=earnings+(i->>'driver_amount')::numeric;retained:=retained+(i->>'elara_amount')::numeric;gross:=gross+(i->>'service_price')::numeric;items:=items||jsonb_build_array(i);
  end loop;
  cash:=(p->>'compensable_cash_available')::numeric;off:=least(earnings,cash);
  return p||jsonb_build_object('calculation_version',%s,'eligible_services',items,'gross_service_amount',gross,'driver_earnings_amount',earnings,'elara_amount',retained,
   'cash_offset_proposed',off,'remaining_cash_to_remit',cash-off,'payable_amount',earnings-off);
 end $body$;
 $fn$,v,case when v=4 then 'internal_driver' else 'external_collaborator' end,case when v=4 then 'driver_payable' else 'collaborator_payable' end,v);
 execute body;
 end loop;
end $plans$;

-- Patch only the versioned validator and the historical-assignment read adapter.
-- Every expected old fragment must exist; no blanket exception suppression.
do $patch$ declare f text;old text;replacement text;sig text;begin
 foreach sig in array array['public.validate_settlement_item()','elara_private.own_billing_reassigned_entitlement(uuid,uuid)','elara_private.execution_entitlement_0089(uuid,uuid)'] loop
 select pg_get_functiondef(sig::regprocedure) into f;
 if sig='public.validate_settlement_item()' then
  old:='v_financial.tax_rate<>(v_agreement->>''output_vat_percentage'')::numeric';replacement:='(v_agreement->>''net_model_version'' is distinct from ''1'' and v_financial.tax_rate<>(v_agreement->>''output_vat_percentage'')::numeric)';
  if (length(f)-length(replace(f,old,'')))/length(old)<>2 then raise exception '0089 tax validator dependency mismatch';end if;f:=replace(f,old,replacement);
  old:='elara_private.external_net_economics(v_financial.total_amount,v_financial.taxable_base_amount,';
  if strpos(f,old)=0 then raise exception '0089 external dependency mismatch';end if;
  f:=regexp_replace(f,'elara_private.external_net_economics\(v_financial.total_amount,v_financial.taxable_base_amount,[[:space:]]*v_financial.tax_amount,v_financial.tax_rate,\(v_agreement->>''collaborator_percentage''\)::numeric,[[:space:]]*\(v_agreement->>''minimum_margin_percentage''\)::numeric,\(v_agreement->>''input_vat_percentage''\)::numeric\)',
    'elara_private.net_remuneration_economics(new.service_id,v_settlement.driver_id,v_agreement)');
  f:=regexp_replace(f,'elara_private.internal_net_economics\(v_financial.total_amount,v_financial.taxable_base_amount,[[:space:]]*v_financial.tax_amount,v_financial.tax_rate,\(v_agreement->>''driver_percentage''\)::numeric\)',
    'elara_private.net_remuneration_economics(new.service_id,v_settlement.driver_id,v_agreement)');
  if (length(f)-length(replace(f,'elara_private.net_remuneration_economics(new.service_id,v_settlement.driver_id,v_agreement)','')))/length('elara_private.net_remuneration_economics(new.service_id,v_settlement.driver_id,v_agreement)')<>2 then raise exception '0089 economic validator dependency mismatch';end if;
  old:='(select count(*) from elara_scoped.service_assignments a where a.service_id=new.service_id and a.assignment_status in (''accepted'',''ended'') and a.accepted_at is not null)<>1';
  if strpos(f,old)=0 then raise exception '0089 assignment validator dependency mismatch';end if;
  f:=replace(f,old,'('||old||' and elara_private.execution_entitlement_0089(new.service_id,v_settlement.driver_id) is null)');
 else
  old:='f.tax_rate<>(g->>''output_vat_percentage'')::numeric';if strpos(f,old)=0 then raise exception '0089 adapter dependency mismatch';end if;
  f:=replace(f,old,'(g->>''net_model_version'' is distinct from ''1'' and f.tax_rate<>(g->>''output_vat_percentage'')::numeric)');
  f:=regexp_replace(f,'elara_private.internal_net_economics\(f.total_amount,f.taxable_base_amount,f.tax_amount,f.tax_rate,\(g->>''driver_percentage''\)::numeric\)','elara_private.net_remuneration_economics(p_service,p_driver,g)');
  f:=regexp_replace(f,'elara_private.external_net_economics\(f.total_amount,f.taxable_base_amount,f.tax_amount,f.tax_rate,[[:space:]]*\(g->>''collaborator_percentage''\)::numeric,\(g->>''minimum_margin_percentage''\)::numeric,\(g->>''input_vat_percentage''\)::numeric\)','elara_private.net_remuneration_economics(p_service,p_driver,g)');
  if (length(f)-length(replace(f,'elara_private.net_remuneration_economics(p_service,p_driver,g)','')))/length('elara_private.net_remuneration_economics(p_service,p_driver,g)')<>2 then raise exception '0089 adapter economics mismatch';end if;
 end if;
 execute f;
 end loop;
end $patch$;

-- v3/v4 retain the exact v2 reservation mechanism; admitting their already
-- supported calculation versions does not move cash or relax source coverage.
do $cash_version$ declare f text;old text;begin
 select pg_get_functiondef('elara_private.guard_cash_allocation()'::regprocedure) into f;
 old:='coalesce((to_jsonb(v_owner)->>''calculation_version'')::integer,1)<>2';
 if (length(f)-length(replace(f,old,'')))/length(old)<>1 then raise exception '0089 cash-version dependency mismatch';end if;
 f:=replace(f,old,'coalesce((to_jsonb(v_owner)->>''calculation_version'')::integer,1) not in (2,3,4)');execute f;
end $cash_version$;

-- Original consolidated obligations remain immutable. Adjustments are separate,
-- explicit signed economic entries, never payments, cash offsets or remittances.
create table elara_private.net_remuneration_adjustments(
 id uuid primary key default extensions.gen_random_uuid(),
 item_id uuid not null unique references public.settlement_items(id),
 request_key uuid not null unique,
 driver_id uuid not null references public.drivers(id),
 original_amount numeric(14,2) not null,
 target_amount numeric(14,2) not null check(target_amount>=0),
 delta numeric(14,2) generated always as(target_amount-original_amount) stored,
 currency_code text not null,
 original_snapshot jsonb not null,
 target_snapshot jsonb not null,
 recorded_by uuid not null references public.app_users(id),
 recorded_at timestamptz not null default clock_timestamp(),
 reason text not null check(length(trim(reason)) between 1 and 2000)
);
alter table elara_private.net_remuneration_adjustments enable row level security;
revoke all on elara_private.net_remuneration_adjustments from public,anon,authenticated,service_role;
create function elara_private.guard_net_remuneration_adjustment() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin raise exception 'Recorded economic adjustments are immutable.' using errcode='23514';end $$;
create trigger net_adjustment_immutable before update or delete on elara_private.net_remuneration_adjustments
 for each row execute function elara_private.guard_net_remuneration_adjustment();

create function elara_private.guard_net_adjusted_payment() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 -- Serialize with explicit adjustment recording; never overwrite a paid row.
 perform 1 from public.settlements where id=new.settlement_id for update;
 if new.payment_status='completed' and (TG_OP='INSERT' or to_jsonb(new) is distinct from to_jsonb(old)) and
  exists(select 1 from elara_private.net_remuneration_adjustments x join public.settlement_items i on i.id=x.item_id
   where i.settlement_id=new.settlement_id and x.delta<>0) then
  raise exception 'Original obligation and economic adjustment require separate financial reconciliation before further payment.' using errcode='23514';
 end if;
 return new;
end $$;
create trigger zz_guard_net_adjusted_payment before insert or update on public.settlement_payments
 for each row execute function elara_private.guard_net_adjusted_payment();

create function public.preview_net_remuneration_adjustment(p_item uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare i public.settlement_items%rowtype;st public.settlements%rowtype;g jsonb;e jsonb;target numeric;prior jsonb;
begin
 perform public.require_superadmin_user();
 select * into i from elara_scoped.settlement_items where id=p_item and item_type='service_income';
 if not found then raise exception 'Authorized original entitlement required.' using errcode='42501';end if;
 select * into st from elara_scoped.settlements where id=i.settlement_id;
 if not found then raise exception 'Authorized settlement required.' using errcode='42501';end if;
 if not exists(select 1 from public.audit_logs l where l.entity_id=i.service_id and l.metadata->>'financial_contract'='0050' and l.metadata->>'initial_close'='true') then
  raise exception 'Confirmed economic closure required; original obligation preserved.' using errcode='23514';end if;
 g:=elara_private.net_remuneration_terms(i.service_id,st.driver_id);e:=elara_private.net_remuneration_economics(i.service_id,st.driver_id,g)||elara_private.agreement_selection_snapshot(g);
 target:=coalesce((e->>'driver_payable')::numeric,(e->>'collaborator_payable')::numeric);
 select to_jsonb(x) into prior from elara_private.net_remuneration_adjustments x where x.item_id=i.id;
 return jsonb_build_object('item_id',i.id,'settlement_id',st.id,'service_id',i.service_id,'driver_id',st.driver_id,'original_amount',i.driver_amount_snapshot,
  'target_amount',target,'delta',target-i.driver_amount_snapshot,'currency_code',st.currency_code,'original_snapshot',to_jsonb(i),'target_snapshot',e,
  'settlement_paid_amount',st.paid_amount,'cash_reserved_unchanged',st.cash_offset_amount,'original_pending_unchanged',st.pending_amount,
  'version',md5(to_jsonb(i)::text||to_jsonb(st)::text||e::text),'recorded_adjustment',prior,
  'requires_separate_financial_reconciliation',prior is not null and (prior->>'delta')::numeric<>0);
end $$;

create function public.record_net_remuneration_adjustment(p_item uuid,p_version text,p_request_key uuid,p_reason text,p_confirm boolean) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare actor uuid;ctx jsonb;prior elara_private.net_remuneration_adjustments%rowtype;result elara_private.net_remuneration_adjustments%rowtype;sid uuid;
begin
 actor:=public.require_superadmin_user();
 if p_request_key is null or nullif(p_version,'') is null or p_confirm is distinct from true or length(trim(coalesce(p_reason,''))) not between 1 and 2000 then raise exception 'Version, reason and explicit confirmation required.' using errcode='22023';end if;
 select settlement_id into sid from elara_scoped.settlement_items where id=p_item and item_type='service_income';
 if sid is null then raise exception 'Authorized entitlement required.' using errcode='42501';end if;
 perform 1 from elara_scoped.settlements where id=sid for update;
 perform 1 from elara_scoped.settlement_items where id=p_item for update;
 select * into prior from elara_private.net_remuneration_adjustments where request_key=p_request_key;
 if found then
  if prior.item_id<>p_item or prior.recorded_by<>actor or prior.reason<>p_reason or prior.original_snapshot->>'request_version' is distinct from p_version then raise exception 'Idempotent request mismatch.' using errcode='23505';end if;
  return to_jsonb(prior);
 end if;
 if exists(select 1 from elara_private.net_remuneration_adjustments where item_id=p_item) then raise exception 'Adjustment already recorded; reconcile existing entry.' using errcode='23505';end if;
 perform 1 from elara_scoped.services s join elara_scoped.settlement_items i on i.service_id=s.id where i.id=p_item for update of s;
 perform 1 from elara_scoped.service_financials f join elara_scoped.settlement_items i on i.service_id=f.service_id where i.id=p_item for update of f;
 perform 1 from public.settlement_rules r join elara_scoped.settlements st on st.id=sid and st.driver_type_snapshot=r.driver_type and st.currency_code=r.currency_code order by r.id for share of r;
 perform 1 from elara_scoped.driver_settlement_overrides o join elara_scoped.settlements st on st.driver_id=o.driver_id where st.id=sid order by o.id for share of o;
 ctx:=public.preview_net_remuneration_adjustment(p_item);
 if ctx->>'version'<>p_version then raise exception 'Economic context changed; refresh.' using errcode='40001';end if;
 insert into elara_private.net_remuneration_adjustments(item_id,request_key,driver_id,original_amount,target_amount,currency_code,original_snapshot,target_snapshot,recorded_by,reason)
 values(p_item,p_request_key,(ctx->>'driver_id')::uuid,(ctx->>'original_amount')::numeric,(ctx->>'target_amount')::numeric,ctx->>'currency_code',
  (ctx->'original_snapshot')||jsonb_build_object('request_version',p_version),ctx->'target_snapshot',actor,p_reason) returning * into result;
 perform public.secure_audit('insert','net_remuneration_adjustments',result.id,null,null,to_jsonb(result),p_reason,jsonb_build_object('contract','0089','original_obligation_and_payments_preserved',true),actor,result.driver_id);
 return to_jsonb(result);
end $$;

-- Only an explicitly recorded adjustment may change a frozen amount in own billing.
do $billing$ declare f text;old text;begin
 select pg_get_functiondef('public.get_driver_own_billing(text)'::regprocedure) into f;
 old:='i.driver_amount_snapshot own_amount';
 if (length(f)-length(replace(f,old,'')))/length(old)<>1 then raise exception '0089 billing dependency mismatch';end if;
 f:=replace(f,old,'(i.driver_amount_snapshot+coalesce((select x.delta from elara_private.net_remuneration_adjustments x where x.item_id=i.id and x.driver_id=d),0)) own_amount');execute f;
end $billing$;

-- Harden default-policy configuration once snapshotted, as for explicit agreements.
do $config$ declare f text;old text;begin
 select pg_get_functiondef('elara_private.guard_dated_economic_configuration()'::regprocedure) into f;
 old:='if not relevant then if TG_OP=''DELETE'' then return old;else return new;end if;end if;';
 if strpos(f,old)=0 then raise exception '0089 configuration dependency mismatch';end if;
 f:=replace(f,old,$new$
 relevant:=relevant or exists(select 1 from public.settlement_items i where i.economic_snapshot->>'net_model_version'='1');
 if not relevant then if TG_OP='DELETE' then return old;else return new;end if;end if;
 $new$);execute f;
end $config$;

do $acl$ declare r record;begin
 for r in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='elara_private' and p.proname in('net_remuneration_terms','net_remuneration_economics','execution_entitlement_0089','resolve_service_agreement_0089_original','dated_service_percentage','internal_agreement_for_service','external_agreement_for_service','agreement_selection_snapshot','guard_net_remuneration_adjustment','guard_net_adjusted_payment') loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',r.sig);end loop;
end $acl$;
revoke all on function public.preview_net_remuneration_adjustment(uuid),public.record_net_remuneration_adjustment(uuid,text,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.preview_net_remuneration_adjustment(uuid),public.record_net_remuneration_adjustment(uuid,text,uuid,text,boolean) to authenticated;
commit;
