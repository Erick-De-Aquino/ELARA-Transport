-- 0086: opt-in dated selection, not a new commission engine. No activation/backfill.
begin;
set local lock_timeout='5s';
set local statement_timeout='90s';

alter table elara_private.external_settlement_agreements add column selection_version smallint not null default 1 check(selection_version in(1,2));
alter table elara_private.internal_settlement_agreements add column selection_version smallint not null default 1 check(selection_version in(1,2));
comment on column elara_private.internal_settlement_agreements.selection_version is '1: original fixed agreement. 2: dated override > dated general rule; future services only. No automatic activation.';
comment on column elara_private.external_settlement_agreements.selection_version is '1: original fixed agreement. 2: dated override > dated general rule; future services only. No automatic activation.';

-- Same overlap semantics as the existing rule validator, now race-safe as well.
alter table public.settlement_rules add constraint settlement_rules_no_overlapping_active_0086
 exclude using gist(driver_type extensions.gist_text_ops with =,frequency extensions.gist_text_ops with =,
 daterange(effective_from,effective_until,'[]') with &&) where(is_active);

create function elara_private.guard_dated_agreement() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.selection_version=2 and new.override_id is not null then
  raise exception 'Dated agreements require a general baseline; exceptions are selected by service date.' using errcode='23514';end if;
 return new;
end $$;
revoke all on function elara_private.guard_dated_agreement() from public,anon,authenticated,service_role;
create trigger zz_guard_dated_agreement before insert on elara_private.internal_settlement_agreements
 for each row execute function elara_private.guard_dated_agreement();
create trigger zz_guard_dated_agreement before insert on elara_private.external_settlement_agreements
 for each row execute function elara_private.guard_dated_agreement();

-- No past change to configuration used by opted-in drivers. Ending a rule or
-- exception today (inclusive) is allowed, so a replacement can start tomorrow.
-- Legacy-only types/drivers retain their original contracts.
create function elara_private.guard_dated_economic_configuration() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare n jsonb; o jsonb; relevant boolean; first_day date;
 today date:=(clock_timestamp() at time zone 'Europe/Madrid')::date; actor uuid;
begin
 if TG_OP<>'DELETE' then n:=to_jsonb(new);end if;
 if TG_OP<>'INSERT' then o:=to_jsonb(old);end if;
 if TG_TABLE_NAME='settlement_rules' then
  select exists(select 1 from elara_private.internal_settlement_agreements where selection_version=2
   and 'internal_driver' in(n->>'driver_type',o->>'driver_type')) or
   exists(select 1 from elara_private.external_settlement_agreements where selection_version=2
   and 'external_collaborator' in(n->>'driver_type',o->>'driver_type')) into relevant;
 else
  select exists(select 1 from elara_private.internal_settlement_agreements where selection_version=2
   and driver_id::text in(n->>'driver_id',o->>'driver_id')) or
   exists(select 1 from elara_private.external_settlement_agreements where selection_version=2
   and driver_id::text in(n->>'driver_id',o->>'driver_id')) into relevant;
 end if;
 if not relevant then if TG_OP='DELETE' then return old;else return new;end if;end if;
 actor:=public.require_superadmin_user();
 if TG_OP='UPDATE' and
  (n-array['effective_until','effective_to','updated_at','updated_by'])=(o-array['effective_until','effective_to','updated_at','updated_by']) and
  coalesce(n->>'effective_until',n->>'effective_to') is not null and
  coalesce(n->>'effective_until',n->>'effective_to')::date>=today and
  (coalesce(o->>'effective_until',o->>'effective_to') is null or
   coalesce(n->>'effective_until',n->>'effective_to')::date<=coalesce(o->>'effective_until',o->>'effective_to')::date) then
  null; -- prospective shortening, preserving today's complete Madrid day
 else
  first_day:=least((n->>'effective_from')::date,(o->>'effective_from')::date);
  if first_day<=today then
   raise exception 'Dated economic configuration must be prospective; preserve accrued services.' using errcode='23514';end if;
 end if;
 perform public.secure_audit(lower(TG_OP),TG_TABLE_NAME,coalesce((n->>'id')::uuid,(o->>'id')::uuid),null,o,n,
  'Prospective dated economic configuration',jsonb_build_object('contract','0086'),actor,null);
 if TG_OP='DELETE' then return old;else return new;end if;
