const test=require('node:test'),assert=require('node:assert/strict');
const {setup,fixtureRows,uuid,settle}=require('./services-presentation-harness.cjs');
const search=(h,value)=>h.panel().querySelector('[data-operational-search]').oninput({target:{value}});
const group=(h,key)=>h.panel().querySelector(`[data-service-group="${key}"]`).onclick();
const cards=h=>Array.from(h.panel().querySelectorAll('[data-operational-service-id]'));
function completed(options={}){
 const row={...fixtureRows(1)[0],operational_status:'completed',driver_id:null,current_assignment_id:null,driver_display_name:'Unproven current name'};
 const h=setup({rows:[row],...options}),a={id:uuid(8001),service_id:row.service_id,driver_id:uuid(600),vehicle_id:uuid(700),assignment_status:'ended',accepted_at:'2026-11-10T09:00:00Z',ended_at:'2026-11-10T11:00:00Z'},c={id:uuid(8002),service_id:row.service_id,assignment_id:a.id,closure_type:'completed',closed_at:'2026-11-10T11:00:00Z',closed_by_driver_id:a.driver_id};
 h.tables.persons=[{id:uuid(8003),first_name:'Roner',last_name:'Histórico'},{id:uuid(8004),first_name:'Otro',last_name:'Conductor'}];h.tables.drivers[0].person_id=uuid(8003);h.tables.drivers.push({id:uuid(601),person_id:uuid(8004)});
 h.tables.service_assignments=[a,{...a,id:uuid(8005),driver_id:uuid(601),assignment_status:'rejected',assigned_at:'2026-11-11T12:00:00Z'}];h.tables.service_closures=[c];return {...h,a,c};
}
test('Services exposes only four chips and one search, no selects or technical notice',async()=>{
 const h=setup();await h.show();assert.equal(h.panel().querySelectorAll('select').length,0);assert.equal(h.panel().querySelectorAll('[data-operational-search]').length,1);assert.equal(h.panel().querySelectorAll('[data-service-group]').length,4);assert.ok(h.panel().querySelector('.services-search-toolbar [data-operational-search]'));assert.ok(h.panel().querySelector('.services-search-toolbar [role=group]'));const toolbar=h.panel().querySelector('.services-search-toolbar');assert.ok(toolbar.firstElementChild.matches('.services-general-search'));assert.deepEqual(Array.from(toolbar.querySelectorAll('[data-service-group]'),b=>b.textContent),['Pendientes','Finalizados','Cancelados','Todos']);assert.doesNotMatch(h.panel().textContent,/Contratos remotos|finalización operativa a cargo/);
});
for(const query of ['SRV-000002','Cliente 1','Conductor de prueba','Origen 1','Destino 1'])test('general search in selected chip supports '+query,async()=>{
 const h=setup();await h.show();search(h,query);assert.ok(cards(h).some(c=>c.dataset.operationalServiceId===uuid(2)));assert.match(h.panel().querySelector('[data-operational-page]').textContent,/1 de/);
});
test('completed conductor derives from unique closure, not most recent reassignment or current overview',async()=>{
 const h=completed();await h.show();group(h,'completed');search(h,'Roner Histórico');assert.equal(cards(h).length,1);assert.match(cards(h)[0].textContent,/Roner Histórico/);search(h,'Otro Conductor');assert.equal(cards(h).length,0);search(h,'Unproven current name');assert.equal(cards(h).length,0);
});
for(const defect of ['missing','ambiguous','wrong_receiver','unaccepted','foreign_assignment','qa_closure','qa_assignment','qa_person'])test('unreliable historical identity fails closed: '+defect,async()=>{
 const h=completed();if(defect==='missing')h.tables.service_closures=[];if(defect==='ambiguous')h.tables.service_closures.push({...h.c,id:uuid(8999)});if(defect==='wrong_receiver')h.c.closed_by_driver_id=uuid(601);if(defect==='unaccepted')h.a.accepted_at=null;if(defect==='foreign_assignment')h.a.service_id=uuid(999);if(defect==='qa_closure')h.c.metadata={qa_fixture:true};if(defect==='qa_assignment')h.a.metadata={qa_fixture:true};if(defect==='qa_person')h.tables.persons[0].metadata={qa_fixture:true};
 await h.show();group(h,'completed');search(h,'Roner Histórico');assert.equal(cards(h).length,0);search(h,'');assert.equal(cards(h).length,1);assert.match(cards(h)[0].textContent,/No determinado/);
});
test('failed historical read does not retain previous searchable name',async()=>{
 let fail=false;const h=completed({beforeRead:table=>{if(fail&&table==='service_closures')throw Error('Unavailable');}});await h.show();group(h,'completed');search(h,'Roner');assert.equal(cards(h).length,1);fail=true;await h.show();search(h,'Roner');assert.equal(cards(h).length,0);search(h,'');assert.match(cards(h)[0].textContent,/No determinado/);
});
test('historical queries are batched only for completed authorized services',async()=>{
 const rows=fixtureRows(205).map(r=>({...r,operational_status:'completed'})),h=setup({rows});rows[0].metadata={qa_fixture:true};await h.show();const reads=h.calls.filter(c=>c.table==='service_closures');assert.deepEqual(reads.map(c=>c.ids.length),[100,100,4]);assert.ok(reads.every(c=>c.column==='service_id'&&!c.ids.includes(uuid(1))));
});
test('late historical read cannot overwrite newer navigation data',async()=>{
 let release,started;const ready=new Promise(r=>started=r);let first=true;const h=completed({beforeRead:async table=>{if(table==='service_closures'&&first){first=false;started();await new Promise(r=>release=r);}}});const old=h.show();await ready;h.tables.v_admin_service_overview=[{...fixtureRows(1)[0],human_code:'SRV-NEW'}];await h.show();release();await old;await settle();assert.equal(cards(h).length,1);assert.match(cards(h)[0].textContent,/SRV-NEW/);assert.doesNotMatch(h.panel().textContent,/Roner Histórico/);
});
