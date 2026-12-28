-- 0108: require an explicit audited justification for approval from review.
-- No tables, policies, grants, economic calculations or payment operations change.
begin;
set local lock_timeout='3s';
set local statement_timeout='8s';
set local search_path=pg_catalog,public,extensions;
do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='public.approve_monthly_settlements(jsonb,date,uuid,boolean)'::regprocedure)<>'8d5a09ac6fa99fc59e21cf6849392cd8' then raise exception '0108 dependency drift: public.approve_monthly_settlements';end if;
 select pg_get_functiondef('public.approve_monthly_settlements(jsonb,date,uuid,boolean)'::regprocedure) into f;
 f:=replace(f,$needle$elsif st.status='in_review' and not public.rls_is_superadmin() then why:='superadmin_required';$needle$,$replacement$elsif st.status='in_review' and not public.rls_is_superadmin() then why:='superadmin_required';
  elsif st.status='in_review' and (nullif(btrim(x->>'review_reason'),'') is null or length(x->>'review_reason')>1000 or x->>'review_reason' ~ '<[[:alpha:]/][^>]*>') then why:='review_reason_required';$replacement$);
 f:=replace(f,$needle$'Monthly settlement approved without cash reservation.',jsonb_build_object$needle$,$replacement$case when old_row->>'status'='in_review' then btrim(x->>'review_reason') else 'Monthly settlement approved without cash reservation.' end,jsonb_build_object$replacement$);
 execute f;
 if (select md5(prosrc) from pg_proc where oid='public.approve_monthly_settlements(jsonb,date,uuid,boolean)'::regprocedure)<>'a0d11eeaad12498a3cb6cee49f435c5e' then raise exception '0108 patch mismatch';end if;
end $patch$;
do $patch$ declare f text;begin
 if (select md5(prosrc) from pg_proc where oid='public.change_monthly_complementary(uuid,bigint,text,text,uuid,boolean)'::regprocedure)<>'3dfd78512c1dc579ead648792656d3f2' then raise exception '0108 dependency drift: public.change_monthly_complementary';end if;
 select pg_get_functiondef('public.change_monthly_complementary(uuid,bigint,text,text,uuid,boolean)'::regprocedure) into f;
 f:=replace(f,$needle$if p_action not in('review','approve','review_note') then$needle$,$replacement$if c.status='in_review' then perform public.require_superadmin_user();end if;
 if p_action='approve' and c.status='in_review' and (nullif(btrim(p_reason),'') is null or length(p_reason)>1000 or p_reason ~ '<[[:alpha:]/][^>]*>') then raise exception 'Review resolution reason required.' using errcode='22023';end if;
 if p_action not in('review','approve','review_note') then$replacement$);
 execute f;
 if (select md5(prosrc) from pg_proc where oid='public.change_monthly_complementary(uuid,bigint,text,text,uuid,boolean)'::regprocedure)<>'7f2d517279b8c859e81b93b959d67f36' then raise exception '0108 patch mismatch';end if;
end $patch$;
notify pgrst,'reload schema';
commit;
