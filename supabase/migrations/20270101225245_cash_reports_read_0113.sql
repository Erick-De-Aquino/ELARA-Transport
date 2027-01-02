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
  where x.allocation_type='settlement_offset' and x.status='applied'
   and elara_private.operation_row_visible('cash_movements',x.cash_movement_id) group by 1
 ), reservations as materialized(
  select a.id cash_account_id,
   coalesce((select sum(x.amount) from public.driver_cash_source_allocations x
    where x.cash_account_id=a.id and x.status='reserved'
     and elara_private.operation_row_visible('cash_movements',x.cash_movement_id)),0)
   +coalesce((select sum(r.declared_amount) from public.cash_remittances r
    where r.source_cash_account_id=a.id and r.source_model_version=1
     and r.status in('prepared','submitted','received')
     and elara_private.operation_row_visible('cash_remittances',r.id)),0) amount
  from accounts a
 ), balances as materialized(
  -- Reservations constrain new use, but do not transfer money. Applied offsets
  -- settle remuneration without a physical transfer or a book cash movement.
  select a.*,a.book_amount-coalesce(x.amount,0) pending_amount,
   coalesce(x.amount,0) offset_amount,coalesce(r.amount,0) reserved_amount,
   case when a.account_type='driver' then coalesce(v.amount,0) else a.book_amount end available_amount
  from accounts a left join available v on v.cash_account_id=a.id left join offsets x on x.cash_account_id=a.id
   left join reservations r on r.cash_account_id=a.id
 ), currencies as(
  select currency_code,coalesce(sum(book_amount) filter(where account_type='central'),0)::text central_amount,
   coalesce(sum(pending_amount) filter(where account_type<>'central'),0)::text custody_amount,
   coalesce(sum(reserved_amount) filter(where account_type<>'central'),0)::text reserved_amount,
   coalesce(sum(available_amount) filter(where account_type<>'central'),0)::text available_amount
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
   'pending_amount',pending_amount::text,'book_amount',book_amount::text,'offset_amount',offset_amount::text,
   'reserved_amount',reserved_amount::text,'available_amount',available_amount::text)
   order by lower(holder_name),reference,id) from page),'[]')) into result;
 return result;
end $$;
revoke all on function public.get_cash_custody_overview_0113(text,integer,integer) from public,anon,authenticated,service_role,elara_monthly_runner;
grant execute on function public.get_cash_custody_overview_0113(text,integer,integer) to authenticated;
comment on function public.get_cash_custody_overview_0113(text,integer,integer) is 'Scoped administrative read-only economic cash totals, separate reservations and source availability, five-row custody pages. Pending remittances do not transfer money. No physical reconciliation implied.';
commit;
