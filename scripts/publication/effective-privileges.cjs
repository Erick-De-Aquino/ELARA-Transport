'use strict';
const assert=require('node:assert/strict');
const privileges=Object.freeze({f:Object.freeze(['EXECUTE']),n:Object.freeze(['CREATE','USAGE']),s:Object.freeze(['SELECT','UPDATE','USAGE']),r:Object.freeze(['DELETE','INSERT','MAINTAIN','REFERENCES','SELECT','TRIGGER','TRUNCATE','UPDATE'])});
const functions={f:'has_function_privilege',n:'has_schema_privilege',s:'has_sequence_privilege',r:'has_table_privilege'};
const batchSize=2048;
function query(objects,{role,offset=0}={}){
 assert(typeof role==='string'&&Number.isSafeInteger(offset)&&offset>=0,'BOUNDED_EFFECTIVE_BATCH_REQUIRED');
 const branches=Object.entries(privileges).map(([kind,list])=>`when '${kind}' then array[${list.flatMap(p=>[`${functions[kind]}(r.oid,o.oid,'${p}')`,`${functions[kind]}(r.oid,o.oid,'${p} WITH GRANT OPTION')`]).join(',')}]`).join(' ');
 // Preserve every native inquiry, but do not build and sort a JSON object for
 // every privilege. Schema USAGE is constant per role/schema in this statement.
 return `with o as materialized (select * from (${objects}) all_objects order by classid,oid limit ${batchSize} offset ${offset}),r as materialized (select oid,rolname from pg_roles where rolname=${require('./core.cjs').literal(role)}),su as materialized (select s.schema,r.oid roleid,has_schema_privilege(r.oid,s.schema,'USAGE') allowed from (select distinct schema from o) s cross join r) select o.kind,o.schema,o.name,o.args,r.rolname role,su.allowed schema_usage,case o.aclkind ${branches} end checks from o cross join r join su on su.schema=o.schema and su.roleid=r.oid`;
}
async function capture(c,objects,inventory,roles){
 const rows=[];
 for(const {rolname:role} of roles)for(let offset=0;offset<inventory.length;offset+=batchSize){
  const batch=await require('./catalog.cjs').rows(c,query(objects,{role,offset}));
  assert.equal(batch.length,Math.min(batchSize,inventory.length-offset),'INCOMPLETE_EFFECTIVE_BATCH');rows.push(...batch);
 }
 return decode(rows,inventory,roles);
}
function decode(rows,inventory,roles){
 const objects=new Set(inventory.map(x=>JSON.stringify([x.kind,x.schema,x.name,x.args||'']))),roleSet=new Set(roles.map(x=>x.rolname)),seen=new Set();
 assert.equal(objects.size,inventory.length,'DUPLICATE_SECURITY_OBJECT');assert.equal(roleSet.size,roles.length,'DUPLICATE_SECURITY_ROLE');
 assert.equal(rows.length,objects.size*roleSet.size,'INCOMPLETE_EFFECTIVE_PRIVILEGES');
 return rows.map(({checks,...row})=>{
  const identity=JSON.stringify([row.kind,row.schema,row.name,row.args||'']),id=JSON.stringify([identity,row.role]);
  assert(objects.has(identity)&&roleSet.has(row.role)&&!seen.has(id),'UNKNOWN_OR_DUPLICATE_EFFECTIVE_PRIVILEGES');seen.add(id);
  const kind={schema:'n',function:'f',sequence:'s',table:'r',view:'r','materialized view':'r'}[row.kind],list=privileges[kind];
  assert(list&&Array.isArray(checks)&&checks.length===list.length*2,'INVALID_EFFECTIVE_PRIVILEGE_SHAPE');
  assert(typeof row.schema_usage==='boolean'&&checks.every(x=>typeof x==='boolean'),'INVALID_NATIVE_EFFECTIVE_PRIVILEGE');
  return {...row,permissions:list.map((privilege,i)=>({privilege,allowed:checks[i*2],grantable:checks[i*2+1]}))};
 });
}
module.exports={privileges,batchSize,query,capture,decode};
