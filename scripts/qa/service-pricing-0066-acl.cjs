'use strict';
// Read-only, function-specific reference. Never grants/revokes or adopts a live ACL.
const signature='public.prepare_service_financial()';
const allowedAcl=Object.freeze(['postgres=X/postgres','service_role=X/postgres']);
function reject(reason){throw Object.assign(Error('0066 prepare_service_financial ACL: '+reason),{code:'0066_ACL_MISMATCH'});}
const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
async function inspect(db){
 const row=(await db.query("select p.oid::text oid,n.nspname schema,p.proname name,pg_get_function_identity_arguments(p.oid) args,pg_get_function_result(p.oid) result,p.proowner::regrole::text owner,p.prosecdef,p.proconfig,p.proacl::text acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.oid=$1::regprocedure",[signature])).rows[0];
 if(!row)reject('missing function');
 const effective=(await db.query("select r.rolname,has_function_privilege(r.oid,$1,'EXECUTE') execute,has_function_privilege(r.oid,$1,'EXECUTE WITH GRANT OPTION') grant_option,has_schema_privilege(r.oid,'public','CREATE') public_create from pg_roles r where r.rolname in('postgres','service_role','anon','authenticated') order by r.rolname",[signature])).rows;
 return {...row,acl:row.acl?.slice(1,-1).split(',').sort()??null,effective};
}
async function verify(db,before=null){
 const actual=await inspect(db);
 if(actual.schema!=='public'||actual.name!=='prepare_service_financial'||actual.args!==''||actual.result!=='trigger')reject('signature/result');
 if(actual.owner!=='postgres'||actual.prosecdef!==true||canonical(actual.proconfig)!==canonical(['search_path=public']))reject('owner/security/search_path');
 if(canonical(actual.acl)!==canonical([...allowedAcl].sort()))reject('explicit grants differ from justified reference');
 if(actual.effective.length!==4)reject('missing roles');
 for(const r of actual.effective){const privileged=['postgres','service_role'].includes(r.rolname);if(r.execute!==privileged||r.grant_option!==(r.rolname==='postgres')||r.public_create!==(r.rolname==='postgres'))reject('effective privileges for '+r.rolname);}
 if(before&&canonical(actual)!==canonical(before))reject('before/after identity, owner or permissions changed');
 return actual;
}
module.exports={signature,allowedAcl,inspect,verify};
