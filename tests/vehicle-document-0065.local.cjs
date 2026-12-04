'use strict';
// Dedicated disposable PostgreSQL only. No configurable remote URL or production credentials.
const assert=require('assert/strict'),path=require('path'),{randomUUID}=require('crypto'),h=require('./vehicle-document-0065-harness.cjs'),base=require('./company-contacts-0056-harness.cjs');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const config={host:'127.0.0.1',port:54435,user:'postgres',password:'isolated-0065-only',connectionTimeoutMillis:4000},database='elara_0065_'+randomUUID().replaceAll('-','');
async function connect(database){const c=new Client({...config,database});await c.connect();await c.query("set statement_timeout='60s';set lock_timeout='8s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;try{
 for(const role of ['anon','authenticated','service_role'])if(!(await control.query('select 1 from pg_roles where rolname=$1',[role])).rowCount)await control.query('create role '+role+(role==='service_role'?' bypassrls':''));
 await control.query('create database '+database+' template template0');db=await connect(database);const r=await h.setup(db),a=h.api(db,r);let passed=0;
 for(const [name,run]of Object.entries(h.cases)){await db.query('begin');try{await a.claims(r.erick);await run(db,r,a);passed++;console.log('PASS native '+name);}finally{await db.query('rollback');}}
 async function race(firstOwner,secondOwner,leftRun,rightRun,expectedCode){
  const left=await connect(database),right=await connect(database),la=h.api(left,{...r,a:base.api(left)}),ra=h.api(right,{...r,a:base.api(right)});
  try{
   await left.query('begin');await right.query('begin');await la.claims(firstOwner);await ra.claims(secondOwner);
   const lp=(await left.query('select pg_backend_pid() pid')).rows[0].pid,rp=(await right.query('select pg_backend_pid() pid')).rows[0].pid;
   const first=await leftRun(la);let outcome;const pending=rightRun(ra).then(result=>outcome={result},error=>outcome={code:error.code,message:error.message});
   let blocked=false;for(let i=0;i<100;i++){if((await db.query('select pg_blocking_pids($1) ids',[rp])).rows[0].ids.includes(lp)){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}
   assert.ok(blocked,'Actual independent backends must contend on the 0063 gate');await left.query('commit');await pending;
   if(expectedCode){assert.equal(outcome.code,expectedCode,JSON.stringify(outcome));await right.query('rollback');}else{assert.ok(!outcome.code,JSON.stringify(outcome));await right.query('commit');}
   return {first,outcome};
  }finally{await left.query('rollback').catch(()=>{});await right.query('rollback').catch(()=>{});await left.end();await right.end();}
 }
 await a.claims(r.erick);const {v,d}=await a.pending(),key=randomUUID(),before=await a.finance();
 const replay=await race(r.erick,r.erick,x=>x.document(v,d,key),x=>x.document(v,d,key));assert.deepEqual(replay.first,replay.outcome.result);assert.equal(Number(await a.scalar("select count(*) from vehicle_documents where vehicle_id=$1 and document_type_key='vtc_license' and replaced_at is null",[v])),1);passed++;console.log('PASS concurrent identical receipt: one document and same result');
 const current=await a.current(v);await race(r.erick,r.erick,x=>x.document(v,current),x=>x.document(v,current),'23514');assert.deepEqual(await a.finance(),before);passed++;console.log('PASS competing replacements: only one current document, stale replacement rejected');
 const service=await a.prepared(),doc=await a.current(service.vehicle);await race(r.left,r.erick,x=>x.call('start_driver_service',[service.id]),x=>x.document(service.vehicle,doc),'23514');assert.equal((await a.occupied()).filter(o=>o.service_id===service.id).length,1);passed++;console.log('PASS service start wins: waiting document sees committed occupancy and rejects');
 // Document first: a second backend must see its newly committed pending status,
 // rather than assigning and starting from a stale valid snapshot.
 await a.claims(r.erick);const target=r.vehicles[1],old=await a.current(target),s=await a.rpc('create_service',[r.customer,'transfer','2099-01-03T10:00:00Z','Isolated origin',null,'Isolated destination',null]);
 await race(r.erick,r.erick,x=>x.document(target,old,randomUUID(),'pending',null,null),async x=>{await x.call('assign_service',[s.service_id,r.left.driver,target]);await x.claims(r.left);await x.call('accept_driver_service',[s.service_id]);return x.call('start_driver_service',[s.service_id]);},'23514');assert.equal(Number(await a.scalar('select count(*) from service_assignments where service_id=$1',[s.service_id])),0);passed++;console.log('PASS document wins: assignment/accept/start chain sees pending status and fully rejects');
 // Gate also orders simultaneous creation of an administrative pair without blocking the document.
 const afterServices=await a.finance(),extra=await a.pending(),extraOld=extra.d;await race(r.erick,r.erick,x=>x.document(extra.v,extraOld),x=>x.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,target]));passed++;console.log('PASS document and administrative link serialize without weakening pair uniqueness');
 await a.claims(r.erick);assert.deepEqual(await a.finance(),afterServices);assert.equal(Number(await a.scalar("select count(*) from driver_vehicle_assignments where vehicle_id=$1 and status='active'",[v])),2);
 for(const isolation of ['repeatable read','serializable']){await db.query('begin isolation level '+isolation);try{await a.claims(r.erick);await a.rejects(()=>a.document(v,current),'0A000');}finally{await db.query('rollback');}}passed++;console.log('PASS non-READ-COMMITTED callers fail closed');
 console.log(JSON.stringify({pass:true,native_cases:passed,production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
