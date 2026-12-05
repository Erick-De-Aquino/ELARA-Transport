const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const {setup:base,uuid,fixtureRows,settle}=require('./services-presentation-harness.cjs');
function setup(handler){
 const h=base({rows:fixtureRows(1)}),{window,document,context,tables}=h,writes=[];
 tables.persons=[{id:uuid(810),first_name:'Conductor',last_name:'Local'}];tables.drivers[0].person_id=uuid(810);
 tables.driver_vehicle_assignments=[{id:uuid(820),driver_id:uuid(600),vehicle_id:uuid(700),status:'active'}];
 tables.vehicles.push({id:uuid(701),plate_normalized:'NOT-LINKED'});
 window.location={hash:'#servicios'};
 const proto=window.HTMLElement.prototype;
 Object.defineProperty(proto,'elements',{configurable:true,get(){return Object.fromEntries([...this.querySelectorAll('[name]')].map(e=>[e.name,e]));}});
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this.querySelector('option[selected]')?.value||'';},set(v){for(const o of this.querySelectorAll('option'))o.toggleAttribute('selected',o.value===v);}});
 proto.checkValidity=function(){return !this.hasAttribute('required')||Boolean(this.value);};
 proto.reportValidity=function(){return [...this.querySelectorAll('[required]')].every(e=>e.checkValidity());};
 proto.focus=function(){Object.defineProperty(this.ownerDocument,'activeElement',{configurable:true,value:this});};
 context.FormData=class{constructor(f){this.rows=[...f.querySelectorAll('[name]')].filter(e=>!e.disabled&&(!['radio','checkbox'].includes(e.type)||e.checked)).map(e=>[e.name,e.value]);}[Symbol.iterator](){return this.rows[Symbol.iterator]();}};
 window.ElaraSupabase.client.rpc=async(name,args)=>{if(name==='get_service_edit_context'){const s=tables.services.find(s=>s.id===args.p_service_id);return {data:{version:'local-version',scheduled_start_at:s.scheduled_start_at,notes:s.notes,internal_notes:s.internal_notes}};}if(name==='get_vehicle_occupancy')return {data:args.p_vehicle_ids.map(vehicle_id=>({vehicle_id,occupied:false,service_id:null}))};writes.push({name,args:JSON.parse(JSON.stringify(args))});return handler?handler(name,args,h):{data:name==='admin_edit_service_versioned'?{service_id:args.p_service_id}:uuid(830)};};
 const source=fs.readFileSync('src/js/services.js','utf8');vm.runInContext(source.slice(source.indexOf('async function serviceAdminOpen('),source.indexOf('async function serviceAdminSubmit(')),context);
 const modal=document.getElementById('service-assignment-modal');
 const open=(id=uuid(1))=>window.ElaraServiceAdmin.open('assign',id);
 const fill=()=>{const f=modal.querySelector('form');f.elements.driverId.value=uuid(600);f.elements.driverId.onchange();f.elements.vehicleId.value=uuid(700);return f;};
 const submit=(id=uuid(1))=>context.serviceAdminSubmit(modal.querySelector('form'),'assign',id,modal);
 const close=()=>h.click(modal.querySelector('[data-service-admin-close]'));
 return {...h,modal,open,fill,submit,close,writes};
}

test('editing pending assignment uses separate Madrid fields, guarded focus and the existing update RPC',async()=>{
 const h=setup();h.tables.services[0].scheduled_start_at='2026-12-05T22:45:12.123Z';
 await h.window.ElaraServiceAdmin.open('update',uuid(1));
 const f=h.modal.querySelector('form');assert.equal(f.elements.serviceDate.value,'05/12/2026');assert.equal(f.elements.serviceTime.value,'23:45');
 assert.equal(f.querySelector('[type=submit]').textContent,'Guardar cambios');assert.ok(h.modal.onkeydown);
 f.elements.notes.value='Nota actualizada';await h.context.serviceAdminSubmit(f,'update',uuid(1),h.modal);
 assert.equal(h.writes.length,1);assert.equal(h.writes[0].name,'admin_edit_service_versioned');assert.equal(h.writes[0].args.p_scheduled_start_at,null);
});

test('accepted assignment permits explicit renewal while internal notes remain editable',async()=>{
 const h=setup();h.tables.services[0].operational_status='confirmed';
 h.tables.service_assignments=[{id:uuid(999),service_id:uuid(1),assignment_status:'accepted',ended_at:null}];
 await h.window.ElaraServiceAdmin.open('update',uuid(1));const f=h.modal.querySelector('form');
 assert.ok(!f.elements.serviceDate.disabled);assert.ok(!f.elements.serviceTime.disabled);assert.ok(!f.elements.internalNotes.disabled);
 f.elements.internalNotes.value='Nota interna';await h.context.serviceAdminSubmit(f,'update',uuid(1),h.modal);
 assert.equal(h.writes[0].args.p_scheduled_start_at,null);assert.equal(h.writes[0].args.p_internal_notes,'Nota interna');
});

