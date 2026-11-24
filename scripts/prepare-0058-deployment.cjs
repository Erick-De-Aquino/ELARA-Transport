'use strict';
// Offline artifact preparation only. No database or network client.
const fs=require('node:fs'),crypto=require('node:crypto');
const sourcePath='supabase/migrations/0058_operation_scope.sql',manifestPath='docs/0058-local-manifest.json';
const source=fs.readFileSync(sourcePath,'utf8'),m=JSON.parse(fs.readFileSync(manifestPath));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),lit=s=>"'"+s.replaceAll("'","''")+"'";
const pinned='57cf8aaf96abf4e1fd0e68cf93a0a74f1b4661dab786b7917f158b16beb0e4b6';
if(sha(source)!==pinned||m.sql_sha256!==pinned)throw Error('0058 source mismatch');
for(const [p,h]of [...Object.entries(m.inputs).map(([p,h])=>['supabase/migrations/'+p,h]),...Object.entries(m.sources)])if(sha(fs.readFileSync(p))!==h)throw Error('0058 dependency mismatch');
const counts=JSON.parse(fs.readFileSync('docs/0058-classification-counts.json'));
let body=source.replace(/^begin;\r?\n/m,'');if(body===source||!/^commit;\s*$/m.test(body.slice(-20)))throw Error('Unexpected outer transaction');body=body.replace(/\r?\ncommit;\s*$/,'\n');
const version='20261122005800',name='0058_operation_scope';
const signatureValues=m.functions.map(f=>'('+lit(f.signature)+','+lit(f.after)+')').join(',\n');
const countValues=m.tables.map(t=>'('+lit(t)+','+Object.values(counts.entities['public.'+t]).reduce((a,b)=>a+b,0)+')').join(',\n');
const baselineTables=[...m.tables.map(t=>'public.'+t),'auth.users','auth.identities','public.app_users','public.user_roles','public.user_driver_links','public.audit_logs'];
const fingerprints=baselineTables.map(t=>"select "+lit(t)+" name,count(*)::bigint n,md5(coalesce(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text collate \"C\"),'')) h from "+t+' t').join('\nunion all\n');
const snapshot="select md5(string_agg(name||':'||n||':'||h,',' order by name)) from ("+fingerprints+") x";
const fixed="select md5(string_agg(n.nspname||'.'||p.proname||':'||p.prosrc||':'||coalesce(p.proacl::text,'')||':'||p.proowner::text,',' order by n.nspname,p.proname)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','elara_private') and p.proname in("+m.fixed0057.map(lit).join(',')+")";
const guard=`do $pre_0058$ declare r record; actual bigint; begin
 if current_user<>'postgres' then raise exception '0058 requires the postgres deployment role' using errcode='42501'; end if;
 if current_database()<>'postgres' and current_database() not like 'elara_%' then raise exception 'Unexpected database'; end if;
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261117005600') or not exists(select 1 from supabase_migrations.schema_migrations where version='20261120005700') then raise exception '0056/0057 dependency absent'; end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version like '%005800') or exists(select 1 from pg_namespace where nspname='elara_scoped') then raise exception '0058 already installed or conflicting objects'; end if;
 if exists(select 1 from elara_private.user_admin_rollout) then raise exception '0057 must remain disabled'; end if;
 for r in select * from (values ${countValues}) x(table_name,n) loop
  execute format('select count(*) from public.%I',r.table_name) into actual;
  if actual<>r.n then raise exception 'Unapproved row-count drift: %',r.table_name; end if;
 end loop;
 perform set_config('elara.install0058.before_data',(${snapshot}),true);
 perform set_config('elara.install0058.fixed0057',(${fixed}),true);
end $pre_0058$;
`;
const post=`do $post_0058$ begin
 if (${snapshot}) is distinct from current_setting('elara.install0058.before_data') then raise exception 'Existing rows changed during installation'; end if;
 if (${fixed}) is distinct from current_setting('elara.install0058.fixed0057') then raise exception '0057 contract changed'; end if;
 if (select enabled from elara_private.operation_scope_state where singleton) is distinct from false then raise exception 'Installation must remain inert'; end if;
 if (select count(*) from elara_private.operation_origin)<>401 or exists(select 1 from elara_private.operation_origin where origin<>'pending') or exists(select 1 from elara_private.operation_openings) then raise exception 'Unexpected initial classification/opening'; end if;
 if exists(select 1 from (values ${signatureValues}) x(signature,digest) where encode(extensions.digest((select prosrc from pg_proc where oid=x.signature::regprocedure),'sha256'),'hex') is distinct from x.digest) then raise exception '0058 routine postcheck failed'; end if;
 if (select count(*) from pg_views where schemaname='elara_scoped')<>55 then raise exception 'Scoped views missing'; end if;
 if has_function_privilege('authenticated','elara_private.activate_operation_scope(text)','execute') or has_function_privilege('service_role','elara_private.activate_operation_scope(text)','execute') or has_function_privilege('anon','elara_private.activate_operation_scope(text)','execute') then raise exception 'Activation grant unsafe'; end if;
 if exists(select 1 from elara_private.user_admin_rollout) then raise exception '0057 enabled unexpectedly'; end if;
 if (select count(*) from supabase_migrations.schema_migrations where version='${version}' and name='${name}')<>1 then raise exception 'Migration registry mismatch'; end if;
end $post_0058$;
`;
const artifact=`-- PREPARED ONLY; separate owner authorization required before production use.
-- Source SHA-256: ${pinned}; source body unchanged except removal of outer BEGIN/COMMIT.
begin;
set local search_path=public,extensions;
set local timezone='UTC';
set local lock_timeout='5s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(580058,0);
${guard}
${body}
insert into supabase_migrations.schema_migrations(version,name,statements) values(${lit(version)},${lit(name)},array[${lit(source)}]::text[]);
${post}
notify pgrst, 'reload schema';
commit;
`;
const artifactPath='docs/0058-atomic-deployment.sql';
fs.writeFileSync(artifactPath,artifact);
const out={status:'PREPARED_NOT_AUTHORIZED',project_ref:'pfdvehcyauoncxeolcjc',version,name,source_sha256:pinned,source_manifest_sha256:sha(fs.readFileSync(manifestPath)),classification_counts_sha256:sha(fs.readFileSync('docs/0058-classification-counts.json')),artifact_sha256:sha(artifact),artifact:artifactPath,expected_initial_origin_rows:401,expected_tables:55,enabled:false,locks:{lock_timeout:'5s',statement_timeout:'60s'}};
fs.writeFileSync(artifactPath+'.manifest.json',JSON.stringify(out,null,2)+'\n');console.log(JSON.stringify(out));
