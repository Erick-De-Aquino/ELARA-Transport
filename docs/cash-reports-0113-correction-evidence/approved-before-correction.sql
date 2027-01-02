begin;
-- Additive administrative projection. No ledger, allocation or write contract changes.
create function public.get_cash_custody_overview_0113(
 p_search text default null,p_limit integer default 5,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
 perform public.require_admin_user();
 if p_limit is null or p_limit not between 1 and 5 or p_offset is null or p_offset<0
 or length(coalesce(p_search,''))>200 then raise exception 'Invalid custody pagination.' using errcode='22023';end if;
 with accounts as materialized(
  select a.*,public.calculate_cash_account_balance(a.id) book_amount,
   coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),a.name) holder_name,
   coalesce(d.human_code,u.human_code,a.id::text) reference
  from public.cash_accounts a
  left join public.drivers d on d.id=a.driver_id and elara_private.operation_row_visible('drivers',d.id)
  left join public.app_users u on u.id=a.responsible_user_id
  left join public.persons p on p.id=case when a.account_type='driver' then d.person_id else u.person_id end
   and elara_private.operation_row_visible('persons',p.id)
  where elara_private.operation_row_visible('cash_accounts',a.id)
 ), available as materialized(
  select v.cash_account_id,sum(v.available_amount) amount from elara_private.driver_cash_available v
  join accounts a on a.id=v.cash_account_id
  where elara_private.operation_row_visible('cash_movements',v.cash_movement_id) group by 1
 ), offsets as materialized(
  select x.cash_account_id,sum(x.amount) amount from public.driver_cash_source_allocations x
  join accounts a on a.id=x.cash_account_id
  where x.settlement_payment_id is not null and x.status='applied'
   and elara_private.operation_row_visible('cash_movements',x.cash_movement_id) group by 1
 ), balances as materialized(
  select a.*,case when a.account_type='driver' then coalesce(v.amount,0) else a.book_amount end pending_amount,
   coalesce(x.amount,0) offset_amount
  from accounts a left join available v on v.cash_account_id=a.id left join offsets x on x.cash_account_id=a.id
 ), currencies as(
  select currency_code,coalesce(sum(book_amount) filter(where account_type='central'),0)::text central_amount,
   coalesce(sum(pending_amount) filter(where account_type<>'central'),0)::text custody_amount
  from balances group by currency_code
 ), filtered as materialized(
  select * from balances where account_type<>'central' and
   (nullif(btrim(p_search),'') is null or position(lower(btrim(p_search)) in lower(concat_ws(' ',holder_name,reference)))>0)
 ), page as(
  select * from filtered order by lower(holder_name),reference,id limit p_limit offset p_offset
 ) select jsonb_build_object('contract','0113','limit',p_limit,'offset',p_offset,
  'total_count',(select count(*) from filtered),'custodian_count',(select count(*) from balances where account_type<>'central'),
  'currencies',coalesce((select jsonb_agg(to_jsonb(c) order by currency_code) from currencies c),'[]'),
  'rows',coalesce((select jsonb_agg(jsonb_build_object('account_id',id,'name',holder_name,'reference',reference,
   'account_type',account_type,'status',status,'currency_code',currency_code,
   'pending_amount',pending_amount::text,'book_amount',book_amount::text,'offset_amount',offset_amount::text)
   order by lower(holder_name),reference,id) from page),'[]')) into result;
 return result;
end $$;
revoke all on function public.get_cash_custody_overview_0113(text,integer,integer) from public,anon,authenticated,service_role,elara_monthly_runner;
grant execute on function public.get_cash_custody_overview_0113(text,integer,integer) to authenticated;
comment on function public.get_cash_custody_overview_0113(text,integer,integer) is 'Scoped administrative read-only cash totals and five-row custody pages. Uses published book balance and driver source availability; no physical reconciliation implied.';
commit;
