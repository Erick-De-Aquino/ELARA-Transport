'use strict';
const fs=require('fs'),assert=require('assert/strict'),{randomUUID}=require('crypto'),old=require('./shared-vehicle-0063-harness.cjs');
const migration=require('../scripts/build-administrative-vehicle-0064.cjs').migration;
async function setup(db){const r=await old.setup(db),a=old.api(db,r);await db.exec('grant execute on function public.validate_driver_vehicle_assignment() to service_role');r.defs=await a.definitions();r.data=await a.all();r.meta=await a.metadata();await db.exec(fs.readFileSync(migration,'utf8'));assert.deepEqual(await a.all(),r.data);assert.deepEqual(await a.metadata(),r.meta);return r;}
const api=old.api;
const cases={
 'pending VTC permits shared administrative links, immutable replay, duplicate rejection and zero occupation':async(db,r,a)=>{
  const v=await a.rpc('admin_create_vehicle',[randomUUID(),'6401 BCD','Isolated','Pending VTC']);await a.call('admin_register_vehicle_document',[randomUUID(),v.vehicle_id,'vtc_license','pending']);const before=await a.finance(),key=randomUUID();
  const first=await a.rpc('admin_assign_driver_vehicle',[key,r.left.driver,v.vehicle_id]);assert.deepEqual(await a.rpc('admin_assign_driver_vehicle',[key,r.left.driver,v.vehicle_id]),first);await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.left.driver,v.vehicle_id]),'23505');await a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,v.vehicle_id]);assert.equal(Number(await a.scalar("select count(*) from driver_vehicle_assignments where vehicle_id=$1 and status='active'",[v.vehicle_id])),2);assert.equal((await a.occupied()).length,0);assert.deepEqual(await a.finance(),before);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v.vehicle_id]),false);
  await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[key,r.right.driver,v.vehicle_id]),'23505');
 },
 'pending VTC blocks assignment, both acceptance APIs, start and compatibility in_progress routes':async(db,r,a)=>{
  await a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[1]]);const pending=await a.prepared(),started=await a.prepared(r.right,r.vehicles[1]);await a.claims(r.erick);const s=await a.rpc('create_service',[r.customer,'transfer','2099-01-03T10:00:00Z','Local origin',null,'Local destination',null]);const ass=await a.call('assign_service',[s.service_id,r.left.driver,r.vehicles[0]]);await a.checkpoint();
  // Isolated fixture change, never production: simulate approval lost after assignment/acceptance.
  await a.rows("update vehicle_documents set status='pending',validated_at=null,validated_by=null where vehicle_id=any($1::uuid[]) and document_type_key='vtc_license'",[r.vehicles]);const before=await a.finance();
  await a.rejects(()=>a.call('assign_service',[s.service_id,r.right.driver,r.vehicles[0]]),'23514');
  await a.claims(r.left);await a.rejects(async()=>{await a.call('accept_driver_service',[s.service_id]);await a.checkpoint();},'23514');await a.rejects(async()=>{await a.call('accept_service_assignment',[ass]);await a.checkpoint();},'23514');await a.rejects(async()=>{await a.call('start_driver_service',[pending.id]);await a.checkpoint();},'23514');await a.rejects(async()=>{await a.call('advance_service_progress',[pending.id,'on_way']);await a.checkpoint();},'23514');await a.claims(r.erick);await a.rejects(async()=>{await a.rows("update services set operational_status='in_progress' where id=$1",[started.id]);await a.checkpoint();},'23514');assert.equal((await a.occupied()).length,0);assert.deepEqual(await a.finance(),before);
 },
 'UTC expiry is inclusive; stored valid cannot bypass expired/missing required date; timeless permit remains valid':async(db,r,a)=>{
  const v=r.vehicles[0];for(const [expiry,expected]of [[null,false],['2000-01-01',false],[await a.scalar("select (statement_timestamp() at time zone 'UTC')::date"),true],['2099-12-31',true]]){await a.rows("update vehicle_documents set expires_at=$2 where vehicle_id=$1 and document_type_key='vtc_license'",[v,expiry]);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v]),expected);}
  await a.rows("update vehicle_documents set expires_at=null where vehicle_id=$1 and document_type_key='circulation_permit'",[v]);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v]),true);
  await a.rows("update vehicle_documents set expires_at='2000-01-01' where vehicle_id=$1 and document_type_key='circulation_permit'",[v]);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v]),false);
 },
 'pending, expired, missing and replaced documents fail closed independently of the session timezone':async(db,r,a)=>{
  const v=r.vehicles[0];await db.exec("set local timezone='Pacific/Honolulu'");const utc=await a.scalar("select (statement_timestamp() at time zone 'UTC')::date");
  for(const status of ['pending','expired']){await a.rows("update vehicle_documents set status=$2 where vehicle_id=$1 and document_type_key='vtc_license'",[v,status]);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v]),false);}
  await a.rows("update vehicle_documents set status='valid',expires_at=$2 where vehicle_id=$1 and document_type_key='vtc_license'",[v,utc]);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v]),true);
  await a.rows("update vehicle_documents set replaced_at=now() where vehicle_id=$1 and document_type_key='vtc_license'",[v]);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v]),false);
 },
 'audit failure rolls back the administrative link and receipt without financial effects':async(db,r,a)=>{
  const before=await a.all();await db.exec("create function public.local_0064_fault() returns trigger language plpgsql as $$begin if new.entity_table='driver_vehicle_assignments' then raise exception 'isolated audit failure'; end if;return new;end$$;create trigger local_0064_fault before insert on audit_logs for each row execute function public.local_0064_fault()");
  await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[1]]),'P0001');assert.deepEqual(await a.all(),before);assert.equal((await a.occupied()).length,0);
 },
 'inactive/missing/QA vehicles and inactive people cannot acquire links; manual unavailability does not forbid administrative authorization':async(db,r,a)=>{
  await a.rows("update vehicles set manual_operational_status='unavailable' where id=$1",[r.vehicles[1]]);await a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[1]]);assert.equal(await a.scalar('select vehicle_is_assignable($1)',[r.vehicles[1]]),false);
  await a.rows('update vehicles set inactive_at=now() where id=$1',[r.vehicles[0]]);await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[0]]),'23514');await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.left.driver,randomUUID()]),'23503');
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='vehicles' and origin='qa' limit 1");assert.ok(qa);assert.equal(await a.scalar('select elara_private.vehicle_is_administratively_linkable($1)',[qa]),false);await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.left.driver,qa]),'23503');
  await a.rows("update persons set status='inactive',inactive_at=now() where id=(select person_id from drivers where id=$1)",[r.left.driver]);await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.left.driver,r.vehicles[1]]),'23514');
 },
 'unauthorized actors cannot link or call private helper; RLS and financial functions unchanged':async(db,r,a)=>{
  await a.claims(r.left);await db.exec('set local role authenticated');await a.rejects(()=>a.rpc('admin_assign_driver_vehicle',[randomUUID(),r.right.driver,r.vehicles[1]]),'42501');await a.rejects(()=>a.scalar('select elara_private.vehicle_is_administratively_linkable($1)',[r.vehicles[0]]),'42501');await db.exec('reset role');
  const after=await a.definitions(),targets=['admin_assign_driver_vehicle','validate_driver_vehicle_assignment','vehicle_is_assignable'];for(const f of r.defs){const g=after.find(x=>x.oid===f.oid);assert.ok(g);if(targets.includes(f.name)){const strip=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['prosrc','definition'].includes(k)));assert.deepEqual(strip(g),strip(f));}else assert.deepEqual(g,f);}
 },
 'recovery restores administrative controls without removing pending links or expiry hardening':async(db,r,a)=>{
  const before=await a.all();await db.exec(fs.readFileSync('docs/0064-administrative-vehicle.rollback.sql','utf8').replace(/^begin;$/m,'').replace(/^commit;$/m,''));assert.deepEqual(await a.all(),before);assert.equal(await a.scalar("select to_regprocedure('elara_private.vehicle_is_administratively_linkable(uuid)') is null"),true);assert.ok((await a.scalar("select prosrc from pg_proc where oid='vehicle_is_assignable(uuid)'::regprocedure")).includes('document.expires_at >='));
 }
};
module.exports={setup,api,cases,migration};
