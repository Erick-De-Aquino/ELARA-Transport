-- Narrow receiver eligibility and read-only custody projections. No backfill or ledger DML.
begin;
set local lock_timeout='8s';
create function elara_private.can_receive_receivable_cash(p_receivable uuid,p_account uuid) returns boolean
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid;begin
 actor:=public.require_current_app_user();
 if not elara_private.can_collect_receivable(p_receivable) then return false;end if;
 return exists(select 1 from public.receivables r join public.services s on s.id=r.service_id
 join public.cash_accounts a on a.id=p_account
 left join public.drivers d on d.id=a.driver_id
 left join public.app_users u on u.id=a.responsible_user_id
 where r.id=p_receivable and a.status='active' and a.account_type in('driver','administrative') and a.currency_code=r.currency_code
 and elara_private.operation_row_visible('cash_accounts',a.id)
 and (select origin from elara_private.operation_origin where table_name='cash_accounts' and row_id=a.id)
  =(select origin from elara_private.operation_origin where table_name='services' and row_id=s.id)
 and ((a.account_type='driver' and d.administrative_status='active' and d.inactive_at is null and elara_private.operation_row_visible('drivers',d.id))
  or (a.account_type='administrative' and u.status='active'))
 and case when public.rls_is_superadmin() then
  (a.account_type='driver' and exists(select 1 from public.service_closures cl join public.service_assignments sa on sa.id=cl.assignment_id
    where cl.service_id=s.id and cl.closure_type='completed' and cl.closed_by_driver_id=d.id and sa.driver_id=d.id
    and sa.service_id=s.id and sa.assignment_status='ended' and sa.accepted_at is not null and sa.accepted_by_driver_id=d.id))
  or exists(select 1 from public.app_users holder where holder.person_id=case when a.account_type='driver' then d.person_id else u.person_id end
    and holder.status='active' and (public.user_has_active_role(holder.id,'superadmin') or public.user_has_active_role(holder.id,'administrativo')))
 else a.account_type='driver' and a.driver_id=public.rls_current_driver_id() end);
end $$;

create function elara_private.guard_receivable_cash_receiver() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare rid uuid;actor uuid;person uuid;begin
 -- Old receipts replay without INSERT. Never re-evaluate or rewrite their history.
 if new.idempotency_key not like '0080:cash:%' and new.idempotency_key not like '0081:cash:%' then return new;end if;
 actor:=public.require_current_app_user();
 if actor is distinct from new.created_by then raise exception 'Cash operator mismatch.' using errcode='42501';end if;
 -- Share-lock identities and role rows without waiting behind inverse administrative locks.
 select case when a.account_type='driver' then d.person_id else u.person_id end into person
 from public.cash_accounts a left join public.drivers d on d.id=a.driver_id left join public.app_users u on u.id=a.responsible_user_id where a.id=new.cash_account_id;
 perform 1 from public.app_users where id=actor or person_id=person order by id for share nowait;
 perform 1 from public.user_roles where user_id in(select id from public.app_users where id=actor or person_id=person) order by id for share nowait;
 perform 1 from public.drivers where person_id=person order by id for share nowait;
 select ra.receivable_id into strict rid from public.receivable_allocations ra where ra.payment_id=new.service_payment_id;
 if not elara_private.can_receive_receivable_cash(rid,new.cash_account_id) then raise exception 'Receiver custody not authorized for this debt.' using errcode='42501';end if;
 return new;
end $$;
create trigger receivable_cash_receiver_guard before insert on public.cash_movements
 for each row when(new.idempotency_key like '0080:cash:%' or new.idempotency_key like '0081:cash:%')
 execute function elara_private.guard_receivable_cash_receiver();

create function public.get_cash_custody_holders(p_account_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid;rows jsonb;begin
 actor:=public.require_current_app_user();
 if p_account_ids is null or cardinality(p_account_ids)>100 or array_position(p_account_ids,null) is not null then raise exception 'Up to 100 account identifiers required.' using errcode='22023';end if;
 if not public.rls_is_admin() and public.rls_current_driver_id() is null then raise exception 'Custody read denied.' using errcode='42501';end if;
 if exists(select 1 from unnest(p_account_ids) x where not exists(select 1 from public.cash_accounts a where a.id=x
  and a.account_type in('driver','administrative','central') and elara_private.operation_row_visible('cash_accounts',a.id)
  and (public.rls_is_admin() or (a.account_type='driver' and a.driver_id=public.rls_current_driver_id())))) then raise exception 'Custody read denied.' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('account_id',a.id,'label',a.name,'type',a.account_type,'status',a.status,'currency',a.currency_code,
  'holder',nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'holder_code',case when a.account_type='driver' then d.human_code else u.human_code end) order by a.id),'[]') into rows
 from public.cash_accounts a left join public.drivers d on d.id=a.driver_id left join public.app_users u on u.id=a.responsible_user_id
 left join public.persons p on p.id=case when a.account_type='driver' then d.person_id else u.person_id end where a.id=any(p_account_ids);
 return jsonb_build_object('contract','0083','items',rows);
