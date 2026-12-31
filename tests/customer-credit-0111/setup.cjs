'use strict';
// Offline fixture preparation through the common restoration implementation.
// Never calls Runtime.connect: source is the already-authorized encrypted backup.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Runtime}=require('../../scripts/publication/runtime.cjs'),vault=require('../../scripts/publication/vault.cjs'),core=require('../../scripts/publication/core.cjs'),catalog=require('../../scripts/publication/catalog.cjs');
(async()=>{let clone,c;try{
 const dir=process.argv[2]||'temp/customer-credit-0111';assert(/^temp\/customer-credit-0111(?:\/[a-z0-9-]+)?$/.test(dir),'ISOLATED_OUTPUT_REQUIRED');fs.mkdirSync(dir,{recursive:true});assert(!fs.existsSync(dir+'/isolated-state.json'),'EXISTING_FIXTURE_MUST_BE_PRESERVED');
 const attempt=process.argv[3]||'temp/publications/customer-credit-0110-attempt-4';assert(/^temp\/publications\/[a-zA-Z0-9-]+$/.test(attempt));const record=JSON.parse(fs.readFileSync(attempt+'/result.json')),m=JSON.parse(fs.readFileSync(process.argv[4]||attempt+'/execution-manifest.json'));
 const source=JSON.parse(vault.protect(fs.readFileSync(attempt+'/reference.json.dpapi'),true));
 clone=await new Runtime(process.cwd(),m).restore(record.backup,source);c=clone.client();
 const current=(await c.query('select max(version) version from supabase_migrations.schema_migrations')).rows[0].version;
 if(process.argv[3])assert.equal(current,m.baseline.version,'RESTORED_PUBLICATION_BASELINE_REQUIRED');
 else {const sql=fs.readFileSync(m.migration.file,'utf8');await c.query('begin');await c.query(core.migrationBody(sql));await c.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,array[$3])',[m.migration.version,m.migration.name,sql]);assert.equal((await c.query('commit')).command,'COMMIT');}
 await c.query("begin read only;set local timezone='UTC';set local search_path=pg_catalog,public,extensions");const schema=await catalog.capture(c),tables=await catalog.inventory(c),data=await catalog.snapshot(c,tables,schema.columns);await c.query('rollback');
 fs.writeFileSync(dir+'/baseline-0110-catalog.json',JSON.stringify(schema,null,2));vault.save(dir+'/baseline-data.dpapi',Buffer.from(JSON.stringify({tables,columns:schema.columns,data})));
 fs.writeFileSync(dir+'/isolated-state.json',JSON.stringify({container:clone.name,image:m.backup.image,network:'none',baseline:'0110 restored offline',production_connections:0,restore_security_equivalent:clone.security_equivalence.pass,at:new Date().toISOString()},null,2));console.log(JSON.stringify({pass:true,container:clone.name,baseline:'0110',network:'none',production_connections:0}));await c.end();c=null;
 }catch(e){if(c)try{await c.end();}catch{}if(clone)clone.remove();console.error(e.code||e.message);process.exitCode=1;}})();
