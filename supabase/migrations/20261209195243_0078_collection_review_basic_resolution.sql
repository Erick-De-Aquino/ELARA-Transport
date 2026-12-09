-- 0078: resolve the administrative review, never create cash or rewrite 0077.
begin;
set local lock_timeout='8s';
create table elara_private.collection_review_resolutions (
 id uuid primary key default extensions.gen_random_uuid(),
 case_id uuid not null unique references elara_private.collection_review_cases(id),
 actor_id uuid not null references public.app_users(id),
 request_key uuid not null, unique(actor_id,request_key),
 decision text not null check(decision in ('confirm_debt','link_payments','no_debt')),
 reason text not null check(length(btrim(reason)) between 10 and 1000),
 version bigint not null default 2 check(version=2),
 receivable_id uuid references public.receivables(id),
 payment_ids uuid[] not null,
 recorded_at timestamptz not null default clock_timestamp(),
 payload jsonb not null, result jsonb not null
);
alter table elara_private.collection_review_resolutions enable row level security;
revoke all on elara_private.collection_review_resolutions from public,anon,authenticated,service_role;
create trigger collection_review_resolutions_immutable before update or delete on elara_private.collection_review_resolutions
 for each row execute function elara_private.prevent_service_tax_record_changes();

create function public.get_collection_review_resolution_context(p_case_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare c elara_private.collection_review_cases%rowtype; f public.service_financials%rowtype;
 payments jsonb; debts jsonb; resolved jsonb; token text; unsettled boolean; super boolean;
begin
 perform public.require_admin_user();
 select * into c from elara_private.collection_review_cases where id=p_case_id;
 if not found or not elara_private.operation_row_visible('services',c.service_id) or c.origin is distinct from (select origin from elara_private.operation_origin where table_name='services' and row_id=c.service_id) then raise exception 'Review unavailable.' using errcode='42501';end if;
 select * into strict f from public.service_financials where service_id=c.service_id;
 select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]') into payments from public.service_payments p where service_id=c.service_id;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]') into debts from public.receivables r where service_id=c.service_id;
 select result into resolved from elara_private.collection_review_resolutions where case_id=c.id;
 unsettled:=exists(select 1 from public.service_payments p where p.service_id=c.service_id and (p.payment_status='pending' or (p.payment_status='completed' and
  (not exists(select 1 from public.service_payment_allocations a where a.payment_id=p.id and a.allocated_amount=p.amount)
   or (p.payment_method='cash' and not exists(select 1 from public.cash_movements m where m.service_payment_id=p.id and m.movement_type='inflow' and m.amount=p.amount))))));
 unsettled:=unsettled or exists(select 1 from public.receivables r where r.service_id=c.service_id and r.status in ('open','overdue','partial') and r.pending_amount<>f.pending_amount);
 super:=public.rls_is_superadmin();
 token:=md5(jsonb_build_array(to_jsonb(c),to_jsonb(f),payments,debts,resolved)::text);
 return jsonb_build_object('contract','0078','case_id',c.id,'service_id',c.service_id,'service_code',(select human_code from public.services where id=c.service_id),
  'customer_code',(select human_code from public.customers where id=c.customer_id),'driver_code',(select human_code from public.drivers where id=c.driver_id),
  'version',token,'status',case when resolved is null then 'pending_review' else 'resolved' end,'resolution',resolved,
  'declaration',c.declaration,'declared_received',c.declared_received,'pricing_status',f.pricing_status,'total',f.total_amount,'paid',f.paid_amount,'pending',f.pending_amount,'currency',f.currency_code,
  'payment_ids',coalesce((select jsonb_agg(p.id order by p.id) from public.service_payments p where p.service_id=c.service_id and p.payment_status='completed'),'[]'),
  'unsettled_payment',unsettled,'can_confirm_debt',resolved is null and f.pricing_status='finalized' and f.pending_amount>0 and not unsettled,
  'can_link_payments',super and resolved is null and f.pricing_status='finalized' and f.pending_amount=0 and f.paid_amount>0 and not unsettled,
  'can_no_debt',super and resolved is null and f.pricing_status='finalized' and f.pending_amount=0 and f.paid_amount=0 and c.declared_received=0 and not unsettled);
end $$;

create function public.resolve_collection_review_case(p_case_id uuid,p_expected_version text,p_request_key uuid,p_decision text,p_reason text) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare actor uuid; c elara_private.collection_review_cases%rowtype; prior elara_private.collection_review_resolutions%rowtype;
 ctx jsonb; args jsonb:=jsonb_build_array(p_case_id,p_expected_version,p_decision,p_reason); debt uuid; ids uuid[]; result jsonb; rid uuid:=extensions.gen_random_uuid();
