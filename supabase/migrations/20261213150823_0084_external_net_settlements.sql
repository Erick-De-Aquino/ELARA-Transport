-- 0084: opt-in external agreements, economic calculation v3. No activation/backfill.
begin;

create table elara_private.external_settlement_agreements (
 id uuid primary key default extensions.gen_random_uuid(),
 driver_id uuid not null references public.drivers(id),
 rule_id uuid not null references public.settlement_rules(id),
 override_id uuid references public.driver_settlement_overrides(id),
 effective_from date not null,
 effective_to date check(effective_to>=effective_from),
 services_created_after timestamptz not null default clock_timestamp(),
 collaborator_percentage numeric(7,4) not null default 90 check(collaborator_percentage between 0 and 100),
 minimum_margin_percentage numeric(7,4) not null default 10 check(minimum_margin_percentage between 10 and 100),
 output_vat_percentage numeric(7,4) not null default 10 check(output_vat_percentage between 0 and 100),
 input_vat_percentage numeric(7,4) not null default 10 check(input_vat_percentage between 0 and 100),
 input_vat_deductible boolean not null default true check(input_vat_deductible),
 created_at timestamptz not null default clock_timestamp(),
 created_by uuid not null references public.app_users(id),
 reason text not null check(length(trim(reason))>0),
 check(collaborator_percentage+minimum_margin_percentage<=100),
 exclude using gist(driver_id extensions.gist_uuid_ops with =,daterange(effective_from,effective_to,'[]') with &&)
);
alter table elara_private.external_settlement_agreements enable row level security;
revoke all on elara_private.external_settlement_agreements from public,anon,authenticated,service_role;

create function elara_private.guard_external_settlement_agreement() returns trigger
language plpgsql security definer set search_path=public,extensions as $$
declare d public.drivers%rowtype;r public.settlement_rules%rowtype;o public.driver_settlement_overrides%rowtype;
begin
 if TG_OP<>'INSERT' then raise exception 'Economic agreements are append-only.' using errcode='23514';end if;
 perform public.require_superadmin_user();
 select * into d from elara_scoped.drivers where id=new.driver_id for update;
 if not found or d.driver_type<>'external_collaborator' or d.administrative_status<>'active' then
  raise exception 'Active REAL external collaborator required.' using errcode='23514';end if;
 select * into r from public.settlement_rules where id=new.rule_id for share;
 if not found or r.driver_type<>'external_collaborator' or not r.is_active then
  raise exception 'External settlement rule required.' using errcode='23514';end if;
 if new.override_id is not null then
  select * into o from elara_scoped.driver_settlement_overrides where id=new.override_id for share;
  if not found or o.driver_id<>d.id or o.currency_code<>r.currency_code or o.status<>'active'
   or o.driver_percentage<>new.collaborator_percentage then
   raise exception 'Agreement override mismatch.' using errcode='23514';end if;
 elsif r.driver_percentage<>new.collaborator_percentage then
  raise exception 'Agreement rule percentage mismatch.' using errcode='23514';
 end if;
 if new.effective_from<(clock_timestamp() at time zone 'Europe/Madrid')::date then
  raise exception 'New agreement cannot be backdated.' using errcode='23514';end if;
 new.created_by:=public.require_superadmin_user();new.created_at:=clock_timestamp();
 new.services_created_after:=new.created_at;
 perform public.secure_audit('insert','external_settlement_agreements',new.id,null,null,to_jsonb(new),new.reason,
  jsonb_build_object('contract','0084'),new.created_by,new.driver_id);
 return new;
end $$;
revoke all on function elara_private.guard_external_settlement_agreement() from public,anon,authenticated,service_role;
create trigger guard_external_settlement_agreement before insert or update or delete
 on elara_private.external_settlement_agreements for each row execute function elara_private.guard_external_settlement_agreement();

-- Monetary values remain NUMERIC. Floor only the collaborator base when needed to
-- preserve the minimum margin to the cent; VAT is rounded separately, once per item.
create function elara_private.external_net_economics(p_gross numeric,p_base numeric,p_tax numeric,p_rate numeric,
 p_percentage numeric,p_minimum numeric,p_input_rate numeric) returns jsonb
language plpgsql immutable set search_path=pg_catalog as $$
declare b numeric;vat numeric;pay numeric;margin numeric;minimum_amount numeric;
begin
 if p_gross is null or p_base is null or p_tax is null or p_rate is null or p_percentage is null
  or p_minimum is null or p_input_rate is null or
  p_gross::text in ('NaN','Infinity','-Infinity') or p_base::text in ('NaN','Infinity','-Infinity') or
  p_tax::text in ('NaN','Infinity','-Infinity') or p_rate::text in ('NaN','Infinity','-Infinity') or
  p_percentage::text in ('NaN','Infinity','-Infinity') or p_minimum::text in ('NaN','Infinity','-Infinity') or
  p_input_rate::text in ('NaN','Infinity','-Infinity') or
  p_gross<=0 or p_base<0 or p_tax<0 or p_rate not between 0 and 100 or
  p_percentage not between 0 and 100 or p_minimum not between 0 and 100 or p_input_rate not between 0 and 100 or
  p_percentage+p_minimum>100 or p_gross<>round(p_gross,2) or p_base<>round(p_base,2) or p_tax<>round(p_tax,2) or
  p_gross<>p_base+p_tax or not (p_tax=round(p_base*p_rate/100,2) or p_base=round(p_gross/(1+p_rate/100),2)) then
  raise exception 'Invalid v3 economic inputs.' using errcode='23514';end if;
 minimum_amount:=ceil(p_base*p_minimum)/100;
 b:=least(round(p_base*p_percentage/100,2),p_base-minimum_amount);
 vat:=round(b*p_input_rate/100,2);pay:=b+vat;margin:=p_base-b;
 if b<0 or pay>p_gross or margin<p_base*p_minimum/100 then
  raise exception 'V3 margin or gross payable bounds violated.' using errcode='23514';end if;
 return jsonb_build_object('version',3,'gross',p_gross,'taxable_base',p_base,'output_vat',p_tax,
  'output_vat_percentage',p_rate,'collaborator_percentage',p_percentage,'minimum_margin_percentage',p_minimum,
  'collaborator_base',b,'input_vat_percentage',p_input_rate,'input_vat',vat,'input_vat_deductible',true,
  'collaborator_payable',pay,'net_margin',margin,'gross_retained',p_gross-pay,
  'minimum_margin_amount',minimum_amount,'rounding_base_adjustment',round(p_base*p_percentage/100,2)-b);
