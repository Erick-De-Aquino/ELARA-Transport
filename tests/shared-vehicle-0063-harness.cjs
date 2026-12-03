'use strict';
const fs=require('fs'),assert=require('assert/strict'),{randomUUID}=require('crypto');
const old=require('./driver-cash-auto-0061-harness.cjs');
const migration='supabase/migrations/20261203085843_0063_shared_vehicle_occupancy.sql';
async function setup(db){
 const r=await old.setup(db),a=old.api(db,r);await old.install(db,a);
 await db.exec(fs.readFileSync('supabase/migrations/20261130212801_0062_admin_service_itinerary.sql','utf8'));
 r.beforeDefinitions=await a.definitions();r.beforeData=await a.all();await db.exec(fs.readFileSync(migration,'utf8'));r.a=a;
 const installed=await a.all();for(const table of Object.keys(r.beforeData))assert.deepEqual(installed[table],r.beforeData[table],table+' migration preserves all historical rows');
 await a.claims(r.erick);
 async function driver(){
  const d=await a.createNew(),person=await a.scalar('select person_id from drivers where id=$1',[d.driver_id]),owner={auth:randomUUID(),user:randomUUID(),session:randomUUID(),driver:d.driver_id};
  await db.exec('begin');await a.claims(null);
  await a.rows('insert into auth.users(id) values($1)',[owner.auth]);
  await a.rows("insert into app_users(id,auth_user_id,person_id,default_context) values($1,$2,$3,'conductor')",[owner.user,owner.auth,person]);
  await a.rows("insert into user_roles(user_id,role_key) values($1,'conductor')",[owner.user]);
  await a.rows('insert into user_driver_links(user_id,driver_id) values($1,$2)',[owner.user,d.driver_id]);
  await a.rows('insert into auth.sessions(id,user_id) values($1,$2)',[owner.session,owner.auth]);
  await a.rows("insert into app_sessions(auth_user_id,app_user_id,supabase_session_id,active_context,expires_at) values($1,$2,$3,'conductor',now()+interval '1 day')",[owner.auth,owner.user,owner.session]);
  await a.checkpoint();await db.exec('commit');await a.claims(r.erick);return owner;
 }
 r.left=await driver();r.right=await driver();r.vehicles=[];
 for(let i=0;i<2;i++){
  const v=await a.rpc('admin_create_vehicle',[randomUUID(),i?'6302 SHV':'6301 SHV','Isolated','Shared']);r.vehicles.push(v.vehicle_id);
  for(const type of ['insurance','itv','circulation_permit','vtc_license'])await a.call('admin_register_vehicle_document',[randomUUID(),v.vehicle_id,type,'valid',null,'2099-12-31']);
 }
 r.customer=await a.scalar('select customer_id from services where id=$1',[r.service]);
 for(const [driver,vehicle]of [[r.left.driver,r.vehicles[0]],[r.right.driver,r.vehicles[0]],[r.left.driver,r.vehicles[1]]])await a.rpc('admin_assign_driver_vehicle',[randomUUID(),driver,vehicle]);
 return r;
}
function api(db,r){const a=old.api(db,r);return {...a,
 async prepared(owner=r.left,vehicle=r.vehicles[0]){
  await a.claims(r.erick);const s=await a.rpc('create_service',[r.customer,'transfer','2099-01-03T10:00:00Z','Isolated origin',null,'Isolated destination',null]);
  const id=s.service_id,assignment=await a.call('assign_service',[id,owner.driver,vehicle]);await a.claims(owner);await a.call('accept_driver_service',[id]);await a.checkpoint();return {id,assignment,owner,vehicle};
 },
 async finish(s){await a.claims(s.owner);await a.checkpoint();for(const stage of ['waiting_passenger','passenger_on_board','finishing','finished'])await a.call('advance_driver_service_progress',[s.id,stage]);await a.checkpoint();},
 occupied:()=>a.rows('select * from elara_private.vehicle_service_occupancies where released_at is null order by id'),
 async finance(){const out={};for(const table of ['cash_accounts','cash_movements','cash_remittances','cash_remittance_items','service_financials','service_payments','receivables','settlements','auth.users','user_roles','user_driver_links'])out[table]=await a.rows(`select to_jsonb(t) row from ${table} t order by to_jsonb(t)::text`);return out;}
};}
const cases={
 'installation inventory rejects REAL in-progress state before any DDL, while rollback refuses shared links':async(db,r,a)=>{
  const rollback=fs.readFileSync('docs/0063-shared-vehicle.rollback.sql','utf8').replace(/^begin;$/m,'').replace(/^commit;$/m,'');
  await a.rejects(()=>db.exec(rollback),'P0001');assert.ok(await a.scalar("select to_regclass('public.driver_vehicle_assignments_one_active_pair_idx') is not null"));
  const s=await a.prepared();await a.call('start_driver_service',[s.id]);await a.checkpoint();const before=await a.occupied();
  const install=fs.readFileSync(migration,'utf8').replace(/^begin;$/m,'').replace(/^commit;$/m,'');await a.rejects(()=>db.exec(install),'23514');assert.deepEqual(await a.occupied(),before);
 },
 'quiescent compatible rollback preserves released occupancy history and restores original link exclusivity':async(db,r,a)=>{
  const s=await a.prepared();await a.call('start_driver_service',[s.id]);await a.finish(s);await a.claims(r.erick);
  for(const [driver,vehicle]of [[r.right.driver,r.vehicles[0]],[r.left.driver,r.vehicles[1]]]){const id=await a.scalar("select id from driver_vehicle_assignments where driver_id=$1 and vehicle_id=$2 and status='active'",[driver,vehicle]);await a.call('admin_close_driver_vehicle_assignment',[id,'Isolated reversible fixture']);}
  await a.checkpoint();const history=await a.rows('select * from elara_private.vehicle_service_occupancies');
  const rollback=fs.readFileSync('docs/0063-shared-vehicle.rollback.sql','utf8').replace(/^begin;$/m,'').replace(/^commit;$/m,'');await db.exec(rollback);
  assert.deepEqual(await a.rows('select * from elara_private.vehicle_service_occupancies'),history);assert.ok(await a.scalar("select to_regclass('public.driver_vehicle_assignments_one_active_per_vehicle_idx') is not null"));await a.rejects(()=>a.call('get_vehicle_occupancy',[[r.vehicles[0]]]),'0A000');
 },
 'a busy vehicle can still receive a future assignment and acceptance without a second occupation':async(db,r,a)=>{
  const first=await a.prepared();await a.call('start_driver_service',[first.id]);await a.checkpoint();const future=await a.prepared(r.right);assert.equal((await a.occupied()).length,1);assert.equal(await a.scalar('select operational_status from services where id=$1',[future.id]),'confirmed');
 },
 'many-to-many links preserve history; active pairs are unique and replay remains idempotent':async(db,r,a)=>{
  assert.equal(Number(await a.scalar("select count(*) from driver_vehicle_assignments where vehicle_id=$1 and status='active'",[r.vehicles[0]])),2);
  assert.equal(Number(await a.scalar("select count(*) from driver_vehicle_assignments where driver_id=$1 and status='active'",[r.left.driver])),2);
  await a.claims(r.erick);await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[0]]),'23505');
  const key=randomUUID(),first=await a.rpc('admin_assign_driver_vehicle',[key,r.right.driver,r.vehicles[1]]);assert.deepEqual(await a.rpc('admin_assign_driver_vehicle',[key,r.right.driver,r.vehicles[1]]),first);assert.equal((await a.occupied()).length,0);
 },
 'future assignment and acceptance do not occupy; first start excludes second; completion permits next start':async(db,r,a)=>{
  const s1=await a.prepared(),s2=await a.prepared(r.right),before=await a.finance();assert.equal((await a.occupied()).length,0);
  await a.claims(r.left);await a.call('start_driver_service',[s1.id]);assert.equal((await a.occupied()).length,1);
  await a.claims(r.right);await a.rejects(()=>a.call('start_driver_service',[s2.id]),'23514');assert.equal(await a.scalar('select operational_status from services where id=$1',[s2.id]),'confirmed');
  await a.finish(s1);assert.equal((await a.occupied()).length,0);await a.claims(r.right);await a.call('start_driver_service',[s2.id]);assert.equal((await a.occupied()).length,1);assert.deepEqual(await a.finance(),before);
 },
 'duplicate starts and lost responses do not duplicate occupancy or audit; reads reconcile the committed state':async(db,r,a)=>{
  const s=await a.prepared();await a.call('start_driver_service',[s.id]);await a.rejects(()=>a.call('start_driver_service',[s.id]),'23514');
  assert.equal((await a.occupied()).length,1);const rows=await a.rows('select * from get_vehicle_occupancy($1::uuid[])',[[s.vehicle]]);assert.equal(rows[0].occupied,true);assert.equal(rows[0].service_id,s.id);
  assert.equal(Number(await a.scalar("select count(*) from audit_logs where entity_table='vehicle_service_occupancies' and action='insert'")),1);
 },
 'compatibility progress route cannot bypass occupation':async(db,r,a)=>{
  const s1=await a.prepared(),s2=await a.prepared(r.right);await a.claims(r.left);await a.call('advance_service_progress',[s1.id,'on_way']);
  await a.claims(r.right);await a.rejects(()=>a.call('advance_service_progress',[s2.id,'on_way']),'23514');assert.equal((await a.occupied()).length,1);
 },
 'failure after acquisition rolls back service, progress, occupancy and audit':async(db,r,a)=>{
  const s=await a.prepared();const before=await a.scalar('select count(*) from audit_logs');
  await db.exec("create function public.local_0063_fault() returns trigger language plpgsql as $$begin if new.event_type='service_started' then raise exception 'isolated fault'; end if;return new;end$$;create trigger local_0063_fault before insert on service_events for each row execute function public.local_0063_fault()");
  await a.rejects(()=>a.call('start_driver_service',[s.id]),'P0001');assert.equal((await a.occupied()).length,0);assert.equal(await a.scalar('select operational_status from services where id=$1',[s.id]),'confirmed');assert.equal(await a.scalar('select count(*) from audit_logs'),before);
 },
 'active link cannot close, in-progress cannot cancel or reassign, incidents and session changes do not free occupancy':async(db,r,a)=>{
  const s=await a.prepared();await a.call('start_driver_service',[s.id]);const before=await a.occupied();
  await a.claims(r.erick);const link=await a.scalar('select driver_vehicle_assignment_id from service_assignments where id=$1',[s.assignment]);
  await a.rejects(()=>a.call('admin_close_driver_vehicle_assignment',[link,'isolated close']),'23514');await a.rejects(()=>a.call('cancel_service',[s.id,'admin_cancel','isolated cancel']),'23514');await a.rejects(()=>a.call('reassign_service',[s.id,r.right.driver,r.vehicles[0],'isolated reassign']),'23514');
  await a.claims(r.left);const type=await a.scalar("select key from incident_categories where is_active and 'service'=any(applies_to) limit 1");await a.call('create_driver_service_incident',[s.id,type,'Isolated incident does not release']);
  await a.claims(null);assert.deepEqual(await a.occupied(),before);await a.claims({...r.left,session:randomUUID()});await a.rejects(()=>a.call('start_driver_service',[s.id]),'28000');assert.deepEqual(await a.occupied(),before);
 },
 'RLS and RPC privacy expose occupancy but never another drivers service; no direct DML or unauthorized starts':async(db,r,a)=>{
  const s=await a.prepared();await a.call('start_driver_service',[s.id]);await a.claims(r.right);await db.exec('set local role authenticated');
  const rows=await a.rows('select * from get_vehicle_occupancy($1::uuid[])',[r.vehicles]);assert.equal(rows.length,1);assert.equal(rows[0].occupied,true);assert.equal(rows[0].service_id,null);
  await a.rejects(()=>a.rows('select * from elara_private.vehicle_service_occupancies'),'42501');await a.rejects(()=>a.call('start_driver_service',[s.id]),'42501');await db.exec('reset role');
  for(const role of ['anon','service_role'])assert.equal(await a.scalar("select has_function_privilege($1,'public.get_vehicle_occupancy(uuid[])','EXECUTE')",[role]),false);
 },
 'QA stays frozen and cannot acquire a REAL occupation; service reference remains pending and unassigned':async(db,r,a)=>{
  await a.claims(r.erick);const before=await a.scalar('select to_jsonb(s) from services s where id=$1',[r.qaService]);await a.rejects(()=>a.rows("update services set operational_status='in_progress' where id=$1",[r.qaService]),'23514');assert.deepEqual(await a.scalar('select to_jsonb(s) from services s where id=$1',[r.qaService]),before);assert.equal((await a.occupied()).length,0);
  const s=await a.rpc('create_service',[r.customer,'transfer','2099-12-04T10:45:00Z','Isolated reference origin',null,'Isolated reference destination',null]);
  assert.equal(await a.scalar('select operational_status from services where id=$1',[s.service_id]),'pending');assert.equal(Number(await a.scalar('select count(*) from service_assignments where service_id=$1',[s.service_id])),0);
 }
};
module.exports={setup,api,cases,migration};
