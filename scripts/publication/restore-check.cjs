'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const core=require('./core.cjs'),cat=require('./catalog.cjs'),vault=require('./vault.cjs'),{Runtime}=require('./runtime.cjs');
async function run({root,manifest,credentials,container,authorization,out}){
 const bytes=fs.readFileSync(core.safePath(root,manifest)),m=JSON.parse(bytes),digest=require('./toolchain.cjs').digest(root);assert.equal(m.format,'elara.publication.v1');assert(['backend','mixed'].includes(m.scope),'DATABASE_SCOPE_REQUIRED');assert.equal(m.profile,'elara');
 if(!container){const a=JSON.parse(fs.readFileSync(core.safePath(root,authorization)));assert(a.authorized===true&&a.scope==='backup-restore-security'&&a.project===m.target.project&&a.manifest_sha256===core.sha(bytes)&&a.toolchain_sha256===digest&&Date.parse(a.at)<=Date.now()&&Date.now()-Date.parse(a.at)<3600000&&typeof a.reference==='string'&&a.reference.length>0,'FRESH_BACKUP_RESTORE_AUTHORIZATION_REQUIRED');assert.deepEqual(a.actions,['backup','restore']);}
 assert(!fs.existsSync(out),'PRIOR_ATTEMPT_REQUIRES_NEW_DIRECTORY');fs.mkdirSync(out,{recursive:true});
 const result={format:1,scope:'backup-restore-security',manifest_sha256:core.sha(bytes),toolchain_sha256:digest,at:new Date().toISOString(),pass:false,production_writes:0,ddl_attempts:0,git_mutations:0};let c,clone;
 const save=()=>fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));
 try{const runtime=new Runtime(root,m,{credentials,container});c=await runtime.connect();await c.query('begin isolation level repeatable read read only');await c.query("set local timezone='UTC';set local search_path=pg_catalog,public,extensions;set local lock_timeout='3s';set local statement_timeout='8s'");const schema=await cat.capture(c),tables=await cat.inventory(c),data=await cat.snapshot(c,tables,schema.columns);result.version=(await c.query('select max(version) version from supabase_migrations.schema_migrations')).rows[0].version;assert.equal(result.version,m.baseline.version,'EFFECTIVE_VERSION_CHANGED');
  result.backup=await runtime.backup(c,out);await c.query('rollback');await c.end();c=null;save();clone=await runtime.restore(result.backup,{schema});result.equivalence=clone.security_equivalence;c=clone.client();await c.query('begin read only');const restored=await cat.capture(c);cat.compare(schema,restored);assert.deepEqual(await cat.snapshot(c,tables,schema.columns),data,'RESTORE_RECORDS_CHANGED');result.table_rows_verified=tables.length;await c.query('rollback');await c.end();c=null;
  // Only a proven equivalent copy can supply a replacement baseline. This is
  // not a publication or a waiver of the next run's fresh temporal gates.
  fs.writeFileSync(path.join(out,'verified-baseline-catalog.json'),JSON.stringify(restored,null,2),{flag:'wx'});result.baseline_sha256=core.sha(fs.readFileSync(path.join(out,'verified-baseline-catalog.json')));result.pass=true;
 }catch(e){result.error={code:e.code||e.name,check:e.name==='AssertionError'?e.message.split('\n')[0]:e.message};if(e.securityEvidence){result.security_differences=vault.save(path.join(out,'security-differences.json.dpapi'),Buffer.from(JSON.stringify(e.securityEvidence)));result.discrepancy_sections=e.securityEvidence.differences?.map(d=>({section:d.section,missing:d.missing.length,unexpected:d.unexpected.length}));}}
 finally{if(c)try{await c.query('rollback');await c.end();}catch{}if(clone)clone.remove();result.containers_removed=true;result.finished_at=new Date().toISOString();save();}return result;
}
module.exports={run};