end $$;
revoke all on function elara_private.external_net_economics(numeric,numeric,numeric,numeric,numeric,numeric,numeric)
 from public,anon,authenticated,service_role;

alter table public.settlements add column economic_snapshot jsonb;
alter table public.settlement_items add column economic_snapshot jsonb;
-- Append the new nullable fields to the existing scoped contracts; preserve RLS/ACL.
create or replace view elara_scoped.settlements with(security_invoker=true) as
 select * from public.settlements where elara_private.operation_row_visible('settlements',id);
create or replace view elara_scoped.settlement_items with(security_invoker=true) as
 select * from public.settlement_items where elara_private.operation_row_visible('settlement_items',id);
alter table public.settlements drop constraint settlements_calculation_version_check;
alter table public.settlements add constraint settlements_calculation_version_check check(calculation_version in (1,2,3));
alter table public.settlements drop constraint settlements_percentage_source_version;
alter table public.settlements add constraint settlements_percentage_source_version check(
 (calculation_version=1 and percentage_source='legacy_rule') or (calculation_version in (2,3) and percentage_source='per_service'));
alter table public.settlements drop constraint settlements_driver_amount_formula;
alter table public.settlements add constraint settlements_driver_amount_formula check(calculation_version in (2,3) or
 driver_amount=case when calculation_method_snapshot='driver_share' then round(calculation_base_amount*driver_percentage/100,2)
 else round(calculation_base_amount-round(calculation_base_amount*elara_percentage/100,2),2) end);
alter table public.settlements drop constraint settlements_cash_offset_bounds;
alter table public.settlements add constraint settlements_cash_offset_bounds check(cash_offset_amount>=0 and
 cash_offset_amount<=driver_amount and (calculation_version in (2,3) or cash_offset_amount=0));
alter table public.settlements add constraint settlement_economic_snapshot_version check(
 (calculation_version in (1,2) and economic_snapshot is null) or
 (calculation_version=3 and driver_type_snapshot='external_collaborator' and economic_snapshot is not null and jsonb_typeof(economic_snapshot)='object'));
alter table public.settlement_items add constraint settlement_item_economic_snapshot_type check(
 economic_snapshot is null or jsonb_typeof(economic_snapshot)='object');
comment on column public.settlements.economic_snapshot is '0084: sums for v3 items only; legacy gross amounts and cash offsets keep their original meaning.';
comment on column public.settlement_items.economic_snapshot is '0084: immutable net base, output/input VAT, collaborator invoice payable and net margin. NULL is legacy v1/v2 economics.';

-- Planner dependency pin.
do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.settlement_plan(uuid,date,date)'::regprocedure))<>'34737d3fecd1c7b295c6448cb0123bb7' then raise exception '0084 dependency drift: elara_private.settlement_plan(uuid,date,date)';end if;end $pin$;

-- Keep the complete scoped v2 planner available internally, unchanged.
alter function elara_private.settlement_plan(uuid,date,date) rename to settlement_plan_v2_0084;

create function elara_private.external_agreement_for_service(p_service uuid,p_driver uuid) returns jsonb
language sql stable security definer set search_path=public,extensions as $$
 select to_jsonb(g) from elara_private.external_settlement_agreements g
 join elara_scoped.services s on s.id=p_service
 join elara_scoped.drivers d on d.id=g.driver_id and d.driver_type='external_collaborator'
 join elara_scoped.service_closures c on c.service_id=s.id
 where g.driver_id=p_driver and s.created_at>=g.services_created_after
 and (c.closed_at at time zone 'Europe/Madrid')::date>=g.effective_from
 and (g.effective_to is null or (c.closed_at at time zone 'Europe/Madrid')::date<=g.effective_to)
$$;
revoke all on function elara_private.external_agreement_for_service(uuid,uuid) from public,anon,authenticated,service_role;

create function elara_private.settlement_plan(p_driver uuid,p_start date,p_end date) returns jsonb
language plpgsql stable security definer set search_path=public,extensions as $$
declare p jsonb;i jsonb;
begin
 p:=elara_private.settlement_plan_v2_0084(p_driver,p_start,p_end);
 for i in select value from jsonb_array_elements(p->'eligible_services') loop
  if elara_private.external_agreement_for_service((i->>'service_id')::uuid,p_driver) is not null then
   p:=jsonb_set(p,'{blockers}',p->'blockers'||jsonb_build_array('explicit_v3_generation_required'));exit;
  end if;
 end loop;
 return p;
end $$;
revoke all on function elara_private.settlement_plan(uuid,date,date) from public,anon,authenticated,service_role;

create function elara_private.settlement_plan_v3(p_driver uuid,p_start date,p_end date) returns jsonb
language plpgsql stable security definer set search_path=public,extensions as $$
declare p jsonb;i jsonb;g jsonb;e jsonb;f public.service_financials%rowtype;items jsonb:='[]';earnings numeric:=0;
 retained numeric:=0;cash numeric;off numeric;found_v3 boolean:=false;
