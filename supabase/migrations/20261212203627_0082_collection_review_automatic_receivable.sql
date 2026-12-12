-- New declarations only. Existing 0050/0071/0077-0081 bodies and history are untouched.
begin;
set local lock_timeout='8s';
create table elara_private.collection_review_automation (
 case_id uuid primary key references elara_private.collection_review_cases(id),
 activated_at timestamptz not null default clock_timestamp()
);
create table elara_private.collection_review_automation_events (
 id bigint generated always as identity primary key,
 case_id uuid not null references elara_private.collection_review_automation(case_id),
 actor_id uuid not null references public.app_users(id),
 fingerprint text not null, result jsonb not null,
 recorded_at timestamptz not null default clock_timestamp(), unique(case_id,fingerprint)
);
create table elara_private.driver_collection_close_receipts (
 actor_id uuid not null references public.app_users(id), request_key uuid not null,
 service_id uuid not null unique references public.services(id), payload jsonb not null,result jsonb not null,
 recorded_at timestamptz not null default clock_timestamp(),primary key(actor_id,request_key)
);
alter table elara_private.collection_review_automation enable row level security;
alter table elara_private.collection_review_automation_events enable row level security;
alter table elara_private.driver_collection_close_receipts enable row level security;
revoke all on elara_private.collection_review_automation,elara_private.collection_review_automation_events,elara_private.driver_collection_close_receipts from public,anon,authenticated,service_role;
create trigger collection_review_automation_immutable before update or delete on elara_private.collection_review_automation for each row execute function elara_private.prevent_service_tax_record_changes();
create trigger collection_review_automation_events_immutable before update or delete on elara_private.collection_review_automation_events for each row execute function elara_private.prevent_service_tax_record_changes();
create trigger driver_collection_close_receipts_immutable before update or delete on elara_private.driver_collection_close_receipts for each row execute function elara_private.prevent_service_tax_record_changes();

