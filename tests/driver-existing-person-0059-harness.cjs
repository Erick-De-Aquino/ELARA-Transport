'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const migration=fs.readFileSync('supabase/migrations/0059_admin_driver_existing_person.sql','utf8');
async function setup(db){
 const r=await require('./operation-scope-0058-harness.cjs').run(db);
 const contracts=await r.a.rows("select oid::text id,pg_get_functiondef(oid) definition from pg_proc where pronamespace in('public'::regnamespace,'elara_private'::regnamespace) and prokind='f' order by oid");
 await db.exec(migration);
 assert.deepEqual(await r.a.rows("select oid::text id,pg_get_functiondef(oid) definition from pg_proc where pronamespace in('public'::regnamespace,'elara_private'::regnamespace) and prokind='f' and proname<>'admin_create_driver_for_existing_person' order by oid"),contracts);
 await r.a.claims(r.erick);return r;
}
function api(db,r){const a=r.a;return {...a,
 async claims(owner){await a.claims(owner);if(owner)await a.rows("select set_config('request.jwt.claims',(current_setting('request.jwt.claims')::jsonb||jsonb_build_object('exp',extract(epoch from now()+interval '1 day')::bigint))::text,false)");},
 create:(person,key=randomUUID(),reason='Authorized local existing identity')=>a.call('admin_create_driver_for_existing_person',[key,person,reason]),
 async snapshot(){const result={};for(const t of ['persons','auth.users','app_users','user_roles','user_driver_links','app_sessions','cash_accounts','cash_movements','service_payments','receivables','expenses','settlements','elara_private.user_admin_rollout']){
  result[t]=await a.rows(`select to_jsonb(t) value from ${t} t order by to_jsonb(t)::text`);
 }return result;}
};}
const cases={
 'two real owner structures create drivers only, replay once and integrate 0051 without removing roles':async(db,r,a)=>{
  const before=await a.snapshot(),drivers=[];
  for(const owner of [r.erick,r.roner]){
   const key=randomUUID(),d=await a.create(owner.person,key);drivers.push(d.driver_id);
   assert.equal(d.person_id,owner.person);assert.equal(d.availability_preference,'unavailable');
   assert.deepEqual(await a.create(owner.person,key),d);
   assert.equal(await a.scalar("select origin from elara_private.operation_origin where table_name='drivers' and row_id=$1",[d.driver_id]),'real');
   assert.equal(Number(await a.scalar("select count(*) from audit_logs where request_id=$1 and metadata->>'operation'='admin_driver_existing_person_created'",[key])),1);
   await a.rejects(()=>a.create(owner.person,key,'Changed reason'),'23505');
   await a.rejects(()=>a.create(owner.person),'23505');
  }
  assert.deepEqual(await a.snapshot(),before);
  for(const [i,owner] of [r.erick,r.roner].entries()){
   // Only isolated Auth fixtures receive a contact address; production is never used.
   const email=randomUUID()+'@example.invalid';await a.rows('update auth.users set email=$1 where id=$2',[email,owner.auth]);
   const key=randomUUID();await a.call('admin_begin_driver_portal_access',[key,drivers[i],email,'Explicit existing identity',true]);
   await a.call('admin_link_driver_portal_access',[key,owner.auth,true]);
   assert.equal(Number(await a.scalar("select count(*) from user_driver_links where user_id=$1 and driver_id=$2 and status='active'",[owner.user,drivers[i]])),1);
  }
  assert.deepEqual(await a.rows("select user_id,role_key from user_roles where role_key<>'conductor' order by id"),
   before.user_roles.map(x=>x.value).filter(x=>x.role_key!=='conductor').sort((x,y)=>x.id.localeCompare(y.id)).map(x=>({user_id:x.user_id,role_key:x.role_key})));
  for(const [i,owner] of [r.erick,r.roner].entries()){
   await a.claims(owner);await a.call('initialize_app_session',['conductor']);
   await db.exec('set local role authenticated');
   assert.equal(await a.scalar('select rls_current_driver_id()'),drivers[i]);
   assert.deepEqual((await a.rows('select id from drivers')).map(x=>x.id),[drivers[i]]);
   assert.equal(Number(await a.scalar('select count(*) from services')),0);
   assert.equal(Number(await a.scalar('select count(*) from get_driver_expenses()')),0);
   assert.equal(Number(await a.scalar('select count(*) from settlements')),0);
   await db.exec('reset role');
  }
 },
 'missing, QA, inactive identity and revoked driver role fail closed':async(db,r,a)=>{
  await a.rejects(()=>a.create(randomUUID()),'23514');
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='persons' and origin='qa' limit 1");
  await a.rejects(()=>a.create(qa),'23514');
  await db.exec('savepoint qa_identity');
  await a.rows("update elara_private.operation_origin set origin='qa' where table_name='persons' and row_id=$1",[r.roner.person]);
  await a.rejects(()=>a.create(r.roner.person),'23514');await db.exec('rollback to qa_identity');
  await db.exec('savepoint inactive');await a.rows("update app_users set status='inactive',inactive_at=now() where id=$1",[r.roner.user]);
  await a.rejects(()=>a.create(r.roner.person),'23514');await db.exec('rollback to inactive');
  await a.rows("insert into user_roles(user_id,role_key,status,revoked_at,ends_at) values($1,'conductor','revoked',now(),now())",[r.roner.user]);
  await a.rejects(()=>a.create(r.roner.person),'23514');
 },
 'administrative context alone, anonymous and expired actor session cannot create':async(db,r,a)=>{
  await a.call('initialize_app_session',['administrativo']);await a.rejects(()=>a.create(r.roner.person),'42501');
  await a.call('initialize_app_session',['superadmin']);
  await a.claims({...r.erick,session:randomUUID()});await a.rejects(()=>a.create(r.roner.person),'28000');
  await a.claims(r.erick);await db.exec('set local role anon');await a.rejects(()=>a.create(r.roner.person),'42501');await db.exec('reset role');
 },
 'replay after revocation is rejected; an audit failure rolls back driver and origin':async(db,r,a)=>{
  const key=randomUUID(),d=await a.create(r.roner.person,key);
  const email=randomUUID()+'@example.invalid',access=randomUUID();
  await a.rows('update auth.users set email=$1 where id=$2',[email,r.roner.auth]);
  await a.call('admin_begin_driver_portal_access',[access,d.driver_id,email,'Existing local identity',true]);
  await a.call('admin_link_driver_portal_access',[access,r.roner.auth,true]);
  await a.call('admin_revoke_driver_portal_access',[randomUUID(),d.driver_id,'Local revoke']);
  await a.rejects(()=>a.create(r.roner.person,key),'23514');
  assert.ok(await a.scalar("select user_has_active_role($1,'superadmin')",[r.roner.user]));
  await db.exec("create function public.fail_0059_audit() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='admin_driver_existing_person_created' then raise exception 'Local audit failure';end if;return new;end$$;create trigger fail_0059_audit before insert on public.audit_logs for each row execute function public.fail_0059_audit()");
  const n=await a.scalar('select count(*) from drivers');await a.rejects(()=>a.create(r.erick.person),'P0001');
  assert.equal(await a.scalar('select count(*) from drivers'),n);
 },
 'owner, search path and ACL are narrow; installation preserves every previous contract':async(db,r,a)=>{
  const p=(await a.rows("select proowner::regrole::text owner,proconfig,prosecdef,has_function_privilege('anon',oid,'execute') anon,has_function_privilege('service_role',oid,'execute') service,has_function_privilege('authenticated',oid,'execute') authenticated from pg_proc where oid='public.admin_create_driver_for_existing_person(uuid,uuid,text,text,date,text)'::regprocedure"))[0];
  assert.equal(p.owner,'postgres');assert.deepEqual(p.proconfig,['search_path=pg_catalog']);assert.ok(p.prosecdef&&p.authenticated&&!p.anon&&!p.service);
  assert.equal(Number(await a.scalar('select count(*) from elara_private.user_admin_rollout')),0);
 }
};
module.exports={setup,api,cases,migration};
