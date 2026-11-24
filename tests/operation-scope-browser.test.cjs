'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function setup(rpc){let actor='owner',role='superadmin';const window={supabase:{createClient:()=>({rpc})},ElaraConfig:{supabase:{url:'https://local.invalid',anonKey:'isolated-public'}},ElaraAuth:{getCurrentUser:()=>actor?{id:actor,appSessionId:'local'}:null,getActiveContext:()=>role}};vm.runInNewContext(fs.readFileSync('src/js/supabase.js','utf8'),{window,console});return{window,change:()=>{actor='other';role='administrativo';}};}
test('0058 context shares only pending reads and does not fallback on outages or permission failures',async()=>{
 let calls=0,resolve;const h=setup(async()=>{calls++;return new Promise(r=>resolve=r);});
 const one=h.window.ElaraSupabase.getOperationScope(),two=h.window.ElaraSupabase.getOperationScope();await Promise.resolve();
 assert.equal(calls,1);resolve({data:{contract:'0058',enabled:true}});assert.equal((await one).enabled,true);assert.equal((await two).enabled,true);
 for(const error of [{code:'42501'},{code:'network'}])await assert.rejects(setup(async()=>({error})).window.ElaraSupabase.getOperationScope());
});
test('0058 dormant preparation is blocked, only missing migration uses legacy; stale context is rejected',async()=>{
 await assert.rejects(setup(async()=>({data:{contract:'0058',enabled:false}})).window.ElaraSupabase.getOperationScope(),/preparación/);
 const legacy=await setup(async()=>({error:{code:'PGRST202'}})).window.ElaraSupabase.getOperationScope();assert.equal(legacy.contract,'legacy');
 let resolve;const h=setup(async()=>new Promise(r=>resolve=r));const pending=h.window.ElaraSupabase.getOperationScope();await Promise.resolve();h.change();resolve({data:{contract:'0058',enabled:true}});await assert.rejects(pending,/sesión/);
});
test('0058 operational helper trusts confirmed server scope, resets on session change and never fetches tables while dormant',async()=>{
 const {window}=setup(async()=>({data:{contract:'0058',enabled:true}}));let reads=0;
 window.ElaraSupabase={...window.ElaraSupabase,client:{from:()=>({select(){return this;},order(){return this;},async range(){reads++;return{data:[{id:'confirmed-real',metadata:{qa_fixture:true}}],count:1};}})}};
 const document={querySelectorAll:()=>[]};vm.runInNewContext(fs.readFileSync('src/js/operational-data.js','utf8'),{window,document,console,Intl});
 const op=window.ElaraOperationalData,rows=await op.readAll('services');assert.equal(op.isOperationalRecord(rows[0]),true);assert.equal(reads,1);op.reset();assert.equal(op.isOperationalRecord(rows[0]),false);
 window.ElaraSupabase.getOperationScope=async()=>{throw Error('preparation');};await assert.rejects(op.readAll('services'));assert.equal(reads,1);
});
test('2026 and 2027 use calendar ranges, Madrid timestamps and preserve existing report criteria',()=>{
 const h=require('./reports-presentation-harness.cjs').setup();
 assert.equal(h.api.math.period('2026').from,'2026-01-01');assert.equal(h.api.math.period('2026').to,'2026-12-31');
 assert.equal(h.api.math.period('2027').from,'2027-01-01');
 assert.equal(h.api.math.day('2026-12-31T23:00:00Z'),'2027-01-01');
 assert.equal(h.api.math.day('2026-12-31T22:59:59Z'),'2026-12-31');
});