create function elara_private.evaluate_collection_review(p_case uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare c elara_private.collection_review_cases%rowtype; f public.service_financials%rowtype;
 a uuid; d uuid; why text; rec public.receivables%rowtype; result jsonb; payments jsonb; ids uuid[];
 fp text; cash jsonb; resolution uuid; prior jsonb;
begin
 a:=public.require_current_app_user();
 select * into strict c from elara_private.collection_review_cases where id=p_case;
 if not exists(select 1 from elara_private.collection_review_automation where case_id=c.id) then return null;end if;
 d:=public.rls_current_driver_id();
 if not elara_private.operation_row_visible('services',c.service_id)
  or c.origin is distinct from (select origin from elara_private.operation_origin where table_name='services' and row_id=c.service_id)
  or (not public.rls_is_admin() and (d is null or d<>c.driver_id)) then raise exception 'Collection coordination denied.' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Collection coordination requires READ COMMITTED.' using errcode='0A000';end if;
 -- Same row order as 0050/0078; no custody lock needed: the only 0050 call is unpaid/zero.
 perform 1 from public.services where id=c.service_id for update;
 select * into strict f from public.service_financials where service_id=c.service_id for update;
 perform 1 from public.receivables where service_id=c.service_id order by id for update;
 perform 1 from elara_private.collection_review_cases where id=c.id for update;
 select x.result into prior from elara_private.collection_review_resolutions x where x.case_id=c.id;
 if found then return jsonb_build_object('status',case when prior->>'receivable_id' is not null then 'debt_confirmed' else 'resolved' end,'resolution',prior,'receivable_id',prior->'receivable_id');end if;
 select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'),coalesce(array_agg(p.id order by p.id) filter(where p.payment_status='completed'),'{}') into payments,ids from public.service_payments p where service_id=c.service_id;
 select * into rec from public.receivables where service_id=c.service_id and status in('open','overdue','partial') order by id limit 1;
 fp:=md5(jsonb_build_array(to_jsonb(f),payments,to_jsonb(rec),c.declaration,c.declared_received)::text);
 if f.pricing_status<>'finalized' then why:='final_price_required';
 elsif f.tax_point_at is null or f.tax_policy_id is null then why:='fiscal_validation_required';
 elsif f.pending_amount<>f.total_amount-f.paid_amount or f.pending_amount<0 then why:='ambiguous_balance';
 elsif f.paid_amount<>coalesce((select sum(x.allocated_amount) from public.service_payment_allocations x join public.service_payments p on p.id=x.payment_id where x.service_financial_id=f.id and p.service_id=c.service_id and p.payment_status='completed'),0) then why:='payment_reconciliation_required';
 elsif exists(select 1 from public.service_payments p where p.service_id=c.service_id and (p.payment_status<>'completed' or
  (select count(*) from public.service_payment_allocations x where x.payment_id=p.id and x.allocated_amount=p.amount)<>1 or
  (p.payment_method='cash' and (select count(*) from public.cash_movements m where m.service_payment_id=p.id and m.movement_type='inflow' and m.amount=p.amount)<>1))) then why:='payment_reconciliation_required';
 elsif c.declared_received<>f.paid_amount then why:=case when c.declared_received>f.paid_amount then 'declared_cash_not_accounted' else 'declaration_payment_conflict' end;
 elsif f.paid_amount>0 and not (c.source='0071' and c.payload->>7='partial' and cardinality(ids)=1 and
  exists(select 1 from elara_private.driver_quick_close_receipts q where q.service_id=c.service_id and q.result->'cash'->>'payment_id'=ids[1]::text)) then why:='previous_payment_requires_review';
 elsif f.pending_amount<=0 then why:='no_outstanding_debt_requires_review';
 elsif (select count(*) from public.receivables where service_id=c.service_id)>(case when rec.id is null then 0 else 1 end) then why:='historical_receivable_requires_review';
 elsif rec.id is not null and rec.pending_amount<>f.pending_amount then why:='receivable_balance_conflict';
 end if;
 if why is null then
  if rec.id is null then
   if exists(select 1 from public.audit_logs where entity_id=c.service_id and metadata->>'financial_contract'='0050' and metadata->>'initial_close'='true') then why:='existing_close_requires_review';
   else
    -- Invoke the unchanged 0050 writer with zero cash, using the real operator's existing authorization.
    -- A later driver price confirmation already holds service/financial rows.
    -- Do not wait for a custody lock in reverse order against an in-flight cash writer.
    if not public.rls_is_admin() then
     begin
      perform 1 from public.cash_accounts where driver_id=d and account_type='driver' and status='active' for no key update nowait;
     exception when lock_not_available then why:='financial_operation_in_progress';end;
    end if;
    if why is null then
     cash:=elara_private.cash_service_close(c.service_id,'unpaid',0,'0082:'||c.id::text,'collection_review_confirmed',null,null,not public.rls_is_admin());
     select * into strict rec from public.receivables where id=(cash->>'receivable_id')::uuid;
    end if;
   end if;
  end if;
  if why is null then
   resolution:=extensions.gen_random_uuid();
   result:=jsonb_build_object('contract','0078','resolution_id',resolution,'case_id',c.id,'service_id',c.service_id,'status','resolved','version',2,'decision','confirm_debt','receivable_id',rec.id,'payment_ids',ids,'paid',f.paid_amount,'pending',f.pending_amount,'actor_id',a,'automatic_contract','0082');
   insert into elara_private.collection_review_resolutions(id,case_id,actor_id,request_key,decision,reason,receivable_id,payment_ids,payload,result)
   values(resolution,c.id,a,extensions.gen_random_uuid(),'confirm_debt','Automatic confirmation of explicit collection declaration',rec.id,ids,jsonb_build_object('contract','0082','case_id',c.id,'fingerprint',fp),result);
   result:=jsonb_build_object('status','debt_confirmed','receivable_id',rec.id,'pending',f.pending_amount,'resolution',result);
  end if;
 end if;
 if why is not null then result:=jsonb_build_object('status','pending_review','blocked_reason',why,'pending',f.pending_amount);end if;
 insert into elara_private.collection_review_automation_events(case_id,actor_id,fingerprint,result) values(c.id,a,fp,result) on conflict(case_id,fingerprint) do nothing;
 perform public.secure_audit('update','services',c.service_id,null,null,result,'Automatic collection review evaluation',jsonb_build_object('operation','collection_review_automation','contract','0082','case_id',c.id),a,d);
 return result;
end $$;

create function elara_private.start_collection_review_automation() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 insert into elara_private.collection_review_automation(case_id) values(new.id);
 perform elara_private.evaluate_collection_review(new.id);return new;
end $$;
create trigger collection_review_automation_new after insert on elara_private.collection_review_cases for each row execute function elara_private.start_collection_review_automation();
create function elara_private.collection_review_after_final_price() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid;begin
 select x.id into c from elara_private.collection_review_cases x join elara_private.collection_review_automation m on m.case_id=x.id where x.service_id=new.service_id;
 if c is not null then perform elara_private.evaluate_collection_review(c);end if;return new;
end $$;
create trigger collection_review_price_confirmed after update of pricing_status on public.service_financials for each row when(old.pricing_status is distinct from new.pricing_status and new.pricing_status='finalized') execute function elara_private.collection_review_after_final_price();

create function public.get_collection_review_automation(p_case_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare a uuid;d uuid;rows jsonb;begin
 a:=public.require_current_app_user();d:=public.rls_current_driver_id();
 if p_case_ids is null or cardinality(p_case_ids)>100 or (not public.rls_is_admin() and d is null) then raise exception 'Review read denied.' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('case_id',c.id,'result',e.result)),'[]') into rows
 from elara_private.collection_review_cases c join elara_private.collection_review_automation m on m.case_id=c.id
 left join lateral(select result from elara_private.collection_review_automation_events where case_id=c.id order by id desc limit 1)e on true
 where c.id=any(p_case_ids) and (public.rls_is_admin() or c.driver_id=d) and elara_private.operation_row_visible('services',c.service_id)
 and c.origin=(select origin from elara_private.operation_origin where table_name='services' and row_id=c.service_id);
 return jsonb_build_object('contract','0082','items',rows);
