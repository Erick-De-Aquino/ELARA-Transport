'use strict';
// Disposable loopback database only. Never accepts a remote connection string.
const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{randomUUID}=require('crypto');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const h=require('./driver-cash-auto-0061-harness.cjs'),base=require('./company-contacts-0056-harness.cjs');
const config={host:'127.0.0.1',port:54432,user:'postgres',password:'isolated-0062-only',connectionTimeoutMillis:4000};
const database='elara_0062_'+randomUUID().replaceAll('-','');
async function connect(name){const c=new Client({...config,database:name});await c.connect();await c.query("set statement_timeout='60s';set lock_timeout='8s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;try{
 for(const role of ['anon','authenticated','service_role'])if(!(await control.query('select 1 from pg_roles where rolname=$1',[role])).rowCount)await control.query('create role '+role+(role==='service_role'?' bypassrls':''));
 await control.query('create database '+database+' template template0');db=await connect(database);
 const r=await h.setup(db),a=h.api(db,r);await h.install(db,a);
 await db.exec(fs.readFileSync('supabase/migrations/20261130212801_0062_admin_service_itinerary.sql','utf8'));
 const customer=await a.scalar('select customer_id from services where id=$1',[r.service]);
 const itinerary=[{location_type:'origin',sort_order:0,address:'Local origin'},{location_type:'stop',sort_order:1,address:'Local stop'},{location_type:'destination',sort_order:2,address:'Local destination'}];
 const create=(c,key,route=itinerary)=>c.query('select * from public.admin_create_service_with_itinerary($1,$2,$3,$4,$5::jsonb)',[key,customer,'transfer','2099-01-03T10:00:00Z',JSON.stringify(route)]).then(x=>x.rows);
 let passed=0;
 for(const changed of [false,true]){
  const left=await connect(database),right=await connect(database),key=randomUUID();
  try{
   await left.query('begin');await right.query('begin');
   await h.api(left,{...r,a:base.api(left)}).claims(r.erick);await h.api(right,{...r,a:base.api(right)}).claims(r.erick);
   const lp=(await left.query('select pg_backend_pid() pid')).rows[0].pid,rp=(await right.query('select pg_backend_pid() pid')).rows[0].pid;
   const first=await create(left,key);let outcome;
   const pending=create(right,key,changed?itinerary.map(x=>({...x,address:x.address+' changed'})):itinerary).then(rows=>outcome={rows},error=>outcome={code:error.code});
   let blocked=false;for(let i=0;i<100;i++){if((await db.query('select pg_blocking_pids($1) ids',[rp])).rows[0].ids.includes(lp)){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}
   assert.ok(blocked,'Actual independent-backend lock contention');await left.query('commit');await pending;
   if(changed){assert.equal(outcome.code,'23505');await right.query('rollback');}else{assert.deepEqual(outcome.rows,first);await right.query('commit');}
   assert.equal(Number(await a.scalar('select count(*) from elara_private.service_itinerary_requests where request_key=$1',[key])),1);
   assert.equal(Number(await a.scalar('select count(*) from service_locations where service_id=$1',[first[0].service_id])),3);
   passed++;console.log('PASS native concurrency '+(changed?'conflicting payload rejected':'identical request creates once'));
  }finally{await left.query('rollback').catch(()=>{});await right.query('rollback').catch(()=>{});await left.end();await right.end();}
 }
 console.log(JSON.stringify({pass:true,native_concurrency_cases:passed,production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
