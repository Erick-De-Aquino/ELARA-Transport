-- Read-only contract repair. No data, grants, policies or financial formulas change.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Fail closed if the existing invoker permissions/RLS dependencies are unavailable.
do $$
declare t text;
begin
  foreach t in array array['settlements','settlement_payments'] loop
    if not (select relrowsecurity from pg_class where oid=('public.'||t)::regclass)
       or not has_table_privilege('authenticated','public.'||t,'SELECT')
       or not has_table_privilege('authenticated','elara_scoped.'||t,'SELECT') then
      raise exception '0060 requires existing SELECT privileges and RLS on %',t;
    end if;
  end loop;
end $$;

create or replace view public.v_driver_settlement_summary
with (security_invoker = true) as
select settlement.id as settlement_id,
    settlement.human_code,
    settlement.driver_id,
    settlement.period_start,
    settlement.period_end,
    settlement.status,
    settlement.payment_status,
    settlement.currency_code,
    settlement.driver_type_snapshot,
    settlement.frequency_snapshot,
    settlement.gross_eligible_amount,
    settlement.expense_deduction_amount,
    settlement.adjustment_amount,
    settlement.calculation_base_amount,
    settlement.driver_percentage,
    settlement.elara_percentage,
    settlement.driver_amount,
    settlement.paid_amount,
    settlement.pending_amount,
    payment_summary.completed_payment_count,
    payment_summary.last_payment_at
from elara_scoped.settlements settlement
left join lateral (
    select count(*)::integer as completed_payment_count,
           max(payment.paid_at) as last_payment_at
    from elara_scoped.settlement_payments payment
    where payment.settlement_id = settlement.id
      and payment.payment_status = 'completed'
) payment_summary on true
where settlement.driver_id = public.rls_current_driver_id();

-- CREATE OR REPLACE preserves the view's columns, owner and existing ACL.
commit;
