'use strict';
const fs=require('fs'),assert=require('assert/strict'),{randomUUID}=require('crypto'),old=require('./vehicle-document-0065-harness.cjs'),{migration,generate}=require('../scripts/build-service-pricing-0066.cjs');
async function setup(db){const r=await old.setup(db),a=old.api(db,r);
 // Local fixture only: reproduce the historical Supabase grant, without global defaults.
 await db.exec('grant execute on function public.prepare_service_financial() to service_role');
 r.pricingAcl=await require('../scripts/qa/service-pricing-0066-acl.cjs').verify(db);
 r.pricingDefinitions=await a.definitions();r.pricingData=await a.all();const sql=fs.readFileSync(migration,'utf8');assert.equal(sql,await generate(db));await db.exec(sql);
 await require('../scripts/qa/service-pricing-0066-acl.cjs').verify(db,r.pricingAcl);return r;}
function api(db,r){const a=old.api(db,r);return {...a,
 policy:()=>a.call('get_service_tax_configuration',[]),
 context:id=>a.call('get_service_pricing_context',[id]),
 async create(total=null,key=randomUUID(),complete=true){const created=await a.rpc('admin_create_service_with_agreed_price',[key,r.customer,'transfer','2099-01-03T10:00:00Z',JSON.stringify([{location_type:'origin',sort_order:0,address:'Local origin'},{location_type:'stop',sort_order:1,address:'Local stop'},{location_type:'destination',sort_order:2,address:'Local destination'}]),null,null,null,total]);if(complete){const state=await a.scalar('select operational_status from services where id=$1',[created.service_id]);if(state==='pending'){await a.call('assign_service',[created.service_id,r.left.driver,r.vehicles[0]]);await a.claims(r.left);await a.call('accept_driver_service',[created.service_id]);await a.checkpoint();await a.call('start_driver_service',[created.service_id]);await a.finish({id:created.service_id,owner:r.left});await a.claims(r.erick);await a.call('admin_review_service_tax_point',[randomUUID(),created.service_id,await a.scalar('select clock_timestamp()::text'),'Local confirmed actual supply','Local transport evidence reference',true,null]);}}return created;},
 finalize:async(id,total,policy,key=randomUUID())=>{const c=await a.call('get_service_pricing_context',[id]);return a.call('admin_finalize_service_total',[key,id,total,policy,null,c.tax_review?.id??null]);},
 setting:(rate,date=null,key=randomUUID())=>a.call('admin_set_service_tax_rate',[key,rate,date,'Local VAT policy']),
 noPayments:async()=>{const out={};for(const table of ['cash_accounts','cash_movements','cash_remittances','service_payments','receivables','settlements','auth.users','user_roles'])out[table]=await a.rows(`select to_jsonb(t) row from ${table} t order by to_jsonb(t)::text`);return out;}
};}
const cases={
 '0066: exact historical trigger ACL is preserved and rejects unexpected grants or owner changes':async(db,r,a)=>{
  const acl=require('../scripts/qa/service-pricing-0066-acl.cjs');await acl.verify(db,r.pricingAcl);
  const changes=["grant execute on function public.prepare_service_financial() to public","grant execute on function public.prepare_service_financial() to anon","grant execute on function public.prepare_service_financial() to authenticated","grant execute on function public.prepare_service_financial() to service_role with grant option","revoke execute on function public.prepare_service_financial() from service_role","alter function public.prepare_service_financial() security invoker","alter function public.prepare_service_financial() set search_path=pg_catalog","alter function public.prepare_service_financial() owner to service_role","grant service_role to anon"];
  for(const sql of changes){await db.exec('savepoint acl_negative');try{await db.exec(sql);await assert.rejects(()=>acl.verify(db,r.pricingAcl),{code:'0066_ACL_MISMATCH'});}finally{await db.exec('rollback to savepoint acl_negative;release savepoint acl_negative');}}
  await acl.verify(db,r.pricingAcl);
  // A trigger function is not a callable business RPC even with EXECUTE.
  await db.exec('set local role service_role');await a.rejects(()=>a.rows('select public.prepare_service_financial()'),'0A000');await db.exec('reset role');
 },
 '0066: authenticated pricing RPCs use the trigger without relying on service_role EXECUTE':async(db,r,a)=>{
  const acl=require('../scripts/qa/service-pricing-0066-acl.cjs');await db.exec('savepoint local_acl_dependency');try{
   await db.exec('revoke execute on function public.prepare_service_financial() from service_role');
   assert.equal(await a.scalar("select has_function_privilege('service_role','public.prepare_service_financial()','EXECUTE')"),false);
   await db.exec('set local role authenticated');const s=await a.create('20'),policy=await a.policy(),price=await a.finalize(s.service_id,'20',policy.id);assert.equal(price.total,'20');
   await db.exec('reset role');
  }finally{await db.exec('rollback to savepoint local_acl_dependency;release savepoint local_acl_dependency');}
  await acl.verify(db,r.pricingAcl);
 },
 '0066: fiscal policy boundaries use instants with timezone, including exact effective boundary':async(db,r,a)=>{
  const s=await a.create(),initial=await a.context(s.service_id);
  const newer=await a.call('admin_register_service_tax_history',[randomUUID(),'21','2025-11-30T23:00:00Z','Local legal boundary definition','Local documented tax boundary']);
  const older=await a.call('admin_register_service_tax_history',[randomUUID(),'10','2020-01-01T00:00:00Z','Local previous legal rate period','Local documented previous rate']);
  let review=await a.call('admin_review_service_tax_point',[randomUUID(),s.service_id,'2025-11-30T23:59:59+01:00','Effective supply verified before boundary','Local signed transport evidence',true,initial.tax_review.id]);assert.equal((await a.context(s.service_id)).policy.id,older.id);
  review=await a.call('admin_review_service_tax_point',[randomUUID(),s.service_id,'2025-12-01T00:00:00+01:00','Effective supply verified at exact boundary','Corrected local signed transport evidence',true,review.id]);assert.equal((await a.context(s.service_id)).policy.id,newer.id);
  const result=await a.finalize(s.service_id,'121',newer.id);assert.equal(result.base,'100.00');assert.equal(result.tax,'21.00');assert.equal(result.tax_review_id,review.id);
 },
 '0066: delayed recording uses documented supply time, never schedule or closure, and freezes tax provenance':async(db,r,a)=>{
  const before=await a.noPayments(),s=await a.create('121'),initial=await a.context(s.service_id),key=randomUUID();
  const history=await a.call('admin_register_service_tax_history',[key,'21','2020-01-01T00:00:00Z','Legal basis for isolated historical period','Local historical legal evidence']);
  assert.deepEqual(await a.call('admin_register_service_tax_history',[key,'21','2020-01-01T00:00:00Z','Legal basis for isolated historical period','Local historical legal evidence']),history);
  const reviewArgs=[randomUUID(),s.service_id,'2025-11-30T22:30:00Z','Delayed administrative entry; actual supply verified','Documented local transport record 2025-11-30',true,initial.tax_review.id];
  const review=await a.call('admin_review_service_tax_point',reviewArgs);assert.deepEqual(await a.call('admin_review_service_tax_point',reviewArgs),review);
  const c=await a.context(s.service_id);assert.equal(c.policy.id,history.id);assert.equal(Number(c.policy.rate),21);assert.notEqual(c.observed_dates.scheduled_start_at,c.tax_review.tax_point_at);
  await a.rejects(()=>a.call('admin_finalize_service_total',[randomUUID(),s.service_id,'121',initial.policy.id,null,initial.tax_review.id]),'40001');
  const price=await a.finalize(s.service_id,'121',history.id);assert.equal(price.base,'100.00');assert.equal(price.tax,'21.00');assert.equal(price.tax_review_id,review.id);
  const snapshot=(await a.rows('select tax_point_at::text,tax_review_id,tax_policy_id,finalized_at>tax_point_at delayed from service_financials where service_id=$1',[s.service_id]))[0];assert.equal(snapshot.delayed,true);assert.equal(snapshot.tax_review_id,review.id);
  await a.setting('4');assert.equal((await a.context(s.service_id)).policy.id,history.id);
  await a.rejects(()=>a.rows('update service_financials set tax_point_at=clock_timestamp() where service_id=$1',[s.service_id]),'42501');
  await a.rejects(()=>a.rows('delete from elara_private.service_tax_reviews where id=$1',[review.id]),'23514');
  await a.rejects(()=>a.rows('update elara_private.service_tax_policies set rate=4 where id=$1',[history.id]),'23514');
  assert.deepEqual(await a.noPayments(),before);
 },
 '0066: missing coverage and missing reliable date fail closed; historical backfill cannot rewrite configured intervals':async(db,r,a)=>{
  const s=await a.create(),c=await a.context(s.service_id),review=await a.call('admin_review_service_tax_point',[randomUUID(),s.service_id,'2025-01-01','Actual supply verified from document','Local evidence for effective supply',true,c.tax_review.id]);
  assert.equal((await a.context(s.service_id)).policy,null);
  await a.rejects(()=>a.finalize(s.service_id,'20',c.policy.id),'23514');assert.equal((await a.context(s.service_id)).pricing_status,'draft');
  const args=[randomUUID(),'10','2024-01-01','Local documented statutory rate','Local legal reference evidence'];const historical=await a.call('admin_register_service_tax_history',args);
  await a.rejects(()=>a.call('admin_register_service_tax_history',[randomUUID(),'4','2024-06-01',args[3],args[4]]),'23514');
  const price=await a.finalize(s.service_id,'20',historical.id);assert.equal(price.tax_review_id,review.id);
  const pending=await a.create(null,randomUUID(),false);assert.equal((await a.context(pending.service_id)).tax_review,null);assert.equal((await a.context(pending.service_id)).policy,null);
  await a.rejects(()=>a.finalize(pending.service_id,'20',c.policy.id),'40001');
  await a.rejects(()=>a.call('admin_review_service_tax_point',[randomUUID(),pending.service_id,'2025-01-01','Local verified transport supply','Local evidence reference',true,null]),'23514');
 },
 '0066: tax review authorization, explicit evidence, special-case refusal, stale revisions and audit rollback':async(db,r,a)=>{
  const s=await a.create(),c=await a.context(s.service_id),args=[randomUUID(),s.service_id,'2025-01-01','Verified effective transport date','Local evidence reference',true,c.tax_review.id];
  await a.claims(r.left);await a.rejects(()=>a.call('admin_review_service_tax_point',args),'42501');await a.rejects(()=>a.call('admin_register_service_tax_history',[randomUUID(),'10','2020-01-01','Local legal basis','Local evidence reference']),'42501');await a.claims(r.erick);
  await a.call('initialize_app_session',['administrativo']);await a.rejects(()=>a.call('admin_review_service_tax_point',args),'42501');await a.rejects(()=>a.call('admin_register_service_tax_history',[randomUUID(),'10','2020-01-01','Local legal basis','Local evidence reference']),'42501');await a.call('initialize_app_session',['superadmin']);
  for(const [index,value] of [[2,null],[2,'infinity'],[2,'2099-01-01'],[3,''],[4,'schedule'],[5,false],[5,null]]){const invalid=[...args];invalid[index]=value;await a.rejects(()=>a.call('admin_review_service_tax_point',invalid),'22023');}
  const updated=await a.call('admin_review_service_tax_point',args);await a.rejects(()=>a.call('admin_review_service_tax_point',[randomUUID(),...args.slice(1)]),'40001');
  await db.exec("create function public.local_tax_review_fail() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='service_tax_review' then raise exception 'isolated tax review audit failure';end if;return new;end$$;create trigger local_tax_review_fail before insert on audit_logs for each row execute function public.local_tax_review_fail()");
  const count=await a.scalar('select count(*) from elara_private.service_tax_reviews');await a.rejects(()=>a.call('admin_review_service_tax_point',[randomUUID(),s.service_id,'2025-01-02',args[3],args[4],true,updated.id]),'P0001');assert.equal(await a.scalar('select count(*) from elara_private.service_tax_reviews'),count);
  assert.equal(await a.scalar("select has_table_privilege('authenticated','elara_private.service_tax_reviews','SELECT,INSERT,UPDATE,DELETE')"),false);
 },
 '0066: installation preserves previous data, explicit ACLs, RLS and every unrelated function':async(db,r,a)=>{
  const after=await a.all();for(const [table,rows]of Object.entries(r.pricingData)){
   const strip=values=>values.map(row=>{if(table!=='public.service_financials')return row;const copy=JSON.parse(JSON.stringify(row));for(const key of ['agreed_total_amount','price_input_mode','inclusive_total_amount','tax_policy_id','tax_review_id','tax_point_at'])delete copy.v[key];return copy;});
   assert.deepEqual(strip(after[table]),rows,table);
  }
  const definitions=await a.definitions();for(const before of r.pricingDefinitions)if(!['prepare_service_financial','recalculate_service_financial'].includes(before.name))assert.deepEqual(definitions.find(d=>d.oid===before.oid),before);
  for(const name of ['admin_review_service_tax_point(uuid,uuid,timestamptz,text,text,boolean,uuid)','admin_register_service_tax_history(uuid,numeric,timestamptz,text,text)','get_service_tax_configuration()','admin_set_service_tax_rate(uuid,numeric,timestamptz,text)','get_service_pricing_context(uuid)','admin_set_service_agreed_price(uuid,uuid,numeric,numeric)','admin_finalize_service_total(uuid,uuid,numeric,uuid,text,uuid)','admin_create_service_with_agreed_price(uuid,uuid,text,timestamptz,jsonb,text,text,text,numeric)']){
   assert.equal(await a.scalar("select has_function_privilege('anon',$1,'EXECUTE')",['public.'+name]),false);
   const meta=(await a.rows('select p.prosecdef,p.proconfig,p.proowner::regrole::text owner from pg_proc p where oid=$1::regprocedure',['public.'+name]))[0];assert.equal(meta.prosecdef,true);assert.equal(meta.owner,'postgres');assert.deepEqual(meta.proconfig,['search_path=pg_catalog']);
  }
  assert.equal(Number(await a.scalar("select count(*) from pg_class where oid in ('elara_private.service_pricing_requests'::regclass,'elara_private.service_tax_policies'::regclass) and relrowsecurity")),2);
 },
 '0066: exact inclusive totals, difficult cents, zero and subsequent recalculation':async(db,r,a)=>{
  const before=await a.noPayments(),policy=await a.policy();assert.equal(Number(policy.rate),10);
  for(const [total,base,tax]of [['20.00','18.18','1.82'],['0.05','0.05','0.00'],['0.06','0.05','0.01'],['19.99','18.17','1.82'],['0.00','0.00','0.00'],['999999.99','909090.90','90909.09']]){
   const s=await a.create(total),key=randomUUID(),result=await a.finalize(s.service_id,total,policy.id,key);assert.deepEqual(await a.finalize(s.service_id,total,policy.id,key),result);
   assert.equal(result.base,base);assert.equal(result.tax,tax);assert.equal(result.total,total);
   await a.call('recalculate_service_financial',[result.financial_id]);await a.checkpoint();
   const f=(await a.rows('select * from service_financials where service_id=$1',[s.service_id]))[0];assert.equal(Number(f.total_amount),Number(total));assert.equal(Number(f.tax_amount),Number(tax));assert.equal(f.price_input_mode,'inclusive');assert.equal(f.tax_policy_id,policy.id);
   const bad=await a.rows('select * from v_integrity_service_financials where entity_id=$1',[result.financial_id]);assert.equal(bad.length,0);
   await a.rejects(()=>a.finalize(s.service_id,total,policy.id),'23514');await a.rejects(()=>a.finalize(s.service_id,'21',policy.id,key),'23505');
  }assert.deepEqual(await a.noPayments(),before);
 },
 '0066: optional agreed draft, receipt reuse, edit conflict and zero financial effects':async(db,r,a)=>{
  const before=await a.noPayments(),key=randomUUID(),s=await a.create('20',key);assert.deepEqual(await a.create('20',key),s);await a.rejects(()=>a.create('21',key),'23505');
  let c=await a.context(s.service_id);assert.equal(c.agreed_total,'20');assert.equal(c.pricing_status,'draft');assert.equal(Number(c.total),0);
  await a.call('admin_set_service_agreed_price',[randomUUID(),s.service_id,'21','20']);await a.rejects(()=>a.call('admin_set_service_agreed_price',[randomUUID(),s.service_id,'22','20']),'40001');
  const empty=await a.create();assert.equal((await a.context(empty.service_id)).agreed_total,null);assert.deepEqual(await a.noPayments(),before);
 },
 '0066: configured VAT history, future applicability, no retrospective changes and stale quote rejection':async(db,r,a)=>{
  const old=await a.policy(),s=await a.create();const price=await a.finalize(s.service_id,'20',old.id),key=randomUUID(),next=await a.setting('21',null,key);assert.deepEqual(await a.setting('21',null,key),next);
  const active=await a.policy();assert.equal(active.id,next.id);assert.equal(active.history.length,2);
  const newer=await a.create();await a.rejects(()=>a.finalize(newer.service_id,'20',old.id),'40001');assert.equal((await a.context(newer.service_id)).pricing_status,'draft');
  const updated=await a.finalize(newer.service_id,'121',next.id);assert.equal(updated.base,'100.00');assert.equal(updated.tax,'21.00');assert.equal(Number(updated.rate),21);
  await a.setting('4','2099-01-01');assert.equal((await a.policy()).id,next.id);
  const historical=await a.context(s.service_id);assert.equal(Number(historical.rate),10);assert.equal(historical.base,price.base);
  await a.rejects(()=>a.setting('10','2000-01-01'),'22023');for(const rate of ['-1','101','0.00001','NaN'])await a.rejects(()=>a.setting(rate),'22023');
 },
 '0066: completed pricing and existing 0050 partial/full/unpaid cash contracts':async(db,r,a)=>{
  for(const mode of ['partial','full','unpaid']){
   const s=await a.prepared();await a.call('start_driver_service',[s.id]);await a.finish(s);await a.claims(r.erick);const policy=await a.policy();await a.call('admin_review_service_tax_point',[randomUUID(),s.id,await a.scalar('select clock_timestamp()::text'),'Local confirmed actual supply','Local transport evidence reference',true,null]);await a.finalize(s.id,'20',policy.id);
   assert.equal((await a.context(s.id)).operational_status,'completed');assert.equal(Number(await a.scalar('select count(*) from service_payments where service_id=$1',[s.id])),0);
   await a.claims(s.owner);const key=randomUUID(),amount=mode==='full'?20:mode==='partial'?5:0;
   const args=[s.id,mode,amount,key,mode==='full'?null:'customer_shortfall',null];
   const result=await a.call('close_driver_service_financial',args);assert.deepEqual(await a.call('close_driver_service_financial',args),result);await a.checkpoint();
   assert.equal(Number(await a.scalar("select coalesce(sum(amount),0) from service_payments where service_id=$1 and payment_status='completed'",[s.id])),amount);
   await a.claims(r.erick);
  }
 },
 '0066: authorization, forbidden states, QA isolation, direct table access and legacy compatibility':async(db,r,a)=>{
  const s=await a.create(null,randomUUID(),false),policy=await a.policy();await a.claims(r.left);await a.rejects(()=>a.policy(),'42501');await a.rejects(()=>a.setting('10'),'42501');await a.rejects(()=>a.finalize(s.service_id,'20',policy.id),'42501');await a.claims(r.erick);
  await a.call('cancel_service',[s.service_id,'admin_cancel','Local test']);await a.rejects(()=>a.finalize(s.service_id,'20',policy.id),'23514');
  const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='services' and origin='qa' limit 1");await a.rejects(()=>a.context(qa),'23503');
  assert.equal(await a.scalar("select has_table_privilege('authenticated','elara_private.service_tax_policies','SELECT,INSERT,UPDATE,DELETE')"),false);
  const legacy=await a.create();await a.call('finalize_service_pricing',[legacy.service_id,20,0,null]);assert.equal(Number((await a.context(legacy.service_id)).total),20);
  await db.exec('set local role authenticated');await a.rejects(()=>a.rows('update service_financials set agreed_total_amount=1 where service_id=$1',[legacy.service_id]),'42501');await a.rejects(()=>a.rows('select * from elara_private.service_tax_policies'),'42501');await db.exec('reset role');
  for(const name of ['finalize_service_pricing','close_driver_service_financial','close_admin_service_financial','generate_settlement']){const before=r.pricingDefinitions.filter(d=>d.name===name);const after=(await a.definitions()).filter(d=>d.name===name);assert.deepEqual(after,before);}
 },
 '0066: rollback on audit failure and no hidden service/receipt on failed creation':async(db,r,a)=>{
  const count=await a.scalar('select count(*) from services');await db.exec("create function public.local_0066_fail() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='service_agreed_price' then raise exception 'isolated audit failure';end if;return new;end$$;create trigger local_0066_fail before insert on audit_logs for each row execute function public.local_0066_fail()");
  await a.rejects(()=>a.create('20'),'P0001');assert.equal(await a.scalar('select count(*) from services'),count);
 },
 '0066: finalized VAT snapshot rejects retroactive editing and failed finalization is entirely atomic':async(db,r,a)=>{
  const s=await a.create('20'),policy=await a.policy(),before=await a.noPayments();
  await db.exec("create function public.local_0066_fail_final() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='service_total_finalize' then raise exception 'isolated finalization audit failure';end if;return new;end$$;create trigger local_0066_fail_final before insert on audit_logs for each row execute function public.local_0066_fail_final()");
  await a.rejects(()=>a.finalize(s.service_id,'20',policy.id),'P0001');assert.equal((await a.context(s.service_id)).pricing_status,'draft');assert.equal(Number(await a.scalar('select count(*) from service_price_components where service_financial_id=(select id from service_financials where service_id=$1)',[s.service_id])),0);assert.deepEqual(await a.noPayments(),before);
  await db.exec('drop trigger local_0066_fail_final on audit_logs');await a.finalize(s.service_id,'20',policy.id);
  await a.rejects(()=>a.rows('update service_financials set tax_rate=21 where service_id=$1',[s.service_id]),'23514');
  await a.rejects(()=>a.call('admin_set_service_agreed_price',[randomUUID(),s.service_id,'21','20']),'40001');
 }
};
module.exports={setup,api,cases,migration};
