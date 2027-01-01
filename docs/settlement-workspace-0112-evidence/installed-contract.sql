select
 (select count(*)::integer from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname,p.proname) in (('public','list_settlement_workspace_0112'),('elara_private','settlement_workspace_class_0112'))
   and p.proconfig=array['search_path=pg_catalog'] and p.provolatile in('s','i')) protected_read_functions,
 has_function_privilege('authenticated','public.list_settlement_workspace_0112(text,integer,integer,text,uuid,text,text,text,text,integer,integer)','EXECUTE') authenticated_entry,
 has_function_privilege('anon','public.list_settlement_workspace_0112(text,integer,integer,text,uuid,text,text,text,text,integer,integer)','EXECUTE') anonymous_entry,
 has_function_privilege('service_role','public.list_settlement_workspace_0112(text,integer,integer,text,uuid,text,text,text,text,integer,integer)','EXECUTE') service_entry,
 md5((select prosrc from pg_proc where oid='public.generate_monthly_period_0107(date,text,uuid,boolean)'::regprocedure)) generator_body;
