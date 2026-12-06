-- LOCAL ONLY: record an already received, previously unrecorded full cash payment.
-- Existing 0050 custody, allocation, locking and idempotency contracts remain intact.
begin;
create function public.record_driver_cash_receipt(
 p_service_id uuid,p_expected_assignment_id uuid,p_received_at timestamptz,p_amount numeric,
 p_request_key text,p_evidence text,p_reason text,p_received_precision text default 'exact')
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog set timezone='UTC' as $$
declare v_actor uuid;v_driver uuid;v_assignment uuid;v_tax_point timestamptz;v_started timestamptz;
 v_completed timestamptz;v_time jsonb;v_result jsonb;v_notes text;
begin
 perform public.require_current_app_user();
 v_actor:=public.rls_current_app_user_id();
 if not elara_private.operation_scope_enabled() then
  raise exception 'Active REAL operation required.' using errcode='42501';end if;
 v_driver:=elara_private.cash_close_driver(p_service_id);
 select c.assignment_id,c.closed_at into v_assignment,v_completed from elara_scoped.service_closures c
 where c.service_id=p_service_id and c.closure_type='completed';
 if v_assignment is null or p_expected_assignment_id is distinct from v_assignment or
  (select count(*) from elara_scoped.service_closures c where c.service_id=p_service_id and c.closure_type='completed')<>1 then
  raise exception 'Historical execution changed; review the service.' using errcode='40001';end if;
 if p_received_at is null or not isfinite(p_received_at) or p_received_at>clock_timestamp() then
  raise exception 'An evidenced, non-future receipt timestamp is required.' using errcode='22023';end if;
 if p_received_precision is null or p_received_precision not in ('exact','minute') then
  raise exception 'Receipt precision must be exact or minute.' using errcode='22023';end if;
 if p_received_precision='minute' then
  -- The timestamp is the lower bound of a declared minute, never observed seconds.
  if p_received_at<>(date_trunc('minute',p_received_at at time zone 'UTC') at time zone 'UTC') then
   raise exception 'Minute precision requires the canonical minute boundary.' using errcode='22023';end if;
  if p_received_at+interval '1 minute'>clock_timestamp() then
   raise exception 'The entire declared receipt minute must be in the past.' using errcode='22023';end if;
  if v_completed is null or p_received_at<v_completed then
   raise exception 'The declared receipt minute must follow evidenced completion.' using errcode='23514';end if;
 end if;
 v_time:=jsonb_build_object('precision',p_received_precision,
  'stored_timestamp_role',case when p_received_precision='minute' then 'minute_lower_bound' else 'observed_instant' end,
  'lower_bound',p_received_at,'upper_bound_exclusive',case when p_received_precision='minute' then p_received_at+interval '1 minute' else null end);
 if length(btrim(coalesce(p_evidence,''))) not between 10 and 1000 or
  length(btrim(coalesce(p_reason,''))) not between 10 and 500 then
  raise exception 'Evidence and late-recording reason are required.' using errcode='22023';end if;
 select f.tax_point_at into v_tax_point from elara_scoped.service_financials f where f.service_id=p_service_id;
 -- An earlier receipt may be an advance. Do not silently rewrite finalized fiscal facts.
 if v_tax_point is null or p_received_at<v_tax_point then
  raise exception 'Receipt before the accredited tax point requires fiscal review.' using errcode='23514';end if;
 select min(p.started_at) into v_started from elara_scoped.service_driver_progress p
 where p.service_id=p_service_id and p.assignment_id=v_assignment;
 if v_started is null or p_received_at<v_started then
  raise exception 'Receipt before evidenced operational start requires specific review.' using errcode='23514';end if;
 v_notes:=jsonb_build_object('operation','driver_cash_receipt_recorded_late','assignment_id',v_assignment,
  'receipt_time',v_time,'evidence',btrim(p_evidence),'reason',btrim(p_reason))::text;
 if length(v_notes)>2000 then raise exception 'Evidence exceeds contract storage limits.' using errcode='22023';end if;
 -- This helper acquires request -> custody account -> service -> financial row locks.
 -- Its receipt fingerprint includes timestamp and the complete evidence payload.
 v_result:=elara_private.cash_service_close(p_service_id,'full',p_amount,p_request_key,
  'retrospective_receipt',v_notes,null,true,p_received_at);
 -- The request lock is still held here. Replays never append a second audit event.
 if not exists(select 1 from public.audit_logs a where a.entity_id=p_service_id and a.actor_app_user_id=v_actor
  and a.metadata->>'operation'='driver_cash_receipt_recorded_late' and a.metadata->>'request_key'=btrim(p_request_key)) then
  perform public.secure_audit('payment','services',p_service_id,null,null,v_result,btrim(p_reason),
   jsonb_build_object('operation','driver_cash_receipt_recorded_late','financial_contract','0073',
    'request_key',btrim(p_request_key),'assignment_id',v_assignment,'received_at',p_received_at,'receipt_time',v_time,
    'recorded_at',clock_timestamp(),'evidence',btrim(p_evidence),'reason',btrim(p_reason),
    'payment_id',v_result->>'payment_id','cash_movement_id',v_result->>'cash_movement_id'),v_actor,v_driver);
 end if;
 return v_result;
end $$;
revoke all on function public.record_driver_cash_receipt(uuid,uuid,timestamptz,numeric,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.record_driver_cash_receipt(uuid,uuid,timestamptz,numeric,text,text,text,text) to authenticated;
commit;
