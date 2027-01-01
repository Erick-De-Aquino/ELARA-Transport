'use strict';
// Diagnostic regression on an already isolated, restored baseline. Never remote.
const fs=require('node:fs'),assert=require('node:assert/strict'),docker=require('../../scripts/publication/docker.cjs'),cat=require('../../scripts/publication/catalog.cjs'),ctx=require('../../scripts/publication/execution-context.cjs'),core=require('../../scripts/publication/core.cjs');
async function main(){
 const [container,migration,out]=process.argv.slice(2);assert(container&&migration&&out,'ISOLATED_TEST_ARGUMENTS_REQUIRED');
 assert.equal(docker.run(['inspect',container,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none');
 const c=new docker.SocketClient(container),checks=[];const record=(name)=>checks.push({name,pass:true});const sql=core.migrationBody(fs.readFileSync(migration,'utf8'));
 async function snapshot(){await c.query('begin read only');try{return await cat.capture(c);}finally{await c.query('rollback');}}
 async function apply(){await c.query('begin');try{await c.query(sql);return await cat.capture(c);}finally{await c.query('rollback');}}
 try{
  const baseline=await snapshot(),bridgeIdentity=await ctx.capture(c),bridge=await apply();record('Original bridge installer reproduced in isolation');
  const login={current_user:'postgres',session_user:'postgres',role:'none'};
  await ctx.reproduce(c,login,{isolated:true});record('Session and effective installer identity reproduced natively');
  const installer=await apply();const changed=Object.keys(bridge).filter(k=>core.canonical(bridge[k])!==core.canonical(installer[k]));assert.deepEqual(changed,['functions']);record('Different installer identities change only new function catalog rows');
  const oldKeys=new Set(baseline.functions.map(f=>f.schema+'.'+f.name+'('+f.args+')'));const isNew=f=>!oldKeys.has(f.schema+'.'+f.name+'('+f.args+')');const a=bridge.functions.filter(isNew),b=installer.functions.filter(isNew);
  assert(a.length>0&&a.length===b.length);assert(a.every(f=>f.owner===bridgeIdentity.current_user));assert(b.every(f=>f.owner==='postgres'));record('New object owners reflect executing identity without ALTER OWNER');
  assert.equal(core.canonical(bridge.functions.filter(f=>!isNew(f))),core.canonical(installer.functions.filter(f=>!isNew(f))));record('Every existing function unchanged across both trials');
  assert.throws(()=>cat.compare(bridge,installer),/CATALOG_CHANGED/);record('Original strict catalog comparator detects owner and ACL divergence');
  const replay=await apply();cat.compare(installer,replay);record('Same installer reproduces exactly every catalog section including ACL and grantors');
  const badOwner=structuredClone(installer);badOwner.functions.find(isNew).owner=bridgeIdentity.current_user;assert.throws(()=>cat.compare(installer,badOwner),/CATALOG_CHANGED/);record('Unapproved owner alteration still blocks');
  const badAcl=structuredClone(installer);badAcl.functions.find(isNew).grants.push({grantor:'postgres',grantee:'anon',privilege:'EXECUTE',grantable:false});assert.throws(()=>cat.compare(installer,badAcl),/CATALOG_CHANGED/);record('Unapproved privilege expansion still blocks');
  const lostAcl=structuredClone(installer),granted=lostAcl.functions.find(f=>isNew(f)&&f.grants.length);granted.grants.pop();assert.throws(()=>cat.compare(installer,lostAcl),/CATALOG_CHANGED/);record('Privilege loss still blocks');
  cat.compare(baseline,await snapshot());record('Exact baseline preserved after every isolated ROLLBACK');
  fs.writeFileSync(out,JSON.stringify({pass:true,checks,bridge_identity:bridgeIdentity,installer_identity:login,differing_sections:changed,new_objects:b.map(({schema,name,owner,grants})=>({schema,name,owner,grants})),production_connections:0,production_writes:0,rollback_verified:true},null,2)+'\n');
 }finally{await c.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
