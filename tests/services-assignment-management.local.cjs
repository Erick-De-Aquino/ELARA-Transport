// Native PostgreSQL only. Disposable database at fixed loopback; never remote.
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{randomUUID}=require('crypto');
const old=require('./service-edit-0068-harness.cjs'),base=require('./company-contacts-0056-harness.cjs');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const migration='supabase/migrations/20261206084811_0070_service_assignment_management.sql';
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:4000};
const database='elara_0070_'+randomUUID().replaceAll('-','');
async function connect(database){const c=new Client({...config,database});await c.connect();await c.query("set statement_timeout='60s';set lock_timeout='8s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;try{
 await control.query('create database '+database+' template template0');db=await connect(database);
 const r=await old.setup(db),a=old.api(db,r);
 await db.exec(fs.readFileSync('supabase/migrations/20261205182040_0069_service_edit_confirmation_integrity.sql','utf8'));
 const tx=async(actor,run)=>{await db.query('begin');try{await a.claims(actor);const out=await run();await db.query('commit');return out;}catch(e){await db.query('rollback');throw e;}};
 const definitions=await a.definitions(),rows=await a.all();await db.exec(fs.readFileSync(migration,'utf8'));
 for(const d of definitions)assert.deepEqual((await a.definitions()).find(x=>x.oid===d.oid),d);
 const installed=await a.all();assert.deepEqual(installed['elara_private.service_assignment_receipts'],[]);delete installed['elara_private.service_assignment_receipts'];assert.deepEqual(installed,rows);
 let passed=1;const check=async(name,run)=>{await run();passed++;console.log('PASS native '+name);};
 const context=id=>tx(r.erick,()=>a.editContext(id));
 const pending=()=>tx(r.erick,()=>a.pending());
 const accepted=async()=>{const id=await pending();await tx(r.left,()=>a.accept(id));return id;};
 const args=(id,c,action,options={})=>[options.key||randomUUID(),id,c.version,action,action==='unassign'?null:options.driver||r.left.driver,action==='unassign'?null:r.vehicles[0],options.reason===undefined?'Local administrative reason':options.reason,action==='unassign'?false:true];
 const change=async(id,c,action,options)=>{const before=await finance();const result=await tx(r.erick,()=>a.call('admin_change_service_assignment',args(id,c,action,options)));assert.deepEqual(await finance(),before);return result;};
 const expect=(actor,run,code)=>assert.rejects(()=>tx(actor,run),e=>{assert.equal(e.code,code,e.message);return true;});
 const finance=async()=>{const out=await a.noPayments();for(const t of ['service_financials','service_price_components','service_payment_allocations','cash_remittance_items','driver_cash_source_allocations','settlement_items','settlement_payments'])out[t]=await a.rows(`select to_jsonb(x) row from public.${t} x order by to_jsonb(x)::text`);return out;};
 await check('pending unassignment COMMIT preserves finance, schedule, quote and full history',async()=>{
  const p=await pending(),c=await context(p),before=await finance(),s=await a.rows('select * from services where id=$1',[p]);
  await change(p,c,'unassign');const n=await context(p);assert.equal(n.assignment_id,null);assert.equal(n.scheduled_start_at,c.scheduled_start_at);assert.deepEqual(await a.rows('select * from services where id=$1',[p]),s);assert.deepEqual(await finance(),before);
  const ended=(await a.rows('select * from service_assignments where id=$1',[c.assignment_id]))[0];assert.equal(ended.assignment_status,'ended');assert.ok(ended.ended_at);assert.ok(ended.ended_by);assert.equal(ended.reassignment_reason,'Local administrative reason');
 });
 await check('accepted unassignment explicitly resets confirmed and records reason and actor',async()=>{
  const p=await accepted(),c=await context(p);await change(p,c,'unassign');assert.equal(await a.scalar('select operational_status from services where id=$1',[p]),'pending');
  const audit=await a.rows("select metadata from audit_logs where entity_id=$1 and metadata->>'operation'='service_assignment_change'",[p]);assert.equal(audit.length,1);assert.equal(audit[0].metadata.reason,'Local administrative reason');
  await expect(r.left,()=>a.accept(p,c),'42501');
  const next=await context(p);await change(p,next,'assign');await tx(r.left,()=>a.accept(p));assert.equal((await context(p)).assignment_status,'accepted');
 });
 await check('reassign same driver and other driver versioned and accepted',async()=>{
  const p=await accepted(),c=await context(p);await change(p,c,'reassign');const n=await context(p);assert.notEqual(n.assignment_id,c.assignment_id);assert.equal(n.assignment_status,'pending_acceptance');await expect(r.left,()=>a.accept(p,c),'42501');await tx(r.left,()=>a.accept(p));
  await change(p,await context(p),'reassign',{driver:r.right.driver});await expect(r.left,()=>a.editContext(p),'42501');await tx(r.right,()=>a.accept(p));assert.equal((await context(p)).assignment_status,'accepted');
 });
 await check('exact duplicate returns receipt once and changed payload fails',async()=>{
  const p=await pending(),c=await context(p),options={key:randomUUID()};const one=await change(p,c,'unassign',options);assert.deepEqual(await change(p,c,'unassign',options),one);await assert.rejects(()=>change(p,c,'unassign',{...options,reason:'Different'}),e=>e.code==='23505');
 });
 await check('stale version after notes edit and stale assignment after reassignment block',async()=>{
  const p=await pending(),c=await context(p);await tx(r.erick,()=>a.edit(p,{internal:'Changed internally'}));await assert.rejects(()=>change(p,c,'unassign'),e=>e.code==='40001');
  const n=await context(p);await change(p,n,'reassign');await assert.rejects(()=>change(p,n,'unassign'),e=>e.code==='40001');
 });
 await check('required reason, unknown actions and wrong current state block',async()=>{
  const p=await pending(),c=await context(p);await assert.rejects(()=>change(p,c,'unassign',{reason:''}),e=>e.code==='22023');await assert.rejects(()=>change(p,c,'assign'),e=>e.code==='40001');await assert.rejects(()=>change(p,c,'unknown'),e=>e.code==='22023');
 });
 await check('authenticated admin allowed; driver, anon and QA denied; receipt RLS enabled',async()=>{
  const p=await pending(),c=await context(p);await tx(r.erick,async()=>{await db.exec('set local role authenticated');try{await a.call('admin_change_service_assignment',args(p,c,'unassign'));}finally{await db.exec('reset role');}});
  const q=await pending(),qc=await context(q);await expect(r.left,()=>a.call('admin_change_service_assignment',args(q,qc,'unassign')),'42501');
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='services' and origin='qa' limit 1");await expect(r.erick,()=>a.call('admin_change_service_assignment',args(qa,{version:'test'},'unassign')),'23503');
  assert.equal(await a.scalar("select has_function_privilege('anon','public.admin_change_service_assignment(uuid,uuid,text,text,uuid,uuid,text,boolean)','execute')"),false);
  assert.equal(await a.scalar("select has_table_privilege('authenticated','elara_private.service_assignment_receipts','select,insert,update,delete')"),false);
  assert.equal(await a.scalar("select relrowsecurity from pg_class where oid='elara_private.service_assignment_receipts'::regclass"),true);
 });
 await check('started and completed cannot be unassigned; vehicle exclusive occupancy preserved',async()=>{
  const p=await accepted();await tx(r.left,()=>a.call('start_driver_service',[p]));await assert.rejects(()=>change(p,{version:'stale'},'unassign'),e=>e.code==='23514');
  const q=await pending();await tx(r.left,()=>a.accept(q));await expect(r.left,()=>a.call('start_driver_service',[q]),'23514');
  await tx(r.left,()=>a.finish({id:p,owner:r.left}));await assert.rejects(()=>change(p,{version:'stale'},'unassign'),e=>e.code==='23514');
 });
 await check('eligible options are real linked vehicles only; no default relationship is invented',async()=>{
  const p=await pending(),options=await tx(r.erick,()=>a.call('get_service_assignment_options',[p]));assert.ok(options.some(o=>o.driver_id===r.left.driver&&o.vehicle_id===r.vehicles[0]));await expect(r.left,()=>a.call('get_service_assignment_options',[p]),'42501');
 });
 await check('removed accepted assignment cannot remain active in the actual driver projection',async()=>{
  const p=await accepted(),c=await context(p);await change(p,c,'unassign');
  const rows=await tx(r.left,()=>a.rows('select * from public.get_driver_service_overview() where service_id=$1',[p]));
  const source=fs.readFileSync('src/js/driver.js','utf8'),start=source.indexOf('function selectDriverServiceOverviewRows('),end=source.indexOf('async function fetchDriverAcceptanceVersion',start);
  const selected=require('vm').runInNewContext(source.slice(start,end)+';selectDriverServiceOverviewRows',{Map,Error})(rows);assert.equal(selected.length,0);
 });
 await check('unavailable vehicle is excluded and server rejection rolls back the proposed assignment',async()=>{
  const p=await pending(),c=await context(p);await db.query('begin');
  try{
   await a.claims(r.erick);await db.query("update public.vehicles set manual_operational_status='unavailable' where id=$1",[r.vehicles[0]]);
   const options=await a.call('get_service_assignment_options',[p]);assert.ok(!options.some(o=>o.vehicle_id===r.vehicles[0]));
   await db.query('savepoint invalid_vehicle');await assert.rejects(()=>a.call('admin_change_service_assignment',args(p,c,'reassign')),e=>e.code==='23514');await db.query('rollback to savepoint invalid_vehicle');
   assert.equal((await a.editContext(p)).assignment_id,c.assignment_id);
  }finally{await db.query('rollback');}
 });
 await check('audit failure rolls back removal, status and receipt',async()=>{
  const p=await accepted(),c=await context(p),before=await a.all();
  await db.exec("create function public.local_0070_fail() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='service_assignment_change' then raise exception 'Local audit failure';end if;return new;end$$;create trigger local_0070_fail before insert on audit_logs for each row execute function public.local_0070_fail()");
  await assert.rejects(()=>change(p,c,'unassign'),e=>e.code==='P0001');assert.deepEqual(await a.all(),before);assert.deepEqual(await context(p),c);await db.exec('drop trigger local_0070_fail on audit_logs;drop function public.local_0070_fail()');
 });
 async function race(first,second,expected){const l=await connect(database),q=await connect(database),la=old.api(l,{...r,a:base.api(l)}),qa=old.api(q,{...r,a:base.api(q)});try{
  await l.query('begin');await q.query('begin');await la.claims(r.erick);await qa.claims(r.erick);const lp=(await l.query('select pg_backend_pid() id')).rows[0].id,rp=(await q.query('select pg_backend_pid() id')).rows[0].id;
  const one=await first(la);let outcome;const two=second(qa).then(result=>outcome={result},e=>outcome={code:e.code});let blocked=false;
  for(let i=0;i<100;i++){if((await db.query('select pg_blocking_pids($1) ids',[rp])).rows[0].ids.includes(lp)){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}assert.ok(blocked);await l.query('commit');await two;
  if(expected){assert.equal(outcome.code,expected);await q.query('rollback');}else{assert.ok(!outcome.code);await q.query('commit');assert.deepEqual(outcome.result,one);}
 }finally{await l.query('rollback').catch(()=>{});await q.query('rollback').catch(()=>{});await l.end();await q.end();}}
 await check('concurrent removal versus acceptance rejects obsolete acceptance',async()=>{const p=await pending(),c=await context(p);await race(x=>x.call('admin_change_service_assignment',args(p,c,'unassign')),async x=>{await x.claims(r.left);return x.accept(p,c);},'42501');});
 await check('concurrent acceptance versus removal rejects stale removal',async()=>{const p=await pending(),c=await context(p);await race(async x=>{await x.claims(r.left);return x.accept(p,c);},x=>x.call('admin_change_service_assignment',args(p,c,'unassign')),'40001');});
 await check('concurrent edit versus reassignment blocks stale reassignment',async()=>{const p=await pending(),c=await context(p);await race(x=>x.edit(p,{version:c.version,notes:'New conditions'}),x=>x.call('admin_change_service_assignment',args(p,c,'reassign')),'40001');});
 await check('concurrent reassignment versus edit blocks stale edit',async()=>{const p=await pending(),c=await context(p);await race(x=>x.call('admin_change_service_assignment',args(p,c,'reassign')),x=>x.edit(p,{version:c.version,internal:'Obsolete editor'}),'40001');});
 await check('concurrent identical removal commits exactly once',async()=>{const p=await pending(),c=await context(p),values=args(p,c,'unassign');await race(x=>x.call('admin_change_service_assignment',values),x=>x.call('admin_change_service_assignment',values));});
 console.log(JSON.stringify({pass:true,native_cases:passed,production_connections:0,version:(await db.query('show server_version')).rows[0].server_version}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
