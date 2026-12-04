'use strict';
// Reproduce only from the isolated, versioned 0063 schema. Never contacts a remote database.
const fs=require('fs'),assert=require('assert/strict'),path=require('path');
const migration='supabase/migrations/20261203181941_0064_administrative_vehicle_links.sql';
async function generate(db){
 const rows=(await db.query("select p.oid::regprocedure::text signature,p.proname,md5(p.prosrc) digest,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'")).rows;
 const header=`begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(630063,1);
lock table public.services,public.service_assignments,public.driver_vehicle_assignments in share row exclusive mode;
`;
 let sql=`-- 0064 LOCAL preparation: administrative authorization is not commercial eligibility.
${header}
do $$ begin
 if not elara_private.operation_scope_enabled() or to_regclass('elara_private.vehicle_service_occupancies') is null then raise exception '0064 requires REAL and installed 0063'; end if;
 if exists(select 1 from elara_scoped.services where operational_status='in_progress') then raise exception '0064 requires quiescent REAL operation'; end if;
end $$;
create function elara_private.vehicle_is_administratively_linkable(p_vehicle_id uuid)
returns boolean language sql stable security invoker set search_path='pg_catalog' as $$
 select exists(select 1 from elara_scoped.vehicles v
 join elara_private.operation_origin o on o.table_name='vehicles' and o.row_id=v.id and o.origin='real'
 where v.id=p_vehicle_id and v.inactive_at is null and v.ownership_type in ('owned','external'));
$$;
revoke all on function elara_private.vehicle_is_administratively_linkable(uuid) from public,anon,authenticated,service_role;
`;
 let rollback=`-- LOCAL recovery: revert administrative separation, RETAIN expiry hardening.
-- Does not remove links/documents/audits or financial history.
${header}do $$ begin if exists(select 1 from elara_scoped.services where operational_status='in_progress') then raise exception 'Quiescent recovery required'; end if; end $$;
`;
 for(const name of ['admin_assign_driver_vehicle','validate_driver_vehicle_assignment','vehicle_is_assignable']){
  const f=rows.find(x=>x.proname===name);assert.ok(f);let definition=f.definition;
  if(name==='vehicle_is_assignable'){
   const needle="and document.status in ('valid', 'expiring_soon')";assert.ok(definition.includes(needle));
   definition=definition.replace(needle,needle+`\n          -- UTC calendar day, inclusive expiry; timeless types may omit expiry.
          and (not document_type.expires_required or document.expires_at is not null)
          and (document.expires_at is null or document.expires_at >= (statement_timestamp() at time zone 'UTC')::date)`);
  }else{
   definition=definition.replaceAll('public.vehicle_is_assignable(', 'elara_private.vehicle_is_administratively_linkable(');
   if(name==='validate_driver_vehicle_assignment'){
    const needle="and driver.administrative_status = 'active'";assert.ok(definition.includes(needle));
    definition=definition.replace(needle,needle+`\n      and driver.inactive_at is null
      and exists(select 1 from elara_scoped.persons p where p.id=driver.person_id and p.status='active')
      and exists(select 1 from elara_private.operation_origin o where o.table_name='drivers' and o.row_id=driver.id and o.origin='real')`);
   }
   rollback+=f.definition+';\n';
  }
  assert.notEqual(definition,f.definition);
  sql+=`\ndo $pin$ begin if md5((select prosrc from pg_proc where oid='${f.signature}'::regprocedure))<>'${f.digest}' then raise exception '0064 dependency drift: ${name}'; end if; end $pin$;\n${definition};\n`;
 }
 sql+="\nnotify pgrst,'reload schema';\ncommit;\n";
 rollback+="drop function elara_private.vehicle_is_administratively_linkable(uuid);\nnotify pgrst,'reload schema';\ncommit;\n";
 fs.writeFileSync(migration,sql);fs.writeFileSync('docs/0064-administrative-vehicle.rollback.sql',rollback);
}
if(require.main===module)(async()=>{const root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{await require('../tests/shared-vehicle-0063-harness.cjs').setup(db);await generate(db);console.log(migration);}finally{await db.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={generate,migration};
