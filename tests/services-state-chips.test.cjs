const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const {setup,fixtureRows,uuid}=require('./services-presentation-harness.cjs');
const group=(h,key)=>h.panel().querySelector(`[data-service-group="${key}"]`).onclick();
const ids=h=>Array.from(h.panel().querySelectorAll('[data-operational-service-id]'),n=>n.dataset.operationalServiceId);
const selected=h=>h.panel().querySelector('[aria-pressed="true"]').dataset.serviceGroup;
test('default pending includes pending, confirmed and in progress, with accessible native buttons',async()=>{
 const h=setup({rows:fixtureRows(7)});await h.show();assert.equal(selected(h),'pending');assert.deepEqual(ids(h),[uuid(1),uuid(2),uuid(3)]);
 assert.equal(h.panel().querySelector('[role="group"]').getAttribute('aria-label'),'Grupo de servicios');assert.equal(h.panel().querySelectorAll('[data-service-group]').length,4);
 for(const b of h.panel().querySelectorAll('[data-service-group]'))assert.equal(b.getAttribute('type'),'button');
 group(h,'completed');assert.deepEqual(ids(h),[uuid(4)]);group(h,'cancelled');assert.deepEqual(ids(h),[uuid(7),uuid(6),uuid(5)]);group(h,'all');assert.equal(ids(h).length,7);
});
for(const key of ['pending','completed','cancelled','all'])test('deterministic chronological order, ties and invalid dates: '+key,async()=>{
 const rows=fixtureRows(6).map((r,i)=>({...r,operational_status:key==='completed'?'completed':key==='cancelled'?'cancelled':'pending',scheduled_start_at:[null,'invalid','2026-01-01T10:00:00Z','2026-12-10T10:00:00Z','2026-12-10T11:00:00+01:00','2026-12-09T10:00:00Z'][i]}));
 const h=setup({rows:rows.slice().reverse()});await h.show();group(h,key);
 assert.deepEqual(ids(h),key==='pending'?[uuid(3),uuid(6),uuid(4),uuid(5),uuid(1),uuid(2)]:[uuid(5),uuid(4),uuid(6),uuid(3),uuid(2),uuid(1)]);
});
test('chips, search, driver and state filters apply before pagination and keep each other',async()=>{
 const rows=fixtureRows(62).map(r=>({...r,operational_status:'confirmed',driver_id:uuid(600),current_assignment_id:uuid(1001),assignment_status:'accepted'}));
 const h=setup({rows});await h.show();assert.equal(ids(h).length,25);h.panel().querySelector('[data-operational-next]').onclick();assert.equal(ids(h)[0],uuid(26));
 group(h,'all');assert.equal(ids(h)[0],uuid(62));assert.match(h.panel().querySelector('[data-operational-page]').textContent,/1 de 3/);
 const select=Array.from(h.panel().querySelectorAll('label')).find(n=>n.textContent.startsWith('Conductor ')).querySelector('select');Object.defineProperty(select,'value',{value:uuid(600),configurable:true});select.onchange();
 h.panel().querySelector('[data-operational-search]').oninput({target:{value:'SRV-000062'}});assert.deepEqual(ids(h),[uuid(62)]);
 group(h,'completed');assert.equal(ids(h).length,0);assert.match(h.panel().textContent,/No hay registros operativos para este filtro/);group(h,'pending');assert.deepEqual(ids(h),[uuid(62)]);
});
test('selection survives navigation and refresh within session but resets for new app session',async()=>{
 const h=setup();h.window.ElaraAuth.getCurrentUser=()=>({id:uuid(900),appSessionId:'one'});await h.show();group(h,'cancelled');await h.show();assert.equal(selected(h),'cancelled');
 h.window.ElaraAuth.getCurrentUser=()=>({id:uuid(900),appSessionId:'two'});await h.show();assert.equal(selected(h),'pending');
});
test('external request selects All and opens a completed service hidden by default',async()=>{
 const h=setup();h.window.ElaraRouter={navigateTo:()=>{}};h.context.navigateOperationalService(uuid(4));let opened;
 h.context.openOperationalServiceDetail=async id=>{opened=id;};await h.show();assert.equal(selected(h),'all');assert.deepEqual(ids(h),[uuid(4)]);assert.equal(opened,uuid(4));
});
test('stale chip controls cannot affect another session',async()=>{
 const h=setup();await h.show();const old=h.panel().querySelector('[data-service-group="all"]');h.window.ElaraAuth.getCurrentUser=()=>({id:uuid(999)});old.onclick();await h.show();assert.equal(selected(h),'pending');
});
test('critical alerts precede medium alerts from same service, without changing coverage or upcoming',()=>{
 const h=setup();vm.runInContext(fs.readFileSync('src/js/dashboard.js','utf8'),h.context);
 const rows=fixtureRows(2).map((r,i)=>({...r,operational_status:'confirmed',driver_id:uuid(600),current_assignment_id:uuid(1000+i),assignment_status:'pending_acceptance',scheduled_start_at:i?'2026-12-07T10:00:00Z':'2026-12-06T08:00:00Z'}));
 const now=new Date('2026-12-06T09:00:00Z'),a=h.context.operationalDashboardAlerts(rows,now);assert.deepEqual(Array.from(a,x=>[x.kind,x.level]),[['not_started','critical'],['acceptance','medium']]);
 assert.deepEqual(Array.from(h.context.operationalDashboardModel(rows,now).upcoming,r=>r.service_id),[uuid(2)]);
});
