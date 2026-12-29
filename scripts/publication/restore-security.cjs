'use strict';
const assert=require('node:assert/strict'),cat=require('./catalog.cjs'),{canonical,qid,literal}=require('./core.cjs');
const scope="n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp_%'";
const objects=`select 'schema' kind,n.oid,'pg_namespace'::regclass classid,n.nspname schema,n.nspname name,'' args,n.nspowner ownerid,n.nspacl acl,'n'::"char" aclkind from pg_namespace n where ${scope}
union all select 'function',p.oid,'pg_proc'::regclass,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),p.proowner,p.proacl,'f'::"char" from pg_proc p join pg_namespace n on n.oid=p.pronamespace where ${scope} and p.prokind='f'
union all select case when p.relkind='S' then 'sequence' when p.relkind='v' then 'view' when p.relkind='m' then 'materialized view' else 'table' end,p.oid,'pg_class'::regclass,n.nspname,p.relname,'',p.relowner,p.relacl,case when p.relkind='S' then 's'::"char" else 'r'::"char" end from pg_class p join pg_namespace n on n.oid=p.relnamespace where ${scope} and p.relkind in('r','p','v','m','S')`;
const grantSql=expr=>`(select coalesce(jsonb_agg(jsonb_build_object('grantor',pg_get_userbyid(a.grantor),'grantee',case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,'privilege',a.privilege_type,'grantable',a.is_grantable) order by pg_get_userbyid(a.grantor),pg_get_userbyid(a.grantee),a.privilege_type,a.is_grantable),'[]') from aclexplode(${expr}) a)`;
const sorted=a=>[...a].sort((a,b)=>canonical(a).localeCompare(canonical(b)));
const key=o=>canonical([o.kind,o.schema,o.name,o.args||'']);
async function capture(c,schema){
 assert.equal((await c.query("select current_setting('transaction_read_only') value")).rows[0].value,'on','READ_ONLY_SECURITY_CAPTURE_REQUIRED');
 const extensions=await cat.rows(c,`select e.extname name,n.nspname schema,pg_get_userbyid(e.extowner) owner,e.extversion version,e.extrelocatable relocatable,(select coalesce(jsonb_agg(x.extname order by x.extname),'[]') from pg_depend d join pg_extension x on x.oid=d.refobjid where d.classid='pg_extension'::regclass and d.objid=e.oid and d.refclassid='pg_extension'::regclass and d.deptype='n') requires from pg_extension e join pg_namespace n on n.oid=e.extnamespace`);
 const inventory=await cat.rows(c,`with o as (${objects}) select o.kind,o.schema,o.name,o.args,pg_get_userbyid(o.ownerid) owner,o.acl is null acl_is_null,${grantSql('coalesce(o.acl,acldefault(o.aclkind,o.ownerid))')} grants,${grantSql('o.acl')} explicit_grants,(select jsonb_agg(jsonb_build_object('type',i.privtype,'grants',${grantSql('i.initprivs')})) from pg_init_privs i where i.classoid=o.classid and i.objoid=o.oid and i.objsubid=0) initial,(select e.extname from pg_depend d join pg_extension e on e.oid=d.refobjid where d.classid=o.classid and d.objid=o.oid and d.refclassid='pg_extension'::regclass and d.deptype='e') extension from o`);
 const allowed=`case o.aclkind when 'f' then has_function_privilege(r.oid,o.oid,p.privilege) when 'n' then has_schema_privilege(r.oid,o.oid,p.privilege) when 's' then has_sequence_privilege(r.oid,o.oid,p.privilege) else has_table_privilege(r.oid,o.oid,p.privilege) end`;
 const effective=await cat.rows(c,`with o as (${objects}) select o.kind,o.schema,o.name,o.args,r.rolname role,has_schema_privilege(r.oid,o.schema,'USAGE') schema_usage,(select jsonb_agg(jsonb_build_object('privilege',p.privilege,'allowed',${allowed},'grantable',${allowed.replaceAll('p.privilege',"p.privilege||' WITH GRANT OPTION'")}) order by p.privilege) from unnest(case o.aclkind when 'f' then array['EXECUTE'] when 'n' then array['USAGE','CREATE'] when 's' then array['SELECT','UPDATE','USAGE'] else array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] end) p(privilege)) permissions from o cross join pg_roles r`);
 const columns=await cat.rows(c,`select n.nspname schema,t.relname name,a.attname column,r.rolname role,(select jsonb_agg(jsonb_build_object('privilege',p.privilege,'allowed',has_column_privilege(r.oid,t.oid,a.attnum,p.privilege),'grantable',has_column_privilege(r.oid,t.oid,a.attnum,p.privilege||' WITH GRANT OPTION')) order by p.privilege) from unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p(privilege)) permissions from pg_attribute a join pg_class t on t.oid=a.attrelid join pg_namespace n on n.oid=t.relnamespace cross join pg_roles r where ${scope} and a.attnum>0 and not a.attisdropped and a.attacl is not null`);
 const database=await cat.rows(c,`select d.datname name,pg_get_userbyid(d.datdba) owner,${grantSql("coalesce(d.datacl,acldefault('d',d.datdba))")} grants from pg_database d where d.datname=current_database()`);
 const vaultPresent=(await c.query("select to_regclass('vault.secrets') is not null present")).rows[0].present;
 const managed={vault_secret_rows:vaultPresent?(await c.query('select count(*)::int n from vault.secrets')).rows[0].n:0};
 return {format:1,schema,extensions:sorted(extensions),objects:sorted(inventory),effective:sorted(effective),columns:sorted(columns),database:sorted(database),managed};
}
function differences(source,restored){
 assert(source?.format===1&&restored?.format===1,'SECURITY_CAPSULE_REQUIRED');
 const differences=[];
 const sets=(section,a,b)=>{const left=new Map(a.map(x=>[canonical(x),x])),right=new Map(b.map(x=>[canonical(x),x]));const missing=[...left].filter(([k])=>!right.has(k)).map(([,v])=>v),unexpected=[...right].filter(([k])=>!left.has(k)).map(([,v])=>v);if(missing.length||unexpected.length)differences.push({section,missing,unexpected});};
 for(const section of Object.keys(cat.queries))sets('catalog.'+section,cat.normalized(source.schema)[section],cat.normalized(restored.schema)[section]);
 for(const section of ['extensions','effective','columns','database'])sets(section,source[section],restored[section]);
 if(canonical(source.managed)!==canonical(restored.managed))differences.push({section:'managed',missing:[source.managed],unexpected:[restored.managed]});
 sets('object_security',source.objects.map(({kind,schema,name,args,owner,grants,extension})=>({kind,schema,name,args,owner,grants:sorted(grants),extension})),restored.objects.map(({kind,schema,name,args,owner,grants,extension})=>({kind,schema,name,args,owner,grants:sorted(grants),extension})));
 // ACL NULL versus an explicit native default is representational. Initial
 // privileges are provenance: SQL GRANT cannot recreate pg_init_privs. Retain
 // every difference; it is admissible only after ALL current security agrees.
 const provenance=[];
 const map=new Map(restored.objects.map(o=>[key(o),o]));
 for(const o of source.objects){const r=map.get(key(o));if(r&&canonical({initial:o.initial,acl_is_null:o.acl_is_null})!==canonical({initial:r.initial,acl_is_null:r.acl_is_null}))provenance.push({object:key(o),source:{initial:o.initial,acl_is_null:o.acl_is_null},restored:{initial:r.initial,acl_is_null:r.acl_is_null}});}
 return {pass:differences.length===0,differences,provenance,objects:source.objects.length,effective_rows:source.effective.length,initial_metadata_equivalent:provenance.length===0,method:'native-current-security-exact-with-retained-initial-provenance'};
}
function verify(source,restored){const result=differences(source,restored);if(!result.pass)throw Object.assign(Error('RESTORE_SECURITY_NOT_EQUIVALENT'),{code:'RESTORE_SECURITY_NOT_EQUIVALENT',securityEvidence:result});return result;}
function target(o){if(o.kind==='database')return 'DATABASE '+qid(o.name);const qualified=qid(o.schema)+'.'+qid(o.name);return o.kind==='schema'?'SCHEMA '+qid(o.name):o.kind==='function'?'FUNCTION '+qualified+'('+o.args+')':(o.kind==='materialized view'?'TABLE':o.kind==='view'?'TABLE':o.kind.toUpperCase())+' '+qualified;}
const privileges=new Set(['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN','USAGE','CREATE','EXECUTE','CONNECT','TEMPORARY']);
function requireIsolated(c){const docker=require('./docker.cjs');assert(c instanceof docker.SocketClient,'ISOLATED_RESTORE_CONNECTION_REQUIRED');assert.equal(docker.run(['inspect',c.container,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none','ISOLATION_REQUIRED');assert(['null','{}'].includes(docker.run(['inspect',c.container,'--format','{{json .HostConfig.PortBindings}}']).toString().trim()),'NO_PUBLIC_RESTORE_PORTS');}
// Only supported SQL, only on the fresh isolated clone. No system-catalog DML.
async function reconcile(c,source){
 requireIsolated(c);
 assert(source?.format===1,'SECURITY_CAPSULE_REQUIRED');
 const actual=await cat.capture(c);const owners=new Map();for(const o of source.objects){const rows=o.kind==='schema'?actual.schemas: o.kind==='function'?actual.functions:actual.relations;const r=rows.find(r=>(r.schema||r.name)===o.schema&&r.name===o.name&&(o.kind!=='function'||r.args===o.args));assert(r,'RESTORE_OBJECT_MISSING '+key(o));if(r.owner!==o.owner)owners.set(key(o),o);}
 for(const o of owners.values())await c.query('alter '+(o.kind==='view'?'VIEW':o.kind==='materialized view'?'MATERIALIZED VIEW':o.kind.toUpperCase())+' '+(o.kind==='schema'?qid(o.name):qid(o.schema)+'.'+qid(o.name)+(o.kind==='function'?'('+o.args+')':''))+' owner to '+qid(o.owner));
 const refreshed=await cat.capture(c);
 const database=await cat.rows(c,`select d.datname name,${grantSql("coalesce(d.datacl,acldefault('d',d.datdba))")} grants from pg_database d where d.datname=current_database()`);
 const aclObjects=[...source.objects,...source.database.map(o=>({...o,kind:'database'}))];
 for(const o of aclObjects){const rows=o.kind==='database'?database:o.kind==='schema'?refreshed.schemas:o.kind==='function'?refreshed.functions:refreshed.relations;const r=rows.find(r=>r.name===o.name&&(o.kind==='database'||(r.schema||r.name)===o.schema)&&(o.kind!=='function'||r.args===o.args));if(canonical(sorted(r.grants))===canonical(sorted(o.grants)))continue;
  const grantees=new Set([...r.grants,...o.grants].map(g=>g.grantee));
  for(const name of grantees)await c.query('revoke all privileges on '+target(o)+' from '+(name==='PUBLIC'?'PUBLIC':qid(name))+' cascade');
  // Owners first, then grant-option chains. Non-owner grantors are never
  // silently replaced by the restoring superuser.
  const remaining=sorted(o.grants);let progress=true;
  while(remaining.length&&progress){progress=false;for(let i=remaining.length-1;i>=0;i--){const g=remaining[i];assert(privileges.has(g.privilege),'UNKNOWN_RESTORE_PRIVILEGE');await c.query('savepoint restore_grant');try{await c.query('set local role '+qid(g.grantor));await c.query('grant '+g.privilege+' on '+target(o)+' to '+(g.grantee==='PUBLIC'?'PUBLIC':qid(g.grantee))+(g.grantable?' with grant option':''));await c.query('reset role');await c.query('release savepoint restore_grant');remaining.splice(i,1);progress=true;}catch(e){await c.query('rollback to savepoint restore_grant');await c.query('release savepoint restore_grant');if(!['42501','0LP01'].includes(e.code))throw e;}}}
  assert.equal(remaining.length,0,'UNRESTORABLE_GRANTOR_CHAIN');
 }
}
async function prepareExtensions(c,source){
 requireIsolated(c);
 assert(source.managed?.vault_secret_rows===0,'MANAGED_VAULT_KEY_VERIFICATION_REQUIRED');
 const present=await cat.rows(c,'select e.extname name,e.extversion version,pg_get_userbyid(e.extowner) owner,n.nspname schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace');
 const schemas=new Set((await c.query('select nspname from pg_namespace')).rows.map(r=>r.nspname));
 const skippedSchemas=new Set();
 for(const ext of source.extensions){if(schemas.has(ext.schema))continue;const s=source.schema.schemas.find(s=>s.name===ext.schema);assert(s,'EXTENSION_SCHEMA_NOT_CAPTURED');await c.query('create schema '+qid(s.name)+' authorization '+qid(s.owner));schemas.add(s.name);skippedSchemas.add(s.name);}
 const done=new Set();for(const ext of present){const wanted=source.extensions.find(e=>e.name===ext.name);assert(wanted&&wanted.version===ext.version&&wanted.owner===ext.owner&&wanted.schema===ext.schema,'BOOTSTRAP_EXTENSION_MISMATCH '+ext.name);done.add(ext.name);}
 const todo=source.extensions.filter(e=>!done.has(e.name));
 while(todo.length){const i=todo.findIndex(e=>e.requires.every(name=>done.has(name)));assert(i>=0,'EXTENSION_DEPENDENCIES_UNRESOLVED');const e=todo.splice(i,1)[0],role=source.schema.roles.find(r=>r.rolname===e.owner);assert(role,'EXTENSION_OWNER_MISSING');
  // Reproduce creation-time ownership using supported SQL in the network-none
  // bootstrap only. Restore the exact captured role attributes immediately.
  if(!role.rolsuper)await c.query('alter role '+qid(e.owner)+' superuser');
  try{await c.query('set role '+qid(e.owner));await c.query('create extension '+qid(e.name)+' with schema '+qid(e.schema)+' version '+literal(e.version));}finally{await c.query('reset role');if(!role.rolsuper)await c.query('alter role '+qid(e.owner)+' nosuperuser');}
  done.add(e.name);
 }
 return skippedSchemas;
}
function restoreList(text,source,skippedSchemas){
 const wanted=new Set(source.extensions.map(e=>e.name));return text.split(/\r?\n/).map(line=>{const m=line.match(/^\d+; \d+ \d+ (EXTENSION|SCHEMA) - (\S+)(?: (.*))?$/);if(!m){assert(!/^\d+; \d+ \d+ EXTENSION /.test(line),'AMBIGUOUS_EXTENSION_ARCHIVE_ENTRY');return line;}if(m[1]==='EXTENSION'){assert(wanted.has(m[2]),'UNEXPECTED_ARCHIVE_EXTENSION');return '; precreated with captured owner/version: '+line;}if(skippedSchemas.has(m[2]))return '; precreated extension schema: '+line;return line;}).join('\n');
}
module.exports={capture,differences,verify,reconcile,prepareExtensions,restoreList,objects,key,sorted};
