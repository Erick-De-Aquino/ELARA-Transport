-- 0107: administrative coordination only. Existing 0093/0095 economic engines.
begin;
set local lock_timeout='3s';
set local statement_timeout='8s';
set local search_path=pg_catalog,public,extensions;

create function elara_private.monthly_closed_period_0107(p_period date) returns date
language plpgsql stable security definer set search_path=pg_catalog as $$
declare last_period date:=public.monthly_settlement_previous_period(statement_timestamp());
begin
 if p_period is null then return last_period;end if;
 if p_period<>date_trunc('month',p_period)::date or p_period<'2026-12-01' or p_period>last_period then
  raise exception 'Choose a completed monthly period from December 2026.' using errcode='22023';end if;
 return p_period;
end $$;

create function public.preview_monthly_generation_0107(p_period date default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_superadmin_user();period date;d record;s public.settlements%rowtype;
 p jsonb;sources jsonb;pending jsonb;comp jsonb;entry jsonb;items jsonb:='[]';n integer;amount numeric;total numeric:=0;services integer:=0;
begin
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501';end if;
 period:=elara_private.monthly_closed_period_0107(p_period);
 -- Before the first closing date the UI gets an explicit non-actionable result.
 if period<'2026-12-01' then return jsonb_build_object('contract','0107','period',null,'latest_closed_period',period,
 'driver_count',0,'service_count',0,'total_amount','0.00','currency_code','EUR','rows','[]'::jsonb,'version',null,'can_generate',false);end if;
 for d in select dr.id,dr.human_code,dr.driver_type,concat_ws(' ',pe.first_name,pe.last_name) name
 from elara_scoped.drivers dr join elara_scoped.persons pe on pe.id=dr.person_id
 where dr.driver_type in('internal_driver','external_collaborator') order by dr.id loop
  s:=null;select * into s from elara_scoped.settlements where driver_id=d.id and period_start=period and lifecycle_version=2;
  p:=public.preview_monthly_settlement(d.id,period);
  if s.id is not null and not exists(select 1 from elara_scoped.settlements other where other.driver_id=d.id and other.id<>s.id
   and other.status in('draft','generated','submitted','approved','in_review','paid') and daterange(other.period_start,other.period_end,'[]')&&daterange(s.period_start,s.period_end,'[]')) then
   p:=jsonb_set(p,'{blockers}',(p->'blockers')-'overlapping_active_settlement');end if;
  -- 0095 events already captured/assigned are not new accruals. Pending events
  -- are counted once separately, including signed full reversals and zero pairs.
  select coalesce(jsonb_agg(i-'cx_c' order by i->>'service_id'),'[]') into sources from jsonb_array_elements(p->'eligible_services')i
  where (i->>'driver_amount')::numeric<>0 and not exists(select 1 from elara_private.monthly_events_0095 e
   where e.origin='real' and e.service_id=(i->>'service_id')::uuid and e.assignment_id=(i->>'assignment_id')::uuid and e.kind='late_accrual');
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'amount',e.amount::text,'service_id',e.service_id,'kind',e.kind) order by e.id),'[]') into pending
  from elara_private.monthly_events_0095 e join elara_private.monthly_pending_0095 q on q.event_id=e.id and q.status='pending' where e.ordinary_id=s.id and e.origin='real';
  if jsonb_array_length(sources)=0 and jsonb_array_length(pending)=0 and jsonb_array_length(p->'blockers')=0 then continue;end if;
  select coalesce(sum((i->>'driver_amount')::numeric),0) into amount from jsonb_array_elements(sources)i;
  amount:=amount+coalesce((select sum((i->>'amount')::numeric) from jsonb_array_elements(pending)i),0);
  n:=jsonb_array_length(sources)+(select count(*) from jsonb_array_elements(pending)i where i->>'kind'='late_accrual');
  select jsonb_build_object('id',c.id,'version',c.row_version,'status',c.status) into comp from elara_private.monthly_complementaries_0095 c
   where c.ordinary_id=s.id and c.status in('draft','in_review');
  entry:=jsonb_build_object('driver_id',d.id,'driver_reference',d.human_code,'driver_name',d.name,'driver_type',d.driver_type,
   'ordinary_id',s.id,'ordinary_version',s.row_version,'ordinary_status',s.status,'ordinary_reference',s.human_code,
   'service_count',n,'amount',amount::numeric(14,2)::text,'currency_code','EUR','sources',sources,'pending_events',pending,'complementary',comp,
   'blockers',p->'blockers','disposition',case when s.id is null then 'new_draft' when s.status='in_review' or comp->>'status'='in_review' then 'pending_review'
    when s.status='draft' then 'ordinary_update' else 'complementary' end);
  items:=items||jsonb_build_array(entry);total:=total+amount;services:=services+n;
 end loop;
 return jsonb_build_object('contract','0107','period',period,'latest_closed_period',public.monthly_settlement_previous_period(statement_timestamp()),
 'driver_count',jsonb_array_length(items),'service_count',services,'total_amount',total::numeric(14,2)::text,'currency_code','EUR','rows',items,
 'version',encode(extensions.digest(convert_to(jsonb_build_array(period,items)::text,'UTF8'),'sha256'),'hex'),
 'can_generate',jsonb_array_length(items)>0 and not exists(select 1 from jsonb_array_elements(items)x where jsonb_array_length(x->'blockers')>0));
end $$;

