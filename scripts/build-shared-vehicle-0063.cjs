'use strict';
// Reproducible LOCAL overlay. Builds from the existing isolated schema, never remote SQL.
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const migration='supabase/migrations/20261203085843_0063_shared_vehicle_occupancy.sql';
async function generate(db){
 const rows=(await db.query("select p.oid::regprocedure::text signature,p.proname,md5(p.prosrc) digest,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'")).rows;
 const targets=['admin_assign_driver_vehicle','admin_close_driver_vehicle_assignment','assign_service','reassign_service','accept_driver_service','accept_service_assignment','reject_driver_service','reject_service_assignment','start_driver_service','advance_driver_service_progress','advance_service_progress','complete_service','cancel_service'];
 let sql=fs.readFileSync('scripts/shared-vehicle-0063-base.sql','utf8');
 let rollback=`-- LOCAL recovery only; requires coordinated frontend rollback and quiescent operation.\nbegin;\nset local lock_timeout='8s';\nselect pg_advisory_xact_lock(630063,1);\nlock table public.services,public.service_assignments,public.driver_vehicle_assignments in share row exclusive mode;\ndo $$ begin\n if exists(select 1 from elara_private.vehicle_service_occupancies where released_at is null) or exists(select 1 from elara_scoped.services where operational_status='in_progress') then raise exception 'Rollback blocked: active REAL occupation/service'; end if;\n if exists(select driver_id from public.driver_vehicle_assignments where status='active' group by driver_id having count(*)>1) or exists(select vehicle_id from public.driver_vehicle_assignments where status='active' group by vehicle_id having count(*)>1) then raise exception 'Rollback blocked: shared links cannot be silently closed'; end if;\nend $$;\n`;
 for(const name of targets){const f=rows.find(f=>f.proname===name);if(!f){assert.equal(name,'reject_driver_service','Missing required contract '+name);continue;}let definition=f.definition;
  if(name==='admin_assign_driver_vehicle'){
   const before="(a.driver_id=p_driver_id or a.vehicle_id=p_vehicle_id)";assert.ok(definition.includes(before));definition=definition.replace(before,'(a.driver_id=p_driver_id and a.vehicle_id=p_vehicle_id)');
  }
  // All entry points take the same short transaction gate BEFORE business row locks.
  // It also coordinates the existing close-link table lock; it is not a trip-long lock.
  definition=definition.replace(/\bbegin\b/i,"begin\n  perform elara_private.vehicle_operation_gate();");
  assert.notEqual(definition,f.definition);
  rollback+=f.definition+';\n';
  sql+=`\n-- Preserve signature/OID/ACL; fail on dependency drift.\ndo $pin$ begin if md5((select prosrc from pg_proc where oid='${f.signature}'::regprocedure))<>'${f.digest}' then raise exception '0063 dependency drift: ${name}'; end if; end $pin$;\n${definition};\n`;
 }
 const f=rows.find(f=>f.proname==='has_available_internal_driver');assert.ok(f);
 rollback+=f.definition+`;\ncreate unique index driver_vehicle_assignments_one_active_per_driver_idx on public.driver_vehicle_assignments(driver_id) where status='active';\ncreate unique index driver_vehicle_assignments_one_active_per_vehicle_idx on public.driver_vehicle_assignments(vehicle_id) where status='active';\ndrop index public.driver_vehicle_assignments_one_active_pair_idx;\ndrop trigger acquire_service_vehicle on public.services;\ndrop trigger release_service_vehicle on public.services;\n-- Keep private occupancy history and its audits. Never delete or rewrite historical rows.\nnotify pgrst,'reload schema';\ncommit;\n`;
 const before='and public.vehicle_is_assignable(driver_vehicle_assignment.vehicle_id)';assert.ok(f.definition.includes(before));
 sql+=`\ndo $pin$ begin if md5((select prosrc from pg_proc where oid='${f.signature}'::regprocedure))<>'${f.digest}' then raise exception '0063 priority dependency drift'; end if; end $pin$;\n`+f.definition.replace(before,before+"\n      and not exists(select 1 from elara_private.vehicle_service_occupancies o where o.vehicle_id=driver_vehicle_assignment.vehicle_id and o.operation_scope='real' and o.released_at is null)")+`;\n`;
 sql+='\nnotify pgrst, \'reload schema\';\ncommit;\n';
 fs.writeFileSync(migration,sql);
 fs.writeFileSync('docs/0063-shared-vehicle.rollback.sql',rollback);
 return {migration,contracts:targets.filter(name=>rows.some(f=>f.proname===name)),bytes:Buffer.byteLength(sql)};
}
if(require.main===module)(async()=>{
 const root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
 const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{const h=require('../tests/driver-cash-auto-0061-harness.cjs'),r=await h.setup(db),a=h.api(db,r);await h.install(db,a);await db.exec(fs.readFileSync('supabase/migrations/20261130212801_0062_admin_service_itinerary.sql','utf8'));console.log(JSON.stringify(await generate(db)));}finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={generate,migration};
