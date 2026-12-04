'use strict';
// Read-only, exact reconciliation for this historical trigger function only.
const assert=require('node:assert/strict');
const signature='public.validate_driver_vehicle_assignment()';
async function verifyTriggerAcl(db){
 const meta=(await db.query("select pg_get_userbyid(p.proowner) owner,p.prosecdef,p.proconfig,pg_get_function_result(p.oid) result from pg_proc p where p.oid=$1::regprocedure",[signature])).rows[0];
 assert.deepEqual(meta,{owner:'postgres',prosecdef:true,proconfig:['search_path=public'],result:'trigger'},'0064 trigger identity/security changed');
 const explicit=(await db.query("select case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end grantee,pg_get_userbyid(a.grantor) grantor,a.privilege_type,a.is_grantable from pg_proc p cross join lateral aclexplode(p.proacl) a where p.oid=$1::regprocedure order by grantee,grantor,a.privilege_type",[signature])).rows;
 assert.deepEqual(explicit,['postgres','service_role'].map(grantee=>({grantee,grantor:'postgres',privilege_type:'EXECUTE',is_grantable:false})),'0064 exact historical trigger ACL mismatch');
 const effective=(await db.query("select r.rolname,has_function_privilege(r.oid,$1,'EXECUTE') permitted,pg_has_role(r.oid,'service_role','USAGE') service_role_inherited from pg_roles r where r.rolname in ('postgres','service_role','anon','authenticated') order by r.rolname",[signature])).rows;
 assert.equal(effective.length,4);for(const r of effective){assert.equal(r.permitted,['postgres','service_role'].includes(r.rolname),'0064 effective EXECUTE changed for '+r.rolname);if(['anon','authenticated'].includes(r.rolname))assert.equal(r.service_role_inherited,false,'0064 untrusted role inherits service_role');}
 return {signature,explicit,effective};
}
module.exports={verifyTriggerAcl,signature};
