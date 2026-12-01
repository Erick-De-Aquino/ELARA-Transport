const {test,before,after,beforeEach,afterEach}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{randomUUID}=require('crypto');
const root=process.env.ELARA_PGLITE_ROOT;if(!root)throw Error('Isolated runtime required');
const {PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
let db,r,a,customer,oldDefs;
const route=n=>[{location_type:'origin',sort_order:0,address:'Origin full address'},...Array.from({length:n},(_,i)=>({location_type:'stop',sort_order:i+1,address:'Stop '+i,label:i?'Stop name':null})),{location_type:'destination',sort_order:n+1,address:'Destination full address',label:'Destination'}];
const create=(itinerary=route(0),key=randomUUID(),owner=customer)=>a.rows('select * from public.admin_create_service_with_itinerary($1,$2,$3,$4,$5::jsonb,$6,$7,$8)',[key,owner,'transfer','2099-01-01T10:00:00Z',JSON.stringify(itinerary),'Local passenger',null,'Local route']);
const protectedTables=['cash_accounts','cash_movements','service_payments','receivables','settlements','auth.users','user_roles','user_driver_links'];
const snapshot=async tables=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,await a.rows(`select to_jsonb(t) row from ${t} t order by to_jsonb(t)::text`)])));
before(async()=>{
 db=new PGlite({extensions:{pgcrypto,btree_gist}});const h=require('./driver-cash-auto-0061-harness.cjs');r=await h.setup(db);a=h.api(db,r);await h.install(db,a);
 oldDefs=await a.definitions();
 await db.exec(fs.readFileSync('supabase/migrations/20261130212801_0062_admin_service_itinerary.sql','utf8'));
 customer=await a.scalar('select customer_id from services where id=$1',[r.service]);
});
after(async()=>db?.close());beforeEach(async()=>{await db.exec('begin');await a.claims(r.erick);});afterEach(async()=>{await db.exec('rollback');});
test('0062 additive installation preserves every previous function and table privileges',async()=>{
 const defs=await a.definitions();for(const old of oldDefs)assert.deepEqual(defs.find(d=>d.oid===old.oid),old);
 assert.equal(await a.scalar("select has_function_privilege('authenticated','public.admin_create_service_with_itinerary(uuid,uuid,text,timestamptz,jsonb,text,text,text)','execute')"),true);
 assert.equal(await a.scalar("select has_function_privilege('anon','public.admin_create_service_with_itinerary(uuid,uuid,text,timestamptz,jsonb,text,text,text)','execute')"),false);
 assert.equal(await a.scalar("select has_table_privilege('authenticated','public.service_locations','INSERT,UPDATE,DELETE')"),false);
 assert.equal(await a.scalar("select has_table_privilege('authenticated','elara_private.service_itinerary_requests','SELECT,INSERT,UPDATE,DELETE')"),false);
});
for(const n of [0,1,3,20])test('0062 atomic REAL itinerary with '+n+' stops, exact order and unchanged financial circuit',async()=>{
 const before=await snapshot(protectedTables);const [created]=await create(route(n));
 const rows=await a.rows('select l.*,o.origin from service_locations l join elara_private.operation_origin o on o.table_name=$1 and o.row_id=l.id where service_id=$2 order by sort_order',['service_locations',created.service_id]);
 assert.equal(rows.length,n+2);assert.deepEqual(rows.map(l=>l.sort_order),Array.from({length:n+2},(_,i)=>i));assert.ok(rows.every(l=>l.origin==='real'));assert.equal(rows[0].label,rows[0].address);
 assert.equal(await a.scalar('select operational_status from services where id=$1',[created.service_id]),'pending');
 const financial=await a.rows('select currency_code,pricing_status,total_amount,paid_amount from service_financials where service_id=$1',[created.service_id]);assert.equal(financial.length,1);assert.equal(financial[0].pricing_status,'draft');assert.equal(financial[0].currency_code,'EUR');assert.equal(Number(financial[0].paid_amount),0);
 assert.deepEqual(await snapshot(protectedTables),before);
 assert.equal(Number(await a.scalar("select count(*) from audit_logs where entity_id=$1 and metadata->>'operation'='service_itinerary_create'",[created.service_id])),1);
});
test('0062 request replay is immutable, actor-scoped and creates exactly one service',async()=>{
 const key=randomUUID(),first=await create(route(2),key);assert.deepEqual(await create(route(2),key),first);
 await a.rejects(()=>create(route(1),key),'23505');
 assert.equal(Number(await a.scalar('select count(*) from elara_private.service_itinerary_requests where request_key=$1',[key])),1);
});
test('0062 rejects malformed JSON, unknown fields, wrong order/types, empty and duplicate stops before creating',async()=>{
 const before=await snapshot(['services','service_locations','service_financials','audit_logs','human_code_counters','elara_private.service_itinerary_requests']);
 const invalid=[null,{},'text',[],route(21),[...route(1).reverse()],route(1).map(l=>({...l,sort_order:0})),route(1).map(l=>({...l,address:''})),route(1).map(l=>({...l,address:123})),route(1).map(l=>({...l,evil:true})),route(1).map(l=>({...l,label:{}})),route(1).map(l=>({...l,sort_order:'0'}))];
 const repeated=route(2);repeated[2].address=repeated[1].address;invalid.push(repeated);
 for(const value of invalid)await a.rejects(()=>create(value),'22023');
 assert.deepEqual(await snapshot(['services','service_locations','service_financials','audit_logs','human_code_counters','elara_private.service_itinerary_requests']),before);
});
test('0062 failed location insertion or route audit rolls back service, finance, code, classification and receipt',async()=>{
 for(const target of ['location','audit']){
  const before=await a.all();
  await db.exec(`create function pg_temp.fail_itinerary() returns trigger language plpgsql as $$begin if ${target==='location'?"new.location_type='stop'":"new.metadata->>'operation'='service_itinerary_create'"} then raise exception 'Isolated failure' using errcode='23514';end if;return new;end$$;create trigger local_itinerary_failure before insert on public.${target==='location'?'service_locations':'audit_logs'} for each row execute function pg_temp.fail_itinerary();`);
  await a.rejects(()=>create(route(2)),'23514');assert.deepEqual(await a.all(),before);
  await db.exec(`drop trigger local_itinerary_failure on public.${target==='location'?'service_locations':'audit_logs'};drop function pg_temp.fail_itinerary();`);
 }
});
test('0062 explicit application authorization rejects missing context, anon and nonadmin API execution',async()=>{
 await a.call('initialize_app_session',['administrativo']);await db.exec('set local role authenticated');
 assert.equal((await create(route(1))).length,1);await db.exec('reset role');
 await a.claims(null);await a.rejects(()=>create(),'28000');await a.claims(r.erick);
 await db.exec('set local role anon');await a.rejects(()=>create(),'42501');await db.exec('reset role');
 await a.rows("update app_sessions set active_context='conductor' where app_user_id=$1 and ended_at is null",[r.erick.user]);
 await a.rejects(()=>create(),'28000');
});
test('0062 QA customers cannot be used and historical QA rows remain unchanged',async()=>{
 const before=await snapshot(['service_locations','services','cash_accounts','cash_movements']);const qaCustomer=await a.scalar('select customer_id from services where id=$1',[r.qaService]);await a.rejects(()=>create(route(1),randomUUID(),qaCustomer),'23514');assert.deepEqual(await snapshot(['service_locations','services','cash_accounts','cash_movements']),before);
});

