'use strict';
const fs=require('fs'),assert=require('assert/strict'),{randomUUID}=require('crypto'),old=require('./administrative-vehicle-0064-harness.cjs');
const {migration}=require('../scripts/build-vehicle-document-0065.cjs');let plate=6500;
async function block(db,fn,message){await db.exec('savepoint document_guard');try{await assert.rejects(fn,e=>e.code==='23514'&&e.message===message);}finally{await db.exec('rollback to savepoint document_guard;release savepoint document_guard');}}
async function setup(db){const r=await old.setup(db),a=old.api(db,r);const generated=await require('../scripts/build-vehicle-document-0065.cjs').generate(db);assert.equal(generated.sql,fs.readFileSync(migration,'utf8'),'Reproducible SQL');assert.equal(generated.rollback,fs.readFileSync('docs/0065-vehicle-document.rollback.sql','utf8'));r.docDefinitions=await a.definitions();r.docData=await a.all();r.docMetadata=await a.metadata();await db.exec(fs.readFileSync(migration,'utf8'));assert.deepEqual(await a.all(),r.docData);assert.deepEqual(await a.metadata(),r.docMetadata);return r;}
function api(db,r){const a=old.api(db,r);return {...a,
 document:(v,old=null,key=randomUUID(),status='valid',expiry='2028-12-01',issued='2026-12-01')=>a.rpc('admin_register_vehicle_document',[key,v,'vtc_license',status,issued,expiry,null,null,old,old?'Granted authorization documented':null]),
 current:v=>a.scalar("select id from vehicle_documents where vehicle_id=$1 and document_type_key='vtc_license' and replaced_at is null and status not in('replaced','annulled')",[v]),
 async pending(){const v=(await a.rpc('admin_create_vehicle',[randomUUID(),String(++plate)+' BCD','Isolated','Document'])).vehicle_id;const d=await a.rpc('admin_register_vehicle_document',[randomUUID(),v,'vtc_license','pending']);for(const driver of [r.left.driver,r.right.driver])await a.rpc('admin_assign_driver_vehicle',[randomUUID(),driver,v]);return {v,d:d.document_id};}
};}
const cases={
 'new valid document and pending replacement preserve two active links, zero occupancy, history, receipts and audit':async(db,r,a)=>{
  const {v,d}=await a.pending(),finance=await a.finance(),links=await a.rows('select * from driver_vehicle_assignments where vehicle_id=$1 order by id',[v]),audit=Number(await a.scalar('select count(*) from audit_logs')),key=randomUUID();
  const next=await a.document(v,d,key);await a.checkpoint();assert.deepEqual(await a.document(v,d,key),next);
  assert.equal(Number(await a.scalar('select count(*) from audit_logs')),audit+2);assert.equal(Number(await a.scalar('select count(*) from audit_logs where entity_id=any($1::uuid[])',[ [d,next.document_id] ])),3);
  const previous=(await a.rows('select * from vehicle_documents where id=$1',[d]))[0];assert.equal(previous.status,'pending');assert.equal(previous.expires_at,null);assert.ok(previous.replaced_at);assert.equal(previous.replaced_by_document_id,next.document_id);
  assert.equal(await a.current(v),next.document_id);assert.equal((await a.occupied()).filter(o=>o.vehicle_id===v).length,0);assert.deepEqual(await a.rows('select * from driver_vehicle_assignments where vehicle_id=$1 order by id',[v]),links);assert.deepEqual(await a.finance(),finance);
  await a.rejects(()=>a.document(v,d,randomUUID()),'23514');await a.rejects(()=>a.document(v,d,key,'pending'),'23505');
  // Another documentary type not previously registered also works with both links.
  const fresh=await a.rpc('admin_register_vehicle_document',[randomUUID(),v,'insurance','valid',null,'2028-12-01']);assert.ok(fresh.document_id);
 },
 'pending acceptance, accepted and reassignment-required assignments retain the document guard':async(db,r,a)=>{
  const s=await a.prepared(),v=r.vehicles[0],d=await a.current(v);await a.claims(r.erick);
  for(const status of ['accepted','pending_acceptance','reassignment_required']){await a.rows('update service_assignments set assignment_status=$2 where id=$1',[s.assignment,status]);await block(db,()=>a.document(v,d),'Vehicle document update blocked by live service assignment.');}
 },
 'active occupancy blocks even if assignment is ended; no document/audit mutation':async(db,r,a)=>{
  const s=await a.prepared();await a.call('start_driver_service',[s.id]);await a.checkpoint();await a.claims(r.erick);const before=await a.all(),d=await a.current(s.vehicle);
  await block(db,()=>a.document(s.vehicle,d),'Vehicle document update blocked by active occupancy.');assert.deepEqual(await a.all(),before);
  // Defensive isolated corruption: ended assignment must not hide an occupancy.
  await a.rows('update service_assignments set ended_at=now() where id=$1',[s.assignment]);await block(db,()=>a.document(s.vehicle,d),'Vehicle document update blocked by active occupancy.');
 },
 'dates, explicit replacement, type, reference and status integrity remain enforced':async(db,r,a)=>{
  const {v,d}=await a.pending();for(const args of [[v,d,randomUUID(),'valid',null],[v,d,randomUUID(),'valid','2000-01-01','1999-01-01'],[v,d,randomUUID(),'valid','2028-01-01','2029-01-01'],[v,null]])await a.rejects(()=>a.document(...args),'23514');
  await a.rejects(()=>a.rpc('admin_register_vehicle_document',[randomUUID(),v,'unknown','valid']),'23503');await a.rejects(()=>a.rpc('admin_register_vehicle_document',[randomUUID(),v,'vtc_license','expired']),'23514');
  const result=await a.document(v,d);assert.equal(await a.scalar('select reference_number from vehicle_documents where id=$1',[result.document_id]),null);
 },
 'UTC expiry boundary agrees with 0064; missing or expired dates never become assignable':async(db,r,a)=>{
  const {v,d}=await a.pending(),today=await a.scalar("select (statement_timestamp() at time zone 'UTC')::date");await db.exec("set local timezone='Pacific/Honolulu'");const n=await a.document(v,d,randomUUID(),'valid',today,null);assert.equal(n.status,'valid');assert.equal(await a.scalar('select vehicle_is_assignable($1)',[v]),false); // Other mandatory documents missing.
 },
 'audit failure rolls back document history, receipt and active links atomically':async(db,r,a)=>{
  const {v,d}=await a.pending();await db.exec("create function pg_temp.fail_document_audit() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='admin_vehicle_document_registered' then raise exception 'isolated audit failure'; end if;return new;end$$;create trigger isolated_document_audit before insert on audit_logs for each row execute function pg_temp.fail_document_audit()");const before=await a.all();await a.rejects(()=>a.document(v,d),'P0001');assert.deepEqual(await a.all(),before);
 },
 'authorization, direct DML RLS and QA isolation are unchanged':async(db,r,a)=>{
  const {v,d}=await a.pending();for(const actor of [null,r.left,{...r.erick,session:randomUUID()}]){await a.claims(actor);await a.rejects(()=>a.document(v,d),actor===r.left?'42501':'28000');}await a.claims(r.erick);const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='vehicles' and origin='qa' limit 1");await a.rejects(()=>a.document(qa),'23503');
  await db.exec('set local role authenticated');await a.rejects(()=>a.rows("update vehicle_documents set reference_number='not allowed' where id=$1",[d]),'42501');await db.exec('reset role');
 },
 'only the documentary RPC body changes; OID/signature/ACL and 0063/0064 financial contracts remain identical':async(db,r,a)=>{
  const after=await a.definitions();for(const f of r.docDefinitions){const g=after.find(g=>g.oid===f.oid);if(f.name==='admin_register_vehicle_document'){const strip=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['prosrc','definition'].includes(k)));assert.deepEqual(strip(g),strip(f));}else assert.deepEqual(g,f);}assert.deepEqual(await a.metadata(),r.docMetadata);
 },
 'authorized rollback restores old guard without changing historical rows or 0064 eligibility':async(db,r,a)=>{
  const {v,d}=await a.pending();await a.document(v,d);const before=await a.all();await db.exec(fs.readFileSync('docs/0065-vehicle-document.rollback.sql','utf8').replace(/^begin;$/m,'').replace(/^commit;$/m,''));assert.deepEqual(await a.all(),before);await a.rejects(async()=>a.document(v,await a.current(v)),'23514');assert.ok(await a.scalar('select elara_private.vehicle_is_administratively_linkable($1)',[v]));
 }
};
module.exports={setup,api,cases,migration};