end $$;

create function public.list_custody_cash_history(p_driver_id uuid default null,p_before uuid default null,p_limit integer default 30,p_receivable_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid;driver uuid;rows jsonb;cursor_at timestamptz;has_more boolean;begin
 actor:=public.require_current_app_user();driver:=public.rls_current_driver_id();
 if not public.rls_is_admin() and (driver is null or (p_driver_id is not null and p_driver_id<>driver)) then raise exception 'Custody history denied.' using errcode='42501';end if;
 if p_limit is null or p_limit<1 or p_limit>100 then raise exception 'Limit must be 1..100.' using errcode='22023';end if;
 if p_before is not null then
  select m.created_at into cursor_at from public.cash_movements m join public.cash_accounts a on a.id=m.cash_account_id
  where m.id=p_before and m.movement_type='inflow' and m.source_type='service_payment' and m.movement_category='service_payment'
   and elara_private.operation_row_visible('cash_movements',m.id) and elara_private.operation_row_visible('cash_accounts',a.id)
   and (case when public.rls_is_admin() then p_driver_id is null or a.driver_id=p_driver_id else a.account_type='driver' and a.driver_id=driver end);
  if cursor_at is null then raise exception 'History cursor unavailable.' using errcode='42501';end if;
 end if;
 with records as (
 select m.id,m.created_at,jsonb_build_object('movement_id',m.id,'movement_code',m.human_code,'payment_id',p.id,'payment_code',p.human_code,
  'payment_status',p.payment_status,'amount',m.amount,'currency',m.currency_code,'recorded_at',m.created_at,'service_code',s.human_code,
  'receivables',coalesce(refs.items,'[]'::jsonb),'custody',a.name,'account_id',a.id,
  'receiver',nullif(btrim(concat_ws(' ',receiver.first_name,receiver.last_name)),''),
  'receiver_code',case when a.account_type='driver' then d.human_code else recorded_receiver.human_code end,
  'operator',nullif(btrim(concat_ws(' ',operator.first_name,operator.last_name)),''),'operator_code',actor_user.human_code) item
 from public.cash_movements m join public.cash_accounts a on a.id=m.cash_account_id
 join public.service_payments p on p.id=m.source_id and (m.service_payment_id is null or m.service_payment_id=p.id)
 join public.services s on s.id=p.service_id and s.id=m.service_id
 left join public.drivers d on d.id=a.driver_id left join public.app_users holder on holder.id=a.responsible_user_id
 left join elara_private.receivable_cash_receipts receipt on receipt.cash_movement_id=m.id and receipt.payment_id=p.id
 left join elara_private.collection_review_cash_evidence evidence on evidence.cash_movement_id=m.id and evidence.payment_id=p.id
 left join public.persons receiver on receiver.id=coalesce(receipt.receiver_person_id,evidence.receiver_person_id,case when a.account_type='driver' then d.person_id else null end)
 left join public.app_users recorded_receiver on recorded_receiver.id=coalesce(receipt.receiver_user_id,evidence.receiver_user_id)
 left join public.app_users actor_user on actor_user.id=m.created_by left join public.persons operator on operator.id=actor_user.person_id
 left join lateral(select jsonb_agg(jsonb_build_object('id',r.id,'code',r.human_code) order by r.id) items
   from public.receivable_allocations ra join public.receivables r on r.id=ra.receivable_id and r.service_id=s.id
   where ra.payment_id=p.id and elara_private.operation_row_visible('receivables',r.id)) refs on true
 where m.movement_type='inflow' and m.source_type='service_payment' and m.movement_category='service_payment' and p.payment_method='cash'
 and elara_private.operation_row_visible('cash_movements',m.id) and elara_private.operation_row_visible('cash_accounts',a.id)
 and elara_private.operation_row_visible('service_payments',p.id) and elara_private.operation_row_visible('services',s.id)
 and (select origin from elara_private.operation_origin where table_name='cash_accounts' and row_id=a.id)=(select origin from elara_private.operation_origin where table_name='services' and row_id=s.id)
 and (case when public.rls_is_admin() then p_driver_id is null or a.driver_id=p_driver_id else a.account_type='driver' and a.driver_id=driver end)
 and (p_receivable_id is null or exists(select 1 from public.receivable_allocations ra where ra.payment_id=p.id and ra.receivable_id=p_receivable_id))
 and (p_before is null or (m.created_at,m.id)<(cursor_at,p_before)) order by m.created_at desc,m.id desc limit p_limit+1
 ), page as(select * from records order by created_at desc,id desc limit p_limit)
 select coalesce(jsonb_agg(item order by created_at desc,id desc),'[]'),(select count(*)>p_limit from records) into rows,has_more from page;
 return jsonb_build_object('contract','0083','rows',rows,'next_after',case when has_more then rows->(jsonb_array_length(rows)-1)->>'movement_id' end);
end $$;

revoke all on function elara_private.can_receive_receivable_cash(uuid,uuid),elara_private.guard_receivable_cash_receiver() from public,anon,authenticated,service_role;
revoke all on function public.get_cash_custody_holders(uuid[]),public.list_custody_cash_history(uuid,uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_cash_custody_holders(uuid[]),public.list_custody_cash_history(uuid,uuid,integer,uuid) to authenticated;
-- Only the original 0080 context is eligible for the additive receiver restriction.
do $pin$ begin if md5((select prosrc from pg_proc where oid='public.get_receivable_cash_context(uuid)'::regprocedure))<>'8a398617753ae88d4daed495d8299c0c' then raise exception '0083 context dependency drift.';end if;end $pin$;

create or replace function public.get_receivable_cash_context(p_receivable_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare r public.receivables%rowtype; f public.service_financials%rowtype; s public.services%rowtype; accounts jsonb; payments jsonb; execution jsonb; valid boolean;begin
 if not elara_private.can_collect_receivable(p_receivable_id) then raise exception 'Debt unavailable.' using errcode='42501';end if;
 select * into strict r from public.receivables where id=p_receivable_id;
 select * into strict s from public.services where id=r.service_id;
 select * into strict f from public.service_financials where id=r.service_financial_id and service_id=s.id;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'code',p.human_code,'amount',p.amount,'status',p.payment_status,'paid_at',p.paid_at) order by p.id),'[]') into payments from public.service_payments p where service_id=s.id;
 select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') into execution from public.service_closures c where service_id=s.id and closure_type='completed';
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'label',a.name,'person_id',p.id,'receiver',concat_ws(' ',p.first_name,p.last_name)) order by a.id),'[]') into accounts
 from public.cash_accounts a left join public.drivers d on d.id=a.driver_id left join public.app_users u on u.id=a.responsible_user_id
 join public.persons p on p.id=case when a.account_type='driver' then d.person_id else u.person_id end
 where a.status='active' and a.account_type in ('driver','administrative') and a.currency_code=f.currency_code
 and elara_private.operation_row_visible('cash_accounts',a.id)
 and (select origin from elara_private.operation_origin where table_name='cash_accounts' and row_id=a.id)=(select origin from elara_private.operation_origin where table_name='services' and row_id=s.id)
 and elara_private.can_receive_receivable_cash(p_receivable_id,a.id);
 valid:=s.operational_status='completed' and s.deleted_at is null and f.pricing_status='finalized' and r.status in ('open','overdue','partial')
  and r.customer_id=s.customer_id and r.pending_amount=f.pending_amount and r.pending_amount>0 and r.currency_code=f.currency_code and jsonb_array_length(execution)=1
  and not exists(select 1 from public.service_payments p where service_id=s.id and (p.payment_status='pending' or (p.payment_status='completed' and
   ((select count(*) from public.service_payment_allocations a where a.payment_id=p.id and a.allocated_amount=p.amount)<>1 or
    (p.payment_method='cash' and (select count(*) from public.cash_movements m where m.service_payment_id=p.id and m.movement_type='inflow' and m.movement_category='service_payment' and m.amount=p.amount and m.service_id=s.id and m.currency_code=f.currency_code)<>1)))))
  and exists(select 1 from public.service_closures c join public.service_assignments a on a.id=c.assignment_id
   where c.service_id=s.id and c.closure_type='completed' and a.service_id=s.id and a.driver_id=c.closed_by_driver_id
   and a.assignment_status='ended' and a.accepted_at is not null and a.accepted_by_driver_id=c.closed_by_driver_id and a.ended_at is not null)
  and not exists(select 1 from public.receivables x where x.service_id=s.id and x.id<>r.id and x.status in ('open','partial','overdue'));
 return jsonb_build_object('contract','0080','receivable_id',r.id,'code',r.human_code,'service_id',s.id,'service_code',s.human_code,'customer_id',s.customer_id,
 'customer',coalesce((select concat_ws(' ',p.first_name,p.last_name) from public.customers c join public.persons p on p.id=c.person_id where c.id=s.customer_id),(select co.legal_name from public.customers c join public.companies co on co.id=c.company_id where c.id=s.customer_id)),
 'custody_contract','0083','status',r.status,'total',f.total_amount,'paid',f.paid_amount,'pending',r.pending_amount,'currency',f.currency_code,'pricing_status',f.pricing_status,
 'payments',payments,'accounts',accounts,'can_collect',valid and jsonb_array_length(accounts)>0,
 'version',md5(jsonb_build_array(to_jsonb(r),to_jsonb(f),payments,execution)::text));
end $$;

commit;