test('editing discards a late snapshot after context changes and cannot submit an earlier session form',async()=>{
 const h=setup();const rpc=h.window.ElaraSupabase.client.rpc;let release;
 h.window.ElaraSupabase.client.rpc=async(name,args)=>{if(name==='get_service_edit_context')await new Promise(r=>release=r);return rpc(name,args);};
 const pending=h.window.ElaraServiceAdmin.open('update',uuid(1));await settle();
 h.window.ElaraAuth.getActiveContext=()=> 'conductor';release();await pending;assert.equal(h.modal.hidden,true);assert.equal(h.modal.querySelector('form'),null);assert.equal(h.writes.length,0);
 h.window.ElaraAuth.getActiveContext=()=> 'administrativo';h.window.ElaraSupabase.client.rpc=rpc;await h.window.ElaraServiceAdmin.open('update',uuid(1));
 const form=h.modal.querySelector('form');h.window.ElaraAuth.getCurrentUser=()=>({id:uuid(999)});
 await h.context.serviceAdminSubmit(form,'update',uuid(1),h.modal);assert.equal(h.modal.hidden,true);assert.equal(h.writes.length,0);
});
test('list and detail actions open the same rich form with the selected service UUID; opening never writes',async()=>{
 const h=setup();await h.show();
 h.click(h.panel().querySelector('[data-service-admin-action="assign"]'));await settle();await settle();
 assert.equal(h.modal.hidden,false);assert.equal(h.modal.querySelector('h2').textContent,'Asignar servicio');assert.match(h.modal.textContent,/SRV-000001/);
 assert.ok(h.modal.querySelector('.modal--summary .service-assignment__section'));h.close();
 h.click(h.panel().querySelector('[data-operational-detail]'));await settle();await settle();
 assert.equal(h.document.getElementById('service-summary-modal').hidden,false);
 h.click(h.document.getElementById('service-detail-assign'));await settle();await settle();
 assert.equal(h.modal.hidden,false);assert.equal(h.document.getElementById('service-summary-modal').hidden,true);
 const f=h.fill();await h.submit();assert.equal(h.writes.length,1);assert.equal(h.writes[0].args.p_service_id,uuid(1));
 assert.equal(h.modal.hidden,true);assert.equal(f.hasAttribute('aria-busy'),false);
});
test('driver/vehicle options keep active-link eligibility and priority exception validation',async()=>{
 const h=setup();h.tables.drivers.push({id:uuid(601),administrative_status:'active'});await h.open();
 let f=h.modal.querySelector('form');assert.equal(f.elements.driverId.querySelectorAll('option').length,2);
 await h.submit();assert.equal(h.writes.length,0);f=h.fill();assert.equal(f.elements.vehicleId.querySelectorAll('option').length,2);
 assert.equal(f.elements.vehicleId.querySelector('option[value="'+uuid(701)+'"]'),null);
 f.elements.priorityException.checked=true;await h.submit();assert.equal(h.writes.length,0);assert.match(h.modal.querySelector('[role=status]').textContent,/motivo/i);
 f.elements.reason.value='Excepción administrativa justificada';await h.submit();assert.equal(h.writes.length,1);
 assert.deepEqual(h.writes[0],{name:'assign_service',args:{p_service_id:uuid(1),p_driver_id:uuid(600),p_vehicle_id:uuid(700),p_internal_priority_exception:true,p_priority_exception_reason:'Excepción administrativa justificada'}});
});
test('cancel, Escape and repeated openings release background, restore focus and do not duplicate IDs or writes',async()=>{
 const h=setup();await h.show();const trigger=h.panel().querySelector('[data-service-admin-action="assign"]');trigger.focus();
 for(let i=0;i<5;i++){await h.open();assert.equal(h.document.body.style.overflow,'hidden');assert.equal(h.document.querySelector('.app-shell').hasAttribute('inert'),true);
  const ids=[...h.document.querySelectorAll('[id]')].map(e=>e.id);assert.equal(new Set(ids).size,ids.length);
  if(i%2)h.modal.onkeydown({key:'Escape',preventDefault(){},stopPropagation(){}});else h.close();
  await settle();assert.equal(h.modal.hidden,true);assert.notEqual(h.document.body.style.overflow,'hidden');assert.equal(h.document.querySelector('.app-shell').hasAttribute('inert'),false);assert.equal(h.document.activeElement,trigger);
 }
 assert.equal(h.writes.length,0);
});
test('keyboard focus wraps within assignment; no duplicate submits, busy close is blocked, success refreshes from reads',async()=>{
 let release;const h=setup(async()=>{await new Promise(r=>release=r);return {data:uuid(830)};});await h.open();h.fill();
 const controls=[...h.modal.querySelectorAll('button,input,select,textarea')],first=controls[0],last=controls.at(-1);
 last.focus();h.modal.onkeydown({key:'Tab',preventDefault(){}});assert.equal(h.document.activeElement,first);
 first.focus();h.modal.onkeydown({key:'Tab',shiftKey:true,preventDefault(){}});assert.equal(h.document.activeElement,last);
 const pending=h.submit();await settle();await h.submit();h.close();h.modal.onkeydown({key:'Escape',preventDefault(){},stopPropagation(){}});
 assert.equal(h.modal.hidden,false);assert.equal(h.writes.length,1);assert.equal(h.modal.querySelector('[type=submit]').disabled,true);
 const before=h.calls.length;release();await pending;await settle();assert.equal(h.modal.hidden,true);assert.ok(h.calls.slice(before).some(c=>c.table==='v_admin_service_overview'));
 assert.equal(h.document.querySelector('.app-shell').hasAttribute('inert'),false);
});
test('server error remains visible without claiming success; unknown outcome retains existing retry lock',async()=>{
 for(const unknown of [false,true]){const h=setup(async()=>{if(unknown)throw Error('Network failed');return {error:{code:'P0001',message:'Not available'}};});await h.open();h.fill();await h.submit();
  assert.equal(h.modal.hidden,false);assert.doesNotMatch(h.modal.querySelector('[data-service-admin-result]').textContent,/Operación confirmada/);
  assert.equal(h.modal.querySelector('[type=submit]').disabled,unknown);h.close();assert.equal(h.writes.length,1);
 }
});
test('closed loading request cannot replace a subsequently opened service; authorization and QA filtering remain active',async()=>{
 const h=setup();let release;const op=h.window.ElaraOperationalData;let first=true;
 h.window.ElaraOperationalData={...op,loadIdentity:async()=>{if(first){first=false;await new Promise(r=>release=r);}return op.loadIdentity();}};
 const pending=h.open();h.close();h.tables.services.push({...h.tables.services[0],id:uuid(2),human_code:'SRV-LOCAL-SECOND'});
 await h.window.ElaraServiceAdmin.open('assign',uuid(2));release();await pending;assert.match(h.modal.textContent,/SRV-LOCAL-SECOND/);assert.doesNotMatch(h.modal.textContent,/SRV-000001/);h.close();
 h.window.ElaraAuth.getActiveContext=()=> 'conductor';await h.open();assert.equal(h.modal.querySelector('form'),null);assert.match(h.modal.textContent,/administrativo/);h.close();
 h.window.ElaraAuth.getActiveContext=()=> 'administrativo';h.tables.services[0].notes='qa_run=isolated';await h.open();assert.equal(h.modal.querySelector('form'),null);h.close();assert.equal(h.writes.length,0);
});
test('isolated REAL assignment commits through the unchanged authenticated RPC and refreshes the form without financial changes',async()=>{
 const path=require('path'),root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
 const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{
  const backend=require('./driver-cash-auto-0061-harness.cjs'),r=await backend.setup(db),a=backend.api(db,r);await backend.install(db,a);await db.exec('begin');await a.claims(r.erick);
  const customer=await a.scalar('select customer_id from services where id=$1',[r.service]);
  const created=await a.rpc('create_service',[customer,'transfer','2099-01-01T10:00:00Z','Isolated assignment origin',null,'Isolated destination',null]);
  const link=(await a.rows('select driver_id,vehicle_id from service_assignments where service_id=$1 limit 1',[r.service]))[0];
  const protectedTables=['cash_accounts','cash_movements','service_payments','service_financials','receivables','settlements','auth.users','user_roles','user_driver_links'];
  const snapshot=async()=>Object.fromEntries(await Promise.all(protectedTables.map(async t=>[t,await a.rows(`select to_jsonb(t) row from ${t} t order by to_jsonb(t)::text`)])));const before=await snapshot();let assignment;
  const h=setup(async(name,v)=>{assert.equal(name,'assign_service');await db.exec('set local role authenticated');try{assignment=await a.call(name,[v.p_service_id,v.p_driver_id,v.p_vehicle_id,v.p_internal_priority_exception,v.p_priority_exception_reason]);return {data:assignment};}finally{await db.exec('reset role');}});
  const op=h.window.ElaraOperationalData;h.window.ElaraOperationalData={...op,loadIdentity:async()=>{
   for(const t of ['persons','companies','customers','drivers','vehicles','services','driver_vehicle_assignments','service_assignments','service_status_history'])h.tables[t]=await a.rows(`select * from elara_scoped.${t}`);
   h.tables.v_admin_service_overview=await a.rows('select * from public.v_admin_service_overview');return op.loadIdentity();
  }};
  await h.open(created.service_id);const f=h.modal.querySelector('form');assert.ok(f,h.modal.textContent);
  f.elements.driverId.value=link.driver_id;f.elements.driverId.onchange();f.elements.vehicleId.value=link.vehicle_id;
  await h.submit(created.service_id);await settle();assert.equal(h.modal.hidden,true,h.modal.textContent);assert.equal(h.writes.length,1);
  const saved=await a.rows('select id,service_id,driver_id,vehicle_id,assignment_status from service_assignments where service_id=$1',[created.service_id]);assert.equal(saved.length,1);assert.deepEqual(saved[0],{id:assignment,service_id:created.service_id,...link,assignment_status:'pending_acceptance'});
  assert.equal(await a.scalar("select origin from elara_private.operation_origin where table_name='service_assignments' and row_id=$1",[assignment]),'real');
  assert.ok(h.calls.some(c=>c.table==='v_admin_service_overview'));assert.deepEqual(await snapshot(),before);await db.exec('rollback');
 }finally{await db.close();}
});
