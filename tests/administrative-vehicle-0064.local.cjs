'use strict';
// Dedicated disposable PostgreSQL only. No configurable remote URL or production credentials.
const assert=require('assert/strict'),path=require('path'),{randomUUID}=require('crypto'),h=require('./administrative-vehicle-0064-harness.cjs'),base=require('./company-contacts-0056-harness.cjs');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const config={host:'127.0.0.1',port:54434,user:'postgres',password:'isolated-0064-only',connectionTimeoutMillis:4000},database='elara_0064_'+randomUUID().replaceAll('-','');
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
   assert.ok(blocked,'Actual independent PostgreSQL backends must contend on the transaction gate');await left.query('commit');await pending;
   if(expectedCode){assert.equal(outcome.code,expectedCode,JSON.stringify(outcome));await right.query('rollback');}else{assert.ok(!outcome.code,JSON.stringify(outcome));await right.query('commit');}
   return first;
  }finally{await left.query('rollback').catch(()=>{});await right.query('rollback').catch(()=>{});await left.end();await right.end();}
 }
 await a.claims(r.erick);const pendingVehicle=await a.rpc('admin_create_vehicle',[randomUUID(),'6402 SHV','Local','Pending documentation']),beforeShared=await a.finance();await race(r.erick,r.erick,x=>x.rpc('admin_assign_driver_vehicle',[randomUUID(),r.left.driver,pendingVehicle.vehicle_id]),x=>x.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,pendingVehicle.vehicle_id]));assert.equal(Number(await a.scalar("select count(*) from driver_vehicle_assignments where vehicle_id=$1 and status='active'",[pendingVehicle.vehicle_id])),2);assert.equal((await a.occupied()).length,0);assert.deepEqual(await a.finance(),beforeShared);passed++;console.log('PASS concurrent different drivers share a vehicle without documentation or occupancy');
 const key=require('crypto').randomUUID();await race(r.erick,r.erick,x=>x.rpc('admin_assign_driver_vehicle',[key,r.right.driver,r.vehicles[1]]),x=>x.rpc('admin_assign_driver_vehicle',[key,r.right.driver,r.vehicles[1]]));passed++;console.log('PASS concurrent identical receipt: one link and same result');
const first=await a.prepared(),second=await a.prepared(r.right),finance=await a.finance();
 await race(r.left,r.right,x=>x.call('start_driver_service',[first.id]),x=>x.call('start_driver_service',[second.id]),'23514');
 assert.equal((await a.occupied()).length,1);assert.equal(await a.scalar('select operational_status from services where id=$1',[second.id]),'confirmed');passed++;console.log('PASS independent simultaneous starts: one commits, one fully rejects');
 await race(r.left,r.right,x=>x.finish(first),x=>x.call('start_driver_service',[second.id]));
 assert.equal((await a.occupied()).length,1);assert.equal((await a.occupied())[0].service_id,second.id);assert.deepEqual(await a.finance(),finance);passed++;console.log('PASS independent completion versus next start: release is committed atomically');
 await a.claims(r.erick);await a.call('admin_close_driver_vehicle_assignment',[await a.scalar("select id from driver_vehicle_assignments where driver_id=$1 and vehicle_id=$2 and status='active'",[r.right.driver,r.vehicles[1]]),'Isolated race preparation']);
 await race(r.erick,r.erick,x=>x.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[1]]),x=>x.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[1]]),'23505');
 assert.equal(Number(await a.scalar("select count(*) from driver_vehicle_assignments where driver_id=$1 and vehicle_id=$2 and status='active'",[r.right.driver,r.vehicles[1]])),1);passed++;console.log('PASS independent duplicate pair creation');
 console.log(JSON.stringify({pass:true,native_cases:passed,production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