create function public.generate_monthly_period_0107(p_period date,p_preview_version text,p_request_key uuid,p_confirm boolean) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=public.require_superadmin_user();period date;prior elara_private.monthly_settlement_requests%rowtype;payload jsonb;
 plan jsonb;x jsonb;j jsonb;capture jsonb;actual jsonb;result jsonb;outcomes jsonb:='[]';ordinary uuid;v bigint;k uuid;
begin
 if p_period is null or p_request_key is null or p_confirm is distinct from true or length(coalesce(p_preview_version,''))<>64 then raise exception 'Confirmed preview required.' using errcode='22023';end if;
 period:=elara_private.monthly_closed_period_0107(p_period);payload:=jsonb_build_array(period,p_preview_version);
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope required.' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_key::text,93));
 select * into prior from elara_private.monthly_settlement_requests where actor_id=actor and request_key=p_request_key;
 if found then if prior.operation<>'period_0107' or prior.payload<>payload then raise exception 'Request key reused.' using errcode='23505';end if;return prior.result;end if;
 perform pg_advisory_xact_lock(hashtextextended('monthly-generation-0107/'||period::text,107));
 -- Same leading driver/ordinary lock order as the reused generators. Financial
 -- source locks and economic validation remain owned by 0093/0095.
 perform 1 from elara_scoped.drivers order by id for update;
 perform 1 from elara_scoped.settlements where lifecycle_version=2 and period_start=period order by driver_id,id for update;
 perform 1 from public.settlement_rules order by id for share;
 perform 1 from elara_scoped.driver_settlement_overrides order by id for share;
 plan:=public.preview_monthly_generation_0107(period);
 if plan->>'version' is distinct from p_preview_version then raise exception 'Preview changed; refresh before generating.' using errcode='40001';end if;
 if exists(select 1 from jsonb_array_elements(plan->'rows')r where jsonb_array_length(r->'blockers')>0) then raise exception 'Monthly sources blocked.' using errcode='23514';end if;
 for x in select value from jsonb_array_elements(plan->'rows') loop
  ordinary:=nullif(x->>'ordinary_id','')::uuid;
  if ordinary is null then
   k:=md5(p_request_key::text||'/generate/'||(x->>'driver_id'))::uuid;
   j:=public.generate_monthly_settlement((x->>'driver_id')::uuid,period,k);ordinary:=(j->>'settlement_id')::uuid;
   if ordinary is null then raise exception 'Sources changed during generation.' using errcode='40001';end if;
   select coalesce(jsonb_agg(i.snapshot_data-'cx_c' order by i.service_id),'[]') into actual from elara_scoped.settlement_items i where settlement_id=ordinary and item_type='service_income';
   if actual is distinct from x->'sources' then raise exception 'Economic sources changed during generation.' using errcode='40001';end if;
   j:=jsonb_build_object('status','generated','ordinary_id',ordinary);
  else
   v:=(x->>'ordinary_version')::bigint;
   capture:=public.capture_monthly_late_accruals(ordinary,v,md5(p_request_key::text||'/capture/'||ordinary::text)::uuid,true);
   select coalesce(jsonb_agg((e.snapshot->'source')-'cx_c' order by e.service_id),'[]') into actual from elara_private.monthly_events_0095 e
    where e.id in(select value::text::uuid from jsonb_array_elements_text(capture->'events'));
   if actual is distinct from x->'sources' then raise exception 'Late sources changed; refresh preview.' using errcode='40001';end if;
   j:=public.reconcile_monthly_regularizations(ordinary,v,md5(p_request_key::text||'/reconcile/'||ordinary::text)::uuid,true);
  end if;
  outcomes:=outcomes||jsonb_build_array(jsonb_build_object('driver_id',x->'driver_id','driver_reference',x->'driver_reference','ordinary_id',ordinary,'status',j->'status','amount',x->'amount'));
 end loop;
 result:=jsonb_build_object('contract','0107','period',period,'request_key',p_request_key,'driver_count',jsonb_array_length(outcomes),'service_count',plan->'service_count',
 'total_amount',plan->'total_amount','currency_code','EUR','outcomes',outcomes);
 insert into elara_private.monthly_settlement_requests values(actor,p_request_key,'period_0107',payload,result,clock_timestamp());
 perform public.secure_audit('insert','settlements',p_request_key,null,null,result,'Manual monthly draft generation and existing late-accrual reconciliation.',jsonb_build_object('contract','0107','period',period),actor,null);
 return result;
end $$;

-- Close the old direct entry's open-month gap as well; same signature, OID,
-- owner, ACL and economic body, with one additional period precondition.
do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='public.generate_monthly_settlement(uuid,date,uuid)'::regprocedure)<>'b157e8b7f09cb9dc2dd8a1b111beb7a6' then raise exception '0107 generation dependency drift';end if;
 select pg_get_functiondef('public.generate_monthly_settlement(uuid,date,uuid)'::regprocedure) into f;
 if strpos(f,'actor:=elara_private.monthly_actor_0093();')=0 then raise exception '0107 generation marker absent';end if;
 f:=replace(f,'actor:=elara_private.monthly_actor_0093();','actor:=elara_private.monthly_actor_0093();perform elara_private.monthly_closed_period_0107(p_period);');execute f;
end $patch$;
revoke all on function elara_private.monthly_closed_period_0107(date) from public,anon,authenticated,service_role,elara_monthly_runner;
revoke all on function public.preview_monthly_generation_0107(date),public.generate_monthly_period_0107(date,text,uuid,boolean) from public,anon,authenticated,service_role,elara_monthly_runner;
grant execute on function public.preview_monthly_generation_0107(date),public.generate_monthly_period_0107(date,text,uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