begin
 actor:=public.require_admin_user();
 if p_request_key is null or p_expected_version is null or p_decision is null or p_decision not in ('confirm_debt','link_payments','no_debt') or length(btrim(coalesce(p_reason,''))) not between 10 and 1000 then
  raise exception 'Decision, version, request key and reason required.' using errcode='22023';end if;
 if p_decision<>'confirm_debt' then perform public.require_superadmin_user();end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Resolution requires READ COMMITTED.' using errcode='0A000';end if;
 perform pg_advisory_xact_lock(hashtextextended('0078/'||actor::text||'/'||p_request_key::text,0));
 select * into c from elara_private.collection_review_cases where id=p_case_id;
 if not found or not elara_private.operation_row_visible('services',c.service_id) or c.origin is distinct from (select origin from elara_private.operation_origin where table_name='services' and row_id=c.service_id) then raise exception 'Review unavailable.' using errcode='42501';end if;
 select * into prior from elara_private.collection_review_resolutions where actor_id=actor and request_key=p_request_key;
 if found then
  if prior.payload<>args then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;
 end if;
 -- No custody locks: this contract cannot write payments or cash. Match the
 -- financial writers' service -> financial -> receivable order, then case.
 perform 1 from public.services where id=c.service_id for update;
 perform 1 from public.service_financials where service_id=c.service_id for update;
 perform 1 from public.receivables where service_id=c.service_id order by id for update;
 perform 1 from elara_private.collection_review_cases where id=c.id for update;
 ctx:=public.get_collection_review_resolution_context(c.id);
 if ctx->>'status'<>'pending_review' or ctx->>'version'<>p_expected_version then raise exception 'Review changed; refresh.' using errcode='40001';end if;
 if coalesce((ctx->>('can_'||p_decision))::boolean,false) is not true then raise exception 'Resolution prerequisites are not satisfied.' using errcode='23514';end if;
 if p_decision='confirm_debt' then debt:=public.create_receivable_from_service(c.service_id,null,btrim(p_reason));end if;
 select coalesce(array_agg(p.id order by p.id),'{}'::uuid[]) into ids from public.service_payments p where service_id=c.service_id and payment_status='completed';
 result:=jsonb_build_object('contract','0078','resolution_id',rid,'case_id',c.id,'service_id',c.service_id,'status','resolved','version',2,'decision',p_decision,'receivable_id',debt,'payment_ids',ids,'paid',ctx->'paid','pending',ctx->'pending','actor_id',actor);
 insert into elara_private.collection_review_resolutions(id,case_id,actor_id,request_key,decision,reason,receivable_id,payment_ids,payload,result)
 values(rid,c.id,actor,p_request_key,p_decision,btrim(p_reason),debt,ids,args,result);
 perform public.secure_audit('update','services',c.service_id,null,jsonb_build_object('collection_review_id',c.id,'status','pending_review'),result,btrim(p_reason),
  jsonb_build_object('operation','collection_review_resolved','contract','0078','request_key',p_request_key,'resolution_id',rid),actor,null);
 return result;
end $$;

create function public.get_collection_review_resolution_receipt(p_case_id uuid,p_request_key uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare ctx jsonb; receipt jsonb;begin
 ctx:=public.get_collection_review_resolution_context(p_case_id);
 select result into receipt from elara_private.collection_review_resolutions where case_id=p_case_id and request_key=p_request_key and actor_id=public.rls_current_app_user_id();
 return jsonb_build_object('status',case when receipt is null then 'not_found' else 'confirmed' end,'result',receipt);
end $$;

create function public.get_collection_review_resolution_history(p_case_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare ctx jsonb;begin
 ctx:=public.get_collection_review_resolution_context(p_case_id);
 return jsonb_build_object('contract','0078','declaration',(select jsonb_build_object('id',id,'declaration',declaration,'declared_received',declared_received,'recorded_at',recorded_at) from elara_private.collection_review_cases where id=p_case_id),
  'resolutions',coalesce((select jsonb_agg(jsonb_build_object('result',result,'reason',reason,'recorded_at',recorded_at) order by recorded_at,id) from elara_private.collection_review_resolutions where case_id=p_case_id),'[]'));
end $$;

-- Batch status lookup keeps 0077 immutable and the old API compatible.
create function public.get_collection_review_resolution_states(p_case_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform public.require_admin_user();
 if p_case_ids is null or cardinality(p_case_ids)>100 then raise exception 'Invalid batch.' using errcode='22023';end if;
 return jsonb_build_object('contract','0078','items',coalesce((select jsonb_agg(jsonb_build_object('case_id',c.id,'status',case when r.id is null then 'pending_review' else 'resolved' end,'resolution',r.result) order by c.id)
 from elara_private.collection_review_cases c left join elara_private.collection_review_resolutions r on r.case_id=c.id where c.id=any(p_case_ids) and elara_private.operation_row_visible('services',c.service_id) and c.origin=(select origin from elara_private.operation_origin where table_name='services' and row_id=c.service_id)),'[]'));
end $$;
revoke all on function public.get_collection_review_resolution_context(uuid),public.resolve_collection_review_case(uuid,text,uuid,text,text),public.get_collection_review_resolution_receipt(uuid,uuid),public.get_collection_review_resolution_history(uuid),public.get_collection_review_resolution_states(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.get_collection_review_resolution_context(uuid),public.resolve_collection_review_case(uuid,text,uuid,text,text),public.get_collection_review_resolution_receipt(uuid,uuid),public.get_collection_review_resolution_history(uuid),public.get_collection_review_resolution_states(uuid[]) to authenticated;
commit;