begin
 p:=elara_private.settlement_plan_v2_0084(p_driver,p_start,p_end);
 if p->'driver'->>'type' is distinct from 'external_collaborator' then
  raise exception 'V3 is restricted to external collaborators.' using errcode='23514';end if;
 for i in select value from jsonb_array_elements(p->'eligible_services') loop
  g:=elara_private.external_agreement_for_service((i->>'service_id')::uuid,p_driver);
  if g is not null then
   if (i->'percentage'->>'driver_percentage')::numeric<>(g->>'collaborator_percentage')::numeric or
    ((g->>'override_id') is not null and i->'percentage'->>'override_id' is distinct from g->>'override_id') or
    ((g->>'override_id') is null and (i->'percentage'->>'source'<>'settlement_rule' or i->'percentage'->>'rule_id' is distinct from g->>'rule_id')) then
    raise exception 'Agreement and effective percentage source disagree.' using errcode='23514';end if;
   select * into f from elara_scoped.service_financials where id=(i->>'financial_id')::uuid;
   if f.tax_rate<>(g->>'output_vat_percentage')::numeric then
    raise exception 'Actual service VAT differs from the agreement; no tax data is rewritten.' using errcode='23514';end if;
   e:=elara_private.external_net_economics(f.total_amount,f.taxable_base_amount,f.tax_amount,f.tax_rate,
    (g->>'collaborator_percentage')::numeric,(g->>'minimum_margin_percentage')::numeric,(g->>'input_vat_percentage')::numeric)
    ||jsonb_build_object('agreement_id',g->'id');
   i:=i||jsonb_build_object('economic_snapshot',e,'driver_amount',e->'collaborator_payable','elara_amount',e->'gross_retained');
   found_v3:=true;
  end if;
  earnings:=earnings+(i->>'driver_amount')::numeric;retained:=retained+(i->>'elara_amount')::numeric;
  items:=items||jsonb_build_array(i);
 end loop;
 if not found_v3 then p:=jsonb_set(p,'{blockers}',p->'blockers'||jsonb_build_array('new_external_agreement_required'));end if;
 cash:=(p->>'compensable_cash_available')::numeric;off:=least(earnings,cash);
 return p||jsonb_build_object('calculation_version',3,'eligible_services',items,'driver_earnings_amount',earnings,
  'elara_amount',retained,'cash_offset_proposed',off,'remaining_cash_to_remit',cash-off,'payable_amount',earnings-off);
end $$;
revoke all on function elara_private.settlement_plan_v3(uuid,date,date) from public,anon,authenticated,service_role;

