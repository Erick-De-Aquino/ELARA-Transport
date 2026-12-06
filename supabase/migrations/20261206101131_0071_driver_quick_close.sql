-- LOCAL proposal: coordinate existing contracts; no historical rows/functions rewritten.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
create table elara_private.driver_quick_close_receipts (
 actor_id uuid not null references public.app_users(id), request_key uuid not null,
 service_id uuid not null references public.services(id), driver_id uuid not null references public.drivers(id),
 payload jsonb not null, result jsonb not null, recorded_at timestamptz not null default clock_timestamp(),
 primary key(actor_id,request_key), unique(service_id)
);
alter table elara_private.driver_quick_close_receipts enable row level security;
revoke all on elara_private.driver_quick_close_receipts from public,anon,authenticated,service_role;
create trigger driver_quick_close_receipts_immutable before update or delete on elara_private.driver_quick_close_receipts
 for each row execute function elara_private.prevent_service_tax_record_changes();

create function public.get_driver_quick_close_receipt(p_service_id uuid,p_request_key uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare a uuid;d uuid;r jsonb;begin
 a:=public.require_current_app_user();d:=elara_private.authorize_service_price_lifecycle(p_service_id);
 if d is null or d is distinct from public.rls_current_driver_id() then raise exception 'Conductor context required.' using errcode='42501';end if;
 select result into r from elara_private.driver_quick_close_receipts where actor_id=a and request_key=p_request_key and service_id=p_service_id and driver_id=d;
 return jsonb_build_object('status',case when r is null then 'not_found' else 'confirmed' end,'result',r);
end $$;

create function public.driver_quick_close_service(p_request_key uuid,p_service_id uuid,p_expected_assignment uuid,
 p_expected_version text,p_expected_planned numeric,p_changed boolean,p_total numeric,p_reason text,
 p_mode text,p_received numeric,p_payment_reason text,p_action_at timestamptz,p_ordinary_no_advance boolean) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;d uuid;args jsonb;receipt elara_private.driver_quick_close_receipts%rowtype;
 s public.services%rowtype;f public.service_financials%rowtype;ctx jsonb;progress record;
 price jsonb;cash jsonb;result jsonb;account_id uuid;evidence text;event_id uuid;closure_id uuid;
begin
 a:=public.require_current_app_user();d:=elara_private.authorize_service_price_lifecycle(p_service_id);
 if d is null or d is distinct from public.rls_current_driver_id() then raise exception 'Conductor context required.' using errcode='42501';end if;
 perform elara_private.service_pricing_transaction_guard();
 if p_request_key is null then raise exception 'Request key required.' using errcode='22023';end if;
 args:=jsonb_build_array(p_service_id,p_expected_assignment,p_expected_version,p_expected_planned,p_changed,p_total,p_reason,p_mode,p_received,p_payment_reason,p_action_at,p_ordinary_no_advance);
 perform pg_advisory_xact_lock(hashtextextended('0071/'||a::text||'/'||p_request_key::text,0));
 select * into receipt from elara_private.driver_quick_close_receipts where actor_id=a and request_key=p_request_key;
 if found then
  if receipt.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;
  return receipt.result;
 end if;
 if p_mode is null or p_mode not in('full','partial','unpaid','no_charge','defer') or p_changed is null
  or p_action_at is null or not isfinite(p_action_at) or p_action_at>clock_timestamp()+interval '30 seconds'
  or p_action_at<clock_timestamp()-interval '2 minutes' then raise exception 'Refresh live completion confirmation.' using errcode='40001';end if;
 if p_mode<>'defer' and p_ordinary_no_advance is distinct from true then raise exception 'Fiscal exception requires review.' using errcode='23514';end if;
 -- Global fiscal/vehicle gates precede rows. Cash account precedes service, as in 0050.
 perform pg_advisory_xact_lock(660066,1);
 perform elara_private.vehicle_operation_gate();
 perform pg_advisory_xact_lock(hashtextextended('0050/request/'||'0071:'||p_request_key::text,0));
 if p_mode in('full','partial','unpaid') then
  select id into account_id from public.cash_accounts where driver_id=d and account_type='driver' and status='active' for no key update;
  if account_id is null and p_mode in('full','partial') then raise exception 'Active driver cash account required.' using errcode='23503';end if;
 end if;
 select * into s from elara_scoped.services where id=p_service_id for update;
 if not found or s.operational_status<>'in_progress' then raise exception 'Live in-progress service required; historical completion is protected.' using errcode='23514';end if;
 ctx:=public.get_service_edit_context(p_service_id);
 if (ctx->>'assignment_id')::uuid is distinct from p_expected_assignment or ctx->>'version' is distinct from p_expected_version
  or ctx->>'assignment_status'<>'accepted' then raise exception 'Assignment or conditions changed; refresh.' using errcode='40001';end if;
 select * into strict f from public.service_financials where service_id=p_service_id for update;
 if f.agreed_total_amount is distinct from p_expected_planned then raise exception 'Planned price changed; refresh.' using errcode='40001';end if;
 if p_mode<>'defer' and f.pricing_status<>'draft' then raise exception 'Existing final price requires separate cash close.' using errcode='23514';end if;
 -- 0063 enforces finishing stage, accepted current assignment, closure/event and vehicle release.
 select * into strict progress from public.advance_driver_service_progress(p_service_id,'finished');
 if p_mode<>'defer' then
  select id into strict event_id from public.service_events where service_id=p_service_id and assignment_id=p_expected_assignment and event_type='service_completed';
  select id into strict closure_id from public.service_closures where service_id=p_service_id and assignment_id=p_expected_assignment and closure_type='completed';
  -- Evidence is the driver's explicit live attestation plus server-generated linked records.
  -- It is never inferred from the schedule or used to attest a historical/advance supply.
  evidence:='Driver attests ordinary transport completed now without advances; request='||p_request_key||'; assignment='||p_expected_assignment||'; closure='||closure_id||'; event='||event_id;
  price:=public.driver_finalize_service_price(p_request_key,p_service_id,p_changed,p_total,p_reason,p_expected_planned,progress.completed_at,evidence,true);
  cash:=public.close_driver_service_financial(p_service_id,p_mode,p_received,'0071:'||p_request_key::text,p_payment_reason,null);
 end if;
 result:=jsonb_build_object('service_id',p_service_id,'assignment_id',p_expected_assignment,'request_key',p_request_key,
  'operational_status','completed','completed_at',progress.completed_at,'price',price,'cash',cash,'financial_pending',p_mode='defer');
 insert into elara_private.driver_quick_close_receipts(actor_id,request_key,service_id,driver_id,payload,result) values(a,p_request_key,p_service_id,d,args,result);
 perform public.secure_audit('update','services',p_service_id,s.human_code,to_jsonb(s),result,p_reason,
  jsonb_build_object('operation','driver_quick_close','request_key',p_request_key,'driver_attests_live_completion',p_mode<>'defer',
   'ordinary_no_advance',p_ordinary_no_advance,'evidence',evidence,'result',result),a,d);
 return result;
end $$;
revoke all on function public.get_driver_quick_close_receipt(uuid,uuid),public.driver_quick_close_service(uuid,uuid,uuid,text,numeric,boolean,numeric,text,text,numeric,text,timestamptz,boolean) from public,anon,authenticated,service_role;
grant execute on function public.get_driver_quick_close_receipt(uuid,uuid),public.driver_quick_close_service(uuid,uuid,uuid,text,numeric,boolean,numeric,text,text,numeric,text,timestamptz,boolean) to authenticated;
commit;
