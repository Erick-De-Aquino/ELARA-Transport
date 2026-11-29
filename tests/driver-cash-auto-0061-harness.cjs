'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const old=require('./driver-existing-person-0059-harness.cjs');
const migration=fs.readFileSync('supabase/migrations/0061_driver_cash_account_on_create.sql','utf8');
const rollback=fs.readFileSync('docs/0061-driver-cash-account.rollback.sql','utf8');
const within=sql=>sql.replace(/^begin;$/m,'').replace(/^commit;$/m,'');
const targets=['admin_create_driver','admin_create_driver_for_existing_person'];
async function setup(db){const r=await old.setup(db);await db.exec(fs.readFileSync('supabase/migrations/0060_driver_settlement_isolation.sql','utf8'));return r;}
function api(db,r){const a=old.api(db,r);return {...a,
 createNew:(key=randomUUID(),kind='internal_driver')=>a.rpc('admin_create_driver',[key,'Isolated','New driver',kind]),
 async tables(){return a.rows("select n.nspname schema,c.relname name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','elara_private','auth') and c.relkind='r' order by 1,2");},
 async all(){const rows={};for(const t of await this.tables())rows[t.schema+'.'+t.name]=await a.rows(`select to_jsonb(t) v from "${t.schema}"."${t.name}" t order by to_jsonb(t)::text`);return rows;},
 async definitions(){return a.rows("select n.nspname schema,p.proname name,p.oid::text oid,pg_get_function_identity_arguments(p.oid) args,pg_get_function_result(p.oid) result,p.proowner::text owner,p.proacl::text acl,p.prosecdef,p.proconfig,p.prosrc,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','elara_private') and p.prokind='f' order by p.oid");},
 async metadata(){return a.rows("select c.oid::text oid,c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text acl from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','elara_private') order by c.oid");},
 async account(driver){const rows=await a.rows("select c.*,o.origin,public.calculate_cash_account_balance(c.id)::text balance from public.cash_accounts c join elara_private.operation_origin o on o.table_name='cash_accounts' and o.row_id=c.id where c.driver_id=$1",[driver]);assert.equal(rows.length,1);const c=rows[0];assert.equal(c.account_type,'driver');assert.equal(c.status,'active');assert.equal(c.currency_code,'EUR');assert.equal(c.origin,'real');assert.equal(Number(c.opening_balance),0);assert.equal(Number(c.balance),0);assert.equal(Number(await a.scalar('select count(*) from cash_movements where cash_account_id=$1',[c.id])),0);return c;}
};}
async function install(db,a){const before=await a.all(),defs=await a.definitions(),meta=await a.metadata();await db.exec(migration);assert.deepEqual(await a.all(),before);assert.deepEqual(await a.metadata(),meta);const after=await a.definitions();assert.equal(after.length,defs.length);for(const f of defs){const g=after.find(x=>x.oid===f.oid);assert.ok(g);if(targets.includes(f.name)){const strip=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['prosrc','definition'].includes(k)));assert.deepEqual(strip(g),strip(f));assert.notEqual(g.prosrc,f.prosrc);}else assert.deepEqual(g,f);}return {before,defs,meta};}
async function unchangedExcept(a,before,allowed){const after=await a.all();assert.deepEqual(Object.keys(after),Object.keys(before));for(const t of Object.keys(before)){
 if(!allowed.includes(t))assert.deepEqual(after[t],before[t],t+' must be unchanged');
 else if(t!=='public.human_code_counters')for(const old of before[t])assert.ok(after[t].some(now=>JSON.stringify(now)===JSON.stringify(old)),t+' historical row must remain identical');
}}
const allowed=['public.persons','public.drivers','public.cash_accounts','public.human_code_counters','public.audit_logs','elara_private.operation_origin'];
const cases={
 'existing portal access remains separate; genuine local conductor context reads zero summary with RLS':async(db,r,a)=>{
  const d=await a.create(r.roner.person),c=await a.account(d.driver_id),email=randomUUID()+'@example.invalid',key=randomUUID();
  await a.rows('update auth.users set email=$1 where id=$2',[email,r.roner.auth]);
  await a.call('admin_begin_driver_portal_access',[key,d.driver_id,email,'Isolated portal compatibility',true]);await a.call('admin_link_driver_portal_access',[key,r.roner.auth,true]);
  await a.claims(r.roner);await a.call('initialize_app_session',['conductor']);await db.exec('set local role authenticated');
  // Cash account tables remain administrative; the existing summary RPC is the
  // authorized conductor read path. Do not widen SELECT policies for this test.
  assert.deepEqual(await a.rows('select id from cash_accounts'),[]);
  const summary=await a.rpc('get_driver_cash_finance_summary',[]);assert.equal(summary.driver_id,d.driver_id);assert.equal(summary.currency_code,'EUR');
  for(const [field,value] of Object.entries(summary))if(!['driver_id','currency_code'].includes(field))assert.equal(Number(value),0,field);
  await a.rejects(()=>a.createNew(),'42501');await a.rejects(()=>a.create(r.erick.person),'42501');await db.exec('reset role');
 },
 'new person: internal and external REAL drivers create one zero-EUR account and exact legacy result':async(db,r,a)=>{
  for(const kind of ['internal_driver','external_collaborator']){const b=await a.all(),key=randomUUID(),d=await a.createNew(key,kind);assert.deepEqual(Object.keys(d).sort(),['person_id','driver_id','driver_human_code','administrative_status','availability_preference'].sort());assert.equal(d.administrative_status,'active');const c=await a.account(d.driver_id);assert.equal(c.created_by,r.erick.user);assert.deepEqual(await a.createNew(key,kind),d);await unchangedExcept(a,b,allowed);assert.equal(Number(await a.scalar("select count(*) from audit_logs where entity_id=$1 and metadata->>'operation'='driver_cash_account_provision'",[c.id])),1);await a.checkpoint();}
 },
 'existing person/Auth: one REAL account, replay, no changes to identities roles links or 0051':async(db,r,a)=>{
  const b=await a.all(),key=randomUUID(),d=await a.create(r.roner.person,key),c=await a.account(d.driver_id);assert.equal(d.person_id,r.roner.person);assert.deepEqual(await a.create(r.roner.person,key),d);assert.equal((await a.account(d.driver_id)).id,c.id);await a.rejects(()=>a.create(r.roner.person),'23505');await unchangedExcept(a,b,allowed.filter(t=>t!=='public.persons'));await a.checkpoint();
 },
 'historical receipts without accounts remain read-only for both creation paths':async(db,r,a)=>{
  await db.exec(within(rollback));const newKey=randomUUID(),existingKey=randomUUID(),n=await a.createNew(newKey),e=await a.create(r.roner.person,existingKey);assert.equal(Number(await a.scalar('select count(*) from cash_accounts where driver_id=any($1::uuid[])',[[n.driver_id,e.driver_id]])),0);await db.exec(within(migration));const b=await a.all();assert.deepEqual(await a.createNew(newKey),n);assert.deepEqual(await a.create(r.roner.person,existingKey),e);assert.deepEqual(await a.all(),b);
 },
 'failed provisioning and post-provision audit failure roll back full new-person and existing-person creation':async(db,r,a)=>{
  for(const path of ['new','existing'])for(const table of ['cash_accounts','audit_logs']){
   await db.exec('savepoint fault_setup');const condition=table==='audit_logs'?"if new.metadata->>'catalog_contract'='0048' then raise exception 'Local post-account failure';end if;":"raise exception 'Local provision failure';";
   await db.exec(`create function public.local_0061_fault() returns trigger language plpgsql as $$begin ${condition} return new;end$$;create trigger local_0061_fault before insert on public.${table} for each row execute function public.local_0061_fault()`);
   const b=await a.all();await a.rejects(()=>path==='new'?a.createNew():a.create(r.roner.person),'P0001');assert.deepEqual(await a.all(),b);await db.exec('rollback to fault_setup; release fault_setup');
  }
 },
 'existing active account is reused and inactive account requires review':async(db,r,a)=>{
  const d=await a.createNew(),c=await a.account(d.driver_id),b=await a.all();assert.equal(await a.call('provision_driver_cash_account',[d.driver_id]),c.id);assert.deepEqual(await a.all(),b);
  await a.rows("update cash_accounts set status='closed',closed_at=now() where id=$1",[c.id]);const inactive=await a.all();await a.rejects(()=>a.call('provision_driver_cash_account',[d.driver_id]),'23514');assert.deepEqual(await a.all(),inactive);
 },
 'inactive account encountered inside a new alta aborts rather than bypassing the provision contract':async(db,r,a)=>{
  // Fixture-only trigger models an incompatible dependency. No production connection.
  await db.exec("create function public.local_0061_inactive() returns trigger language plpgsql as $$begin insert into public.cash_accounts(name,account_type,driver_id,status,closed_at,created_by) values('Isolated incompatible account','driver',new.id,'closed',now(),public.require_admin_user());return new;end$$;create trigger local_0061_inactive after insert on public.drivers for each row execute function public.local_0061_inactive()");
  const b=await a.all();await a.rejects(()=>a.createNew(),'23514');assert.deepEqual(await a.all(),b);await a.rejects(()=>a.create(r.roner.person),'23514');assert.deepEqual(await a.all(),b);
 },
 'admin vs superadmin permissions, invalid sessions and direct DML remain restricted':async(db,r,a)=>{
  await a.call('initialize_app_session',['administrativo']);await db.exec('set local role authenticated');const d=await a.createNew();await db.exec('reset role');await a.account(d.driver_id);await a.rejects(()=>a.create(r.roner.person),'42501');await a.call('initialize_app_session',['superadmin']);
  await a.claims({...r.erick,session:randomUUID()});await a.rejects(()=>a.createNew(),'28000');await a.claims(r.erick);
  for(const role of ['anon','service_role']){await db.exec('set local role '+role);await a.rejects(()=>a.createNew(),'42501');await a.rejects(()=>a.create(r.roner.person),'42501');await db.exec('reset role');}
  for(const table of ['drivers','cash_accounts','cash_movements'])for(const priv of ['insert','update','delete'])assert.equal(await a.scalar('select has_table_privilege($1,$2,$3)',['authenticated','public.'+table,priv]),false);
 },
 'inactive REAL scope creates no automatic account and QA historical rows remain intact':async(db,r,a)=>{
  await a.rows('update elara_private.operation_scope_state set enabled=false where singleton');const b=await a.all(),d=await a.createNew();assert.equal(Number(await a.scalar('select count(*) from cash_accounts where driver_id=$1',[d.driver_id])),0);assert.equal(await a.scalar("select origin from elara_private.operation_origin where table_name='drivers' and row_id=$1",[d.driver_id]),'pending');await unchangedExcept(a,b,allowed.filter(t=>t!=='public.cash_accounts'));await a.rejects(()=>a.create(r.roner.person),'23514');
 },
 'QA existing identity cannot gain REAL box and replay after deactivation never repairs':async(db,r,a)=>{
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='persons' and origin='qa' limit 1"),b=await a.all();await a.rejects(()=>a.create(qa),'23514');assert.deepEqual(await a.all(),b);
  const key=randomUUID(),d=await a.create(r.roner.person,key),c=await a.account(d.driver_id);await a.rows("update cash_accounts set status='closed',closed_at=now() where id=$1",[c.id]);const after=await a.all();assert.deepEqual(await a.create(r.roner.person,key),d);assert.deepEqual(await a.all(),after);
 },
 'rollback artifact restores only bodies and keeps newly created financial accounts and history':async(db,r,a)=>{
  const d=await a.createNew(),c=await a.account(d.driver_id),b=await a.all();await db.exec(within(rollback));assert.deepEqual(await a.all(),b);assert.equal((await a.account(d.driver_id)).id,c.id);const e=await a.createNew();assert.equal(Number(await a.scalar('select count(*) from cash_accounts where driver_id=$1',[e.driver_id])),0);await db.exec(within(migration));
 }
};
module.exports={setup,api,install,cases,migration,rollback,unchangedExcept};
