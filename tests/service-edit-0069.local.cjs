// Native PostgreSQL, disposable loopback database only. No production credentials.
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{randomUUID}=require('crypto');
const old=require('./service-edit-0068-harness.cjs'),base=require('./company-contacts-0056-harness.cjs');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:4000};
const database='elara_0069_'+randomUUID().replaceAll('-','');
async function connect(database){const c=new Client({...config,database});await c.connect();await c.query("set statement_timeout='60s';set lock_timeout='8s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;try{
 await control.query('create database '+database+' template template0');db=await connect(database);const r=await old.setup(db),a=old.api(db,r);
 const tx=async(actor,run)=>{await db.query('begin');try{await a.claims(actor);const result=await run();await db.query('commit');return result;}catch(e){await db.query('rollback');throw e;}};
 const id=await tx(r.erick,async()=>{const p=await a.pending();await a.call('update_service',[p,'2099-01-03T22:45:00Z',null,null]);return p;});
 await tx(r.left,()=>a.accept(id));
 await tx(r.erick,()=>a.call('reassign_service',[id,r.left.driver,r.vehicles[0],'Local client reassignment',true]));
 assert.equal(await a.scalar('select operational_status from services where id=$1',[id]),'confirmed');
 assert.equal((await tx(r.erick,()=>a.editContext(id))).assignment_status,'pending_acceptance');
 const before=await tx(r.erick,()=>a.editContext(id));assert.match(before.scheduled_start_at,/22:45/);let returned=false,failure;
 try{await tx(r.erick,async()=>{await a.edit(id,{schedule:'2099-01-03T22:00:00Z',reason:'a solicitud del cliente'});returned=true;});}catch(e){failure=e;}
 assert.ok(returned,'0068 function returns before deferred integrity fails');assert.equal(failure?.code,'23514');assert.match(failure.message,/Services require an accepted assignment before confirmation/);assert.match(failure.where,/validate_service_integrity/);
 assert.deepEqual(await tx(r.erick,()=>a.editContext(id)),before);
 console.log(JSON.stringify({reproduced:true,code:failure.code,message:failure.message,where:failure.where,rpc_returned_before_commit:true,rollback_verified:true}));
 if(process.argv.includes('--reproduce-only'))return;
 let passed=1;
 const check=async(name,run)=>{await run();passed++;console.log('PASS native '+name);};
 const snapshot=async()=>({finance:await a.finance(),payments:await a.noPayments()});
 const state=id=>a.scalar('select operational_status from services where id=$1',[id]);
 const context=id=>tx(r.erick,()=>a.editContext(id));
 const pending=()=>tx(r.erick,()=>a.pending());
 const accepted=async()=>{const id=await pending();await tx(r.left,()=>a.accept(id));return id;};
 const expect=async(actor,run,code)=>assert.rejects(()=>tx(actor,run),e=>{assert.equal(e.code,code,e.message);return true;});
 const security=()=>a.rows("select p.oid,p.proowner,p.proacl::text,p.prosecdef,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','elara_private','elara_scoped') order by p.oid");
 const policies=()=>a.rows("select to_jsonb(p) row from pg_policies p where schemaname in('public','elara_private','elara_scoped') order by to_jsonb(p)::text");
 const privateRows=async()=>{const out={};for(const t of ['service_edit_revisions','service_edit_receipts','service_accept_tickets'])out[t]=await a.rows('select to_jsonb(t) row from elara_private.'+t+' t order by to_jsonb(t)::text');return out;};
 const defs=await a.definitions(),data=await a.all(),money=await snapshot(),acl=await security(),rls=await policies();
 await db.query('begin');await db.exec(fs.readFileSync('supabase/migrations/20261205182040_0069_service_edit_confirmation_integrity.sql','utf8'));await db.query('commit');
 await check('additive install changes only the pinned RPC definition, no rows or ACLs',async()=>{
  assert.deepEqual(await a.all(),data);assert.deepEqual(await snapshot(),money);assert.deepEqual(await security(),acl);assert.deepEqual(await policies(),rls);
  const after=await a.definitions();assert.equal(after.length,defs.length);let changed=0;
  for(const d of defs){const n=after.find(x=>x.oid===d.oid);if(JSON.stringify(n)!==JSON.stringify(d)){changed++;assert.match(JSON.stringify(d),/admin_edit_service_versioned/);assert.equal(n.owner,d.owner);assert.deepEqual(n.acl,d.acl);}}
  assert.equal(changed,1);
 });
 await check('confirmed/pending reschedule commits with explicit audited reset and intact price',async()=>{
  const beforeMoney=await snapshot();await tx(r.erick,()=>a.edit(id,{schedule:'2099-01-03T22:00:00Z',reason:'a solicitud del cliente'}));
  assert.equal(await state(id),'pending');const c=await context(id);assert.notEqual(c.assignment_id,before.assignment_id);assert.equal(c.assignment_status,'pending_acceptance');assert.match(c.scheduled_start_at,/22:00/);
  const audit=(await a.rows("select metadata from audit_logs where entity_id=$1 and metadata->>'operation'='service_acceptance_reset_for_edit'",[id]))[0];assert.equal(audit.metadata.reason,'a solicitud del cliente');assert.equal(audit.metadata.previous_status,'confirmed');assert.equal(audit.metadata.next_status,'pending');
  assert.equal(Number(await a.scalar("select count(*) from service_status_history where service_id=$1 and from_status='confirmed' and to_status='pending'",[id])),1);assert.deepEqual(await snapshot(),beforeMoney);
 });
 await check('stale old assignment is refused; new acceptance commits and reconfirms',async()=>{
  await expect(r.left,()=>a.accept(id,before),'42501');await tx(r.left,()=>a.accept(id));assert.equal(await state(id),'confirmed');
 });
 await check('accepted reschedule commits; only fresh acceptance can reconfirm',async()=>{
  const c=await context(id);await tx(r.erick,()=>a.edit(id,{schedule:'2099-01-04T22:00:00Z'}));assert.equal(await state(id),'pending');
  await expect(r.left,()=>a.accept(id,c),'42501');await tx(r.left,()=>a.accept(id));assert.equal(await state(id),'confirmed');
 });
 await check('accepted internal note with unchanged explicit schedule neither renews nor resets',async()=>{
  const c=await context(id);await tx(r.erick,()=>a.edit(id,{schedule:c.scheduled_start_at,internal:'Internal only',reason:null}));const n=await context(id);
  assert.equal(n.assignment_id,c.assignment_id);assert.equal(n.assignment_status,'accepted');assert.equal(await state(id),'confirmed');
 });
 await check('pending internal note keeps assignment; stale version of that same assignment is refused',async()=>{
  const p=await pending(),c=await context(p);await tx(r.erick,()=>a.edit(p,{internal:'Internal change',reason:null}));assert.equal((await context(p)).assignment_id,c.assignment_id);
  await expect(r.left,()=>a.accept(p,c),'40001');await tx(r.left,()=>a.accept(p));
 });
 await check('historical confirmed/pending internal-only edit resets status but does not renew assignment',async()=>{
  const p=await accepted();await tx(r.erick,()=>a.call('reassign_service',[p,r.left.driver,r.vehicles[0],'Historical pending assignment',true]));const c=await context(p);
  await tx(r.erick,()=>a.edit(p,{internal:'Internal review only',reason:null}));const n=await context(p);assert.equal(n.assignment_id,c.assignment_id);assert.equal(n.assignment_status,'pending_acceptance');assert.equal(await state(p),'pending');
 });
 await check('confirmed service after rejection can be edited without fabricating an assignment',async()=>{
  const p=await accepted();await tx(r.erick,()=>a.call('reassign_service',[p,r.left.driver,r.vehicles[0],'Before rejection',true]));const c=await context(p);await tx(r.left,()=>a.call('reject_service_assignment',[c.assignment_id,'Local rejection']));
  assert.equal(await state(p),'confirmed');await tx(r.erick,()=>a.edit(p,{schedule:'2099-01-05T22:00:00Z'}));assert.equal(await state(p),'pending');assert.equal((await context(p)).assignment_id,null);
 });
 await check('unassigned and initially pending assigned services reschedule and commit',async()=>{
  const s=await tx(r.erick,()=>a.create('45',randomUUID(),false));await tx(r.erick,()=>a.edit(s.service_id,{schedule:'2099-01-05T22:00:00Z'}));assert.equal(await state(s.service_id),'pending');
  const p=await pending();await tx(r.erick,()=>a.edit(p,{schedule:'2099-01-05T23:00:00Z'}));await tx(r.left,()=>a.accept(p));
 });
 await check('identical request replays exactly; changed payload cannot reuse receipt',async()=>{
  const p=await pending(),c=await context(p),opts={version:c.version,key:randomUUID(),notes:'Replay exact conditions'};
  const first=await tx(r.erick,()=>a.edit(p,opts));assert.deepEqual(await tx(r.erick,()=>a.edit(p,opts)),first);await expect(r.erick,()=>a.edit(p,{...opts,notes:'Different'}),'23505');
 });
 await check('reassign after edit keeps history, old driver denied and new driver accepts',async()=>{
  const p=await accepted();await tx(r.erick,()=>a.edit(p,{notes:'Relevant conditions'}));await tx(r.erick,()=>a.call('reassign_service',[p,r.right.driver,r.vehicles[0],'Later administrative reassignment',true]));
  await expect(r.left,()=>a.editContext(p),'42501');await tx(r.right,()=>a.accept(p));assert.equal(await state(p),'confirmed');assert.equal(Number(await a.scalar('select count(*) from service_assignments where service_id=$1',[p])),3);
 });
 await check('audit failure rolls back reset, revisions, renewal, history and receipt',async()=>{
  const p=await accepted(),c=await context(p),beforeAll=await a.all(),beforePrivate=await privateRows();
  await db.exec("create function public.local_0069_fail() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='service_conditions_edited' then raise exception 'Local audit failure';end if;return new;end$$;create trigger local_0069_fail before insert on audit_logs for each row execute function public.local_0069_fail()");
  await expect(r.erick,()=>a.edit(p,{version:c.version,notes:'Rollback changed notes'}),'P0001');assert.deepEqual(await a.all(),beforeAll);assert.deepEqual(await privateRows(),beforePrivate);assert.deepEqual(await context(p),c);await db.exec('drop trigger local_0069_fail on audit_logs;drop function public.local_0069_fail()');
 });
 await check('authenticated admin can edit, unauthorized driver and QA cannot; original confirmation guard remains active',async()=>{
  const p=await accepted();await tx(r.erick,async()=>{await db.exec('set local role authenticated');try{await a.edit(p,{notes:'Authenticated administrative change'});}finally{await db.exec('reset role');}});
  await expect(r.left,()=>a.edit(p,{notes:'Forbidden driver edit'}),'42501');
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='services' and origin='qa' limit 1");await expect(r.erick,()=>a.edit(qa,{version:'test'}),'23503');
  const s=await tx(r.erick,()=>a.create('45',randomUUID(),false));await expect(r.erick,()=>a.rows("update services set operational_status='confirmed' where id=$1",[s.service_id]),'23514');
 });
 await check('started and completed services reject edits without finance changes',async()=>{
  const p=await accepted();await tx(r.left,()=>a.call('start_driver_service',[p]));const beforeMoney=await snapshot();await expect(r.erick,()=>a.edit(p,{notes:'Invalid in progress edit'}),'23514');
  await tx(r.left,()=>a.finish({id:p,owner:r.left}));await expect(r.erick,()=>a.edit(p,{notes:'Invalid completed edit'}),'23514');assert.deepEqual(await snapshot(),beforeMoney);
 });
 async function race(leftRun,rightRun,code){const left=await connect(database),right=await connect(database),la=old.api(left,{...r,a:base.api(left)}),ra=old.api(right,{...r,a:base.api(right)});try{
  await left.query('begin');await right.query('begin');await la.claims(r.erick);await ra.claims(r.erick);const lp=(await left.query('select pg_backend_pid() pid')).rows[0].pid,rp=(await right.query('select pg_backend_pid() pid')).rows[0].pid;
  const first=await leftRun(la);let outcome;const second=rightRun(ra).then(result=>outcome={result},error=>outcome={code:error.code});let blocked=false;
  for(let i=0;i<100;i++){if((await db.query('select pg_blocking_pids($1) ids',[rp])).rows[0].ids.includes(lp)){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}assert.ok(blocked,'Actual independent sessions must contend');await left.query('commit');await second;
  if(code){assert.equal(outcome.code,code);await right.query('rollback');}else{assert.ok(!outcome.code,JSON.stringify(outcome));await right.query('commit');}return {first,outcome};
 }finally{await left.query('rollback').catch(()=>{});await right.query('rollback').catch(()=>{});await left.end();await right.end();}}
 await check('concurrent edit wins, stale acceptance loses and both transactions finish safely',async()=>{const p=await accepted();await tx(r.erick,()=>a.edit(p,{notes:'First renewal'}));const c=await context(p);await race(x=>x.edit(p,{version:c.version,notes:'Concurrent edit wins'}),async x=>{await x.claims(r.left);return x.accept(p,c);},'42501');assert.equal(await state(p),'pending');});
 await check('concurrent acceptance wins; stale editor is refused without undoing acceptance',async()=>{const p=await pending(),c=await context(p);await race(async x=>{await x.claims(r.left);return x.accept(p,c);},x=>x.edit(p,{version:c.version,notes:'Stale concurrent editor'}),'40001');assert.equal(await state(p),'confirmed');});
 await check('concurrent identical edit commits once and returns the same receipt',async()=>{const p=await accepted(),c=await context(p),opts={version:c.version,key:randomUUID(),notes:'Concurrent replay'};const r=await race(x=>x.edit(p,opts),x=>x.edit(p,opts));assert.deepEqual(r.first,r.outcome.result);assert.equal(await state(p),'pending');});
 console.log(JSON.stringify({pass:true,native_cases:passed,production_connections:0,version:(await db.query('show server_version')).rows[0].server_version}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
