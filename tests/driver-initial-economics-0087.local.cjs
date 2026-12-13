'use strict';
// Only loopback PostgreSQL and synthetic fixtures. Each run drops its own database.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const old=require('./service-edit-0068-harness.cjs');
const migration='supabase/migrations/20261213154555_0085_internal_net_settlements.sql';
const sql84='supabase/migrations/20261213150823_0084_external_net_settlements.sql';
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:4000};
const database='elara_0087_'+randomUUID().replaceAll('-','');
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

 const extension='supabase/migrations/20261213163029_0086_dated_settlement_agreements.sql';
 const histories=await a.all(),policies=await a.rows('select * from pg_policies order by schemaname,tablename,policyname');
 const moneyBefore=await a.noPayments(),rules86=await a.rows('select * from settlement_rules order by id');
 await db.exec(fs.readFileSync(extension,'utf8'));
 await check('0086 installation is inactive and preserves histories, rules, RLS and legacy v1/v2/v3/v4 recalculation',async()=>{
  const after=await a.all();for(const name of Object.keys(histories)){
   if(['elara_private.internal_settlement_agreements','elara_private.external_settlement_agreements'].includes(name))for(const entry of after[name]){assert.equal(entry.v.selection_version,1);delete entry.v.selection_version;}
   assert.deepEqual(after[name],histories[name],name);
  }
  assert.deepEqual(await a.rows('select * from settlement_rules order by id'),rules86);assert.deepEqual(await a.rows('select * from pg_policies order by schemaname,tablename,policyname'),policies);
  assert.equal(Number(await a.scalar('select count(*) from elara_private.internal_settlement_agreements where selection_version=2')),0);
  assert.equal(Number(await a.scalar('select count(*) from elara_private.external_settlement_agreements where selection_version=2')),0);
  for(const sid of [v1,v2,v3,id]){const read=()=>a.rows("select to_jsonb(s)-'updated_at' row from settlements s where id=$1",[sid]),before=await read();await tx(r.erick,()=>a.call('recalculate_settlement',[sid]));assert.deepEqual(await read(),before);}
 });
 const makeOwner=async(type)=>{
  const u={auth:randomUUID(),user:randomUUID(),session:randomUUID()};
  await tx(r.erick,async()=>{
   const d=await a.createNew(randomUUID(),type);u.driver=d.driver_id;
   await a.rows('insert into auth.users(id) values($1)',[u.auth]);
   await a.rows("insert into app_users(id,auth_user_id,person_id,default_context) values($1,$2,$3,'conductor')",[u.user,u.auth,d.person_id]);
   await a.rows("insert into user_roles(user_id,role_key) values($1,'conductor')",[u.user]);
   await a.rows('insert into user_driver_links(user_id,driver_id) values($1,$2)',[u.user,u.driver]);
   await a.rows('insert into auth.sessions(id,user_id) values($1,$2)',[u.session,u.auth]);
   await a.claims(u);await a.call('initialize_app_session',['conductor']);await a.claims(r.erick);
   await a.call('admin_assign_driver_vehicle',[randomUUID(),u.driver,r.vehicles[0]]);
  });return u;
 };
 const inner=await makeOwner('internal_driver'),outer=await makeOwner('external_collaborator');
 const beforeAgreement=await complete(inner);
 let inAgreement,outAgreement,inOverride,outOverride;
 await tx(r.erick,async()=>{
  inOverride=await a.scalar("insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',40,60,$2,$2,'Isolated dated internal exception',$3) returning id",[inner.driver,dates.today,r.erick.user]);
  outOverride=await a.scalar("insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',85,15,$2,$2,'Isolated dated external exception',$3) returning id",[outer.driver,dates.today,r.erick.user]);
  inAgreement=await a.scalar("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason,selection_version) values($1,$2,$3,$4,'Opt-in isolated dated internal',2) returning id",[inner.driver,rule,dates.today,r.erick.user]);
  outAgreement=await a.scalar("insert into elara_private.external_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason,selection_version) values($1,$2,$3,$4,'Opt-in isolated dated external',2) returning id",[outer.driver,rule3,dates.today,r.erick.user]);
 });
 const rawAgreement=async(table,g)=>a.scalar('select to_jsonb(g) from elara_private.'+table+' g where id=$1',[g]);
 const terms=(g,day)=>a.scalar("select elara_private.dated_agreement_terms($1::jsonb,$2,'EUR')",[g,day]);
 const tomorrow=await a.scalar("select ($1::date+1)::text",[dates.today]);
 await check('dated internal exception wins on its inclusive day and automatically restores 35 percent general afterward',async()=>{
  const g=await rawAgreement('internal_settlement_agreements',inAgreement),now=await terms(g,dates.today),later=await terms(g,tomorrow);
  assert.equal(Number(now.driver_percentage),40);assert.equal(now.override_id,inOverride);assert.equal(now.selection_source,'driver_override');
  assert.equal(Number(later.driver_percentage),35);assert.equal(later.override_id,null);assert.equal(later.rule_id,rule);assert.equal(later.selection_source,'settlement_rule');
 });
 await check('dated external exception restores 90 percent and keeps 10 percent VAT and minimum margin',async()=>{
  const g=await rawAgreement('external_settlement_agreements',outAgreement),now=await terms(g,dates.today),later=await terms(g,tomorrow);
  assert.equal(Number(now.collaborator_percentage),85);assert.equal(now.override_id,outOverride);assert.equal(Number(later.collaborator_percentage),90);assert.equal(later.override_id,null);assert.equal(Number(later.input_vat_percentage),10);assert.equal(Number(later.minimum_margin_percentage),10);
 });
 const inService=await complete(inner),outService=await complete(outer);
 let inSettlement,outSettlement;
 await check('actual planners and authenticated generation use dated exceptions, keep old services v2 and snapshot source/date/version',async()=>{
  assert.equal(await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[beforeAgreement,inner.driver]),null);
  const p=await tx(r.erick,()=>a.call('preview_internal_settlement_v4',args(inner.driver)));
  const i=p.eligible_services.find(x=>x.service_id===inService);assert.equal(Number(i.economic_snapshot.driver_commission),40);assert.equal(i.economic_snapshot.agreement_selection_version,2);assert.equal(i.economic_snapshot.percentage_source,'driver_override');assert.equal(i.economic_snapshot.override_id,inOverride);assert.equal(i.economic_snapshot.percentage_effective_date,dates.today);
  assert.equal(p.eligible_services.find(x=>x.service_id===beforeAgreement).economic_snapshot,undefined);
  inSettlement=await tx(r.erick,async()=>{await db.query('set local role authenticated');return a.call('generate_internal_settlement_v4',args(inner.driver));});
  outSettlement=await tx(r.erick,async()=>{await db.query('set local role authenticated');return a.call('generate_external_settlement_v3',[outer.driver,dates.week_start,dates.week_finish]);});
  const snap=await a.scalar('select economic_snapshot from settlement_items where service_id=$1',[outService]);assert.equal(Number(snap.collaborator_base),85);assert.equal(Number(snap.input_vat),8.5);assert.equal(snap.override_id,outOverride);assert.equal(snap.agreement_selection_version,2);
 });
 await check('snapshot reread and recalculation remain stable; no cash, payment or remittance is created',async()=>{
  for(const sid of [inSettlement,outSettlement]){const read=()=>a.rows("select to_jsonb(s)-'updated_at' row from settlements s where id=$1",[sid]),before=await read();await tx(r.erick,()=>a.call('recalculate_settlement',[sid]));assert.deepEqual(await read(),before);}
  const frozen=await a.scalar("select elara_private.dated_service_percentage($1,$2,$3,'EUR')",[inService,inner.driver,tomorrow]);assert.equal(frozen.override_id,inOverride);assert.equal(Number(frozen.driver_percentage),40);
  const finance=await a.noPayments();for(const name of ['service_payments','cash_movements','cash_remittances'])if(moneyBefore[name])assert.deepEqual(finance[name],moneyBefore[name],name);
 });
 await check('confirmed accrual, not a late operational closure, determines opt-in agreement eligibility',async()=>{
  // Synthetic documented coverage for the boundary fixture, via its existing
  // native contract; no fiscal function or production datum is changed.
  const coverage=await a.scalar("select (($1::date-1)::timestamp at time zone 'Europe/Madrid')::text",[dates.today]);
  await tx(r.erick,()=>a.call('admin_register_service_tax_history',[randomUUID(),10,coverage,'Isolated midnight boundary fixture','Synthetic local-only historical coverage evidence']));
  const late=await tx(r.erick,()=>a.service('110',false,inner));
  const point=await a.scalar("select (($1::date-1+time '23:59:00') at time zone 'Europe/Madrid')::text",[dates.today]);
  await tx(inner,async()=>{await a.call('start_driver_service',[late.id]);await a.finish(late);await a.confirm(late,{expected:'110',point});});
  assert.equal(await a.scalar("select (closed_at at time zone 'Europe/Madrid')::date::text from service_closures where service_id=$1",[late.id]),dates.today);
  assert.notEqual(await a.scalar("select (tax_point_at at time zone 'Europe/Madrid')::date::text from service_financials where service_id=$1",[late.id]),dates.today);
  assert.equal(await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[late.id,inner.driver]),null);
  const stored=await a.scalar('select economic_snapshot from settlement_items where service_id=$1',[inService]);assert.equal(stored.percentage_effective_date,dates.today);assert(stored.percentage_effective_at);
 });
 await check('retroactive exceptions, altered applied percentages and invalid future margin are rejected',async()=>{
  await reject(r.erick,()=>a.rows('update driver_settlement_overrides set driver_percentage=41,elara_percentage=59 where id=$1',[inOverride]));
  await reject(r.erick,()=>a.rows("insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',30,70,$2::date-2,$2::date-1,'No retroactive terms',$3)",[inner.driver,dates.today,r.erick.user]));
  await reject(r.erick,()=>a.rows('delete from driver_settlement_overrides where id=$1',[inOverride]));
  await reject(r.erick,()=>a.rows("update settlement_items set snapshot_data='{}' where service_id=$1",[inService]));
  await reject(r.erick,async()=>{
   await a.rows("insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',95,5,$2,$2,'Unsafe margin',$3)",[outer.driver,tomorrow,r.erick.user]);
   await terms(await rawAgreement('external_settlement_agreements',outAgreement),tomorrow);
  });
 });
 await check('future exceptions are configurable, audited, bounded and do not change applied snapshots',async()=>{
  const before=await a.rows('select economic_snapshot,snapshot_data from settlement_items where service_id=$1',[inService]);
  await tx(r.erick,()=>a.rows("insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',38,62,$2,$2,'Future authorized exception',$3)",[inner.driver,tomorrow,r.erick.user]));
  const g=await rawAgreement('internal_settlement_agreements',inAgreement);assert.equal(Number((await terms(g,tomorrow)).driver_percentage),38);
  const afterDay=await a.scalar('select ($1::date+1)::text',[tomorrow]);assert.equal(Number((await terms(g,afterDay)).driver_percentage),35);
  assert.deepEqual(await a.rows('select economic_snapshot,snapshot_data from settlement_items where service_id=$1',[inService]),before);
  assert(Number(await a.scalar("select count(*) from audit_logs where metadata->>'contract'='0086'"))>0);
  await reject(r.erick,()=>a.rows("insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',37,63,$2,$2,'Overlap',$3)",[inner.driver,tomorrow,r.erick.user]),'23P01');
 });
 await check('general rule can change prospectively and both configured percentages and historical snapshots stay independent',async()=>{
  const next=await a.scalar('select ($1::date+2)::text',[dates.today]);
  await tx(r.erick,()=>a.rows('update settlement_rules set effective_until=$2::date-1 where id=$1',[rule,next]));
  await tx(r.erick,()=>a.rows("insert into settlement_rules(driver_type,name,calculation_method,driver_percentage,elara_percentage,frequency,currency_code,effective_from,created_by) values('internal_driver','Future dated general','driver_share',36,64,'monthly','EUR',$1,$2)",[next,r.erick.user]));
  const g=await rawAgreement('internal_settlement_agreements',inAgreement),selected=await terms(g,next);assert.equal(Number(selected.driver_percentage),36);assert.equal(selected.selection_source,'settlement_rule');assert.notEqual(selected.rule_id,rule);
  const frozen=await a.scalar("select elara_private.dated_service_percentage($1,$2,$3,'EUR')",[inService,inner.driver,dates.today]);assert.equal(Number(frozen.driver_percentage),40);assert.equal(frozen.override_id,inOverride);
  await reject(r.erick,()=>a.rows('update settlement_rules set effective_from=$2::date-1 where id=$1',[selected.rule_id,dates.today]));
  await tx(r.erick,()=>a.call('recalculate_settlement',[inSettlement]));assert.equal(Number(await a.scalar("select economic_snapshot->>'driver_commission' from settlement_items where service_id=$1",[inService])),40);
 });
 await check('two concurrent future exceptions cannot overlap or create duplicate effective terms',async()=>{
  const future=await a.scalar('select ($1::date+5)::text',[dates.today]),second=await connect(database);let competing;
  try{await second.query('begin');
   await tx(r.erick,async()=>{
    const claims=await a.scalar("select current_setting('request.jwt.claims')");await second.query("select set_config('request.jwt.claims',$1,true)",[claims]);
    const sql="insert into driver_settlement_overrides(driver_id,currency_code,driver_percentage,elara_percentage,effective_from,effective_to,source,created_by) values($1,'EUR',84,16,$2,$2,'Concurrent future exception',$3)",values=[outer.driver,future,r.erick.user];
    await a.rows(sql,values);competing=second.query(sql,values).then(()=>({unexpected:true}),error=>({error}));
   });
   const outcome=await competing;assert.equal(outcome.error?.code,'23P01');
  }finally{await second.query('rollback');await second.end();}
 });
 await check('general schedules also reject overlapping concurrent inserts at database constraint level',async()=>{
  const future=await a.scalar('select ($1::date+11)::text',[dates.today]);
  await tx(r.erick,()=>a.rows("update settlement_rules set effective_until=$1::date-1 where driver_type='internal_driver' and effective_from>$2",[future,dates.today]));
  const second=await connect(database),pid=(await second.query('select pg_backend_pid() pid')).rows[0].pid;let competing;
  try{await second.query('begin');await tx(r.erick,async()=>{
   const claims=await a.scalar("select current_setting('request.jwt.claims')");await second.query("select set_config('request.jwt.claims',$1,true)",[claims]);
   const sql="insert into settlement_rules(driver_type,name,calculation_method,driver_percentage,elara_percentage,frequency,currency_code,effective_from,created_by) values('internal_driver','Concurrent future general','driver_share',37,63,'monthly','EUR',$1,$2)",values=[future,r.erick.user];
   await a.rows(sql,values);competing=second.query(sql,values).then(()=>({unexpected:true}),error=>({error}));
   let blocked=false;for(let attempt=0;attempt<50;attempt++){if((await control.query('select wait_event_type from pg_stat_activity where pid=$1',[pid])).rows[0]?.wait_event_type==='Lock'){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true,'Competing rule must reach the database exclusion lock before COMMIT');
  });const outcome=await competing;assert.equal(outcome.error?.code,'23P01');
  }finally{await second.query('rollback');await second.end();}
 });
 await check('Madrid midnight and DST use civil inclusive dates independent of database session timezone',async()=>{
  for(const zone of ['UTC','America/Los_Angeles','Asia/Tokyo']){await a.rows("select set_config('TimeZone',$1,false)",[zone]);
   assert.equal(await a.scalar("select ('2026-03-28 23:00:00+00'::timestamptz at time zone 'Europe/Madrid')::date::text"),'2026-03-29');
   assert.equal(await a.scalar("select ('2026-10-25 23:00:00+00'::timestamptz at time zone 'Europe/Madrid')::date::text"),'2026-10-26');
   const g=await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[inService,inner.driver]);assert.equal(g.resolution_date,dates.today);
  }await a.rows("select set_config('TimeZone','UTC',false)");
 });
 await check('private selectors, QA and cross-driver permissions remain closed; no automatic activation',async()=>{
  for(const role of ['anon','authenticated','service_role'])for(const fn of ['dated_agreement_terms(jsonb,date,text,jsonb)','dated_service_percentage(uuid,uuid,date,text)','resolve_service_agreement(uuid,uuid,boolean)'])assert.equal(await a.scalar("select has_function_privilege($1,$2,'EXECUTE')",[role,'elara_private.'+fn]),false);
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='services' and origin='qa' limit 1");assert.equal(await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[qa,inner.driver]),null);
  assert.equal(await a.scalar('select elara_private.internal_agreement_for_service($1,$2)',[inService,outer.driver]),null);
  await reject(inner,()=>a.call('preview_internal_settlement_v4',args(inner.driver)),'42501');await reject(null,()=>a.call('preview_internal_settlement_v4',args(inner.driver)),'28000');
 });

 const newest='supabase/migrations/20261213165954_0087_initial_driver_economics.sql';
 const prior=await a.all();
 await check('0087 rejects a missing dated-selection dependency and rolls back before exposing capabilities',async()=>{
  await db.query('begin');try{await db.query('alter table elara_private.internal_settlement_agreements rename column selection_version to isolated_missing_selection');await assert.rejects(()=>db.exec(fs.readFileSync(newest,'utf8')),error=>error.code==='P0001'&&error.message.includes('requires the complete 0086'));}finally{await db.query('rollback');}
  assert.equal(await a.scalar("select to_regclass('elara_private.driver_initial_economic_tickets')::text"),null);
 });
 await db.exec(fs.readFileSync(newest,'utf8'));
 const configs=()=>tx(r.erick,()=>a.call('get_driver_initial_economic_configuration',[]));
 const configuration=async kind=>(await configs()).rules.find(r=>r.driver_type===kind);
 const profile=(kind='internal_driver')=>({mode:'new',p_first_name:'Isolated initial',p_last_name:randomUUID(),p_driver_type:kind,p_administrative_status:'active'});
 const economic=async(kind='internal_driver',exception=null)=>{const c=await configuration(kind);return {rule_id:c.rule_id,rule_version:c.rule_version,exception};};
 const create=(p,e,key=randomUUID())=>a.call('admin_create_driver_with_economics',[key,p,e]);
 await check('0087 installation changes no historical rows or economic configuration',async()=>{const after=await a.all();for(const name of Object.keys(prior))assert.deepEqual(after[name],prior[name],name);assert.equal(Number(await a.scalar('select count(*) from elara_private.driver_initial_economic_tickets')),0);});
 let createdInternal;
 await check('fresh internal profile atomically gets general v4 conditions, zero-opening custody and one replayable receipt',async()=>{
  const p=profile(),e=await economic(),key=randomUUID();createdInternal=await tx(r.erick,()=>create(p,e,key));
  assert.equal(Number(createdInternal.economics.driver_percentage),35);assert.equal(createdInternal.economics.calculation_version,4);assert.equal(createdInternal.economics.selection_version,2);assert.equal(createdInternal.economics.exception_id,null);
  assert.deepEqual(await tx(r.erick,()=>create(p,e,key)),createdInternal);await reject(r.erick,()=>create({...p,p_last_name:'Different'},e,key),'23505');
  assert.equal(Number(await a.scalar('select count(*) from cash_accounts where driver_id=$1',[createdInternal.driver_id])),1);
  assert.equal(Number(await a.scalar('select count(*) from elara_private.internal_settlement_agreements where driver_id=$1',[createdInternal.driver_id])),1);
 });
 await check('fresh external profile uses 90 percent v3 plus configured provisional VAT, without payments',async()=>{
  const result=await tx(r.erick,async()=>create(profile('external_collaborator'),await economic('external_collaborator')));assert.equal(Number(result.economics.driver_percentage),90);assert.equal(Number(result.economics.input_vat_percentage),10);assert.equal(result.economics.calculation_version,3);
  assert.equal(Number(await a.scalar('select count(*) from cash_movements m join cash_accounts c on c.id=m.cash_account_id where c.driver_id=$1',[result.driver_id])),0);
 });
 await check('initial individual exception has reason/author/history and expires back to the general rule',async()=>{
  const ex={percentage:'40.1250',from:dates.today,to:dates.today,reason:'Authorized isolated initial exception'};
  const result=await tx(r.erick,async()=>create(profile(),await economic('internal_driver',ex)));
  const row=(await a.rows('select * from driver_settlement_overrides where id=$1',[result.economics.exception_id]))[0];assert.equal(row.driver_id,result.driver_id);assert.equal(row.created_by,r.erick.user);assert.equal(row.source,ex.reason);
  const g=await a.scalar('select to_jsonb(g) from elara_private.internal_settlement_agreements g where id=$1',[result.economics.agreement_id]);
  assert.equal(Number((await terms(g,dates.today)).driver_percentage),40.125);assert.equal(Number((await terms(g,tomorrow)).driver_percentage),35);
 });
 await check('stale configuration, unknown type, unsafe external margin, missing reason and past exception roll back fully',async()=>{
  const p=profile(),e=await economic(),before=await a.all();await reject(r.erick,()=>create(p,{...e,rule_version:'stale'}),'40001');await reject(r.erick,()=>create({...p,p_driver_type:null},e),'22023');
  const external=await economic('external_collaborator',{percentage:'95',from:dates.today,to:dates.today,reason:'Invalid margin fixture'});await reject(r.erick,()=>create(profile('external_collaborator'),external));
  for(const exception of [{percentage:'40',from:dates.today,to:dates.today,reason:''},{percentage:'40',from:'2000-01-01',to:dates.today,reason:'No retroactive terms'},{percentage:'NaN',from:dates.today,to:dates.today,reason:'Invalid value'}])await reject(r.erick,()=>create(p,{...e,exception}),exception.percentage==='NaN'?'22023':'23514');
  await reject(r.erick,()=>create(p,{...e,driver_percentage:100}),'22023');assert.deepEqual(await a.all(),before);
 });
 await check('Administrativo retains default-only creation and cannot create exceptions or modify other agreements',async()=>{
  await tx(r.erick,()=>a.call('initialize_app_session',['administrativo']));
  try{const c=await a.call('get_driver_initial_economic_configuration',[]);assert.equal(c.can_override,false);const e={rule_id:c.rules[0].rule_id,rule_version:c.rules[0].rule_version,exception:null};
   const result=await tx(r.erick,()=>create(profile(),e));assert.equal(result.economics.calculation_version,4);assert.equal(Number(await a.scalar('select count(*) from elara_private.driver_initial_economic_tickets')),0);
   await reject(r.erick,()=>create(profile(),{...e,exception:{percentage:'40',from:dates.today,to:dates.today,reason:'Not authorized'}}),'42501');
   await reject(r.erick,()=>a.rows("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason,selection_version) values($1,$2,$3,$4,'No general privilege',2)",[createdInternal.driver_id,rule,dates.today,r.erick.user]),'42501');
  }finally{await tx(r.erick,()=>a.call('initialize_app_session',['superadmin']));}
 });
 await check('existing eligible identity receives only its professional record and economics, not another user or portal role',async()=>{
  const users=await a.rows('select * from app_users order by id'),roles=await a.rows('select * from user_roles order by id'),links=await a.rows('select * from user_driver_links order by id');
  const p={mode:'existing',p_person_id:r.roner.person,p_reason:'Authorized initial professional agreement',p_driver_type:'external_collaborator'};
  const result=await tx(r.erick,async()=>create(p,await economic('external_collaborator')));assert.equal(result.person_id,r.roner.person);
  assert.deepEqual(await a.rows('select * from app_users order by id'),users);assert.deepEqual(await a.rows('select * from user_roles order by id'),roles);assert.deepEqual(await a.rows('select * from user_driver_links order by id'),links);
 });
 await check('failure while inserting the agreement rolls back profile, custody and every receipt',async()=>{
  const before=await a.all();await reject(r.erick,async()=>{await db.query("create function public.local_0087_failure() returns trigger language plpgsql as $$begin raise exception 'Isolated injected failure' using errcode='P0001';end$$;create trigger zzz_local_0087_failure before insert on elara_private.internal_settlement_agreements for each row execute function public.local_0087_failure()");await create(profile(),await economic());},'P0001');assert.deepEqual(await a.all(),before);
 });
 await check('new public endpoints reject anonymous/drivers and expose no ticket privileges',async()=>{
  await reject(inner,()=>a.call('get_driver_initial_economic_configuration',[]),'42501');await reject(null,()=>a.call('get_driver_initial_economic_configuration',[]),'28000');
  const p=profile(),e=await economic();await reject(inner,()=>create(p,e),'42501');
  for(const role of ['anon','authenticated','service_role'])assert.equal(await a.scalar("select has_table_privilege($1,'elara_private.driver_initial_economic_tickets','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
 });
 console.log(JSON.stringify({passed,postgres:(await db.query('show server_version')).rows[0].server_version,migration:newest,sha256:createHash('sha256').update(fs.readFileSync(newest)).digest('hex'),production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}
})().catch(e=>{console.error({message:e.message,code:e.code,where:e.where,stack:e.stack});process.exitCode=1;});