create function public.preview_external_settlement_v3(p_driver_id uuid,p_period_start date,p_period_end date) returns jsonb
language plpgsql stable security definer set search_path=public,extensions as $$
begin perform public.require_admin_user();return elara_private.settlement_plan_v3(p_driver_id,p_period_start,p_period_end);end $$;
revoke all on function public.preview_external_settlement_v3(uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function public.preview_external_settlement_v3(uuid,date,date) to authenticated;

create function elara_private.external_settlement_totals(p_settlement uuid) returns jsonb
language sql stable security definer set search_path=public,extensions as $$
 select jsonb_build_object('version',3,'v3_service_count',count(*),'gross',coalesce(sum((economic_snapshot->>'gross')::numeric),0),
 'taxable_base',coalesce(sum((economic_snapshot->>'taxable_base')::numeric),0),'output_vat',coalesce(sum((economic_snapshot->>'output_vat')::numeric),0),
 'collaborator_base',coalesce(sum((economic_snapshot->>'collaborator_base')::numeric),0),'input_vat',coalesce(sum((economic_snapshot->>'input_vat')::numeric),0),
 'collaborator_payable',coalesce(sum((economic_snapshot->>'collaborator_payable')::numeric),0),'net_margin',coalesce(sum((economic_snapshot->>'net_margin')::numeric),0),
 'gross_retained',coalesce(sum((economic_snapshot->>'gross_retained')::numeric),0))
 from elara_scoped.settlement_items where settlement_id=p_settlement and economic_snapshot is not null
$$;
revoke all on function elara_private.external_settlement_totals(uuid) from public,anon,authenticated,service_role;
-- BEGIN PINNED 0084 OVERLAY
do $pin$ begin if md5((select prosrc from pg_proc where oid='prepare_settlement()'::regprocedure))<>'21b0f1e3729b3eec1e75b1fd63c8ce4e' then raise exception '0084 dependency drift: prepare_settlement()';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.prepare_settlement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rule public.settlement_rules%rowtype;
  v_driver public.drivers%rowtype;
  v_recalculate_allowed boolean;
  v_superadmin_cancel_allowed boolean;
  v_has_items boolean;
  v_active_statuses constant text[] := array['draft', 'generated', 'submitted', 'approved'];
begin
  if TG_OP='UPDATE' and new.economic_snapshot is distinct from old.economic_snapshot
    and current_setting('elara.settlement_recalculate',true) is distinct from old.id::text then
    raise exception 'Economic totals require server recalculation.' using errcode='42501';end if;
  if tg_op = 'INSERT' then
    if new.calculation_version not in (2,3) then raise exception 'New settlements require calculation version 2.' using errcode='23514';end if;
    if new.status <> 'draft' then
      raise exception 'Settlements must be created in draft status.'
        using errcode = '23514';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.percentage_source<>old.percentage_source then raise exception 'Percentage source is immutable.' using errcode='23514';end if;
    if new.calculation_version<>old.calculation_version then raise exception 'Calculation version is immutable.' using errcode='23514';end if;
    if new.cash_offset_amount is distinct from old.cash_offset_amount and current_setting('elara.settlement_recalculate',true) is distinct from old.id::text then
     raise exception 'Cash offset must be changed through recalculation.' using errcode='42501';end if;
    v_recalculate_allowed := current_setting('elara.settlement_recalculate', true) is not distinct from old.id::text;
    v_superadmin_cancel_allowed := current_setting('elara.settlement_superadmin_cancel', true) is not distinct from old.id::text;

    if old.status in ('rejected', 'cancelled') and not v_recalculate_allowed then
      raise exception 'Rejected and cancelled settlements cannot be edited or reactivated.'
        using errcode = '23514';
    end if;

    if old.status = 'approved' and not v_recalculate_allowed then
      if not (
        v_superadmin_cancel_allowed
        and new.status = 'cancelled'
        and new.cancelled_at is not null
        and new.cancelled_by is not null
        and length(trim(coalesce(new.cancellation_reason, ''))) > 0
        and new.human_code is not distinct from old.human_code
        and new.driver_id is not distinct from old.driver_id
        and new.settlement_rule_id is not distinct from old.settlement_rule_id
        and new.driver_type_snapshot is not distinct from old.driver_type_snapshot
        and new.frequency_snapshot is not distinct from old.frequency_snapshot
        and new.calculation_method_snapshot is not distinct from old.calculation_method_snapshot
        and new.period_start is not distinct from old.period_start
        and new.period_end is not distinct from old.period_end
        and new.currency_code is not distinct from old.currency_code
        and new.gross_eligible_amount is not distinct from old.gross_eligible_amount
        and new.expense_deduction_amount is not distinct from old.expense_deduction_amount
        and new.adjustment_amount is not distinct from old.adjustment_amount
        and new.calculation_base_amount is not distinct from old.calculation_base_amount
        and new.driver_percentage is not distinct from old.driver_percentage
        and new.elara_percentage is not distinct from old.elara_percentage
        and new.driver_amount is not distinct from old.driver_amount
        and new.elara_amount is not distinct from old.elara_amount
        and new.paid_amount is not distinct from old.paid_amount
        and new.pending_amount is not distinct from old.pending_amount
        and new.generated_at is not distinct from old.generated_at
        and new.submitted_at is not distinct from old.submitted_at
        and new.approved_at is not distinct from old.approved_at
        and new.approved_by is not distinct from old.approved_by
        and new.rejected_at is not distinct from old.rejected_at
        and new.rejected_by is not distinct from old.rejected_by
        and new.rejection_reason is not distinct from old.rejection_reason
        and new.notes is not distinct from old.notes
        and new.internal_notes is not distinct from old.internal_notes
      ) then
        raise exception 'Approved settlements can only be cancelled through the future Superadmin secure function.'
          using errcode = '23514';
      end if;
    end if;

    if (old.status <> 'draft' or (old.calculation_version in (2,3) and exists(select 1 from elara_scoped.settlement_items where settlement_id=old.id))) and not v_recalculate_allowed then
      if new.driver_id is distinct from old.driver_id
        or new.settlement_rule_id is distinct from old.settlement_rule_id
        or new.driver_type_snapshot is distinct from old.driver_type_snapshot
        or new.frequency_snapshot is distinct from old.frequency_snapshot
        or new.calculation_method_snapshot is distinct from old.calculation_method_snapshot
        or new.period_start is distinct from old.period_start
        or new.period_end is distinct from old.period_end
        or new.currency_code is distinct from old.currency_code
        or new.driver_percentage is distinct from old.driver_percentage
        or new.elara_percentage is distinct from old.elara_percentage
      then
        raise exception 'Driver, rule, period, currency and percentage snapshots cannot change after generated status.'
          using errcode = '23514';
      end if;
    end if;

    if new.status is distinct from old.status then
      if not (
        (old.status = 'draft' and new.status in ('generated', 'cancelled'))
        or (old.status = 'generated' and new.status in ('submitted', 'cancelled'))
        or (old.status = 'submitted' and new.status in ('approved', 'rejected', 'cancelled'))
        or (old.status = 'approved' and new.status = 'cancelled' and v_superadmin_cancel_allowed)
      ) then
        raise exception 'Invalid settlement status transition from % to %.', old.status, new.status
          using errcode = '23514';
      end if;
    end if;
  end if;

  new.currency_code := upper(trim(coalesce(new.currency_code, 'EUR')));

  select * into v_rule
  from public.settlement_rules rule
  where rule.id = new.settlement_rule_id;

  if not found then
    raise exception 'Settlement references a missing settlement rule.'
      using errcode = '23503';
  end if;

  select * into v_driver
  from elara_scoped.drivers driver
  where driver.id = new.driver_id;

  if not found then
    raise exception 'Settlement references a missing driver.'
      using errcode = '23503';
  end if;

  if tg_op = 'INSERT' then
    new.driver_type_snapshot := v_rule.driver_type;
    new.frequency_snapshot := v_rule.frequency;
    new.calculation_method_snapshot := v_rule.calculation_method;
    new.driver_percentage := v_rule.driver_percentage;
    new.elara_percentage := v_rule.elara_percentage;
    new.currency_code := v_rule.currency_code;
  end if;

  if new.driver_type_snapshot <> v_driver.driver_type then
    raise exception 'Settlement driver_type snapshot must match the driver.'
      using errcode = '23514';
  end if;

  if new.driver_type_snapshot <> v_rule.driver_type
    or new.frequency_snapshot <> v_rule.frequency
    or new.calculation_method_snapshot <> v_rule.calculation_method
    or new.currency_code <> v_rule.currency_code
  then
    raise exception 'Settlement snapshots must match the selected settlement rule.'
      using errcode = '23514';
  end if;

  if new.status in ('generated', 'submitted', 'approved') and v_driver.administrative_status <> 'active' then
    raise exception 'Generated, submitted or approved settlements require an active driver.'
      using errcode = '23514';
  end if;

  if new.driver_type_snapshot = 'internal_driver' then
    if new.frequency_snapshot <> 'monthly'
      or new.period_start <> date_trunc('month', new.period_start)::date
      or new.period_end <> (date_trunc('month', new.period_start)::date + interval '1 month - 1 day')::date
    then
      raise exception 'Internal driver settlements require a complete natural month period.'
        using errcode = '23514';
    end if;
  elsif new.driver_type_snapshot = 'external_collaborator' then
    if new.frequency_snapshot <> 'weekly' or new.period_end <> new.period_start + 6 or (new.calculation_version in (2,3) and extract(isodow from new.period_start)<>1) then
      raise exception 'External collaborator settlements require an inclusive seven-day period.'
        using errcode = '23514';
    end if;
  end if;

  if new.approved_by is not null and not public.settlement_app_user_is_active(new.approved_by) then
    raise exception 'Settlement approved_by must reference an active app user.'
      using errcode = '23514';
  end if;
  if new.rejected_by is not null and not public.settlement_app_user_is_active(new.rejected_by) then
    raise exception 'Settlement rejected_by must reference an active app user.'
      using errcode = '23514';
  end if;
  if new.cancelled_by is not null and not public.settlement_app_user_is_active(new.cancelled_by) then
    raise exception 'Settlement cancelled_by must reference an active app user.'
      using errcode = '23514';
  end if;

  if new.status in ('generated', 'submitted', 'approved') then
    select exists (
      select 1 from elara_scoped.settlement_items item where item.settlement_id = new.id
    ) into v_has_items;

    if not v_has_items then
      raise exception 'Generated, submitted or approved settlements require at least one settlement item.'
        using errcode = '23514';
    end if;
  end if;

  if new.status = any(v_active_statuses) and exists (
    select 1
    from elara_scoped.settlements other
    where other.id <> new.id
      and other.driver_id = new.driver_id
      and other.status = any(v_active_statuses)
      and other.period_start <= new.period_end
      and new.period_start <= other.period_end
  ) then
    raise exception 'A driver cannot have overlapping active settlements.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='validate_settlement_item()'::regprocedure))<>'148cc3ce628e112ca1fe0d992f38b2b3' then raise exception '0084 dependency drift: validate_settlement_item()';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.validate_settlement_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_settlement public.settlements%rowtype;
  v_service public.services%rowtype;
  v_assignment public.service_assignments%rowtype;
  v_financial public.service_financials%rowtype;
  v_expense public.expenses%rowtype;
  v_item_date date;
  v_item_effect numeric(14, 2);
  v_item_net_effect numeric(14, 2);
  v_percentage jsonb; v_agreement jsonb; v_economics jsonb;
begin
  if tg_op = 'DELETE' then
    select * into v_settlement from elara_scoped.settlements settlement where settlement.id = old.settlement_id;
    if v_settlement.calculation_version in (2,3) then raise exception 'Version 2 service entitlements cannot be deleted.' using errcode='23514';end if;
    if v_settlement.status <> 'draft' then
      raise exception 'Settlement items cannot be deleted after the settlement leaves draft.'
        using errcode = '23514';
    end if;
    return old;
  end if;

  select * into v_settlement from elara_scoped.settlements settlement where settlement.id = new.settlement_id;
  if not found then
    raise exception 'Settlement item references a missing settlement.'
      using errcode = '23503';
  end if;

  if tg_op = 'UPDATE' then
    select * into v_settlement from elara_scoped.settlements settlement where settlement.id = old.settlement_id;
    if v_settlement.calculation_version in (2,3) then raise exception 'Version 2 service entitlements are immutable.' using errcode='23514';end if;
    if v_settlement.status <> 'draft' then
      raise exception 'Settlement items cannot be updated after the settlement leaves draft.'
        using errcode = '23514';
    end if;
    select * into v_settlement from elara_scoped.settlements settlement where settlement.id = new.settlement_id;
  end if;

  if v_settlement.status <> 'draft' then
    raise exception 'Settlement items can only be inserted or edited while the settlement is draft.'
      using errcode = '23514';
  end if;

  if v_settlement.calculation_version in (2,3) and new.item_type<>'service_income' then raise exception 'Version 2 accepts service earnings only.' using errcode='23514';end if;
  new.description := trim(new.description);
  new.gross_amount := round(coalesce(new.gross_amount, 0), 2);
  new.deduction_amount := round(coalesce(new.deduction_amount, 0), 2);
  new.adjustment_amount := round(coalesce(new.adjustment_amount, 0), 2);
  new.driver_percentage_snapshot := coalesce(new.driver_percentage_snapshot, v_settlement.driver_percentage);
  new.elara_percentage_snapshot := coalesce(new.elara_percentage_snapshot, v_settlement.elara_percentage);
  new.snapshot_data := coalesce(new.snapshot_data, '{}'::jsonb);

  if v_settlement.calculation_version=1 and (new.driver_percentage_snapshot <> v_settlement.driver_percentage
    or new.elara_percentage_snapshot <> v_settlement.elara_percentage)
  then
    raise exception 'Settlement item percentage snapshots must match the settlement percentage snapshots.'
      using errcode = '23514';
  end if;

  if new.item_type = 'service_income' then
    select * into v_service from elara_scoped.services service where service.id = new.service_id;
    if not found then
      raise exception 'Settlement service item references a missing service.'
        using errcode = '23503';
    end if;

    if (v_settlement.calculation_version in (2,3) and v_service.operational_status<>'completed') or v_service.operational_status not in ('completed', 'no_show', 'not_performed') then
      raise exception 'Only completed, no-show or not-performed services can be included in settlements.'
        using errcode = '23514';
    end if;

    select * into v_assignment
    from elara_scoped.service_assignments assignment
    where assignment.id = new.service_assignment_id;

    if not found then
      raise exception 'Settlement service item references a missing service assignment.'
        using errcode = '23503';
    end if;

    if v_assignment.service_id <> new.service_id or v_assignment.driver_id <> v_settlement.driver_id then
      raise exception 'Settlement service item assignment must belong to the settlement driver and service.'
        using errcode = '23514';
    end if;

    select * into v_financial from elara_scoped.service_financials financial where financial.id = new.service_financial_id;
    if not found then
      raise exception 'Settlement service item references a missing service financial row.'
        using errcode = '23503';
    end if;

    if v_financial.service_id <> new.service_id then
      raise exception 'Settlement service financial row must belong to the referenced service.'
        using errcode = '23514';
    end if;

    if v_financial.pricing_status <> 'finalized' then
      raise exception 'Settlement services require finalized service financials.'
        using errcode = '23514';
    end if;

    if v_financial.currency_code <> v_settlement.currency_code then
      raise exception 'Settlement service item currency must match the settlement currency.'
        using errcode = '23514';
    end if;

    select coalesce(closure.closed_at::date, v_service.scheduled_start_at::date)
    into v_item_date
    from elara_scoped.services service
    left join elara_scoped.service_closures closure on closure.service_id = service.id
    where service.id = new.service_id;

    if v_settlement.calculation_version in (2,3) then
     select (c.closed_at at time zone 'Europe/Madrid')::date into v_item_date from elara_scoped.service_closures c
      where c.service_id=new.service_id and c.assignment_id=new.service_assignment_id;
     if v_item_date is null or v_assignment.accepted_at is null or v_assignment.assignment_status not in ('accepted','ended')
      or (select count(*) from elara_scoped.service_assignments a where a.service_id=new.service_id and a.assignment_status in ('accepted','ended') and a.accepted_at is not null)<>1 then
      raise exception 'Unique economic assignment and explicit actual closure required.' using errcode='23514';end if;
     if new.gross_amount<>v_financial.total_amount or v_financial.total_amount<=0 then raise exception 'Service price snapshot must equal finalized total.' using errcode='23514';end if;
     v_percentage:=elara_private.service_percentage(v_settlement.driver_id,v_item_date,v_settlement.currency_code);
     if v_percentage ? 'blocker' or new.driver_percentage_snapshot<>(v_percentage->>'driver_percentage')::numeric
       or new.elara_percentage_snapshot<>(v_percentage->>'elara_percentage')::numeric
       or new.settlement_override_id is distinct from (v_percentage->>'override_id')::uuid
       or new.percentage_source is distinct from v_percentage->>'source' then
      raise exception 'Invalid dated percentage source or snapshot.' using errcode='23514';end if;
     new.occurred_on:=v_item_date;
    end if;
    new.occurred_on := coalesce(new.occurred_on, v_item_date);

    if new.occurred_on < v_settlement.period_start or new.occurred_on > v_settlement.period_end then
      raise exception 'Settlement service item date must be inside the settlement period.'
        using errcode = '23514';
    end if;

    if exists (
      select 1
      from elara_scoped.settlement_items other_item
      join elara_scoped.settlements other_settlement on other_settlement.id = other_item.settlement_id
      where other_item.id <> new.id
        and other_item.item_type = 'service_income'
        and other_item.service_id = new.service_id
        and other_item.service_assignment_id = new.service_assignment_id
        and other_settlement.driver_id = v_settlement.driver_id
        and other_settlement.status in ('draft', 'generated', 'submitted', 'approved')
    ) then
      raise exception 'Service assignment is already included in an active settlement for this driver.'
        using errcode = '23514';
    end if;

    if new.gross_amount <= 0 then
      new.gross_amount := v_financial.total_amount;
    end if;
    new.deduction_amount := 0;
    new.adjustment_amount := 0;
    new.eligible_amount := new.gross_amount;
  elsif new.item_type = 'expense_deduction' then
    select * into v_expense from elara_scoped.expenses expense where expense.id = new.expense_id;
    if not found then
      raise exception 'Settlement expense item references a missing expense.'
        using errcode = '23503';
    end if;

    if v_expense.status <> 'approved' then
      raise exception 'Only approved expenses can be deducted in settlements.'
        using errcode = '23514';
    end if;

    if v_expense.currency_code <> v_settlement.currency_code then
      raise exception 'Settlement expense item currency must match the settlement currency.'
        using errcode = '23514';
    end if;

    if v_expense.driver_id is not null and v_expense.driver_id <> v_settlement.driver_id then
      raise exception 'Driver-specific expenses can only be included in that driver settlement.'
        using errcode = '23514';
    end if;

    new.occurred_on := coalesce(new.occurred_on, v_expense.expense_date);
    if new.occurred_on < v_settlement.period_start or new.occurred_on > v_settlement.period_end then
      raise exception 'Settlement expense item date must be inside the settlement period.'
        using errcode = '23514';
    end if;

    if exists (
      select 1
      from elara_scoped.settlement_items other_item
      join elara_scoped.settlements other_settlement on other_settlement.id = other_item.settlement_id
      where other_item.id <> new.id
        and other_item.item_type = 'expense_deduction'
        and other_item.expense_id = new.expense_id
        and other_settlement.status in ('draft', 'generated', 'submitted', 'approved')
    ) then
      raise exception 'Expense is already included in an active settlement.'
        using errcode = '23514';
    end if;

    if new.deduction_amount <= 0 then
      new.deduction_amount := v_expense.total_amount;
    end if;
    new.gross_amount := 0;
    new.adjustment_amount := 0;
    new.eligible_amount := new.deduction_amount;
  elsif new.item_type in ('positive_adjustment', 'negative_adjustment') then
    new.gross_amount := 0;
    new.deduction_amount := 0;
    new.eligible_amount := abs(new.adjustment_amount);
  elsif new.item_type = 'other' then
    v_item_net_effect := round(new.gross_amount - new.deduction_amount + new.adjustment_amount, 2);
    if v_item_net_effect = 0 then
      raise exception 'Other settlement items must have a non-zero net financial impact.'
        using errcode = '23514';
    end if;
    new.eligible_amount := abs(v_item_net_effect);
  end if;

  v_item_effect := case
    when new.item_type = 'service_income' then new.gross_amount
    when new.item_type = 'expense_deduction' then new.deduction_amount
    when new.item_type = 'other' then abs(round(new.gross_amount - new.deduction_amount + new.adjustment_amount, 2))
    else abs(new.adjustment_amount)
  end;

  if v_settlement.calculation_version=3 then
    v_agreement:=elara_private.external_agreement_for_service(new.service_id,v_settlement.driver_id);
    if v_agreement is not null then
      if new.driver_percentage_snapshot<>(v_agreement->>'collaborator_percentage')::numeric or
        v_financial.tax_rate<>(v_agreement->>'output_vat_percentage')::numeric or
        (v_agreement->>'override_id') is distinct from new.settlement_override_id::text or
        (new.settlement_override_id is null and v_percentage->>'rule_id' is distinct from v_agreement->>'rule_id') then
        raise exception 'V3 agreement source mismatch.' using errcode='23514';end if;
      v_economics:=elara_private.external_net_economics(v_financial.total_amount,v_financial.taxable_base_amount,
        v_financial.tax_amount,v_financial.tax_rate,(v_agreement->>'collaborator_percentage')::numeric,
        (v_agreement->>'minimum_margin_percentage')::numeric,(v_agreement->>'input_vat_percentage')::numeric)
        ||jsonb_build_object('agreement_id',v_agreement->'id');
      if new.economic_snapshot is distinct from v_economics then
        raise exception 'Invalid v3 economic snapshot.' using errcode='23514';end if;
    elsif new.economic_snapshot is not null then
      raise exception 'No new agreement for this service.' using errcode='23514';end if;
  elsif new.economic_snapshot is not null then
    raise exception 'Legacy service economics cannot be reinterpreted.' using errcode='23514';
  end if;
  if v_settlement.calculation_version=3 and new.economic_snapshot is not null then
    new.driver_amount_snapshot:=(v_economics->>'collaborator_payable')::numeric;
    new.elara_amount_snapshot:=(v_economics->>'gross_retained')::numeric;
  elsif v_settlement.calculation_version in (2,3) or v_settlement.calculation_method_snapshot = 'driver_share' then
    new.driver_amount_snapshot := round(v_item_effect * new.driver_percentage_snapshot / 100, 2);
    new.elara_amount_snapshot := round(v_item_effect - new.driver_amount_snapshot, 2);
  else
    new.elara_amount_snapshot := round(v_item_effect * new.elara_percentage_snapshot / 100, 2);
    new.driver_amount_snapshot := round(v_item_effect - new.elara_amount_snapshot, 2);
  end if;

  if new.snapshot_data = '{}'::jsonb then
    new.snapshot_data := jsonb_build_object(
      'item_type', new.item_type,
      'source_reference', new.source_reference,
      'description', new.description,
      'occurred_on', new.occurred_on,
      'gross_amount', new.gross_amount,
      'deduction_amount', new.deduction_amount,
      'adjustment_amount', new.adjustment_amount,
      'driver_percentage', new.driver_percentage_snapshot,
      'elara_percentage', new.elara_percentage_snapshot
    );
  end if;

  return new;
end;
$function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='recalculate_settlement(uuid)'::regprocedure))<>'7a52cc345787328db080de0a18606561' then raise exception '0084 dependency drift: recalculate_settlement(uuid)';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.recalculate_settlement(p_settlement_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_s public.settlements%rowtype;v_gross numeric;v_driver numeric;v_elara numeric;v_cash numeric;v_paid numeric;v_payable numeric;v_marker text;begin
 select * into v_s from elara_scoped.settlements where id=p_settlement_id for update;
 if not found then raise exception 'Settlement not found.' using errcode='23503';end if;
 if v_s.calculation_version=1 then perform elara_private.recalculate_settlement_legacy(p_settlement_id);return;end if;
 select coalesce(sum(gross_amount),0),coalesce(sum(driver_amount_snapshot),0),coalesce(sum(elara_amount_snapshot),0)
 into v_gross,v_driver,v_elara from elara_scoped.settlement_items where settlement_id=p_settlement_id and item_type='service_income';
 select coalesce(sum(amount),0) into v_cash from elara_scoped.driver_cash_source_allocations where settlement_id=p_settlement_id and status<>'released';
 select coalesce(sum(amount),0) into v_paid from elara_scoped.settlement_payments where settlement_id=p_settlement_id and payment_status='completed';
 v_payable:=v_driver-v_cash;
 if v_cash>v_driver or v_paid>v_payable then raise exception 'Offset or payments exceed driver earnings/payable.' using errcode='23514';end if;
 v_marker:=current_setting('elara.settlement_recalculate',true);
 perform set_config('elara.settlement_recalculate',p_settlement_id::text,true);
 update public.settlements set gross_eligible_amount=v_gross,expense_deduction_amount=0,adjustment_amount=0,calculation_base_amount=v_gross,
 economic_snapshot=case when v_s.calculation_version=3 then elara_private.external_settlement_totals(p_settlement_id) else null end,
 driver_amount=v_driver,elara_amount=v_elara,cash_offset_amount=v_cash,paid_amount=v_paid,pending_amount=v_payable-v_paid,
 payment_status=case when status='cancelled' then 'cancelled' when v_payable-v_paid=0 then 'paid' when v_paid=0 then 'unpaid' else 'partial' end
 where id=p_settlement_id;
 perform set_config('elara.settlement_recalculate',coalesce(v_marker,''),true);
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='elara_private.check_settlement_economics()'::regprocedure))<>'30a191afeeef5e3f211df7b70deaa72e' then raise exception '0084 dependency drift: elara_private.check_settlement_economics()';end if;end $pin$;
CREATE OR REPLACE FUNCTION elara_private.check_settlement_economics()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id uuid;v_s public.settlements%rowtype;v_gross numeric;v_driver numeric;v_elara numeric;v_cash numeric;begin
 if TG_TABLE_NAME='settlements' then v_id:=new.id;else v_id:=new.settlement_id;end if;
 if v_id is null then return null;end if;
 select * into v_s from elara_scoped.settlements where id=v_id;
 if v_s.calculation_version=1 then return null;end if;
 if v_s.calculation_version=3 and (v_s.economic_snapshot is distinct from elara_private.external_settlement_totals(v_id)
   or (v_s.status<>'draft' and (v_s.economic_snapshot->>'v3_service_count')::integer=0)) then
  raise exception 'V3 totals must match immutable economic snapshots.' using errcode='23514';end if;
 select coalesce(sum(gross_amount),0),coalesce(sum(driver_amount_snapshot),0),coalesce(sum(elara_amount_snapshot),0)
 into v_gross,v_driver,v_elara from elara_scoped.settlement_items where settlement_id=v_id;
 select coalesce(sum(amount),0) into v_cash from elara_scoped.driver_cash_source_allocations where settlement_id=v_id and status<>'released';
 if v_s.gross_eligible_amount<>v_gross or v_s.driver_amount<>v_driver or v_s.elara_amount<>v_elara or v_s.cash_offset_amount<>v_cash then
  raise exception 'Settlement totals must match immutable items and structural cash reservations.' using errcode='23514';end if;return null;