end $$;

create function public.driver_close_service_collection(p_close jsonb,p_declaration text,p_declared_received numeric,p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;d uuid;k uuid:=(p_close->>'p_request_key')::uuid;s uuid:=(p_close->>'p_service_id')::uuid;
 args jsonb:=jsonb_build_array(p_close,p_declaration,p_declared_received,p_reason);q elara_private.driver_collection_close_receipts%rowtype;r jsonb;c uuid;st jsonb;
begin
 a:=public.require_current_app_user();d:=elara_private.authorize_service_price_lifecycle(s);
 if d is null or d is distinct from public.rls_current_driver_id() then raise exception 'Executing driver required.' using errcode='42501';end if;
 if k is null then raise exception 'Request key required.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('0071/'||a::text||'/'||k::text,0));
 select * into q from elara_private.driver_collection_close_receipts where actor_id=a and request_key=k;
 if found then if q.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return q.result;end if;
 if exists(select 1 from elara_private.driver_quick_close_receipts where service_id=s) then raise exception 'Historical completion is protected.' using errcode='23514';end if;
 if (p_close->>'p_mode' in ('unpaid','partial') and p_declaration is distinct from p_close->>'p_mode') or
  (p_declaration is not null and (p_declaration not in('unpaid','partial') or p_close->>'p_mode' not in('defer',p_declaration))) or
  (p_declaration is null and (p_declared_received is not null or p_close->>'p_mode' not in('full','no_charge','defer'))) then raise exception 'Explicit collection declaration required.' using errcode='22023';end if;
 if p_declaration is not null and p_close->>'p_mode'='defer' then
  r:=public.driver_defer_service_with_collection_review(p_close,p_declaration,p_declared_received,p_reason);
 else
  if p_declaration is not null and (p_declared_received is distinct from (p_close->>'p_received')::numeric or p_reason is distinct from p_close->>'p_payment_reason') then raise exception 'Declaration does not match financial receipt.' using errcode='22023';end if;
  r:=public.driver_quick_close_service(k,s,(p_close->>'p_expected_assignment')::uuid,p_close->>'p_expected_version',(p_close->>'p_expected_planned')::numeric,
   (p_close->>'p_changed')::boolean,(p_close->>'p_total')::numeric,p_close->>'p_reason',p_close->>'p_mode',(p_close->>'p_received')::numeric,p_close->>'p_payment_reason',(p_close->>'p_action_at')::timestamptz,(p_close->>'p_ordinary_no_advance')::boolean);
 end if;
 select id into c from elara_private.collection_review_cases where service_id=s;
 if c is not null then
  select result into st from elara_private.collection_review_automation_events where case_id=c order by id desc limit 1;
 end if;
 r:=r||jsonb_build_object('contract','0082','collection_review_id',c,'collection_outcome',coalesce(st,jsonb_build_object('status',case when p_close->>'p_mode'='defer' then 'information_pending' else 'financial_close_confirmed' end)));
 insert into elara_private.driver_collection_close_receipts(actor_id,request_key,service_id,payload,result) values(a,k,s,args,r);
 return r;
end $$;
create function public.get_driver_collection_close_receipt(p_service_id uuid,p_request_key uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare a uuid;d uuid;r jsonb;begin
 a:=public.require_current_app_user();d:=elara_private.authorize_service_price_lifecycle(p_service_id);
 if d is null or d is distinct from public.rls_current_driver_id() then raise exception 'Executing driver required.' using errcode='42501';end if;
 select result into r from elara_private.driver_collection_close_receipts where service_id=p_service_id and request_key=p_request_key and actor_id=a;
 return jsonb_build_object('status',case when r is null then 'not_found' else 'confirmed' end,'result',r);
end $$;
revoke all on function elara_private.evaluate_collection_review(uuid),elara_private.start_collection_review_automation(),elara_private.collection_review_after_final_price() from public,anon,authenticated,service_role;
revoke all on function public.get_collection_review_automation(uuid[]),public.driver_close_service_collection(jsonb,text,numeric,text),public.get_driver_collection_close_receipt(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_collection_review_automation(uuid[]),public.driver_close_service_collection(jsonb,text,numeric,text),public.get_driver_collection_close_receipt(uuid,uuid) to authenticated;
commit;
