'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {parseHTML}=require(path.join(process.env.ELARA_PGLITE_ROOT,'linkedom'));
const source=fs.readFileSync('src/js/driver.js','utf8');
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
function setup(){
 const {window,document}=parseHTML(fs.readFileSync('src/index.html','utf8'));
 // linkedom lacks the browser's writable select.value implementation.
 for(const select of document.querySelectorAll('select'))Object.defineProperty(select,'value',{value:'',writable:true,configurable:true});
 let user={id:'user-A',supabaseUserId:'auth-A',appSessionId:'session-A',activeContext:'conductor',driverIdentityStatus:'resolved',driverId:'driver-A'};
 const requests=[],filters=[];
 window.ElaraAuth={getCurrentUser:()=>user,getActiveContext:()=>user?.activeContext};
 window.ElaraOperationalData={isOperationalRecord:r=>r.origin!=='qa'};
 window.ElaraNotifications={showToast(){}};
 window.ElaraSupabase={client:{from:table=>{
  assert.equal(table,'v_driver_settlement_summary');const d=deferred();requests.push(d);
  const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},order(){return q;},then(a,b){return d.promise.then(a,b);}};return q;
 }}};
 const c={window,document,console,Intl,setTimeout,clearTimeout};vm.createContext(c);vm.runInContext(source,c);
 vm.runInContext("driverProfile={id:'driver-A'}",c);
 return{c,document,requests,filters,setUser:next=>{user=next;},user:()=>user,driver:id=>vm.runInContext('driverProfile='+JSON.stringify({id}),c)};
}
const row=(id,driver='driver-A',origin='real')=>({settlement_id:id,human_code:id,driver_id:driver,origin,currency_code:'EUR',driver_amount:70,pending_amount:70,paid_amount:0,period_start:'2026-10-01',period_end:'2026-10-31'});
test('query and defensive filter isolate list, totals and detail from foreign/QA rows',async()=>{
 const p=setup(),load=p.c.loadDriverSettlements();
 p.requests[0].resolve({data:[row('own'),row('foreign','driver-B'),row('qa','driver-A','qa')]});await load;
 assert.deepEqual(p.filters,[['driver_id','driver-A']]);
 assert.equal(p.c.getDriverOwnSettlements().length,1);assert.equal(p.c.getDriverSettlementSummary().driverAmount,70);
 assert.equal(p.c.getDriverSettlementById('own').settlementUuid,'own');assert.equal(p.c.getDriverSettlementById('foreign'),null);
 assert.equal(p.c.getDriverSettlementById('qa'),null);
 p.c.renderDriverSettlementSummary();p.c.renderDriverSettlementList();
 assert.match(p.document.getElementById('driver-settlement-list').textContent,/own/);
 assert.doesNotMatch(p.document.getElementById('driver-settlement-list').textContent,/foreign|qa/);
 p.c.openDriverSettlementDetail('own');assert.equal(p.document.getElementById('driver-settlement-detail-modal').hidden,false);
 p.c.openDriverSettlementDetail('foreign');assert.equal(p.document.getElementById('driver-settlement-detail-modal').hidden,true);
 p.c.openDriverSettlementDetail('own');p.c.handleDriverSettlementAuthSessionUpdated();
 assert.equal(p.document.getElementById('driver-settlement-detail-content').textContent,'');
 assert.equal(p.document.getElementById('driver-settlement-detail-title').textContent,'');
 assert.doesNotMatch(p.document.getElementById('driver-settlement-list').textContent,/own|foreign/);
});
for(const change of ['context','session','driver','logout'])test('late response after '+change+' cannot populate list or detail',async()=>{
 const p=setup(),load=p.c.loadDriverSettlements();
 if(change==='logout')p.setUser(null);
 else if(change==='driver'){p.setUser({...p.user(),driverId:'driver-B'});p.driver('driver-B');}
 else p.setUser({...p.user(),[change==='context'?'activeContext':'appSessionId']:change==='context'?'administrativo':'session-new'});
 p.c.handleDriverSettlementAuthSessionUpdated();p.requests[0].resolve({data:[row('old')]});await load;
 assert.equal(p.c.getDriverOwnSettlements().length,0);assert.equal(p.c.getDriverSettlementById('old'),null);
 assert.equal(p.c.getDriverSettlementSummary().driverAmount,0);
});
test('old success or error cannot replace a newer driver request; duplicate load is reused',async()=>{
 for(const fail of [false,true]){
  const p=setup(),old=p.c.loadDriverSettlements();p.setUser({...p.user(),driverId:'driver-B'});p.driver('driver-B');
  const current=p.c.loadDriverSettlements(),duplicate=p.c.loadDriverSettlements();assert.equal(p.requests.length,2);
  p.requests[1].resolve({data:[row('new','driver-B')]});await current;await duplicate;
  if(fail)p.requests[0].reject(Error('Late old failure'));else p.requests[0].resolve({data:[row('old')]});await old;
  assert.equal(p.c.getDriverOwnSettlements()[0].settlementUuid,'new');assert.equal(p.c.getDriverSettlementById('old'),null);
 }
});
test('scope comparison protects even without an auth event and no legacy fallback is used',async()=>{
 const p=setup(),load=p.c.loadDriverSettlements();p.requests[0].resolve({data:[row('own')]});await load;
 p.window=p.c.window;p.window.ElaraSettlementsCore={getSettlementsForDriver:()=>{throw Error('Legacy must not run');}};
 p.setUser({...p.user(),activeContext:'administrativo'});
 assert.equal(p.c.getDriverSettlementSummary().settlementCount,0);assert.equal(p.c.getDriverSettlementById('own'),null);
});
