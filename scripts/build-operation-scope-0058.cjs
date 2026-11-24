'use strict';
// Generates a reviewable, hash-pinned overlay from the LOCAL schema through 0057.
// No network, no Supabase client, no remote credentials.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {rewrite,tokens}=require('./operation-scope-sql.cjs');
const structural=new Set(['human_code_counters','app_users','roles','user_roles','app_sessions','user_driver_links','vehicle_document_types','vehicle_status_reasons','expense_categories','settlement_rules','incident_categories','app_settings','app_setting_history','configurable_catalogs','configurable_catalog_items','audit_logs']);
// 0057 is immutable, including its replacement 0051 entry points.
const fixed0057=new Set(['user_admin_version','user_admin_dependency','user_admin_rollout_lock','user_admin_operation_enabled','user_admin_driver_revocations','user_admin_driver_attempt_current','admin_begin_driver_portal_access','admin_link_driver_portal_access','user_admin_actor','user_admin_lock','user_admin_receipt','admin_get_user_control','admin_get_user_request','admin_manage_user','admin_prepare_user_invitation','admin_claim_user_invitation','admin_complete_user_invitation']);
const quote=s=>"'"+s.replaceAll("'","''")+"'";
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
async function generate(db){
 const tables=(await db.query("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by c.relname")).rows.map(r=>r.relname).filter(t=>!structural.has(t));
 const names=new Set(tables);let sql=fs.readFileSync(path.join(__dirname,'operation-scope-0058-base.sql'),'utf8');
 const manifest={format:'elara.operation-scope.v1',tables,structural:[...structural],functions:[],views:[],fixed0057:[...fixed0057]};
 for(const t of tables){
  if(!/^[a-z_]+$/.test(t))throw Error('Unexpected table');
  sql+=`\ninsert into elara_private.operation_origin(table_name,row_id) select '${t}',id from public.${t};
create view elara_scoped.${t} with(security_invoker=true) as select * from public.${t} where elara_private.operation_row_visible('${t}',id);
grant select on elara_scoped.${t} to authenticated;
create policy operation_scope_real_only on public.${t} as restrictive for select to authenticated using(elara_private.operation_row_visible('${t}',id));
create trigger zz_operation_scope_guard before insert or update or delete on public.${t} for each row execute function elara_private.operation_write_guard();\n`;
 }
 const funcs=(await db.query("select p.oid::regprocedure::text signature,n.nspname schema,p.proname,p.prosrc,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname in('public','elara_private') and l.lanname in('sql','plpgsql') order by 1")).rows;
 for(const f of funcs){
  if(fixed0057.has(f.proname))continue;
  let changed=rewrite(f.prosrc,names);
  if(f.proname==='get_admin_cash_remittances'){
   // A filtered view does not carry the table PK's GROUP BY functional dependency.
   // These columns are already determined by remittance.id; amounts/joins stay intact.
   const grouping=/group by\s+remittance\.id,/gi;
   if([...changed.matchAll(grouping)].length!==1)throw Error('Remittance grouping dependency drift');
   const columns=['human_code','status','driver_id','source_cash_account_id','destination_cash_account_id','currency_code','declared_amount','verified_amount','prepared_at','submitted_at','received_at','verified_at','cancelled_at','created_at'];
   changed=changed.replace(grouping,'group by\n        remittance.id,\n        '+columns.map(c=>'remittance.'+c).join(',\n        ')+',');
  }
  if(f.proname==='control_0051_request')changed=changed.replace('\nbegin\n',`\nbegin
 if elara_private.operation_scope_enabled() and p_scope='access' and (
  (p_args->>'driver' is not null and not elara_private.operation_row_visible('drivers',(p_args->>'driver')::uuid))
  or exists(select 1 from public.audit_logs b where b.metadata->>'control_contract'='0051' and b.metadata->>'request_key'=p_key::text and b.metadata->>'phase'='begin' and not elara_private.operation_row_visible('drivers',b.entity_id))) then
  raise exception 'QA driver access cannot be prepared or replayed in real operation.' using errcode='23514';
 end if;\n`);
  if(changed===f.prosrc)continue;
  if(tokens(f.prosrc).some(t=>t.word==='execute'))throw Error('Dynamic SQL requires explicit review: '+f.signature);
  if(!f.definition.includes(f.prosrc))throw Error('Cannot locate function source');
  // Preserve signature, volatility, SECURITY DEFINER, search_path, owner and ACL.
  sql+=`\ndo $pin$ begin if md5((select prosrc from pg_proc where oid=${quote(f.signature)}::regprocedure))<>${quote(crypto.createHash('md5').update(f.prosrc).digest('hex'))} then raise exception '0058 function dependency drift: %',${quote(f.signature)}; end if; end $pin$;\n`;
  sql+=f.definition.replace(f.prosrc,()=>changed)+';\n';
  manifest.functions.push({signature:f.signature,before:hash(f.prosrc),after:hash(changed)});
 }
 const views=(await db.query("select c.oid::regclass::text name,pg_get_viewdef(c.oid) definition from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','elara_private') and c.relkind='v' order by 1")).rows;
 for(const v of views){const changed=rewrite(v.definition,names);if(changed===v.definition)continue;
  sql+=`\ndo $pin$ begin if md5(pg_get_viewdef(${quote(v.name)}::regclass))<>${quote(crypto.createHash('md5').update(v.definition).digest('hex'))} then raise exception '0058 view dependency drift: %',${quote(v.name)}; end if; end $pin$;\n`;
  sql+=`create or replace view ${v.name} as ${changed}\n`;manifest.views.push({name:v.name,before:hash(v.definition),after:hash(changed)});}
 sql+=`\n-- A historical driver identity cannot be linked to a new operational account.
create function elara_private.operation_link_guard() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin if elara_private.operation_scope_enabled() and new.status='active' and not elara_private.operation_row_visible('drivers',new.driver_id) then raise exception 'Real driver required.' using errcode='23514'; end if; return new; end $$;
revoke all on function elara_private.operation_link_guard() from public,anon,authenticated,service_role;
create trigger zz_operation_link_guard before insert or update on public.user_driver_links for each row execute function elara_private.operation_link_guard();
commit;\n`;
 manifest.sql_sha256=hash(sql);
 manifest.inputs=Object.fromEntries(fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')&&Number(f.slice(0,4))<58).sort().map(f=>[f,hash(fs.readFileSync(path.join('supabase/migrations',f)))]));
 manifest.sources=Object.fromEntries(['scripts/operation-scope-0058-base.sql','scripts/operation-scope-sql.cjs','scripts/build-operation-scope-0058.cjs','src/js/supabase.js','src/js/operational-data.js','src/js/reports.js'].map(f=>[f,hash(fs.readFileSync(f))]));
 fs.writeFileSync('supabase/migrations/0058_operation_scope.sql',sql);
 fs.writeFileSync('docs/0058-local-manifest.json',JSON.stringify(manifest,null,2)+'\n');
 return {tables:tables.length,functions:manifest.functions.length,views:manifest.views.length,sql_sha256:manifest.sql_sha256};
}
async function bootstrap(db){const old=require('../tests/company-contacts-0056-harness.cjs');await old.bootstrap(db);await db.exec(old.migration);await db.exec("alter table auth.users add column invited_at timestamptz; create function auth.role() returns text language sql stable as $$ select coalesce(auth.jwt()->>'role','authenticated') $$");await db.exec(fs.readFileSync('supabase/migrations/0057_admin_users.sql','utf8'));}
if(require.main===module)(async()=>{const runtime=process.env.ELARA_PGLITE_ROOT;if(!runtime)throw Error('ELARA_PGLITE_ROOT required (local runtime only)');const {PGlite}=require(path.join(runtime,'@electric-sql/pglite'));const {pgcrypto}=require(path.join(runtime,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs'));const {btree_gist}=require(path.join(runtime,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{await bootstrap(db);console.log(JSON.stringify(await generate(db)));await db.exec(fs.readFileSync('supabase/migrations/0058_operation_scope.sql','utf8'));console.log('0058 local install: PASS');}finally{await db.close();}})().catch(e=>{console.error(JSON.stringify({message:e.message,position:e.position,internalPosition:e.internalPosition,internalQuery:e.internalQuery,where:e.where}));process.exitCode=1;});
module.exports={generate,bootstrap};
