'use strict';
// Only loopback PostgreSQL and synthetic fixtures. Each run drops its own database.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const old=require('./service-edit-0068-harness.cjs');
const migration='supabase/migrations/20261213154555_0085_internal_net_settlements.sql';
const sql84='supabase/migrations/20261213150823_0084_external_net_settlements.sql';
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:4000};
const database='elara_0085_'+randomUUID().replaceAll('-','');
async function connect(name){const c=new Client({...config,database:name});await c.connect();await c.query("set statement_timeout='90s';set lock_timeout='5s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;let passed=0;
try{
 await control.query('create database '+database+' template template0');db=await connect(database);
 // Genuine v1 history is created under its original validator, before 0046.
 let v1;const originalExec=db.exec;
 db.exec=async sql=>{
  if(sql.startsWith('-- Version 2: completed service entitlement')){
   await originalExec('begin');const base=require('./history-0049-harness.cjs').api(db),actor=await base.identity('administrativo');await base.claims(actor);
   const person=await base.scalar("insert into persons(first_name,last_name) values('Legacy','InternalV1') returning id");
   const driver=await base.scalar("insert into drivers(person_id,human_code,driver_type,administrative_status) values($1,'','internal_driver','active') returning id",[person]);
   const rule=await base.scalar("select id from settlement_rules where driver_type='internal_driver' and is_active limit 1");
   v1=await base.scalar(`insert into settlements(human_code,driver_id,settlement_rule_id,driver_type_snapshot,frequency_snapshot,calculation_method_snapshot,period_start,period_end,driver_percentage,elara_percentage,created_by)
    values('',$1,$2,'internal_driver','monthly','driver_share','2026-01-01','2026-01-31',35,65,$3) returning id`,[driver,rule,actor.user]);
   await base.rows("insert into settlement_items(settlement_id,item_type,description,occurred_on,gross_amount,driver_percentage_snapshot,elara_percentage_snapshot,created_by) select id,'other','Isolated actual v1 history','2026-01-02',100,driver_percentage,elara_percentage,$2 from settlements where id=$1",[v1,actor.user]);
   await originalExec('commit');await originalExec('begin');
   await base.rows("update app_sessions set ended_at=clock_timestamp(),ended_reason='logout' where app_user_id=$1",[actor.user]);
   await base.rows("update app_users set status='inactive',inactive_at=clock_timestamp() where id=$1",[actor.user]);await base.claims(null);await originalExec('commit');
  }
  return originalExec(sql);
 };
 console.log('BOOT isolated contracts through 0068');const r=await old.setup(db),a=old.api(db,r);
 for(const f of fs.readdirSync('supabase/migrations').filter(x=>/^\d{14}_00(69|7\d|8[0-3])_/.test(x)).sort())await db.exec(fs.readFileSync('supabase/migrations/'+f,'utf8'));
 await db.exec(fs.readFileSync(sql84,'utf8'));console.log('BOOT contracts through 0084');
 const check=async(name,fn)=>{await fn();passed++;console.log('PASS '+name);};
 const tx=async(actor,fn)=>{await db.query('begin');try{await a.claims(actor);const out=await fn();await a.checkpoint();await db.query('commit');return out;}catch(e){await db.query('rollback');throw e;}};
 const reject=async(actor,fn,code='23514')=>assert.rejects(()=>tx(actor,fn),e=>{assert.equal(e.code,code,e.message);return true;});
 const dates=(await a.rows("select (clock_timestamp() at time zone 'Europe/Madrid')::date::text today,date_trunc('month',clock_timestamp() at time zone 'Europe/Madrid')::date::text start,(date_trunc('month',clock_timestamp() at time zone 'Europe/Madrid')+interval '1 month - 1 day')::date::text finish,date_trunc('week',clock_timestamp() at time zone 'Europe/Madrid')::date::text week_start,(date_trunc('week',clock_timestamp() at time zone 'Europe/Madrid')+interval '6 days')::date::text week_finish"))[0];
 const args=d=>[d,dates.start,dates.finish];
 const complete=async(owner=r.left,total='110')=>{const s=await tx(r.erick,()=>a.service(total,false,owner));await tx(owner,async()=>{await a.call('start_driver_service',[s.id]);await a.finish(s);await a.confirm(s,{expected:total});});return s.id;};
 await a.rows(`update elara_private.operation_origin set origin='real' where (table_name='settlements' and row_id=$1)
  or (table_name='settlement_items' and row_id in(select id from settlement_items where settlement_id=$1))
  or (table_name='drivers' and row_id in(select driver_id from settlements where id=$1))
  or (table_name='persons' and row_id in(select d.person_id from drivers d join settlements s on s.driver_id=d.id where s.id=$1))`,[v1]);
 const historical=await complete();
 const rule=await a.scalar("select id from settlement_rules where driver_type='internal_driver' and is_active limit 1");
 const legacyPlan=await tx(r.erick,()=>a.call('preview_settlement_generation',args(r.left.driver)));
 // Existing v2 settlement: generated through the unmodified internal contract.
 const v2=await tx(r.erick,()=>a.call('generate_settlement',args(r.left.driver)));
 await tx(r.erick,()=>a.call('cancel_settlement',[v2,'Isolated preserved v2 history']));
 // Canonicalize under the ORIGINAL v2 recalc contract before comparing versions.
 await tx(r.erick,()=>a.call('recalculate_settlement',[v2]));
 const legacyUnconsumed=await complete();
 // Existing external v3 settlement and its exact original snapshots.
 await tx(r.erick,()=>a.rows("update drivers set driver_type='external_collaborator' where id=$1",[r.right.driver]));
 const rule3=await a.scalar("select id from settlement_rules where driver_type='external_collaborator' and is_active limit 1");
 await tx(r.erick,()=>a.rows("insert into elara_private.external_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason) values($1,$2,$3,$4,'Isolated external v3')",[r.right.driver,rule3,dates.today,r.erick.user]));
 const ext=await complete(r.right),extArgs=[r.right.driver,dates.week_start,dates.week_finish];
 const v3=await tx(r.erick,()=>a.call('generate_external_settlement_v3',extArgs));
 const dataBefore=await a.all(),rulesBefore=await a.rows('select * from settlement_rules order by id');
 const policyBefore=await a.rows('select * from pg_policies order by schemaname,tablename,policyname');
 const security=()=>a.rows("select oid::text id,proacl::text acl,proowner::text owner,prosecdef,proconfig from pg_proc where pronamespace in ('public'::regnamespace,'elara_private'::regnamespace) order by oid");
 const aclBefore=await security();
 const externalDefinitions=()=>a.rows("select oid::text id,pg_get_functiondef(oid) definition from pg_proc where proname in ('external_net_economics','guard_external_settlement_agreement','external_agreement_for_service','settlement_plan_v3','generate_external_settlement_v3','preview_external_settlement_v3','external_settlement_totals') order by oid");
 const defs3=await externalDefinitions();
 const beforePreview=await tx(r.erick,()=>a.call('preview_settlement_generation',args(r.left.driver)));
 await db.exec(fs.readFileSync(migration,'utf8'));
 await check('aditive installation leaves every historical row, rule, RLS policy, ACL and external v3 function intact',async()=>{
  const after=await a.all();for(const name of Object.keys(dataBefore))assert.deepEqual(after[name],dataBefore[name],name);
  assert.deepEqual(await a.rows('select * from settlement_rules order by id'),rulesBefore);assert.deepEqual(await a.rows('select * from pg_policies order by schemaname,tablename,policyname'),policyBefore);
  const next=await security();for(const row of aclBefore)assert.deepEqual(next.find(x=>x.id===row.id),row);
  assert.deepEqual(await externalDefinitions(),defs3);assert.equal(Number(await a.scalar('select count(*) from elara_private.internal_settlement_agreements')),0);
 });
 await check('v4 inactive by default; v2 preview and existing v1/v2/v3 recalculation are unchanged',async()=>{
  assert.deepEqual(await tx(r.erick,()=>a.call('preview_settlement_generation',args(r.left.driver))),beforePreview);
  assert((await tx(r.erick,()=>a.call('preview_internal_settlement_v4',args(r.left.driver)))).blockers.includes('new_internal_agreement_required'));
  await reject(r.erick,()=>a.call('generate_internal_settlement_v4',args(r.left.driver)));
  for(const id of [v1,v2,v3]){
   const snap=()=>a.rows("select to_jsonb(s)-'updated_at' row from settlements s where id=$1",[id]),before=await snap();
   await tx(r.erick,()=>a.call('recalculate_settlement',[id]));assert.deepEqual(await snap(),before);
  }
  assert.equal(Number(await a.scalar('select driver_amount from settlements where id=$1',[v2])),Number(legacyPlan.driver_earnings_amount));
  const e=await a.scalar('select economic_snapshot from settlements where id=$1',[v3]);assert.equal(Number(e.net_margin),10);assert.equal(Number(e.collaborator_payable),99);
 });
 const economics=(g,b,t,rate='10',percentage='35')=>a.scalar('select elara_private.internal_net_economics($1,$2,$3,$4,$5)',[g,b,t,rate,percentage]);
 await check('110 client: base 100, commission 35, remuneration VAT zero, economic difference 65 and gross retained 75',async()=>{
  const e=await economics('110','100','10');assert.equal(e.version,4);assert.equal(Number(e.driver_commission),35);assert.equal(Number(e.driver_remuneration_vat),0);
  assert.equal(Number(e.driver_payable),35);assert.equal(Number(e.elara_economic_difference),65);assert.equal(Number(e.gross_retained),75);
 });
 await check('10000 decimal cases, half-cent ties and configurable percentage/VAT use controlled per-service rounding',async()=>{
  const invalid=await a.scalar(`select count(*) from generate_series(1,10000) n cross join lateral
   (select n/100::numeric b,round(n/100::numeric*0.1,2) t) x cross join lateral
   (select elara_private.internal_net_economics(b+t,b,t,10,35) e) y
   where (e->>'driver_commission')::numeric<>round(b*0.35,2) or (e->>'driver_remuneration_vat')::numeric<>0
   or (e->>'elara_economic_difference')::numeric+(e->>'driver_commission')::numeric<>b
   or (e->>'gross_retained')::numeric+(e->>'driver_payable')::numeric<>b+t`);
  assert.equal(Number(invalid),0);assert.equal(Number((await economics('.11','.10','.01')).driver_commission),.04);
  const e=await economics('121','100','21','21','40.1250');assert.equal(Number(e.driver_payable),40.13);assert.equal(Number(e.elara_economic_difference),59.87);
  for(const x of [[110,100,9,10,35],[110,100,10,null,35],[110,100,10,10,101],['NaN',100,10,10,35],[110,100,10,10,'Infinity']])await reject(r.erick,()=>economics(...x));
 });
 let agreement;
 await tx(r.erick,async()=>{agreement=await a.scalar("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason) values($1,$2,$3,$4,'Isolated future internal agreement') returning id",[r.left.driver,rule,dates.today,r.erick.user]);});
 const fresh=await complete();
 let id;
 await check('explicit v4 generation preserves old services in a mixed natural month; no service is reprocessed',async()=>{
  assert.equal(await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[historical,r.left.driver]),null);
  assert.equal(await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[legacyUnconsumed,r.left.driver]),null);
  const p=await tx(r.erick,()=>a.call('preview_internal_settlement_v4',args(r.left.driver)));assert.deepEqual(p.blockers,[]);assert.equal(p.eligible_services.length,2);
  assert.equal(p.eligible_services.find(x=>x.service_id===legacyUnconsumed).economic_snapshot,undefined);
  assert.equal(Number(p.eligible_services.find(x=>x.service_id===fresh).economic_snapshot.driver_payable),35);
  const legacy=await tx(r.erick,()=>a.call('preview_settlement_generation',args(r.left.driver)));assert(legacy.blockers.includes('explicit_v4_generation_required'));
  await reject(r.erick,()=>a.call('generate_settlement',args(r.left.driver)));
  const countBefore=await a.scalar('select count(*) from settlements');
  await reject(r.erick,async()=>{
   await db.query("create function public.local_0085_fault() returns trigger language plpgsql as $$begin raise exception 'Isolated injected item failure' using errcode='P0001';end$$;create trigger local_0085_fault before insert on settlement_items for each row execute function public.local_0085_fault()");
   await a.call('generate_internal_settlement_v4',args(r.left.driver));
  },'P0001');
  assert.equal(await a.scalar('select count(*) from settlements'),countBefore);
  const concurrent=await connect(database);let competing;
  try{
   await concurrent.query('begin');
   id=await tx(r.erick,async()=>{
    const claims=await a.scalar("select current_setting('request.jwt.claims')");
    await concurrent.query("select set_config('request.jwt.claims',$1,true)",[claims]);await concurrent.query('set local role authenticated');await db.query('set local role authenticated');
    const result=await a.call('generate_internal_settlement_v4',args(r.left.driver));
    competing=concurrent.query('select public.generate_internal_settlement_v4($1,$2,$3)',args(r.left.driver)).then(()=>({unexpected:true}),error=>({error}));return result;
   });
   const outcome=await competing;assert.equal(outcome.error?.code,'23514');
  }finally{await concurrent.query('rollback');await concurrent.end();}
  const s=(await a.rows('select * from settlements where id=$1',[id]))[0];assert.equal(s.calculation_version,4);assert.equal(s.frequency_snapshot,'monthly');
  assert.equal(Number(s.gross_eligible_amount),220);assert.equal(Number(s.driver_amount),73.5);assert.equal(Number(s.elara_amount),146.5);
  assert.equal(Number(s.economic_snapshot.driver_payable),35);assert.equal(Number(s.economic_snapshot.elara_economic_difference),65);assert.equal(s.economic_snapshot.v4_service_count,1);
  assert.equal(Number(await a.scalar('select count(*) from settlement_items where service_id=$1',[historical])),1);
 });
 await check('v4 recalculation is stable and cannot create payments, cash movements or a duplicate entitlement',async()=>{
  const snapshot=()=>a.rows("select to_jsonb(s)-'updated_at' row from settlements s where id=$1",[id]),before=await snapshot(),finance=await a.noPayments();
  await tx(r.erick,()=>a.call('recalculate_settlement',[id]));assert.deepEqual(await snapshot(),before);
  const after=await a.noPayments();for(const snap of [finance,after])for(const entry of snap.settlements||[])if(entry.row?.id===id)delete entry.row.updated_at;
  assert.deepEqual(after,finance);await reject(r.erick,()=>a.call('generate_internal_settlement_v4',args(r.left.driver)));
  assert.equal(Number(await a.scalar('select count(*) from settlement_items where service_id=$1',[fresh])),1);
 });
 await check('snapshots, version and agreements are immutable; totals cannot be forged via recalc marker',async()=>{
  await reject(r.erick,()=>a.rows("update settlements set economic_snapshot='{}' where id=$1",[id]),'42501');
  await reject(r.erick,async()=>{await a.rows("select set_config('elara.settlement_recalculate',$1,true)",[id]);await a.rows("update settlements set economic_snapshot='{}' where id=$1",[id]);});
  await reject(r.erick,()=>a.rows('update settlements set calculation_version=2 where id=$1',[id]));
  await reject(r.erick,()=>a.rows("update settlement_items set economic_snapshot='{}' where service_id=$1",[fresh]));
  await reject(r.erick,()=>a.rows('delete from settlement_items where service_id=$1',[fresh]));
  await reject(r.erick,()=>a.rows('update elara_private.internal_settlement_agreements set driver_percentage=40 where id=$1',[agreement]));
 });
 await check('individual exception keeps existing rule; wrong owner, missing reason, overlap and backdating are blocked',async()=>{
  let foreignOverride;
  await tx(r.erick,async()=>{
   const person=await a.scalar("insert into persons(first_name,last_name) values('Isolated','Override owner') returning id");
   const driver=await a.scalar("insert into drivers(person_id,human_code,driver_type,administrative_status) values($1,'','internal_driver','active') returning id",[person]);
   const override=await a.scalar("insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',40,60,$2::date,$2::date+1,'Isolated exception',$3) returning id",[driver,dates.today,r.erick.user]);
   foreignOverride=override;
   const g=await a.scalar("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,override_id,effective_from,effective_to,driver_percentage,created_by,reason) values($1,$2,$3,$4::date,$4::date+1,40,$5,'Authorized isolated exception') returning id",[driver,rule,override,dates.today,r.erick.user]);assert(g);
   const p=await a.scalar("select elara_private.service_percentage($1,$2,'EUR')",[driver,dates.today]);assert.equal(Number(p.driver_percentage),40);assert.equal(p.override_id,override);
  });
  await reject(r.erick,()=>a.rows("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,override_id,effective_from,driver_percentage,created_by,reason) values($1,$2,$3,$4,40,$5,'Wrong exception owner')",[r.left.driver,rule,foreignOverride,dates.today,r.erick.user]));
  await reject(r.erick,()=>a.rows("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason) values($1,$2,$3::date-1,$4,'Backdate')",[r.left.driver,rule,dates.today,r.erick.user]));
  await reject(r.erick,()=>a.rows("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason) values($1,$2,$3,$4,'')",[r.left.driver,rule,dates.today,r.erick.user]));
  await reject(r.erick,()=>a.rows("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason) values($1,$2,$3,$4,'Overlap')",[r.left.driver,rule,dates.today,r.erick.user]),'23P01');
  assert.deepEqual(await a.rows('select * from settlement_rules order by id'),rulesBefore);
 });
 await check('internal-only and administrative permissions reject external, driver and unauthenticated callers',async()=>{
  await reject(r.erick,()=>a.call('preview_internal_settlement_v4',args(r.right.driver)));
  await reject(r.left,()=>a.call('preview_internal_settlement_v4',args(r.left.driver)),'42501');
  await reject(null,()=>a.call('preview_internal_settlement_v4',args(r.left.driver)),'28000');
  for(const role of ['anon','authenticated','service_role'])assert.equal(await a.scalar("select has_table_privilege($1,'elara_private.internal_settlement_agreements','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
  await tx(r.left,async()=>{await db.query('set local role authenticated');assert.equal(Number(await a.scalar('select count(*) from v_driver_settlement_summary where settlement_id=$1',[id])),1);});
  await tx(r.right,async()=>{await db.query('set local role authenticated');assert.equal(Number(await a.scalar('select count(*) from v_driver_settlement_summary where settlement_id=$1',[id])),0);});
 });
 await check('QA services and drivers remain excluded; v3 functions and historical snapshots stay intact',async()=>{
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='services' and origin='qa' limit 1");assert(qa);
  assert.equal(await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[qa,r.left.driver]),null);
  const qd=await a.scalar("select row_id from elara_private.operation_origin where table_name='drivers' and origin='qa' limit 1");assert(qd);
  await reject(r.erick,()=>a.call('preview_internal_settlement_v4',args(qd)));
  assert.deepEqual(await externalDefinitions(),defs3);
  const e=await a.scalar('select economic_snapshot from settlements where id=$1',[v3]);assert.equal(Number(e.net_margin),10);assert.equal(Number(e.input_vat),9);
  assert.equal(Number(await a.scalar('select count(*) from settlement_items where service_id=$1',[ext])),1);
 });
 console.log(JSON.stringify({passed,postgres:(await db.query('show server_version')).rows[0].server_version,migration,sha256:createHash('sha256').update(fs.readFileSync(migration)).digest('hex'),production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}
})().catch(e=>{console.error({message:e.message,code:e.code,where:e.where,stack:e.stack});process.exitCode=1;});
