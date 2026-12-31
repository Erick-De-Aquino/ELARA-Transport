'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),native=require('../../scripts/publication/effective-privileges.cjs');
const object={kind:'table',schema:'app',name:'item',args:''},roles=[{rolname:'reader'}];
const row=()=>({...object,role:'reader',schema_usage:false,checks:Array(16).fill(false)});
test('compact native permissions preserve every privilege and grant option',()=>{
 const r=row();r.checks[8]=true;r.checks[9]=true;const [decoded]=native.decode([r],[object],roles);
 assert.deepEqual(decoded.permissions.map(x=>x.privilege),['DELETE','INSERT','MAINTAIN','REFERENCES','SELECT','TRIGGER','TRUNCATE','UPDATE']);
 assert.deepEqual(decoded.permissions.find(x=>x.privilege==='SELECT'),{privilege:'SELECT',allowed:true,grantable:true});assert.equal(decoded.schema_usage,false);
});
test('every native object kind retains exact privilege cardinality',()=>{
 for(const [kind,n] of [['schema',2],['function',1],['sequence',3],['table',8],['view',8],['materialized view',8]]){const r={...row(),kind,checks:Array(n*2).fill(true)};assert.equal(native.decode([r],[{...object,kind}],roles)[0].permissions.length,n);}
});
test('missing, duplicate, foreign role and foreign object results fail closed',()=>{
 assert.throws(()=>native.decode([],[object],roles),/INCOMPLETE/);
 for(const r of [{...row(),role:'other'},{...row(),name:'other'}])assert.throws(()=>native.decode([r],[object],roles),/UNKNOWN_OR_DUPLICATE/);
 assert.throws(()=>native.decode([row(),row()],[object],[...roles,{rolname:'other'}]),/UNKNOWN_OR_DUPLICATE/);
});
test('incomplete or nonboolean native vectors cannot silently become permissions',()=>{
 for(const checks of [[],Array(15).fill(false),Array(16).fill(null),Array(16).fill('false')])assert.throws(()=>native.decode([{...row(),checks}],[object],roles));
 assert.throws(()=>native.decode([{...row(),schema_usage:null}],[object],roles));
});
test('query keeps all roles and native privilege checks without security shortcuts',()=>{
 const sql=native.query('select 1',{role:'reader'});assert(sql.includes('from pg_roles'));assert(sql.includes('su as materialized'));assert(!sql.includes('rolsuper'));assert(!sql.includes('jsonb_build_object'));
 for(const f of ['has_table_privilege','has_function_privilege','has_sequence_privilege','has_schema_privilege'])assert(sql.includes(f+'(r.oid,'));
 for(const list of Object.values(native.privileges))for(const p of list)assert(sql.includes("'"+p+" WITH GRANT OPTION'"));
});
test('bounded capture visits every role and object page without retry or truncation',async()=>{
 const inventory=Array.from({length:2050},(_,i)=>({...object,name:'item'+i})),roles=[{rolname:'first'},{rolname:'second'}],calls=[];
 const c={query:async sql=>{calls.push(sql);const role=sql.includes("rolname='first'")?'first':'second',offset=sql.includes('offset 2048')?2048:0;return {rows:[{rows:inventory.slice(offset,offset+native.batchSize).map(o=>({...row(),...o,role}))}]};}};
 assert.equal((await native.capture(c,'select 1',inventory,roles)).length,4100);assert.equal(calls.length,4);assert(calls.every(s=>s.includes('limit 2048')));
});
test('batch failure or missing role stops the capture without retry',async()=>{
 let calls=0;await assert.rejects(native.capture({query:async()=>{calls++;throw Error('native failed');}},'select 1',[object],roles),/native failed/);assert.equal(calls,1);
 await assert.rejects(native.capture({query:async()=>({rows:[{rows:[]}]})},'select 1',[object],roles),/INCOMPLETE_EFFECTIVE_BATCH/);
});
