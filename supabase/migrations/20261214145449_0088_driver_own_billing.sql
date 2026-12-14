-- Own earned remuneration only. No generation, financial DML or shared contract changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- Read-only adapter for historical reassignments rejected by generation's
-- conservative accepted-assignment count. The closure FK is authoritative;
-- previous acceptances alone never establish an additional economic entitlement.
create function elara_private.own_billing_reassigned_entitlement(p_service uuid,p_driver uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare c public.service_closures%rowtype;a public.service_assignments%rowtype;
 f public.service_financials%rowtype;g jsonb;p jsonb;e jsonb;kind text;own numeric;
begin
 if p_driver is distinct from public.rls_current_driver_id() or p_driver is null then
  raise exception 'Own authorized conductor required.' using errcode='42501';end if;
 if (select count(*) from elara_scoped.service_closures where service_id=p_service)<>1 then
  raise exception 'A unique authoritative service closure is required.' using errcode='23514';end if;
 select * into c from elara_scoped.service_closures where service_id=p_service;
 select * into a from elara_scoped.service_assignments where id=c.assignment_id and service_id=p_service;
 if not found or c.closure_type<>'completed' or a.assignment_status not in('accepted','ended')
  or a.accepted_at is null or a.accepted_at>c.closed_at
  or (a.assignment_status='ended' and (a.ended_at is null or a.ended_at<c.closed_at))
  or (c.closed_by_driver_id is not null and c.closed_by_driver_id<>a.driver_id)
  or (c.closed_by_driver_id is null and c.closed_by_user_id is null) then
  raise exception 'Incoherent closure execution assignment.' using errcode='23514';end if;
 if exists(select 1 from elara_scoped.service_assignments h where h.service_id=p_service and h.id<>a.id
  and (h.assignment_status not in('ended','cancelled','rejected') or
   (h.accepted_at is not null and (h.ended_at is null or h.accepted_at>h.ended_at or h.ended_at>a.assigned_at))))
  or exists(select 1 from elara_scoped.service_driver_progress h where h.service_id=p_service
   and h.assignment_id<>a.id and (h.started_at is not null or h.stage<>'not_started')) then
  raise exception 'Other assignments have overlapping or independent execution evidence.' using errcode='23514';end if;
 if exists(select 1 from elara_scoped.settlement_items i join elara_scoped.settlements st on st.id=i.settlement_id
  where i.service_id=p_service and i.item_type='service_income'
   and (st.driver_id<>a.driver_id or i.service_assignment_id is distinct from a.id)) then
  raise exception 'Frozen entitlement conflicts with closure assignment.' using errcode='23514';end if;
 -- Another final executing driver owns this service; former assignees have no
 -- separate entitlement absent independent execution (explicitly rejected above).
 if a.driver_id<>p_driver then return null;end if;
 if exists(select 1 from elara_scoped.settlement_items where service_id=p_service and item_type='service_income') then
  return null; -- the caller uses its immutable amount snapshot, never recalculates it.
 end if;
 select * into f from elara_scoped.service_financials where service_id=p_service;
 if not found or f.pricing_status<>'finalized' or f.total_amount<=0 or not exists(
  select 1 from public.audit_logs l where l.entity_id=p_service and l.metadata->>'financial_contract'='0050'
   and l.metadata->>'initial_close'='true') then return null;end if;
 select driver_type into kind from elara_scoped.drivers where id=p_driver;
 p:=elara_private.dated_service_percentage(p_service,p_driver,(c.closed_at at time zone 'Europe/Madrid')::date,f.currency_code);
 if p is null or p ? 'blocker' then raise exception 'Economic percentage unavailable.' using errcode='23514';end if;
 if kind='internal_driver' then g:=elara_private.internal_agreement_for_service(p_service,p_driver);
 elsif kind='external_collaborator' then g:=elara_private.external_agreement_for_service(p_service,p_driver);
 else raise exception 'Unsupported driver economics.' using errcode='23514';end if;
 if g is null then
  -- Exact historical v2 per-service monetary rule; no net-base reinterpretation.
  own:=round(f.total_amount*(p->>'driver_percentage')::numeric/100,2);
 else
  if f.tax_rate<>(g->>'output_vat_percentage')::numeric or
   (p->>'driver_percentage')::numeric<>(case when kind='internal_driver' then g->>'driver_percentage' else g->>'collaborator_percentage' end)::numeric or
   (g->>'override_id' is not null and p->>'override_id' is distinct from g->>'override_id') or
   (g->>'override_id' is null and (p->>'source'<>'settlement_rule' or p->>'rule_id' is distinct from g->>'rule_id')) then
   raise exception 'Agreement, VAT or percentage source mismatch.' using errcode='23514';end if;
  if kind='internal_driver' then
   e:=elara_private.internal_net_economics(f.total_amount,f.taxable_base_amount,f.tax_amount,f.tax_rate,(g->>'driver_percentage')::numeric);
   own:=(e->>'driver_payable')::numeric;
  else
   e:=elara_private.external_net_economics(f.total_amount,f.taxable_base_amount,f.tax_amount,f.tax_rate,
    (g->>'collaborator_percentage')::numeric,(g->>'minimum_margin_percentage')::numeric,(g->>'input_vat_percentage')::numeric);
   own:=(e->>'collaborator_payable')::numeric;
  end if;
 end if;
 return jsonb_build_object('service_id',p_service,'driver_amount',own,'currency_code',f.currency_code);
end $$;
revoke all on function elara_private.own_billing_reassigned_entitlement(uuid,uuid) from public,anon,authenticated,service_role;

create function public.get_driver_own_billing(p_period text default 'month') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
 d uuid; kind text; today date:=(current_timestamp at time zone 'Europe/Madrid')::date;
 first_day date; last_day date; plan jsonb; item jsonb; blocker jsonb;
 amount numeric:=0; n integer:=0; curr text; row record;
 repaired uuid[]:='{}';service_key uuid;recovered jsonb;
begin
 d:=public.rls_current_driver_id();
 if auth.uid() is null or d is null then
  raise exception 'Active authenticated conductor context required.' using errcode='42501';end if;
 if not elara_private.operation_scope_enabled() then
  raise exception 'Operational isolation must be active.' using errcode='42501';end if;
 select driver_type into kind from elara_scoped.drivers where id=d and administrative_status='active';
 if kind is null then raise exception 'Authorized operational driver required.' using errcode='42501';end if;
 case p_period
 when 'day' then first_day:=today;last_day:=today;
 when 'week' then first_day:=date_trunc('week',today)::date;last_day:=first_day+6;
 when 'month' then first_day:=date_trunc('month',today)::date;last_day:=(first_day+interval '1 month - 1 day')::date;
 else raise exception 'Unsupported billing period.' using errcode='22023';end case;

 -- Reuse authoritative per-service amounts, including dated agreements and rounding.
 -- Generation-only blockers never authorize generation through this read endpoint.
 if kind='internal_driver' then plan:=elara_private.settlement_plan_v4(d,first_day,last_day);
 elsif kind='external_collaborator' then plan:=elara_private.settlement_plan_v3(d,first_day,last_day);
 else raise exception 'Unsupported driver economics.' using errcode='23514';end if;
 curr:=plan->>'currency_code';
 if curr is null then raise exception 'Billing currency unavailable.' using errcode='23514';end if;
 for blocker in select value from jsonb_array_elements(plan->'blockers') loop
  if jsonb_typeof(blocker)='object' and blocker->>'reason'='ambiguous_or_invalid_economic_assignment' then
   service_key:=(blocker->>'service_id')::uuid;
   if service_key is null or service_key=any(repaired) or exists(
    select 1 from jsonb_array_elements(plan->'eligible_services') x where x->>'service_id'=service_key::text) then
    raise exception 'Duplicate or invalid entitlement selection.' using errcode='23514';end if;
   repaired:=array_append(repaired,service_key);
   recovered:=elara_private.own_billing_reassigned_entitlement(service_key,d);
   if recovered is not null then
    if recovered->>'currency_code'<>curr then raise exception 'Mixed billing currencies.' using errcode='23514';end if;
    plan:=jsonb_set(plan,'{eligible_services}',(plan->'eligible_services')||jsonb_build_array(recovered));
   end if;
  elsif jsonb_typeof(blocker)<>'string' or (blocker#>>'{}') not in
   ('invalid_natural_period','overlapping_active_settlement','new_internal_agreement_required',
    'new_external_agreement_required','cash_sources_require_reconciliation_with_account_movements') then
   raise exception 'Own remuneration cannot be determined safely.' using errcode='23514';end if;
 end loop;

 -- Unique entitlement index prevents more than one historical service item.
 -- Do not reinterpret v1/v2 snapshots, cash offsets, payments or later rule changes.
 for row in
  select i.driver_amount_snapshot own_amount,f.currency_code
  from elara_scoped.settlement_items i
  join elara_scoped.settlements st on st.id=i.settlement_id and st.driver_id=d
  join elara_scoped.services s on s.id=i.service_id and s.operational_status='completed' and s.deleted_at is null
  join elara_scoped.service_closures c on c.service_id=s.id and c.closure_type='completed'
  join elara_scoped.service_assignments a on a.id=c.assignment_id and a.service_id=s.id and a.driver_id=d
  join elara_scoped.service_financials f on f.service_id=s.id and f.pricing_status='finalized'
  where i.item_type='service_income' and (c.closed_at at time zone 'Europe/Madrid')::date between first_day and last_day
   and exists(select 1 from public.audit_logs l where l.entity_id=s.id
    and l.metadata->>'financial_contract'='0050' and l.metadata->>'initial_close'='true')
 loop
  if row.currency_code<>curr then raise exception 'Mixed billing currencies.' using errcode='23514';end if;
  amount:=amount+row.own_amount;n:=n+1;
 end loop;
 for item in select value from jsonb_array_elements(plan->'eligible_services') loop
  if exists(select 1 from elara_scoped.services s
   join elara_scoped.service_closures c on c.service_id=s.id and c.closure_type='completed'
   join elara_scoped.service_assignments a on a.id=c.assignment_id and a.service_id=s.id and a.driver_id=d
   join elara_scoped.service_financials f on f.service_id=s.id and f.pricing_status='finalized'
   where s.id=(item->>'service_id')::uuid and s.operational_status='completed' and s.deleted_at is null
    and not exists(select 1 from elara_scoped.settlement_items i where i.service_id=s.id and i.item_type='service_income')
    and exists(select 1 from public.audit_logs l where l.entity_id=s.id
     and l.metadata->>'financial_contract'='0050' and l.metadata->>'initial_close'='true')) then
   amount:=amount+(item->>'driver_amount')::numeric;n:=n+1;
  end if;
 end loop;
 return jsonb_build_object('period',p_period,'period_start',first_day,'period_end',last_day,
  'timezone','Europe/Madrid','currency_code',curr,'amount',round(amount,2),'service_count',n);
end $$;
comment on function public.get_driver_own_billing(text) is
 '0088: own completed, financially closed service remuneration by Madrid closure day; frozen entitlements plus unconsumed authoritative plans. Never cash custody or client turnover.';
revoke all on function public.get_driver_own_billing(text) from public,anon,authenticated,service_role;
grant execute on function public.get_driver_own_billing(text) to authenticated;
commit;
