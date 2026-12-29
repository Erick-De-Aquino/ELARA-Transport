'use strict';
// Restores only an already-authorized encrypted LOCAL copy. No remote connection.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Runtime}=require('../../scripts/publication/runtime.cjs'),core=require('../../scripts/publication/core.cjs'),catalog=require('../../scripts/publication/catalog.cjs');
const root=process.cwd(),out='temp/customer-credit-0110',image='public.ecr.aws/supabase/postgres:17.6.1.165';
(async()=>{let clone,c,keep=false;try{
 if(fs.existsSync(path.join(out,'isolated-state.json'))){const archive=path.join(out,'audit-history.json'),history=fs.existsSync(archive)?JSON.parse(fs.readFileSync(archive)):[];history.push(JSON.parse(fs.readFileSync(path.join(out,'isolated-state.json'))));fs.writeFileSync(archive,JSON.stringify(history,null,2));}const cert=JSON.parse(fs.readFileSync('temp/0109deploy-backup-safe.json'));
 clone=await new Runtime(root,{backup:{image}},{container:'unused-isolated'}).restore({dump:cert,roles:cert.roles},{schema:{database:[{owner:'postgres'}]}});
 c=clone.client();await c.query('begin');await c.query(core.migrationBody(fs.readFileSync('supabase/migrations/20261228155635_settlement_cash_payment_0109.sql','utf8')));assert.equal((await c.query('commit')).command,'COMMIT');assert((await c.query("select to_regprocedure('public.get_settlement_payment_context_0109(uuid,text)')::text signature")).rows[0].signature,'0109_CONTRACT_REQUIRED');
 await c.query("begin read only;set local timezone='UTC';set local search_path=pg_catalog,public,extensions");
 const schema=await catalog.capture(c),tables=await catalog.inventory(c),data=await catalog.snapshot(c,tables,schema.columns);
 const definitions=(await c.query("select n.nspname schema,p.proname name,p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition,encode(sha256(convert_to(replace(p.prosrc,chr(13),''),'UTF8')),'hex') source_sha256 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','elara_private') and p.prokind='f' and (p.proname ~ 'cash|payment|receivable|ordinary|overdue|customer|financial|tax|scope|origin|guard' or p.proname in ('get_service_price_lifecycle','driver_complete_service_ordinary','require_current_app_user','require_admin_user','rls_is_admin','secure_audit')) order by n.nspname,p.proname,p.oid")).rows;
 await c.query('rollback');
 fs.writeFileSync(path.join(out,'baseline-catalog.json'),JSON.stringify(schema,null,2));
 fs.writeFileSync(path.join(out,'baseline-data.json'),JSON.stringify({tables,columns:schema.columns,data},null,2));
 fs.writeFileSync(path.join(out,'definitions.json'),JSON.stringify(definitions,null,2));
 fs.writeFileSync(path.join(out,'isolated-state.json'),JSON.stringify({container:clone.name,image,network:'none',baseline:'0109 restored local copy',production_connections:0,backup_sha256:cert.encrypted_sha256},null,2));
 assert(clone.name.startsWith('elara_publication_'));keep=true;console.log(JSON.stringify({pass:true,container:clone.name,definitions:definitions.length,production_connections:0}));
 }finally{if(c)await c.end();if(clone&&!keep)clone.remove();}})().catch(e=>{console.error(e.code||e.message?.split('\n')[0]);process.exitCode=1;});
