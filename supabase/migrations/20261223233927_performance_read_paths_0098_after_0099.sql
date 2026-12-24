-- 0098 compatible with installed 0099. Local replacement of the unpublished candidate.
-- All 25 former SELECT optimizations are already covered by 0099; guard, never rewrite.
-- Only a bounded administrative read RPC is added. No financial DML or session cache.
begin;
set local lock_timeout='3s';
set local statement_timeout='8s';
set local search_path=pg_catalog,public,extensions;

do $guard$ begin
 if to_regprocedure('public.get_initial_service_assignment_options_v2(text)') is null then raise exception '0097 required.';end if;
 if to_regprocedure('elara_private.current_driver_service_ids_0099()') is null or to_regprocedure('elara_private.current_driver_customer_ids_0099()') is null then raise exception '0099 required.';end if;
 if not exists(select 1 from pg_catalog.pg_proc p where p.oid='public.current_auth_session_id()'::regprocedure and p.proowner='postgres'::regrole and p.provolatile='s' and p.prosecdef=true and p.proconfig is not distinct from array['search_path=pg_catalog']::text[] and md5(replace(p.prosrc,chr(13),''))='65cf3be7e60ae160ef3ff324a3f44526') then raise exception 'Unexpected 0099 security helper: current_auth_session_id';end if;
 if not exists(select 1 from pg_catalog.pg_proc p where p.oid='public.current_app_user_id()'::regprocedure and p.proowner='postgres'::regrole and p.provolatile='s' and p.prosecdef=false and p.proconfig is not distinct from array['search_path=pg_catalog']::text[] and md5(replace(p.prosrc,chr(13),''))='915e0f250888189b7c1fad40a80946b7') then raise exception 'Unexpected 0099 security helper: current_app_user_id';end if;
 if not exists(select 1 from pg_catalog.pg_proc p where p.oid='public.rls_is_admin()'::regprocedure and p.proowner='postgres'::regrole and p.provolatile='s' and p.prosecdef=true and p.proconfig is not distinct from array['search_path=public']::text[] and md5(replace(p.prosrc,chr(13),''))='e6caaa532e825e8d86b0b28d56d179e6') then raise exception 'Unexpected 0099 security helper: rls_is_admin';end if;
 if not exists(select 1 from pg_catalog.pg_proc p where p.oid='public.rls_is_superadmin()'::regprocedure and p.proowner='postgres'::regrole and p.provolatile='s' and p.prosecdef=true and p.proconfig is not distinct from array['search_path=public']::text[] and md5(replace(p.prosrc,chr(13),''))='5a71d857fac87d45507fc8d4083a127d') then raise exception 'Unexpected 0099 security helper: rls_is_superadmin';end if;
 if not exists(select 1 from pg_catalog.pg_proc p where p.oid='public.rls_current_app_user_id()'::regprocedure and p.proowner='postgres'::regrole and p.provolatile='s' and p.prosecdef=true and p.proconfig is not distinct from array['search_path=public']::text[] and md5(replace(p.prosrc,chr(13),''))='40ba28459af6949fecb1272abbfb6180') then raise exception 'Unexpected 0099 security helper: rls_current_app_user_id';end if;
 if not exists(select 1 from pg_catalog.pg_proc p where p.oid='public.rls_current_driver_id()'::regprocedure and p.proowner='postgres'::regrole and p.provolatile='s' and p.prosecdef=true and p.proconfig is not distinct from array['search_path=public']::text[] and md5(replace(p.prosrc,chr(13),''))='82ebfb80df3b8c09f5e5ee5683e79c8e') then raise exception 'Unexpected 0099 security helper: rls_current_driver_id';end if;
