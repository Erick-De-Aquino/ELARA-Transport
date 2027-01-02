select
 (select count(*)=1 from pg_proc where oid='public.get_cash_custody_overview_0113(text,integer,integer)'::regprocedure and prosecdef and provolatile='s' and proconfig=array['search_path=pg_catalog']) protected_reader,
 has_function_privilege('authenticated','public.get_cash_custody_overview_0113(text,integer,integer)','EXECUTE') authenticated_entry,
 has_function_privilege('anon','public.get_cash_custody_overview_0113(text,integer,integer)','EXECUTE') anonymous_entry,
 has_function_privilege('service_role','public.get_cash_custody_overview_0113(text,integer,integer)','EXECUTE') service_entry,
 (select md5(prosrc) from pg_proc where oid='public.generate_monthly_period_0107(date,text,uuid,boolean)'::regprocedure) generator_body;
