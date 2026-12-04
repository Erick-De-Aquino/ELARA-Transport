'use strict';
// Reproduce from the versioned 0064 fixture only; no remote connection.
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const migration='supabase/migrations/20261204110000_0065_vehicle_document_active_links.sql';
const signature='public.admin_register_vehicle_document(uuid,uuid,text,text,date,date,text,text,uuid,text)';
async function generate(db){
 const row=(await db.query('select pg_get_functiondef($1::regprocedure) definition,md5(prosrc) digest from pg_proc where oid=$1::regprocedure',[signature])).rows[0];
 let definition=row.definition;
 const old="  if exists(select 1 from elara_scoped.driver_vehicle_assignments a where a.vehicle_id=p_vehicle_id and a.status='active')\n   or exists(select 1 from elara_scoped.service_assignments a where a.vehicle_id=p_vehicle_id and a.assignment_status in ('pending_acceptance','accepted','reassignment_required') and a.ended_at is null) then\n   raise exception 'Close live links and services before changing documents.' using errcode='23514';\n  end if;";
 assert.ok(definition.includes(old),'Pinned dependency must contain the old guard');
 definition=definition.replace(' v_actor:=public.require_admin_user();',' v_actor:=public.require_admin_user();\n -- Same transaction gate and READ COMMITTED requirement as assignment/start (0063).\n perform elara_private.vehicle_operation_gate();');
 definition=definition.replace(old,`  -- Administrative links authorize a pair; they do not reserve the vehicle.
  if exists(select 1 from elara_private.vehicle_service_occupancies o where o.vehicle_id=p_vehicle_id and o.released_at is null) then
   raise exception 'Vehicle document update blocked by active occupancy.' using errcode='23514';
  end if;
  if exists(select 1 from elara_scoped.service_assignments a left join elara_scoped.services s on s.id=a.service_id
   where a.vehicle_id=p_vehicle_id and a.ended_at is null
   and (a.assignment_status in ('pending_acceptance','accepted','reassignment_required') or s.operational_status='in_progress')) then
   raise exception 'Vehicle document update blocked by live service assignment.' using errcode='23514';
  end if;`);
 definition=definition.replace('p_expires_at<current_date',"p_expires_at<(statement_timestamp() at time zone 'UTC')::date");
 const sql=`-- 0065 LOCAL: document updates preserve administrative links, not operational reservations.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(630063,1);
lock table public.services,public.service_assignments,public.vehicle_documents in share row exclusive mode;
do $preflight$ begin
 if not elara_private.operation_scope_enabled() or to_regprocedure('elara_private.vehicle_is_administratively_linkable(uuid)') is null then
  raise exception '0065 requires installed 0063/0064 and enabled REAL scope';
 end if;
 if exists(select 1 from elara_private.vehicle_service_occupancies where released_at is null) then
  raise exception '0065 requires quiescent installation' using errcode='23514';
 end if;
 if md5((select prosrc from pg_proc where oid='${signature}'::regprocedure))<>'${row.digest}' then
  raise exception '0065 dependency drift: admin_register_vehicle_document';
 end if;
end $preflight$;
${definition};
commit;
`;
 const nextBody=definition.match(/AS \$function\$([\s\S]*?)\$function\$/)[1],nextDigest=require('crypto').createHash('md5').update(nextBody).digest('hex');
 return {sql,rollback:`-- Authorized recovery only; preserves rows/history, reinstates the pre-0065 document guard.\nbegin;\nset local lock_timeout='8s';\nset local statement_timeout='60s';\nselect pg_advisory_xact_lock(630063,1);\nlock table public.services,public.service_assignments,public.vehicle_documents in share row exclusive mode;\ndo $recovery$ begin\n if exists(select 1 from elara_private.vehicle_service_occupancies where released_at is null) or md5((select prosrc from pg_proc where oid='${signature}'::regprocedure))<>'${nextDigest}' then raise exception '0065 recovery requires quiescence and exact installed source'; end if;\nend $recovery$;\n${row.definition};\ncommit;\n`};
}
if(require.main===module)(async()=>{const root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{await require('../tests/administrative-vehicle-0064-harness.cjs').setup(db);const r=await generate(db);fs.writeFileSync(migration,r.sql);fs.writeFileSync('docs/0065-vehicle-document.rollback.sql',r.rollback);console.log(JSON.stringify({pass:true,migration,production_connections:0}));}finally{await db.close();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={generate,migration,signature};