end $guard$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.app_sessions'::regclass and p.polname='app_sessions_select_own' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='((app_user_id = ( SELECT rls_current_app_user_id() AS rls_current_app_user_id)) AND (auth_user_id = auth.uid()))') then raise exception 'Unexpected 0099 policy: app_sessions.app_sessions_select_own';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.app_sessions'::regclass and p.polname='app_sessions_select_superadmin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_superadmin() AS rls_is_superadmin)') then raise exception 'Unexpected 0099 policy: app_sessions.app_sessions_select_superadmin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.app_users'::regclass and p.polname='app_users_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: app_users.app_users_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.app_users'::regclass and p.polname='app_users_select_own' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(id = ( SELECT rls_current_app_user_id() AS rls_current_app_user_id))') then raise exception 'Unexpected 0099 policy: app_users.app_users_select_own';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.companies'::regclass and p.polname='companies_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.company_id = companies.id) AND (c.id IN ( SELECT elara_private.current_driver_customer_ids_0099() AS current_driver_customer_ids_0099))))))') then raise exception 'Unexpected 0099 policy: companies.companies_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.customers'::regclass and p.polname='customers_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (id IN ( SELECT elara_private.current_driver_customer_ids_0099() AS current_driver_customer_ids_0099)))') then raise exception 'Unexpected 0099 policy: customers.customers_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.driver_vehicle_assignments'::regclass and p.polname='driver_vehicle_assignments_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (driver_id = ( SELECT rls_current_driver_id() AS rls_current_driver_id)))') then raise exception 'Unexpected 0099 policy: driver_vehicle_assignments.driver_vehicle_assignments_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.drivers'::regclass and p.polname='drivers_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (id = ( SELECT rls_current_driver_id() AS rls_current_driver_id)))') then raise exception 'Unexpected 0099 policy: drivers.drivers_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.persons'::regclass and p.polname='persons_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: persons.persons_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.persons'::regclass and p.polname='persons_select_own_driver' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(id = ( SELECT app_users.person_id
   FROM app_users
  WHERE (app_users.id = ( SELECT rls_current_app_user_id() AS rls_current_app_user_id))))') then raise exception 'Unexpected 0099 policy: persons.persons_select_own_driver';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.receivable_allocations'::regclass and p.polname='receivable_allocations_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: receivable_allocations.receivable_allocations_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.receivables'::regclass and p.polname='receivables_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: receivables.receivables_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.roles'::regclass and p.polname='roles_select_active_authenticated' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='((is_active = true) AND (( SELECT rls_current_app_user_id() AS rls_current_app_user_id) IS NOT NULL))') then raise exception 'Unexpected 0099 policy: roles.roles_select_active_authenticated';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.roles'::regclass and p.polname='roles_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: roles.roles_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.service_assignments'::regclass and p.polname='service_assignments_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (driver_id = ( SELECT rls_current_driver_id() AS rls_current_driver_id)))') then raise exception 'Unexpected 0099 policy: service_assignments.service_assignments_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.service_closures'::regclass and p.polname='service_closures_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (service_id IN ( SELECT elara_private.current_driver_service_ids_0099() AS current_driver_service_ids_0099)))') then raise exception 'Unexpected 0099 policy: service_closures.service_closures_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.service_financials'::regclass and p.polname='service_financials_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: service_financials.service_financials_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.service_locations'::regclass and p.polname='service_locations_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (service_id IN ( SELECT elara_private.current_driver_service_ids_0099() AS current_driver_service_ids_0099)))') then raise exception 'Unexpected 0099 policy: service_locations.service_locations_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.service_payments'::regclass and p.polname='service_payments_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: service_payments.service_payments_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.service_status_history'::regclass and p.polname='service_status_history_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (service_id IN ( SELECT elara_private.current_driver_service_ids_0099() AS current_driver_service_ids_0099)))') then raise exception 'Unexpected 0099 policy: service_status_history.service_status_history_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.services'::regclass and p.polname='services_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (id IN ( SELECT elara_private.current_driver_service_ids_0099() AS current_driver_service_ids_0099)))') then raise exception 'Unexpected 0099 policy: services.services_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.user_driver_links'::regclass and p.polname='user_driver_links_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR (driver_id = ( SELECT rls_current_driver_id() AS rls_current_driver_id)) OR (user_id = ( SELECT rls_current_app_user_id() AS rls_current_app_user_id)))') then raise exception 'Unexpected 0099 policy: user_driver_links.user_driver_links_select';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.user_roles'::regclass and p.polname='user_roles_select_admin' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='( SELECT rls_is_admin() AS rls_is_admin)') then raise exception 'Unexpected 0099 policy: user_roles.user_roles_select_admin';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.user_roles'::regclass and p.polname='user_roles_select_own' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(user_id = ( SELECT rls_current_app_user_id() AS rls_current_app_user_id))') then raise exception 'Unexpected 0099 policy: user_roles.user_roles_select_own';end if;
end $policy$;

do $policy$ begin
 if not exists(select 1 from pg_catalog.pg_policy p where p.polrelid='public.vehicles'::regclass and p.polname='vehicles_select' and p.polcmd='r' and p.polpermissive=true and p.polroles=array['authenticated'::regrole::oid] and p.polwithcheck is null and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='(( SELECT rls_is_admin() AS rls_is_admin) OR rls_driver_can_access_vehicle(id))') then raise exception 'Unexpected 0099 policy: vehicles.vehicles_select';end if;
end $policy$;

-- Summary only; the existing detail/payment RPC and all economic calculations remain unchanged.
create function public.get_service_financial_close_summaries(p_service_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $summary$
declare result jsonb;
begin
 perform public.require_admin_user();
 if not elara_private.operation_scope_enabled() then raise exception 'REAL context required.' using errcode='42501';end if;
 if p_service_ids is null or cardinality(p_service_ids)<1 or cardinality(p_service_ids)>100
  or array_position(p_service_ids,null) is not null
  or cardinality(p_service_ids)<>(select count(distinct id) from unnest(p_service_ids) id) then
  raise exception 'One to 100 distinct service IDs required.' using errcode='22023';end if;
 select jsonb_build_object('contract','0098','items',coalesce(jsonb_agg(jsonb_build_object(
  'service_id',s.id,'financial_close',case when receipt.value is null then 'pending' else 'resolved' end,
  'no_charge',f.pricing_status='finalized' and f.total_amount=0) order by s.id),'[]'::jsonb)) into result
 from elara_scoped.services s
 left join elara_scoped.service_financials f on f.service_id=s.id
 left join lateral (select a.metadata->'result' value from public.audit_logs a where a.entity_id=s.id
  and a.metadata->>'financial_contract'='0050' and a.metadata->>'initial_close'='true' limit 1) receipt on true
 where s.id=any(p_service_ids) and s.deleted_at is null;
 if jsonb_array_length(result->'items')<>cardinality(p_service_ids) then
  raise exception 'Service unavailable.' using errcode='23503';end if;
 return result;
end $summary$;
alter function public.get_service_financial_close_summaries(uuid[]) owner to postgres;
revoke all on function public.get_service_financial_close_summaries(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.get_service_financial_close_summaries(uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