end $$;
revoke all on function elara_private.guard_dated_economic_configuration() from public,anon,authenticated,service_role;
create trigger zz_guard_dated_economic_configuration before insert or update or delete on public.settlement_rules
 for each row execute function elara_private.guard_dated_economic_configuration();
create trigger zz_guard_dated_economic_configuration before insert or update or delete on public.driver_settlement_overrides
 for each row execute function elara_private.guard_dated_economic_configuration();

alter function elara_private.external_agreement_for_service(uuid,uuid) rename to external_agreement_fixed_0086;
alter function elara_private.internal_agreement_for_service(uuid,uuid) rename to internal_agreement_fixed_0086;

create function elara_private.dated_agreement_terms(p_agreement jsonb,p_date date,p_currency text,p_selected jsonb default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare p jsonb;
begin
 if p_agreement is null or p_agreement->>'selection_version'<>'2' then return p_agreement;end if;
 p:=coalesce(p_selected,elara_private.service_percentage((p_agreement->>'driver_id')::uuid,p_date,p_currency));
 if p ? 'blocker' then raise exception 'Missing or ambiguous dated economic configuration.' using errcode='23514';end if;
 if p_agreement ? 'collaborator_percentage' and
  (p->>'driver_percentage')::numeric+(p_agreement->>'minimum_margin_percentage')::numeric>100 then
  raise exception 'Dated external exception violates the minimum margin.' using errcode='23514';end if;
 return p_agreement||jsonb_build_object('rule_id',p->'rule_id','override_id',p->'override_id',
  'driver_percentage',p->'driver_percentage','collaborator_percentage',p->'driver_percentage',
  'selection_source',p->'source','resolution_date',p_date);
end $$;
revoke all on function elara_private.dated_agreement_terms(jsonb,date,text,jsonb) from public,anon,authenticated,service_role;

create function elara_private.dated_service_percentage(p_service uuid,p_driver uuid,p_date date,p_currency text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare frozen jsonb; accrued date;
begin
 -- Entitlements are immutable in 0046/0085. Re-reads never reinterpret their
 -- applied percentage, source or rule, even after a prospective configuration.
 select i.snapshot_data->'percentage' into frozen from elara_scoped.settlement_items i
 join elara_scoped.settlements s on s.id=i.settlement_id and s.driver_id=p_driver
 where i.service_id=p_service and i.item_type='service_income'
 and i.economic_snapshot->>'agreement_selection_version'='2';
 if found then return frozen;end if;
 -- Only opt-in agreements select percentages by the stored, confirmed accrual.
 -- The existing closure-based monthly/weekly period remains unchanged.
 select (f.tax_point_at at time zone 'Europe/Madrid')::date into accrued
 from elara_scoped.service_financials f join elara_scoped.services s on s.id=f.service_id
 where s.id=p_service and exists(
  select 1 from elara_private.internal_settlement_agreements g where g.driver_id=p_driver and g.selection_version=2
   and s.created_at>=g.services_created_after and (f.tax_point_at at time zone 'Europe/Madrid')::date>=g.effective_from
   and (g.effective_to is null or (f.tax_point_at at time zone 'Europe/Madrid')::date<=g.effective_to)
  union all
  select 1 from elara_private.external_settlement_agreements g where g.driver_id=p_driver and g.selection_version=2
   and s.created_at>=g.services_created_after and (f.tax_point_at at time zone 'Europe/Madrid')::date>=g.effective_from
   and (g.effective_to is null or (f.tax_point_at at time zone 'Europe/Madrid')::date<=g.effective_to));
 if accrued is not null then p_date:=accrued;end if;
 return elara_private.service_percentage(p_driver,p_date,p_currency);
end $$;
revoke all on function elara_private.dated_service_percentage(uuid,uuid,date,text) from public,anon,authenticated,service_role;

create function elara_private.resolve_service_agreement(p_service uuid,p_driver uuid,p_internal boolean) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare g jsonb;p jsonb;c text;d date;point timestamptz;
begin
 if p_internal then g:=elara_private.internal_agreement_fixed_0086(p_service,p_driver);
 else g:=elara_private.external_agreement_fixed_0086(p_service,p_driver);end if;
 if g is not null and g->>'selection_version'='1' then return g;end if;
 select f.currency_code,(f.tax_point_at at time zone 'Europe/Madrid')::date,f.tax_point_at into c,d,point
 from elara_scoped.service_financials f join elara_scoped.service_closures cl on cl.service_id=f.service_id
 where f.service_id=p_service;
 if g is not null and point is null then
  raise exception 'Confirmed accrual timestamp required for dated economic selection.' using errcode='23514';end if;
 if p_internal then
  select to_jsonb(a) into g from elara_private.internal_settlement_agreements a
  join elara_scoped.services s on s.id=p_service
  join elara_scoped.drivers drv on drv.id=a.driver_id and drv.driver_type='internal_driver'
  where a.driver_id=p_driver and a.selection_version=2 and s.created_at>=a.services_created_after
   and d>=a.effective_from and (a.effective_to is null or d<=a.effective_to);
 else
  select to_jsonb(a) into g from elara_private.external_settlement_agreements a
  join elara_scoped.services s on s.id=p_service
  join elara_scoped.drivers drv on drv.id=a.driver_id and drv.driver_type='external_collaborator'
  where a.driver_id=p_driver and a.selection_version=2 and s.created_at>=a.services_created_after
   and d>=a.effective_from and (a.effective_to is null or d<=a.effective_to);
 end if;
 if g is null then return null;end if;
 p:=elara_private.dated_service_percentage(p_service,p_driver,d,c);
 if p ? 'blocker' or p is null then raise exception 'Dated economic configuration unavailable.' using errcode='23514';end if;
 return elara_private.dated_agreement_terms(g,d,c,p)||jsonb_build_object('percentage_effective_at',point);
end $$;
revoke all on function elara_private.resolve_service_agreement(uuid,uuid,boolean) from public,anon,authenticated,service_role;
create function elara_private.internal_agreement_for_service(p_service uuid,p_driver uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select elara_private.resolve_service_agreement(p_service,p_driver,true)
$$;
create function elara_private.external_agreement_for_service(p_service uuid,p_driver uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select elara_private.resolve_service_agreement(p_service,p_driver,false)
$$;
revoke all on function elara_private.internal_agreement_for_service(uuid,uuid),elara_private.external_agreement_for_service(uuid,uuid)
 from public,anon,authenticated,service_role;

create function elara_private.agreement_selection_snapshot(g jsonb) returns jsonb
language sql immutable set search_path=pg_catalog as $$
 select case when g->>'selection_version'='2' then jsonb_build_object('agreement_selection_version',2,
  'percentage_source',g->'selection_source','rule_id',g->'rule_id','override_id',g->'override_id',
  'percentage_effective_date',g->'resolution_date','percentage_effective_at',g->'percentage_effective_at')
 else '{}'::jsonb end
$$;
revoke all on function elara_private.agreement_selection_snapshot(jsonb) from public,anon,authenticated,service_role;

-- Exact dependency pins and narrow substitutions; all other branches stay intact.
do $patch$
declare f text;begin
 if md5((select prosrc from pg_proc where oid='elara_private.settlement_plan_v2_0084(uuid,date,date)'::regprocedure))<>'34737d3fecd1c7b295c6448cb0123bb7' then raise exception '0086 dependency drift: elara_private.settlement_plan_v2_0084(uuid,date,date)';end if;
 select pg_get_functiondef('elara_private.settlement_plan_v2_0084(uuid,date,date)'::regprocedure) into f;
 if (length(f)-length(replace(f,$old$elara_private.service_percentage(p_driver,v_s.economic_date,v_currency)$old$,'')))/length($old$elara_private.service_percentage(p_driver,v_s.economic_date,v_currency)$old$)<>1 then raise exception '0086 replacement mismatch';end if;
 f:=replace(f,$old$elara_private.service_percentage(p_driver,v_s.economic_date,v_currency)$old$,$new$elara_private.dated_service_percentage(v_s.id,p_driver,v_s.economic_date,v_currency)$new$);
 execute f;
end $patch$;
do $patch$
declare f text;begin
 if md5((select prosrc from pg_proc where oid='elara_private.settlement_plan_v3(uuid,date,date)'::regprocedure))<>'b2d55242964b60e67fa533e5b00f445a' then raise exception '0086 dependency drift: elara_private.settlement_plan_v3(uuid,date,date)';end if;
 select pg_get_functiondef('elara_private.settlement_plan_v3(uuid,date,date)'::regprocedure) into f;
 if (length(f)-length(replace(f,$old$||jsonb_build_object('agreement_id',g->'id')$old$,'')))/length($old$||jsonb_build_object('agreement_id',g->'id')$old$)<>1 then raise exception '0086 replacement mismatch';end if;
 f:=replace(f,$old$||jsonb_build_object('agreement_id',g->'id')$old$,$new$||jsonb_build_object('agreement_id',g->'id')||elara_private.agreement_selection_snapshot(g)$new$);
 execute f;
end $patch$;
do $patch$
declare f text;begin
 if md5((select prosrc from pg_proc where oid='elara_private.settlement_plan_v4(uuid,date,date)'::regprocedure))<>'e5f2830cc2ca004255e7662c754ef596' then raise exception '0086 dependency drift: elara_private.settlement_plan_v4(uuid,date,date)';end if;
 select pg_get_functiondef('elara_private.settlement_plan_v4(uuid,date,date)'::regprocedure) into f;
 if (length(f)-length(replace(f,$old$||jsonb_build_object('agreement_id',g->'id')$old$,'')))/length($old$||jsonb_build_object('agreement_id',g->'id')$old$)<>1 then raise exception '0086 replacement mismatch';end if;
 f:=replace(f,$old$||jsonb_build_object('agreement_id',g->'id')$old$,$new$||jsonb_build_object('agreement_id',g->'id')||elara_private.agreement_selection_snapshot(g)$new$);
 execute f;
end $patch$;
do $patch$
declare f text;begin
 if md5((select prosrc from pg_proc where oid='public.validate_settlement_item()'::regprocedure))<>'8c2ee1c63db675c008c7843f264acd0e' then raise exception '0086 dependency drift: public.validate_settlement_item()';end if;
 select pg_get_functiondef('public.validate_settlement_item()'::regprocedure) into f;
 if (length(f)-length(replace(f,$old$elara_private.service_percentage(v_settlement.driver_id,v_item_date,v_settlement.currency_code)$old$,'')))/length($old$elara_private.service_percentage(v_settlement.driver_id,v_item_date,v_settlement.currency_code)$old$)<>1 then raise exception '0086 replacement mismatch';end if;
 f:=replace(f,$old$elara_private.service_percentage(v_settlement.driver_id,v_item_date,v_settlement.currency_code)$old$,$new$case when v_settlement.calculation_version in (3,4) then elara_private.dated_service_percentage(new.service_id,v_settlement.driver_id,v_item_date,v_settlement.currency_code) else elara_private.service_percentage(v_settlement.driver_id,v_item_date,v_settlement.currency_code) end$new$);
 if (length(f)-length(replace(f,$old$||jsonb_build_object('agreement_id',v_agreement->'id');$old$,'')))/length($old$||jsonb_build_object('agreement_id',v_agreement->'id');$old$)<>2 then raise exception '0086 replacement mismatch';end if;
 f:=replace(f,$old$||jsonb_build_object('agreement_id',v_agreement->'id');$old$,$new$||jsonb_build_object('agreement_id',v_agreement->'id')||elara_private.agreement_selection_snapshot(v_agreement);$new$);
 execute f;
end $patch$;

commit;
