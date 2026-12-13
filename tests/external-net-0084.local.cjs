'use strict';
// Disposable loopback PostgreSQL only. No production credentials or network targets.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const old=require('./service-edit-0068-harness.cjs');
const migration='supabase/migrations/20261213150823_0084_external_net_settlements.sql';
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:4000};
const database='elara_0084_'+randomUUID().replaceAll('-','');
async function connect(name){const c=new Client({...config,database:name});await c.connect();await c.query("set statement_timeout='90s';set lock_timeout='5s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;let passed=0;
try{
 await control.query('create database '+database+' template template0');db=await connect(database);
 // Create a genuine v1 fixture while its original contracts are still installed.
 // No trigger is disabled and no calculation_version is rewritten after 0046.
 let v1;const originalExec=db.exec;
 db.exec=async sql=>{
  if(sql.startsWith('-- Version 2: completed service entitlement')){
   await originalExec('begin');
   const base=require('./history-0049-harness.cjs').api(db),actor=await base.identity('administrativo');await base.claims(actor);
   const person=await base.scalar("insert into persons(first_name,last_name) values('Legacy','V1') returning id");
   const driver=await base.scalar("insert into drivers(person_id,human_code,driver_type,administrative_status) values($1,'','internal_driver','active') returning id",[person]);
   const rule=await base.scalar("select id from settlement_rules where driver_type='internal_driver' and is_active limit 1");
   v1=await base.scalar(`insert into settlements(human_code,driver_id,settlement_rule_id,driver_type_snapshot,frequency_snapshot,calculation_method_snapshot,period_start,period_end,driver_percentage,elara_percentage,created_by)
    values('',$1,$2,'internal_driver','monthly','driver_share','2026-01-01','2026-01-31',70,30,$3) returning id`,[driver,rule,actor.user]);
   await base.rows("insert into settlement_items(settlement_id,item_type,description,occurred_on,gross_amount,driver_percentage_snapshot,elara_percentage_snapshot,created_by) select id,'other','Genuine isolated v1 history','2026-01-02',100,driver_percentage,elara_percentage,$2 from settlements where id=$1",[v1,actor.user]);
   await originalExec('commit');await originalExec('begin');
   await base.rows("update app_sessions set ended_at=clock_timestamp(),ended_reason='logout' where app_user_id=$1",[actor.user]);
   await base.rows("update app_users set status='inactive',inactive_at=clock_timestamp() where id=$1",[actor.user]);
   await base.claims(null);
   await originalExec('commit');
  }
  return originalExec(sql);
 };
 console.log('BOOT isolated contracts through 0068');const r=await old.setup(db),a=old.api(db,r);
 const later=fs.readdirSync('supabase/migrations').filter(x=>/^\d{14}_00(69|7\d|8[0-3])_/.test(x)).sort();
 for(const f of later)await db.exec(fs.readFileSync('supabase/migrations/'+f,'utf8'));
 console.log('BOOT contracts through 0083');
 const check=async(name,f)=>{await f();passed++;console.log('PASS '+name);};
 const tx=async(actor,fn)=>{await db.query('begin');try{await a.claims(actor);const out=await fn();await a.checkpoint();await db.query('commit');return out;}catch(e){await db.query('rollback');throw e;}};
 const reject=async(actor,fn,code='23514')=>assert.rejects(()=>tx(actor,fn),e=>{assert.equal(e.code,code,e.message);return true;});
 const period=(await a.rows("select date_trunc('week',clock_timestamp() at time zone 'Europe/Madrid')::date::text start,(date_trunc('week',clock_timestamp() at time zone 'Europe/Madrid')+interval '6 days')::date::text finish"))[0];
 const args=d=>[d,period.start,period.finish];
 const complete=async(total='110',owner=r.left)=>{
  const s=await tx(r.erick,()=>a.service(total,false,owner));
  await tx(owner,async()=>{await a.call('start_driver_service',[s.id]);await a.finish(s);await a.confirm(s,{expected:total});});return s.id;
 };
 await tx(r.erick,()=>a.rows("update drivers set driver_type='external_collaborator' where id=$1",[r.left.driver]));
 const historical=await complete();
 const internalService=await complete('110',r.right);
 const internalPeriod=(await a.rows("select date_trunc('month',clock_timestamp() at time zone 'Europe/Madrid')::date::text start,(date_trunc('month',clock_timestamp() at time zone 'Europe/Madrid')+interval '1 month - 1 day')::date::text finish"))[0];
 const oldInternalPlan=await tx(r.erick,()=>a.call('preview_settlement_generation',[r.right.driver,internalPeriod.start,internalPeriod.finish]));
 // Synthetic origin classification for the legacy v1 fixture, not a bypass of RLS.
 await a.rows(`update elara_private.operation_origin set origin='real' where (table_name='settlements' and row_id=$1)
  or (table_name='settlement_items' and row_id in(select id from settlement_items where settlement_id=$1))
  or (table_name='drivers' and row_id in(select driver_id from settlements where id=$1))
  or (table_name='persons' and row_id in(select d.person_id from drivers d join settlements s on s.driver_id=d.id where s.id=$1))`,[v1]);
 const v1Before=await a.rows("select to_jsonb(s) row from settlements s where id=$1",[v1]);
 assert.equal(v1Before[0].row.calculation_version,1);assert(Number(v1Before[0].row.driver_amount)>0);
 const before=await a.all();const policies=await a.rows("select * from pg_policies order by schemaname,tablename,policyname");
 const ruleBefore=await a.rows('select * from settlement_rules order by id');
 const oldPlan=await tx(r.erick,()=>a.call('preview_settlement_generation',args(r.left.driver)));
 const security=()=>a.rows("select oid::text id,proacl::text acl,proowner::text owner,prosecdef,proconfig from pg_proc where pronamespace in ('public'::regnamespace,'elara_private'::regnamespace) order by oid");
 const securityBefore=await security();
 const viewSecurity=()=>a.rows("select oid::text id,relowner::text owner,relacl::text acl,reloptions from pg_class where oid in ('elara_scoped.settlements'::regclass,'elara_scoped.settlement_items'::regclass) order by oid");
 const viewBefore=await viewSecurity();
 await db.exec(fs.readFileSync(migration,'utf8'));
 await check('migration preserves all historical rows, rules, policies and existing RPC ACL',async()=>{
  const after=await a.all();delete after['elara_private.external_settlement_agreements'];
  for(const name of Object.keys(before)){
   if(['public.settlements','public.settlement_items','settlements','settlement_items'].includes(name)){
    for(const row of after[name]||[])for(const value of Object.values(row))if(value&&typeof value==='object'){
     assert.equal(value.economic_snapshot,null);delete value.economic_snapshot;
    }
   }
   assert.deepEqual(after[name],before[name],name);
  }
  assert.deepEqual(await a.rows('select * from settlement_rules order by id'),ruleBefore);
  assert.deepEqual((await a.rows("select * from pg_policies order by schemaname,tablename,policyname")),policies);
  const now=await security();for(const d of securityBefore)assert.deepEqual(now.find(x=>x.id===d.id),d);
  assert.deepEqual(await viewSecurity(),viewBefore);
  assert.equal(Number(await a.scalar('select count(*) from elara_private.external_settlement_agreements')),0);
 });
 await check('v2 preview and generation keep prior results; no agreement means v3 blocked',async()=>{
  assert.deepEqual(await tx(r.erick,()=>a.call('preview_settlement_generation',args(r.left.driver))),oldPlan);
  const plan=await tx(r.erick,()=>a.call('preview_external_settlement_v3',args(r.left.driver)));
  assert(plan.blockers.includes('new_external_agreement_required'));
  await reject(r.erick,()=>a.call('generate_external_settlement_v3',[...args(r.left.driver),null]));
 });
 await check('genuine v1 history and its original recalc branch retain legacy economics',async()=>{
  const row=await a.rows("select to_jsonb(s)-'economic_snapshot' row from settlements s where id=$1",[v1]);assert.deepEqual(row,v1Before);
  const stable=async()=>a.rows("select to_jsonb(s)-'updated_at' row from settlements s where id=$1",[v1]);const before=await stable();
  await tx(r.erick,()=>a.call('recalculate_settlement',[v1]));assert.deepEqual(await stable(),before);
 });
 const rule=await a.scalar("select id from settlement_rules where driver_type='external_collaborator' and is_active limit 1");
 let agreement;
 await tx(r.erick,async()=>{agreement=await a.scalar(`insert into elara_private.external_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason)
 values($1,$2,(clock_timestamp() at time zone 'Europe/Madrid')::date,$3,'Isolated future agreement') returning id`,[r.left.driver,rule,r.erick.user]);});
 const fresh=await complete();
 const economics=async(gross,base,tax,rate=10,pct=90,min=10,input=10)=>a.scalar('select elara_private.external_net_economics($1,$2,$3,$4,$5,$6,$7)',[gross,base,tax,rate,pct,min,input]);
 await check('110 = 100 + 10; collaborator 90 + 9 = 99; ELARA net margin 10',async()=>{
  const e=await economics('110','100','10');assert.equal(Number(e.collaborator_base),90);assert.equal(Number(e.input_vat),9);
  assert.equal(Number(e.collaborator_payable),99);assert.equal(Number(e.net_margin),10);assert.equal(Number(e.gross_retained),11);
 });
 await check('decimal rounding never breaches minimum margin across 10000 cent amounts',async()=>{
  const count=await a.scalar(`select count(*) from generate_series(1,10000) n cross join lateral
   (select n/100::numeric b,round(n/100::numeric*0.1,2) t) x cross join lateral
   (select elara_private.external_net_economics(b+t,b,t,10,90,10,10) e) y
   where (e->>'net_margin')::numeric < b*0.1 or
    (e->>'collaborator_base')::numeric+(e->>'net_margin')::numeric<>b or
    (e->>'collaborator_payable')::numeric<>(e->>'collaborator_base')::numeric+(e->>'input_vat')::numeric`);
  assert.equal(Number(count),0);assert.equal(Number((await economics('.06','.05','.01')).collaborator_base),.04);
 });
 await check('configurable percentages and separate VAT rates; invalid inputs fail closed',async()=>{
  const e=await economics('121','100','21',21,85,12,10);assert.equal(Number(e.collaborator_payable),93.5);assert.equal(Number(e.net_margin),15);
  for(const values of [[110,100,10,10,91,10,10],[110,100,9,10,90,10,10],[110,100,10,10,90,10,null],['NaN',100,10,10,90,10,10]])
   await reject(r.erick,()=>economics(...values));
  await assert.rejects(()=>tx(r.erick,()=>a.rows(`insert into elara_private.external_settlement_agreements
   (driver_id,rule_id,effective_from,created_by,reason,minimum_margin_percentage)
   values($1,$2,(clock_timestamp() at time zone 'Europe/Madrid')::date,$3,'Unsafe margin',9)`,[r.left.driver,rule,r.erick.user])),
   e=>e.code==='23514'&&/minimum_margin/.test(e.constraint));
 });
 let id;
 await check('explicit v3 generation supports legacy and new services in the same unchanged week',async()=>{
  const p=await tx(r.erick,()=>a.call('preview_external_settlement_v3',args(r.left.driver)));
  assert.deepEqual(p.blockers,[]);assert.equal(p.eligible_services.length,2);
  assert.equal(p.eligible_services.find(x=>x.service_id===historical).economic_snapshot,undefined);
  assert.equal(Number(p.eligible_services.find(x=>x.service_id===fresh).economic_snapshot.net_margin),10);
  const legacy=await tx(r.erick,()=>a.call('preview_settlement_generation',args(r.left.driver)));
  assert(legacy.blockers.includes('explicit_v3_generation_required'));
  await reject(r.erick,()=>a.call('generate_settlement',[...args(r.left.driver),null]));
  const countBefore=await a.scalar('select count(*) from settlements');
  await reject(r.erick,async()=>{
   await db.query("create function public.local_0084_fault() returns trigger language plpgsql as $$begin raise exception 'Isolated injected item failure' using errcode='P0001';end$$;create trigger local_0084_fault before insert on settlement_items for each row execute function public.local_0084_fault()");
   await a.call('generate_external_settlement_v3',[...args(r.left.driver),null]);
  },'P0001');
  assert.equal(await a.scalar('select count(*) from settlements'),countBefore);
  const concurrent=await connect(database);let competing;
  try{
   await concurrent.query('begin');
   id=await tx(r.erick,async()=>{
    const claims=await a.scalar("select current_setting('request.jwt.claims')");
    await concurrent.query("select set_config('request.jwt.claims',$1,true)",[claims]);await concurrent.query('set local role authenticated');
    await db.query('set local role authenticated');
    const result=await a.call('generate_external_settlement_v3',[...args(r.left.driver),'Isolated explicit v3']);
    competing=concurrent.query('select public.generate_external_settlement_v3($1,$2,$3,null)',args(r.left.driver)).then(()=>({unexpected:true}),error=>({error}));
    return result;
   });
   const outcome=await competing;assert.equal(outcome.error?.code,'23514');
  }finally{await concurrent.query('rollback');await concurrent.end();}
  const s=(await a.rows('select * from settlements where id=$1',[id]))[0];assert.equal(s.calculation_version,3);
  assert.equal(Number(s.gross_eligible_amount),220);assert.equal(Number(s.driver_amount),198);assert.equal(Number(s.elara_amount),22);
  assert.equal(Number(s.economic_snapshot.net_margin),10);assert.equal(s.economic_snapshot.v3_service_count,1);
  const items=await a.rows('select * from settlement_items where settlement_id=$1',[id]);
  assert.equal(items.find(i=>i.service_id===historical).economic_snapshot,null);
  assert.equal(Number(items.find(i=>i.service_id===fresh).economic_snapshot.collaborator_payable),99);
 });
 await check('recalculation is stable, payment/custody history unchanged and no entitlement duplicated',async()=>{
  const before=await a.rows("select to_jsonb(s)-'updated_at' row from settlements s where id=$1",[id]);const finance=await a.noPayments();
  await tx(r.erick,()=>a.call('recalculate_settlement',[id]));
  assert.deepEqual(await a.rows("select to_jsonb(s)-'updated_at' row from settlements s where id=$1",[id]),before);
  const after=await a.noPayments();
  for(const snapshot of [finance,after])for(const entry of snapshot.settlements||[])if(entry.row?.id===id)delete entry.row.updated_at;
  assert.deepEqual(after,finance);
  await reject(r.erick,()=>a.call('generate_external_settlement_v3',[...args(r.left.driver),null]));
  assert.equal(Number(await a.scalar('select count(*) from settlement_items where service_id=$1',[fresh])),1);
 });
 await check('snapshot mutation, old-service reinterpretation and agreement backdating are blocked',async()=>{
  await reject(r.erick,()=>a.rows("update settlements set economic_snapshot='{}' where id=$1",[id]),'42501');
  await reject(r.erick,async()=>{await a.rows("select set_config('elara.settlement_recalculate',$1,true)",[id]);await a.rows("update settlements set economic_snapshot='{}' where id=$1",[id]);});
  await reject(r.erick,()=>a.rows("update settlement_items set economic_snapshot='{}' where service_id=$1",[fresh]));
  await reject(r.erick,()=>a.rows('delete from settlement_items where service_id=$1',[fresh]));
  await reject(r.erick,()=>a.rows('update elara_private.external_settlement_agreements set input_vat_percentage=21 where id=$1',[agreement]));
  await reject(r.erick,()=>a.scalar(`insert into elara_private.external_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason)
    values($1,$2,current_date-1,$3,'Backdate') returning id`,[r.left.driver,rule,r.erick.user]));
 });
 await check('internal driver remains v2 and cannot use v3',async()=>{
  const s=internalService,p=internalPeriod;
  const plan=await tx(r.erick,()=>a.call('preview_settlement_generation',[r.right.driver,p.start,p.finish]));
  assert.deepEqual(plan,oldInternalPlan);assert(plan.eligible_services.some(x=>x.service_id===s));
  await reject(r.erick,()=>a.call('preview_external_settlement_v3',[r.right.driver,p.start,p.finish]));
  const legacy=await tx(r.erick,()=>a.call('generate_settlement',[r.right.driver,p.start,p.finish,null]));
  const row=(await a.rows('select * from settlements where id=$1',[legacy]))[0];
  assert.equal(row.calculation_version,2);assert.equal(Number(row.driver_amount),Number(oldInternalPlan.driver_earnings_amount));assert.equal(row.economic_snapshot,null);
 });
 await check('authenticated driver, missing identity and private configuration fail closed',async()=>{
  await reject(r.left,()=>a.call('preview_external_settlement_v3',args(r.left.driver)),'42501');
  await reject(null,()=>a.call('preview_external_settlement_v3',args(r.left.driver)),'28000');
  for(const role of ['anon','authenticated','service_role'])assert.equal(await a.scalar("select has_table_privilege($1,'elara_private.external_settlement_agreements','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
  await tx(r.left,async()=>{await db.query('set local role authenticated');assert.equal(Number(await a.scalar('select count(*) from v_driver_settlement_summary where settlement_id=$1',[id])),1);});
  await tx(r.right,async()=>{await db.query('set local role authenticated');assert.equal(Number(await a.scalar('select count(*) from v_driver_settlement_summary where settlement_id=$1',[id])),0);});
 });
 await check('QA services and drivers are invisible to new agreement selection and versioned planner',async()=>{
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='services' and origin='qa' limit 1");assert(qa);
  assert.equal(await a.scalar('select elara_private.external_agreement_for_service($1,$2)',[qa,r.left.driver]),null);
  const qaDriver=await a.scalar("select row_id from elara_private.operation_origin where table_name='drivers' and origin='qa' limit 1");assert(qaDriver);
  await reject(r.erick,()=>a.call('preview_external_settlement_v3',args(qaDriver)));
 });
 console.log(JSON.stringify({passed,postgres:(await db.query('show server_version')).rows[0].server_version,migration,sha256:createHash('sha256').update(fs.readFileSync(migration)).digest('hex'),production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}
})().catch(e=>{console.error({message:e.message,code:e.code,where:e.where,stack:e.stack});process.exitCode=1;});