end $function$
;

do $pin$ begin if md5((select prosrc from pg_proc where oid='generate_settlement(uuid,date,date,text)'::regprocedure))<>'eb8180c9c3ba03cbd1b96b5b472b91bf' then raise exception '0084 dependency drift: generate_settlement(uuid,date,date,text)';end if;end $pin$;
CREATE OR REPLACE FUNCTION public.generate_external_settlement_v3(p_driver_id uuid, p_period_start date, p_period_end date, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_actor uuid;v_plan jsonb;v_id uuid;v_item jsonb;v_source record;v_remaining numeric;v_rule public.settlement_rules%rowtype;begin
 v_actor:=public.require_admin_user();
 if p_notes ~ '<[[:alpha:]/][^>]*>' then raise exception 'Settlement notes cannot contain HTML.' using errcode='23514';end if;
 perform 1 from elara_scoped.drivers where id=p_driver_id for update;
 -- Account before sources: shared with remittance. No central-account lock is needed for offset.
 perform 1 from elara_scoped.cash_accounts where driver_id=p_driver_id and account_type='driver' order by id for no key update;
 perform 1 from elara_scoped.settlements where driver_id=p_driver_id order by id for update;
 -- Parent service locks also serialize competing entitlement claims and child FK insertion.
 perform 1 from elara_scoped.services s where exists(select 1 from elara_scoped.service_assignments a where a.service_id=s.id and a.driver_id=p_driver_id) order by s.id for update;
 perform 1 from elara_scoped.service_assignments a where exists(select 1 from elara_scoped.service_assignments x where x.service_id=a.service_id and x.driver_id=p_driver_id) order by a.id for update;
 perform 1 from elara_scoped.service_closures c where exists(select 1 from elara_scoped.service_assignments a where a.service_id=c.service_id and a.driver_id=p_driver_id) order by c.id for update;
 perform 1 from elara_scoped.service_financials f where exists(select 1 from elara_scoped.service_assignments a where a.service_id=f.service_id and a.driver_id=p_driver_id) order by f.id for update;
 perform 1 from public.settlement_rules r where r.driver_type=(select driver_type from elara_scoped.drivers where id=p_driver_id) order by r.id for share;
 perform 1 from elara_scoped.driver_settlement_overrides where driver_id=p_driver_id order by id for share;
 perform 1 from elara_private.external_settlement_agreements where driver_id=p_driver_id order by id for share;
 v_plan:=elara_private.settlement_plan_v3(p_driver_id,p_period_start,p_period_end);
 if jsonb_array_length(v_plan->'blockers')>0 then raise exception 'Settlement generation blocked: %',v_plan->'blockers' using errcode='23514';end if;
 if jsonb_array_length(v_plan->'eligible_services')=0 then raise exception 'No eligible unconsumed completed services.' using errcode='23514';end if;
 select * into v_rule from public.settlement_rules where id=(v_plan->'header_rule'->>'id')::uuid;
 insert into public.settlements(driver_id,settlement_rule_id,driver_type_snapshot,frequency_snapshot,calculation_method_snapshot,period_start,period_end,currency_code,driver_percentage,elara_percentage,status,notes,created_by,updated_by,calculation_version,economic_snapshot)
 values(p_driver_id,v_rule.id,v_rule.driver_type,v_rule.frequency,v_rule.calculation_method,p_period_start,p_period_end,v_rule.currency_code,v_rule.driver_percentage,v_rule.elara_percentage,'draft',p_notes,v_actor,v_actor,3,'{}'::jsonb) returning id into v_id;
 for v_item in select value from jsonb_array_elements(v_plan->'eligible_services') loop
  insert into public.settlement_items(settlement_id,item_type,service_id,service_assignment_id,service_financial_id,settlement_override_id,percentage_source,description,occurred_on,gross_amount,driver_percentage_snapshot,elara_percentage_snapshot,snapshot_data,created_by,economic_snapshot)
  values(v_id,'service_income',(v_item->>'service_id')::uuid,(v_item->>'assignment_id')::uuid,(v_item->>'financial_id')::uuid,(v_item->'percentage'->>'override_id')::uuid,v_item->'percentage'->>'source',
   'Service '||(v_item->>'human_code'),(v_item->>'economic_date')::date,(v_item->>'service_price')::numeric,(v_item->'percentage'->>'driver_percentage')::numeric,(v_item->'percentage'->>'elara_percentage')::numeric,v_item,v_actor,v_item->'economic_snapshot');
 end loop;
 v_remaining:=(v_plan->>'cash_offset_proposed')::numeric;
 for v_source in select a.* from elara_private.driver_cash_available a join elara_scoped.cash_accounts c on c.id=a.cash_account_id
  where a.driver_id=p_driver_id and a.currency_code=v_rule.currency_code and c.status='active' and a.available_amount>0 order by a.occurred_at,a.cash_movement_id loop
  exit when v_remaining=0;
  insert into public.driver_cash_source_allocations(cash_movement_id,driver_id,cash_account_id,currency_code,allocation_type,settlement_id,amount,status,created_by,updated_by)
  values(v_source.cash_movement_id,p_driver_id,v_source.cash_account_id,v_rule.currency_code,'settlement_offset',v_id,least(v_source.available_amount,v_remaining),'reserved',v_actor,v_actor);
  v_remaining:=greatest(v_remaining-v_source.available_amount,0);
 end loop;
 if v_remaining<>0 then raise exception 'Cash availability changed during generation.' using errcode='40001';end if;
 perform public.recalculate_settlement(v_id);
 update public.settlements set status='generated',generated_at=now(),updated_by=v_actor where id=v_id;
 perform public.secure_audit('insert','settlements',v_id,(select human_code from elara_scoped.settlements where id=v_id),null,(select to_jsonb(s) from elara_scoped.settlements s where id=v_id),
 'Settlement generated from unique service entitlements and shared cash sources.',jsonb_build_object('operation','admin_settlement_generated','calculation_version',3,'plan',v_plan),v_actor,p_driver_id);
 return v_id;
end $function$
;

revoke all on function public.generate_external_settlement_v3(uuid,date,date,text) from public,anon,authenticated,service_role;
grant execute on function public.generate_external_settlement_v3(uuid,date,date,text) to authenticated;
commit;
