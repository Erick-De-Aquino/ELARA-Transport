'use strict';
// Synthetic fixtures only, shared by embedded and native disposable PostgreSQL.
const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const migration=fs.readFileSync('supabase/migrations/0060_driver_settlement_isolation.sql','utf8');
async function setup(db){
 const h=require('./driver-existing-person-0059-harness.cjs'),r=await h.setup(db),a=h.api(db,r);
 r.owners=[];
 for(const owner of [r.erick,r.roner]){
  await a.claims(r.erick);const d=await a.create(owner.person),key=randomUUID(),email=randomUUID()+'@example.invalid';
  await a.rows('update auth.users set email=$1 where id=$2',[email,owner.auth]);
  await a.call('admin_begin_driver_portal_access',[key,d.driver_id,email,'Isolated 0060 identity',true]);
  await a.call('admin_link_driver_portal_access',[key,owner.auth,true]);
  r.owners.push({...owner,driver:d.driver_id});
 }
 await a.claims(r.erick);
 const customer=await a.scalar('select customer_id from services where id=$1',[r.service]);
 async function settlement(owner,gross){
  await a.claims(r.erick);
  const v=await a.rpc('admin_create_vehicle',[randomUUID(),gross===100?'1234 BCD':'5678 BCD','Local','Isolation']);
  for(const type of ['insurance','itv','circulation_permit','vtc_license'])await a.rpc('admin_register_vehicle_document',[randomUUID(),v.vehicle_id,type,'valid',null,'2099-12-31']);
  await a.rpc('admin_assign_driver_vehicle',[randomUUID(),owner.driver,v.vehicle_id]);
  const service=(await a.rpc('create_service',[customer,'transfer','2026-12-15T09:00:00Z','Isolated origin',null,'Isolated destination',null])).service_id;
  await a.rpc('provision_driver_cash_account',[owner.driver]);
  await a.rpc('finalize_service_pricing',[service,gross,0]);
  const assignment=Object.values(await a.rpc('assign_service',[service,owner.driver,v.vehicle_id]))[0];
  await a.claims(owner);await a.call('initialize_app_session',['conductor']);
  await a.rpc('accept_service_assignment',[assignment]);await a.rpc('start_driver_service',[service]);
  for(const stage of ['waiting_passenger','passenger_on_board','finishing','finished'])await a.rpc('advance_driver_service_progress',[service,stage]);
  await a.rpc('close_driver_service_financial',[service,'full',gross,randomUUID(),null]);
  await a.claims(r.erick);await a.call('initialize_app_session',['superadmin']);
  const period=await a.rows("select date_trunc('month',current_date)::date start,(date_trunc('month',current_date)+interval '1 month - 1 day')::date finish");
  return Object.values(await a.rpc('generate_settlement',[owner.driver,period[0].start,period[0].finish]))[0];
 }
 r.ownA=await settlement(r.owners[0],100);
 r.ownB=await settlement(r.owners[1],200);
 // Additional same-driver QA header, with valid zero totals and no disabled guards.
 r.qaA=await a.scalar(`insert into settlements(human_code,driver_id,settlement_rule_id,driver_type_snapshot,frequency_snapshot,calculation_method_snapshot,period_start,period_end,driver_percentage,elara_percentage,calculation_version)
 select '',$1,settlement_rule_id,'internal_driver','monthly','driver_share','2026-09-01','2026-09-30',70,30,2 from settlements where id=$2 returning id`,[r.owners[0].driver,r.ownA]);
 // Model a historical QA record on the same driver: fixture classification only.
 await a.rows("update elara_private.operation_origin set origin='qa' where table_name='settlements' and row_id=$1",[r.qaA]);
 await a.checkpoint();
 r.financialSnapshot=async()=>{
  const out={};for(const table of ['settlements','settlement_items','settlement_payments','cash_accounts','cash_movements','receivables','service_payments','audit_logs','user_roles','user_driver_links'])out[table]=await a.rows(`select to_jsonb(t) value from public.${table} t order by to_jsonb(t)::text`);return out;
 };
 r.catalog=()=>a.rows("select c.oid::regclass::text name,c.relowner,c.relacl::text,c.relrowsecurity from pg_class c where c.oid in ('public.v_driver_settlement_summary'::regclass,'public.settlements'::regclass,'public.settlement_payments'::regclass) order by 1");
 // Reproduce the exact defect before applying the fix under authenticated RLS.
 await a.claims(r.owners[0]);await a.call('initialize_app_session',['conductor']);
 await db.exec('set role authenticated');
 assert.ok((await a.rows('select settlement_id from v_driver_settlement_summary')).some(x=>x.settlement_id===r.ownB));
 assert.ok((await a.rows('select settlement_id from v_driver_settlement_summary')).some(x=>x.settlement_id===r.qaA));
 await db.exec('reset role');
 r.before=await r.financialSnapshot();r.aclBefore=await r.catalog();
 r.columns=await a.rows("select attname,atttypid,atttypmod from pg_attribute where attrelid='v_driver_settlement_summary'::regclass and attnum>0 order by attnum");
 r.permissions=await a.rows("select oid::regprocedure::text name,proacl::text from pg_proc where pronamespace in('public'::regnamespace,'elara_private'::regnamespace) order by 1");
 r.policies=await a.rows("select * from pg_policies where schemaname='public' order by tablename,policyname");
 r.amounts=[];for(const id of [r.ownA,r.ownB])r.amounts.push(Number(await a.scalar('select driver_amount from settlements where id=$1',[id])));
 await db.exec(migration);
 return {...r,a};
}
const cases={
 'view owner/ACL, RLS, columns and financial records are preserved':async(db,r)=>{
  assert.deepEqual(await r.catalog(),r.aclBefore);assert.deepEqual(await r.financialSnapshot(),r.before);
  assert.deepEqual(await r.a.rows("select attname,atttypid,atttypmod from pg_attribute where attrelid='v_driver_settlement_summary'::regclass and attnum>0 order by attnum"),r.columns);
  assert.deepEqual(await r.a.rows("select oid::regprocedure::text name,proacl::text from pg_proc where pronamespace in('public'::regnamespace,'elara_private'::regnamespace) order by 1"),r.permissions);
  assert.deepEqual(await r.a.rows("select * from pg_policies where schemaname='public' order by tablename,policyname"),r.policies);
  assert.equal(await r.a.scalar("select 'security_invoker=true'=any(reloptions) from pg_class where oid='v_driver_settlement_summary'::regclass"),true);
  assert.equal(await r.a.scalar("select has_table_privilege('anon','v_driver_settlement_summary','select')"),false);
  assert.equal(await r.a.scalar("select has_table_privilege('authenticated','settlements','update')"),false);
 },
 'REAL A/B direct list, summary and UUID detail exclude other drivers and QA':async(db,r)=>{
  for(const [i,owner] of r.owners.entries()){
   await r.a.claims(owner);await r.a.call('initialize_app_session',['conductor']);await db.exec('set local role authenticated');
   const expected=i?r.ownB:r.ownA,other=i?r.ownA:r.ownB;
   assert.deepEqual((await r.a.rows('select settlement_id from v_driver_settlement_summary')).map(x=>x.settlement_id),[expected]);
   assert.equal(Number(await r.a.scalar('select sum(driver_amount) from v_driver_settlement_summary')),r.amounts[i]);
   assert.equal(Number(await r.a.scalar('select count(*) from v_driver_settlement_summary where settlement_id=$1',[expected])),1);
   for(const id of [other,r.qaA])assert.equal(Number(await r.a.scalar('select count(*) from v_driver_settlement_summary where settlement_id=$1',[id])),0);
   assert.equal(Number(await r.a.scalar('select count(*) from settlements where id in ($1,$2)',[other,r.qaA])),0);
   await db.exec('reset role');
  }
 },
 'administrative context sees no portal rows; normal administrative finance is unchanged':async(db,r)=>{
  await r.a.claims(r.owners[0]);await r.a.call('initialize_app_session',['administrativo']);await db.exec('set local role authenticated');
  assert.equal(Number(await r.a.scalar('select count(*) from v_driver_settlement_summary')),0);
  assert.ok(Number(await r.a.scalar('select count(*) from settlements'))>=2);
  await db.exec('reset role');await r.a.call('initialize_app_session',['conductor']);await db.exec('set local role authenticated');
  assert.equal(Number(await r.a.scalar('select count(*) from v_driver_settlement_summary')),1);await db.exec('reset role');
 },
 'expired, missing conductor and revoked link fail closed':async(db,r)=>{
  const owner=r.owners[0];await r.a.claims(owner);await r.a.call('initialize_app_session',['conductor']);
  await r.a.rows("update app_sessions set expires_at=now()-interval '1 second' where app_user_id=$1",[owner.user]);
  await db.exec('set local role authenticated');assert.equal(Number(await r.a.scalar('select count(*) from v_driver_settlement_summary')),0);await db.exec('reset role');
  await r.a.claims({...owner,session:randomUUID()});await db.exec('set local role authenticated');assert.equal(Number(await r.a.scalar('select count(*) from v_driver_settlement_summary')),0);await db.exec('reset role');
  await r.a.claims(r.owners[1]);await r.a.call('initialize_app_session',['conductor']);
  await r.a.rows("update user_driver_links set status='inactive',ended_at=now() where user_id=$1 and status='active'",[r.owners[1].user]);
  await db.exec('set local role authenticated');assert.equal(Number(await r.a.scalar('select count(*) from v_driver_settlement_summary')),0);await db.exec('reset role');
 },
};
module.exports={setup,cases};
