'use strict';
// Loopback only; actual contracts and synthetic identities, disposable database.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const old=require('./service-edit-0068-harness.cjs');
const migration='supabase/migrations/20261214145449_0088_driver_own_billing.sql';
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:4000};
const name='elara_0088_'+randomUUID().replaceAll('-','');
async function connect(database){const c=new Client({...config,database});await c.connect();c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;let passed=0;
try{
 await control.query('create database '+name+' template template0');db=await connect(name);
 const r=await old.setup(db),a=old.api(db,r);
 for(const f of fs.readdirSync('supabase/migrations').filter(x=>/^\d{14}_00(69|7\d|8[0-7])_/.test(x)).sort())await db.exec(fs.readFileSync('supabase/migrations/'+f,'utf8'));
 const tx=async(actor,fn)=>{await db.query('begin');try{await a.claims(actor);const out=await fn();await a.checkpoint();await db.query('commit');return out;}catch(e){await db.query('rollback');throw e;}};
 const check=async(label,fn)=>{await fn();passed++;console.log('PASS '+label);};
 const bill=(actor=r.left,p='month')=>tx(actor,async()=>{await db.query('set local role authenticated');return a.call('get_driver_own_billing',[p]);});
 const complete=async(owner=r.left,total='110',close=true)=>{const s=await tx(r.erick,()=>a.service(total,false,owner));await tx(owner,async()=>{await a.call('start_driver_service',[s.id]);await a.finish(s);await a.confirm(s,{expected:total});if(close)await a.call('close_driver_service_financial',[s.id,'unpaid',0,randomUUID(),'customer_shortfall',null]);});return s;};
 const reassigned=async(owners)=>{const s=await tx(r.erick,()=>a.service('110',false,owners[0]));for(const owner of owners.slice(1)){await tx(r.erick,()=>a.call('reassign_service',[s.id,owner.driver,r.vehicles[0],'Isolated historical reassignment',true]));await tx(owner,()=>a.accept(s.id));}const owner=owners.at(-1);s.owner=owner;await tx(owner,async()=>{await a.call('start_driver_service',[s.id]);await a.finish(s);await a.confirm(s,{expected:'110'});await a.call('close_driver_service_financial',[s.id,'unpaid',0,randomUUID(),'customer_shortfall',null]);});return s;};
 const before=await a.all();const definitions=await a.definitions();
 await db.exec(fs.readFileSync(migration,'utf8'));
 await check('additive migration leaves data and prior functions unchanged',async()=>{assert.deepEqual(await a.all(),before);const now=await a.definitions();for(const f of definitions)assert.deepEqual(now.find(x=>x.oid===f.oid),f);});
 await check('empty own result and minimal metadata',async()=>{const b=await bill();assert.equal(Number(b.amount),0);assert.deepEqual(Object.keys(b).sort(),['amount','currency_code','period','period_end','period_start','service_count','timezone'].sort());});
 await check('anonymous, admin context and unsupported period fail closed',async()=>{await assert.rejects(()=>bill(null),e=>e.code==='42501');await assert.rejects(()=>bill(r.erick),e=>e.code==='42501');await assert.rejects(()=>bill(r.left,'year'),e=>e.code==='22023');});
 const today=await a.scalar("select (current_timestamp at time zone 'Europe/Madrid')::date::text");
 await check('Madrid day, Monday-Sunday and calendar month',async()=>{for(const p of ['day','week','month']){const b=await bill(r.left,p);const date=new Date(today+'T12:00Z');assert.ok(b.period_start<=today&&b.period_end>=today);if(p==='day')assert.equal(b.period_start,b.period_end);if(p==='week'){assert.equal(new Date(b.period_start+'T12:00Z').getUTCDay(),1);assert.equal(new Date(b.period_end+'T12:00Z').getUTCDay(),0);}if(p==='month')assert.ok(b.period_start.endsWith('-01'));assert.equal(b.timezone,'Europe/Madrid');}});
 await check('month default and Madrid periods ignore connection timezone',async()=>{const expected=await bill();const actual=await tx(r.left,async()=>{await db.query("set local timezone='Pacific/Honolulu';set local role authenticated");return a.call('get_driver_own_billing',[]);});assert.deepEqual(actual,expected);});
 const legacy=await complete();
 await check('legacy unliquidated amount comes from v2 server plan',async()=>{const expected=await tx(r.erick,()=>a.scalar("select (x->>'driver_amount')::numeric from jsonb_array_elements(elara_private.settlement_plan_v2_0084($1,$2::date,$2::date)->'eligible_services') x where x->>'service_id'=$3",[r.left.driver,today,legacy.id]));assert.equal(Number((await bill()).amount),Number(expected));});
 await check('legacy reassigned service uses gross v2 economics only for final executor',async()=>{const l=await bill(),rr=await bill(r.right);await reassigned([r.right,r.right,r.right]);assert.deepEqual(await bill(),l);const after=await bill(r.right);assert.equal(after.service_count,rr.service_count+1);assert.equal((Number(after.amount)-Number(rr.amount)).toFixed(2),'38.50');});
 await complete(r.right,'220');await complete(r.left,'55',false);
 await check('other drivers and missing financial close excluded',async()=>{assert.equal((await bill()).service_count,1);assert.equal((await bill(r.right)).service_count,2);});
 const rule=await a.scalar("select id from settlement_rules where driver_type='internal_driver' and is_active limit 1");
 await tx(r.erick,()=>a.rows("insert into elara_private.internal_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason) values($1,$2,$3,$4,'Isolated own billing')",[r.left.driver,rule,today,r.erick.user]));
 const internalBefore=Number((await bill()).amount),internal=await complete();
 await check('v4 adds 35 not gross 110 and rounds per service',async()=>{const b=await bill();assert.equal(b.service_count,2);assert.equal(Number(b.amount)-internalBefore,35);const e=await tx(r.erick,()=>a.scalar("select sum((x->>'driver_amount')::numeric) from jsonb_array_elements(elara_private.settlement_plan_v4($1,$2::date,$2::date)->'eligible_services') x where x->>'service_id'=any($3)",[r.left.driver,today,[legacy.id,internal.id]]));assert.equal(Number(b.amount),Number(e));});
 await tx(r.erick,()=>a.rows("update drivers set driver_type='external_collaborator' where id=$1",[r.right.driver]));
 const externalRule=await a.scalar("select id from settlement_rules where driver_type='external_collaborator' and is_active limit 1");
 await tx(r.erick,()=>a.rows("insert into elara_private.external_settlement_agreements(driver_id,rule_id,effective_from,created_by,reason) values($1,$2,$3,$4,'Isolated own billing external')",[r.right.driver,externalRule,today,r.erick.user]));
 const externalBefore=Number((await bill(r.right)).amount);await complete(r.right);
 await check('v3 invoice remuneration includes input VAT: 99',async()=>assert.equal(Number((await bill(r.right)).amount)-externalBefore,99));
 await check('REAL/QA classification excludes QA service without leaking its amount',async()=>{const before=await bill();await a.rows("update elara_private.operation_origin set origin='qa' where table_name='services' and row_id=$1",[internal.id]);try{const b=await bill();assert.equal(b.service_count,before.service_count-1);assert.equal(Number(before.amount)-Number(b.amount),35);}finally{await a.rows("update elara_private.operation_origin set origin='real' where table_name='services' and row_id=$1",[internal.id]);}});
 await check('decimal remuneration is summed after authoritative per-service rounding',async()=>{const before=Number((await bill()).amount);await complete(r.left,'0.11');assert.equal(Number((await bill()).amount).toFixed(2),(before+0.04).toFixed(2));});
 await check('generated mixed legacy/v4 items count once, frozen amount survives reread',async()=>{const before=await bill();const start=await a.scalar("select date_trunc('month',current_timestamp at time zone 'Europe/Madrid')::date::text"),end=await a.scalar("select (date_trunc('month',current_timestamp at time zone 'Europe/Madrid')+interval '1 month - 1 day')::date::text");await tx(r.erick,()=>a.call('generate_internal_settlement_v4',[r.left.driver,start,end]));assert.deepEqual(await bill(),before);assert.deepEqual(await bill(),before);});
 await check('settled snapshots plus a new unliquidated service are not duplicated',async()=>{const before=await bill();await complete();const after=await bill();assert.equal(after.service_count,before.service_count+1);assert.equal(Number(after.amount)-Number(before.amount),35);});
 await check('five historical acceptances across both drivers count only the closure owner v3 once',async()=>{const left=await bill(),right=await bill(r.right);await reassigned([r.left,r.right,r.left,r.right,r.right]);const l=await bill(),rr=await bill(r.right);assert.deepEqual(l,left);assert.equal(rr.service_count,right.service_count+1);assert.equal(Number(rr.amount)-Number(right.amount),99);});
 await check('same driver repeated assignments preserve one v4 execution entitlement',async()=>{const left=await bill(),right=await bill(r.right);await reassigned([r.left,r.left,r.left]);const l=await bill();assert.equal(l.service_count,left.service_count+1);assert.equal((Number(l.amount)-Number(left.amount)).toFixed(2),'35.00');assert.deepEqual(await bill(r.right),right);});
 const addPastAssignment=async(service,overlap=false)=>tx(r.erick,()=>a.rows(`insert into service_assignments(service_id,driver_id,vehicle_id,assignment_status,assigned_at,accepted_at,ended_at,created_by)
  select a.service_id,a.driver_id,a.vehicle_id,'ended',a.assigned_at-interval '3 minutes',a.assigned_at-interval '2 minutes',a.assigned_at+case when $2 then interval '1 microsecond' else interval '-1 minute' end,$3
  from service_assignments a join service_closures c on c.assignment_id=a.id where c.service_id=$1`,[service,overlap,r.erick.user]));
 await check('already liquidated snapshot remains once when valid older acceptance exists',async()=>{const before=await bill();await addPastAssignment(internal.id);assert.deepEqual(await bill(),before);});
 await check('real overlapping acceptance is rejected, not deduplicated or silently excluded',async()=>{const s=await complete();await addPastAssignment(s.id,true);await assert.rejects(()=>bill(),e=>e.code==='23514'&&/overlapping|independent/.test(e.message));});
 await check('private historical adapter is not executable by client roles',async()=>{for(const role of ['anon','authenticated','service_role'])assert.equal(await a.scalar("select has_function_privilege($1,'elara_private.own_billing_reassigned_entitlement(uuid,uuid)','EXECUTE')",[role]),false);});
 await check('SQL privileges expose only own endpoint, no arbitrary identity',async()=>{for(const role of ['anon','service_role'])assert.equal(await a.scalar("select has_function_privilege($1,'public.get_driver_own_billing(text)','EXECUTE')",[role]),false);assert.equal(await a.scalar("select pronargs from pg_proc where oid='public.get_driver_own_billing(text)'::regprocedure"),1);});
 await check('QA driver identity denied despite valid authenticated session',async()=>{await a.rows("update elara_private.operation_origin set origin='qa' where table_name='drivers' and row_id=$1",[r.left.driver]);try{await assert.rejects(()=>bill(),e=>e.code==='42501');}finally{await a.rows("update elara_private.operation_origin set origin='real' where table_name='drivers' and row_id=$1",[r.left.driver]);}});
 const stable=await a.all();await bill(r.right);
 await check('repeated reads cause no financial or operational writes',async()=>assert.deepEqual(await a.all(),stable));
 console.log(JSON.stringify({passed,production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+name+' with(force)');await control.end();}
})().catch(e=>{console.error({message:e.message,code:e.code,where:e.where,stack:e.stack});process.exitCode=1;});
