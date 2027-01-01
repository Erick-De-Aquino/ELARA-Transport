begin;

-- Additive read model only. No economic rows, policies or existing RPCs change.
create function elara_private.settlement_workspace_class_0112(j jsonb) returns text
language sql immutable set search_path=pg_catalog as $$
 select case
 when j->>'status' in('cancelled','rejected') then 'archive'
 when j->>'status' in('approved','paid') and coalesce((j->>'pending_amount')::numeric,0)=0
  and (coalesce((j->>'paid_amount')::numeric,0)>0 and (j->>'paid_amount')::numeric>=coalesce((j->>'payable_amount')::numeric,0)
   or coalesce((j->>'cash_offset_amount')::numeric,0)>0 and coalesce((j->>'payable_amount')::numeric,0)=0
    and (j->>'cash_offset_amount')::numeric>=coalesce((j->>'driver_amount')::numeric,0)) then 'settled'
 when j->>'status' in('approved','paid') and coalesce((j->>'payable_amount')::numeric,0)<=0 then 'archive'
 else 'pending' end
$$;
revoke all on function elara_private.settlement_workspace_class_0112(jsonb) from public,anon,authenticated,service_role;

create function public.list_settlement_workspace_0112(
 p_view text default 'pending',p_year integer default null,p_month integer default null,
 p_document_type text default null,p_driver_id uuid default null,p_status text default null,
 p_driver_type text default null,p_payment_status text default null,p_search text default null,
 p_limit integer default 50,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare selected_period date;result jsonb;
begin
 perform public.require_admin_user();
 if p_view is null or p_view not in('pending','history') or p_limit is null or p_limit not between 1 and 200
 or p_offset is null or p_offset<0 or length(coalesce(p_search,''))>200
 or (p_document_type is not null and p_document_type not in('ordinary','complementary'))
 or (p_status is not null and p_status not in('draft','in_review','approved','paid','generated','submitted','rejected','cancelled'))
 or (p_driver_type is not null and p_driver_type not in('internal_driver','external_collaborator'))
 or (p_payment_status is not null and p_payment_status not in('unpaid','partial','paid','cancelled','not_payable')) then
  raise exception 'Invalid workspace filters or pagination.' using errcode='22023';end if;
 if p_year is null and p_month is null then selected_period:=null;
 elsif p_year is null or p_month is null or p_year not between 2000 and 9999 or p_month not between 1 and 12 then
  raise exception 'Invalid period.' using errcode='22023';
 else selected_period:=make_date(p_year,p_month,1);end if;
 with periods as materialized(
  select distinct date_trunc('month',s.period_start)::date period from public.settlements s
  where elara_private.operation_row_visible('settlements',s.id)
   and (selected_period is null or s.period_start>=selected_period and s.period_start<(selected_period+interval '1 month')::date)
 ), authorized as materialized(
  -- Reuse the published projection, capabilities, economic snapshots and RLS boundary.
  select j||jsonb_build_object('workspace_class',elara_private.settlement_workspace_class_0112(j)) j
  from periods p cross join lateral elara_private.monthly_read_rows_0096(p.period) j
 ), view_rows as materialized(
  select j from authorized where case when p_view='pending' then j->>'workspace_class'='pending' else j->>'workspace_class' in('settled','archive') end
 ), filtered as materialized(
  select j from view_rows where (p_document_type is null or j->>'document_type'=p_document_type)
   and (p_driver_id is null or j->>'driver_id'=p_driver_id::text) and (p_status is null or j->>'status'=p_status)
   and (p_driver_type is null or j->>'driver_type_snapshot'=p_driver_type)
   and (p_payment_status is null or j->>'payment_status'=p_payment_status)
   and (nullif(btrim(p_search),'') is null or position(lower(btrim(p_search)) in lower(concat_ws(' ',j->>'human_code',j->>'ordinary_reference',j->>'driver_name',j->>'driver_human_code')))>0)
 ), page as(
  select j from filtered order by
   case when p_view='pending' then (j->>'period_start')::date end asc,
   case when p_view='history' then (j->>'period_start')::date end desc,
   (j->>'created_at')::timestamptz asc,j->>'document_type',j->>'id' limit p_limit offset p_offset
 ), currencies as(
  select j->>'currency_code' currency_code,
   coalesce(sum((j->>'pending_amount')::numeric) filter(where j->>'status'='approved' and (j->>'pending_amount')::numeric>0),0)::text approved_pending,
   coalesce(sum((j->>'approved_amount')::numeric),0)::text approved_amount,
   coalesce(sum((j->>'paid_amount')::numeric),0)::text paid_amount,
   coalesce(sum((j->>'cash_offset_amount')::numeric),0)::text cash_offset_amount,
   coalesce(sum((j->>'pending_amount')::numeric),0)::text pending_amount
  from filtered group by 1
 ) select jsonb_build_object('contract','0112','view',p_view,'period_start',selected_period,
  'permissions',jsonb_build_object('admin',public.rls_is_admin(),'superadmin',public.rls_is_superadmin()),
  'total_count',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(j order by
   case when p_view='pending' then (j->>'period_start')::date end asc,
   case when p_view='history' then (j->>'period_start')::date end desc,
   (j->>'created_at')::timestamptz asc,j->>'document_type',j->>'id') from page),'[]'),
  'summary',jsonb_build_object('settlement_count',(select count(*) from filtered),
   'draft',(select count(*) from filtered where j->>'status'='draft'),
   'in_review',(select count(*) from filtered where j->>'status'='in_review'),
   'approved',(select count(*) from filtered where j->>'status'='approved'),
   'legacy_pending',(select count(*) from filtered where j->>'status' in('generated','submitted')),
   'paid_in_full',(select count(*) from filtered where j->>'workspace_class'='settled'),
   'archived_other',(select count(*) from filtered where j->>'workspace_class'='archive'),
   'service_count',(select coalesce(sum((j->>'service_count')::integer),0) from filtered),
   'currencies',coalesce((select jsonb_agg(to_jsonb(c) order by currency_code) from currencies c),'[]')),
  'filter_options',coalesce((select jsonb_agg(to_jsonb(d) order by driver_name,driver_id) from
   (select distinct j->>'driver_id' driver_id,j->>'driver_name' driver_name from view_rows)d),'[]'),
  'status_options',coalesce((select jsonb_agg(status order by status) from (select distinct j->>'status' status from view_rows)s),'[]'),
  'period_options',coalesce((select jsonb_agg(period order by period desc) from(
   select distinct date_trunc('month',s.period_start)::date period from public.settlements s where elara_private.operation_row_visible('settlements',s.id)
   union select date_trunc('month',statement_timestamp() at time zone 'Europe/Madrid')::date)d),'[]')) into result;
 return result;
end $$;
revoke all on function public.list_settlement_workspace_0112(text,integer,integer,text,uuid,text,text,text,text,integer,integer) from public,anon,authenticated,service_role,elara_monthly_runner;
grant execute on function public.list_settlement_workspace_0112(text,integer,integer,text,uuid,text,text,text,text,integer,integer) to authenticated;
comment on function public.list_settlement_workspace_0112(text,integer,integer,text,uuid,text,text,text,text,integer,integer) is 'Administrative read-only pending/history workspace. Preserves 0096, 0107, 0108 and 0109 contracts; no economic mutation.';
commit;
