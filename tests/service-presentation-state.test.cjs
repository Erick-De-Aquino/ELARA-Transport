// Local authorized-read fixtures; never contacts production or invokes a write RPC.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {setup,fixtureRows,uuid,settle}=require('./services-presentation-harness.cjs');
const base=()=>({...fixtureRows(2)[1],operational_status:'confirmed'});
const assignment=(row,status='accepted',extra={})=>({id:row.current_assignment_id,service_id:row.service_id,driver_id:row.driver_id,assignment_status:status,assigned_at:'2026-12-05T10:00:00Z',ended_at:null,...extra});
test('presentation precedence is pure and separates operation from acceptance',()=>{
 const h=setup(),r=base(),before=JSON.stringify(r),state=x=>h.op.servicePresentation({...r,...x});
 assert.equal(state({}).label,'Confirmado');assert.equal(state({assignment_status:'pending_acceptance'}).label,'Por aceptar');
 assert.equal(state({driver_id:null,current_assignment_id:null,assignment_status:null}).label,'Por asignar');
 for(const [status,label]of [['in_progress','En curso'],['completed','Completado'],['cancelled','Cancelado'],['no_show','No presentado'],['not_performed','No realizado']])
   assert.equal(state({operational_status:status,current_assignment_id:null,driver_id:null,presentation_assignment_conflict:true}).label,label);
 for(const status of ['rejected','expired','reassignment_required'])assert.match(state({assignment_status:status}).action,/reasignar/);
 for(const x of [{driver_id:null},{current_assignment_id:null},{assignment_status:'unknown'},{presentation_assignment_conflict:true}])assert.equal(state(x).key,'review');
 assert.equal(state({operational_status:'unknown'}).key,'review');assert.equal(JSON.stringify(r),before);
});
test('22 pending and 23 accepted use the same visible labels in Services, filters and counters',async()=>{
 const rows=[{...base(),service_id:uuid(22),human_code:'SRV-000022',assignment_status:'pending_acceptance'}, {...base(),service_id:uuid(23),human_code:'SRV-000023'}];
 const h=setup({rows});await h.show();const cards=[...h.panel().querySelectorAll('.operation-card')];
 assert.match(cards[0].textContent,/Estado: Por aceptar/);assert.match(cards[1].textContent,/Estado: Confirmado/);
 const filter=h.panel().querySelector('[data-operational-filter="0"]');assert.match(filter.textContent,/Por aceptar/);assert.match(filter.textContent,/Confirmado/);
 Object.defineProperty(filter,'value',{value:'pending_acceptance',configurable:true});filter.onchange();assert.equal(h.panel().querySelectorAll('.operation-card').length,1);
 assert.match(h.panel().querySelector('[data-operational-summary]').textContent,/Por aceptar1/);
});
test('acceptance, renewal, rejection and reassignment refresh from authorized rows',async()=>{
 const row={...base(),assignment_status:'pending_acceptance'},h=setup({rows:[row]});h.tables.service_assignments=[assignment(row,'pending_acceptance')];
 await h.show();assert.match(h.panel().textContent,/Estado: Por aceptar/);
 row.assignment_status='accepted';h.tables.service_assignments[0].assignment_status='accepted';await h.show();assert.match(h.panel().textContent,/Estado: Confirmado/);
 row.current_assignment_id=uuid(999);row.assignment_status='pending_acceptance';h.tables.service_assignments[0].ended_at='2026-12-05T11:00:00Z';h.tables.service_assignments.push(assignment(row,'pending_acceptance',{assigned_at:'2026-12-05T11:00:00Z'}));
 await h.show();assert.match(h.panel().textContent,/Estado: Por aceptar/);
 h.tables.service_assignments[1].assignment_status='rejected';row.current_assignment_id=null;row.driver_id=null;row.assignment_status=null;await h.show();assert.match(h.panel().textContent,/Estado: Asignación rechazada/);assert.match(h.panel().textContent,/Revisar y reasignar/);
 row.current_assignment_id=uuid(998);row.driver_id=uuid(600);row.assignment_status='pending_acceptance';h.tables.service_assignments.push(assignment(row,'pending_acceptance',{assigned_at:'2026-12-05T12:00:00Z'}));await h.show();assert.match(h.panel().textContent,/Estado: Por aceptar/);
});
test('conflicting concurrent snapshots, duplicate current assignments and ambiguous history require review',async()=>{
 const r=base(),h=setup({rows:[r]});h.tables.service_assignments=[assignment(r,'pending_acceptance')];await h.show();assert.match(h.panel().textContent,/Estado: Revisión necesaria/);
 h.tables.service_assignments=[assignment(r),assignment(r,'accepted',{id:uuid(999)})];await h.show();assert.match(h.panel().textContent,/Estado: Revisión necesaria/);
 r.current_assignment_id=null;r.driver_id=null;r.assignment_status=null;h.tables.service_assignments.forEach(a=>{a.assignment_status='rejected';});await h.show();assert.match(h.panel().textContent,/Estado: Revisión necesaria/);
});
test('QA rejection is excluded and rejection-read failure never masquerades as unassigned',async()=>{
 const r={...base(),current_assignment_id:null,driver_id:null,assignment_status:null},h=setup({rows:[r]});h.tables.service_assignments=[assignment(r,'rejected',{id:uuid(999),metadata:{qa_fixture:true}})];await h.show();assert.match(h.panel().textContent,/Estado: Por asignar/);
 const broken=setup({rows:[r],beforeRead:table=>{if(table==='service_assignments')throw Error('offline');}});await broken.show();assert.ok(broken.panel().querySelector('[role=alert]'));assert.equal(broken.panel().querySelectorAll('.operation-card').length,0);
});
test('Dashboard upcoming, secondary filter and exceptional alerts share the visible status',async()=>{
 const rows=[{...base(),assignment_status:'pending_acceptance',scheduled_start_at:new Date(Date.now()+3600000).toISOString()}, {...base(),service_id:uuid(23),scheduled_start_at:new Date(Date.now()+7200000).toISOString()}];
 const h=setup({rows});h.window.ElaraRouter={navigateTo(){}};for(const v of h.document.querySelectorAll('.view'))v.hidden=v.id!=='dashboard';
 vm.runInContext(fs.readFileSync('src/js/dashboard.js','utf8'),h.context);await h.context.showOperationalDashboard();await settle();
 assert.deepEqual([...h.document.querySelectorAll('#upcoming-services .status-pill')].map(e=>e.textContent),['Por aceptar','Confirmado']);
 const filter=h.document.querySelector('#dashboard [data-operational-filter="0"]');assert.match(filter.textContent,/Por aceptar/);assert.match(filter.textContent,/Confirmado/);
 h.context.rows=[{...rows[0],assignment_status:'reassignment_required'}];assert.equal(vm.runInContext('operationalDashboardAlerts(rows).some(a=>a.kind==="assignment_review")',h.context),true);
});
test('service update notifications refresh the visible Services view with fresh acceptance',async()=>{
 const row={...base(),assignment_status:'pending_acceptance'},h=setup({rows:[row]});await h.show();
 row.assignment_status='accepted';h.window.dispatchEvent(new h.window.Event('elara:services-updated'));
 for(let i=0;i<30&&!h.panel().textContent.includes('Estado: Confirmado');i++)await settle();
 assert.match(h.panel().textContent,/Estado: Confirmado/);
});
test('late assignment response cannot overwrite a newer presentation or session',async()=>{
 let release,started;const ready=new Promise(r=>started=r);let first=true;
 const row=base(),h=setup({rows:[row],beforeRead:async table=>{if(table==='service_assignments'&&first){first=false;started();await new Promise(r=>release=r);}}});
 const old=h.show();await ready;row.assignment_status='pending_acceptance';h.op.reset();await h.show();release();await old;
 assert.match(h.panel().textContent,/Estado: Por aceptar/);assert.doesNotMatch(h.panel().textContent,/Estado: Confirmado/);
});