test('0062 actual conductor context sees its ordered locations through RLS, never foreign or QA services',async()=>{
 const [own]=await create(route(3)),[foreign]=await create(route(1));
 const assigned=(await a.rows('select driver_id,vehicle_id from service_assignments where service_id=$1 and driver_id is not null limit 1',[r.service]))[0];
 await a.rpc('assign_service',[own.service_id,assigned.driver_id,assigned.vehicle_id]);
 const owner=(await a.rows('select u.auth_user_id auth,u.id "user",s.supabase_session_id session from app_users u join user_driver_links l on l.user_id=u.id join app_sessions s on s.app_user_id=u.id where l.driver_id=$1 and s.active_context=$2 and s.ended_at is null limit 1',[assigned.driver_id,'conductor']))[0];
 assert.ok(owner);await a.claims(owner);await db.exec('set local role authenticated');
 const rows=await a.rows('select service_id,sort_order from service_locations where service_id=any($1::uuid[]) order by sort_order',[[own.service_id,foreign.service_id,r.qaService]]);
 assert.equal(rows.length,5);assert.ok(rows.every(x=>x.service_id===own.service_id));assert.deepEqual(rows.map(x=>x.sort_order),[0,1,2,3,4]);
 await a.rejects(()=>create(),'42501');await db.exec('reset role');
});
test('0062 rejects disabled REAL and preserves legacy create/update operation',async()=>{
 const legacy=await a.rpc('create_service',[customer,'transfer','2099-01-02T10:00:00Z','Legacy origin',null,'Legacy destination',null]);
 await a.rpc('update_service',[legacy.service_id,null,'Legacy edit',null]);
 assert.equal(await a.scalar('select notes from services where id=$1',[legacy.service_id]),'Legacy edit');
 assert.equal(Number(await a.scalar('select count(*) from service_locations where service_id=$1',[legacy.service_id])),2);
 await a.rows('update elara_private.operation_scope_state set enabled=false where singleton');await a.rejects(()=>create(),'42501');
});
