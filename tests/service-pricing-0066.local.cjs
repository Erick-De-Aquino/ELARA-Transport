'use strict';
// Hard-coded loopback disposable PostgreSQL; no remote URL or production credentials.
const assert=require('assert/strict'),path=require('path'),{randomUUID}=require('crypto'),h=require('./service-pricing-0066-harness.cjs'),base=require('./company-contacts-0056-harness.cjs');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
// Windows/Hyper-V reserves 54357–54456 on this host; use an unreserved loopback port.
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:4000},database='elara_0066_'+randomUUID().replaceAll('-','');
async function connect(database){const c=new Client({...config,database});await c.connect();await c.query("set statement_timeout='60s';set lock_timeout='8s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;try{
 for(const role of ['anon','authenticated','service_role'])if(!(await control.query('select 1 from pg_roles where rolname=$1',[role])).rowCount)await control.query('create role '+role+(role==='service_role'?' bypassrls':''));
 await control.query('create database '+database+' template template0');db=await connect(database);const r=await h.setup(db),a=h.api(db,r);let passed=0;
 for(const [name,run]of Object.entries(h.cases)){await db.query('begin');try{await a.claims(r.erick);await run(db,r,a);passed++;console.log('PASS native '+name);}finally{await db.query('rollback');}}
 async function race(leftRun,rightRun,expectedCode){
  const left=await connect(database),right=await connect(database),la=h.api(left,{...r,a:base.api(left)}),ra=h.api(right,{...r,a:base.api(right)});
  try{
   await left.query('begin');await right.query('begin');await la.claims(r.erick);await ra.claims(r.erick);
   const lp=(await left.query('select pg_backend_pid() pid')).rows[0].pid,rp=(await right.query('select pg_backend_pid() pid')).rows[0].pid;
   const first=await leftRun(la);let outcome;const pending=rightRun(ra).then(result=>outcome={result},error=>outcome={code:error.code});
   let blocked=false;for(let i=0;i<100;i++){if((await db.query('select pg_blocking_pids($1) ids',[rp])).rows[0].ids.includes(lp)){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}
   assert.ok(blocked,'Actual independent sessions must contend');await left.query('commit');await pending;
   if(expectedCode){assert.equal(outcome.code,expectedCode);await right.query('rollback');}else{assert.ok(!outcome.code,JSON.stringify(outcome));await right.query('commit');}return {first,outcome};
  }finally{await left.query('rollback').catch(()=>{});await right.query('rollback').catch(()=>{});await left.end();await right.end();}
 }
 await a.claims(r.erick);const policy=await a.policy(),before=await a.noPayments(),key=randomUUID();
 const creation=await race(x=>x.create('20',key),x=>x.create('20',key));assert.deepEqual(creation.first,creation.outcome.result);passed++;
 const id=creation.first.service_id,request=randomUUID(),final=await race(x=>x.finalize(id,'20',policy.id,request),x=>x.finalize(id,'20',policy.id,request));assert.deepEqual(final.first,final.outcome.result);passed++;
 const s=await a.create();await race(x=>x.finalize(s.service_id,'0.05',policy.id),x=>x.finalize(s.service_id,'20',policy.id),'23514');passed++;
 const delayed=await a.create();await race(x=>x.setting('21'),x=>x.finalize(delayed.service_id,'20',policy.id));assert.equal((await a.context(delayed.service_id)).pricing_status,'finalized');assert.equal(Number((await a.context(delayed.service_id)).rate),10);passed++;
 const revised=await a.create(),quote=await a.context(revised.service_id);await race(x=>x.call('admin_review_service_tax_point',[randomUUID(),revised.service_id,new Date().toISOString(),'Concurrent supply evidence review','Local transport evidence reference',true,quote.tax_review.id]),x=>x.call('admin_finalize_service_total',[randomUUID(),revised.service_id,'20',quote.policy.id,null,quote.tax_review.id]),'40001');assert.equal((await a.context(revised.service_id)).pricing_status,'draft');passed++;
 assert.deepEqual(await a.noPayments(),before);
 for(const isolation of ['repeatable read','serializable']){await db.query('begin isolation level '+isolation);try{await a.claims(r.erick);await a.rejects(()=>a.setting('10'),'0A000');}finally{await db.query('rollback');}}passed++;
 console.log(JSON.stringify({pass:true,native_cases:passed,production_connections:0,version:(await db.query('show server_version')).rows[0].server_version}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
