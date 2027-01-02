with original as materialized(select coalesce(current_setting('request.jwt.claims',true),'{}') claims),
actor as materialized(
 select s.auth_user_id,s.supabase_session_id from public.app_sessions s
 join auth.sessions a on a.id=s.supabase_session_id and a.user_id=s.auth_user_id
 join auth.users au on au.id=a.user_id join public.app_users u on u.id=s.app_user_id and u.auth_user_id=s.auth_user_id
 where s.active_context='superadmin' and s.ended_at is null and s.expires_at>statement_timestamp()
 and (a.not_after is null or a.not_after>statement_timestamp()) and au.deleted_at is null
 and (au.banned_until is null or au.banned_until<=statement_timestamp()) and u.status='active'
 and public.user_has_active_role(u.id,'superadmin') order by s.last_seen_at desc limit 1
), context as materialized(
 select set_config('request.jwt.claims',jsonb_build_object('sub',auth_user_id,'session_id',supabase_session_id,'role','authenticated','aal','aal1')::text,true) claims from actor
), responses as materialized(
 select public.get_cash_custody_overview_0113(case when length(claims)>0 then null else '' end,5,0) all_rows,
 public.get_cash_custody_overview_0113(case when length(claims)>0 then '0113-no-matching-custodian-probe' else '' end,5,0) searched,
 public.get_cash_custody_overview_0113(case when length(claims)>0 then null else '' end,5,5) next_page from context
), books as materialized(
 select a.currency_code,a.account_type,public.calculate_cash_account_balance(a.id)
 -coalesce((select sum(x.amount) from public.driver_cash_source_allocations x
  where x.cash_account_id=a.id and x.allocation_type='settlement_offset' and x.status='applied'
   and elara_private.operation_row_visible('cash_movements',x.cash_movement_id)),0) amount
 from public.cash_accounts a where elara_private.operation_row_visible('cash_accounts',a.id)
), findings as materialized(
 select count(*)=1 actor_present,
 coalesce(bool_and(all_rows->'currencies'=searched->'currencies' and all_rows->'currencies'=next_page->'currencies'),false) search_page_totals_equal,
 coalesce(bool_and(not exists(select 1 from jsonb_array_elements(all_rows->'currencies') j
  where (j->>'custody_amount')::numeric is distinct from
   (select coalesce(sum(b.amount),0) from books b where b.currency_code=j->>'currency_code' and b.account_type<>'central'))),false) economic_custody_matches,
 coalesce(bool_and(not exists(select 1 from jsonb_array_elements(all_rows->'rows') j
  where not(j ? 'reserved_amount' and j ? 'available_amount')
   or (j->>'pending_amount')::numeric is distinct from (j->>'book_amount')::numeric-(j->>'offset_amount')::numeric)),false) individual_distinction
 from responses
), restored as materialized(
 select set_config('request.jwt.claims',original.claims,true) claims,findings.* from findings cross join original
)
select actor_present,search_page_totals_equal,economic_custody_matches,individual_distinction,
 claims=(select claims from original) claims_restored,
 (select count(*)=2 and bool_and(s.period_start='2026-12-01'::date and s.period_end='2026-12-31'::date
   and exists(select 1 from public.settlement_payments p where p.settlement_id=s.id and p.payment_status='completed'
     and (p.paid_at at time zone 'Europe/Madrid')::date='2027-01-01'::date))
  from public.settlements s where s.human_code in('SET-000008','SET-000009')
   and elara_private.operation_row_visible('settlements',s.id)) economic_period_separate_from_payment
from restored;
