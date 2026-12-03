const {test}=require('node:test'),assert=require('assert/strict'),fs=require('fs'),vm=require('vm');
const {setup,fixture}=require('./vehicles-presentation-harness.cjs'),{uuid}=require('./services-presentation-harness.cjs');
test('authorized drivers and vehicles remain candidates when linked elsewhere; selector removes only the duplicate pair',async()=>{
 const tables=fixture(2);Object.assign(tables.vehicles[1],{ownership_type:'owned',manual_operational_status:'available',elara_approval_status:'not_required'});
 tables.vehicle_documents.push({id:uuid(7002),vehicle_id:uuid(2),document_type_key:'insurance',status:'valid',expires_at:'2099-12-01'});
 tables.persons.push({id:uuid(5011),status:'active',first_name:'Other'});tables.drivers.push({id:uuid(5010),person_id:uuid(5011),administrative_status:'active'});
 const h=setup({tables});Object.defineProperty(h.window.HTMLElement.prototype,'elements',{configurable:true,get(){return Object.fromEntries([...this.querySelectorAll('[name]')].map(e=>[e.name,e]));}});
 await h.window.ElaraCatalogAdmin.open('vehicles','assign',uuid(1));const f=h.document.querySelector('#new-vehicle-modal form');assert.ok(f);
 assert.equal(f.elements.vehicleId.value,uuid(1));
 assert.equal(f.elements.driverId.querySelectorAll('option').length,3);f.elements.driverId.value=uuid(5000);f.elements.driverId.onchange();assert.equal(f.elements.vehicleId.querySelector('option[value="'+uuid(1)+'"]'),null);assert.ok(f.elements.vehicleId.querySelector('option[value="'+uuid(2)+'"]'));
 f.elements.driverId.value=uuid(5010);f.elements.driverId.onchange();assert.ok(f.elements.vehicleId.querySelector('option[value="'+uuid(1)+'"]'));
 assert.match(f.textContent,/no ocupa/);assert.equal(h.document.querySelectorAll('#new-vehicle-modal form').length,1);
});
test('vehicle read displays authorized links separately from current occupation and never infers free from an error',async()=>{
 const h=setup({tables:fixture(1)});h.window.ElaraSupabase.client.rpc=async(name,args)=>({data:args.p_vehicle_ids.map(vehicle_id=>({vehicle_id,occupied:true,service_id:uuid(8000)}))});await h.show();assert.match(h.panel().textContent,/Ocupado actualmente/);
 h.window.ElaraSupabase.client.rpc=async()=>({error:{code:'PGRST202'}});await h.show();assert.match(h.panel().textContent,/Ocupación sin comprobar/);assert.doesNotMatch(h.panel().textContent,/Sin ocupación activa/);
});
test('driver profile reads every authorized vehicle, preserves single-vehicle compatibility and does not choose an arbitrary vehicle',async()=>{
 const h=setup(),source=fs.readFileSync('src/js/driver.js','utf8'),context={window:{},console,Intl,Map,Set};vm.createContext(context);
 for(const [start,end]of [['async function fetchDriverActiveVehicle(','function getDriverProfileErrorDetails(']])vm.runInContext(source.slice(source.indexOf(start),source.indexOf(end)),context);
 for(const fn of ['getDriverIdentityAdministrativeStatusLabel','getDriverIdentityAvailabilityLabel','getDriverIdentityTypeLabel'])context[fn]=v=>v;
 let requested;const vehicles=[{id:uuid(1),plate_normalized:'ONE',human_code:'VEH-1',brand:'Local',model:'A'},{id:uuid(2),plate_normalized:'TWO',human_code:'VEH-2',brand:'Local',model:'B'}];
 context.window.ElaraOperationalData={vehicleOccupancy:async()=>new Map([[uuid(1),true],[uuid(2),false]])};
 context.window.ElaraSupabase={client:{from(table){return {select(){return this;},eq(){return this;},order:async()=>({data:vehicles.map(v=>({vehicle_id:v.id}))}),in:async(key,ids)=>{requested=ids;return {data:vehicles};}};}}};
 const rows=await context.fetchDriverActiveVehicle(uuid(5000));assert.equal(rows.length,2);assert.equal(requested.length,2);
 const p=context.buildDriverProfileFromIdentity({driverId:uuid(5000)},'local@example.invalid',{},rows);assert.equal(p.authorizedVehicles.length,2);assert.equal(p.vehicleId,'');assert.match(p.assignedVehicle,/ONE/);assert.match(p.assignedVehicle,/TWO/);assert.match(p.assignedVehicle,/ocupado/);
 assert.equal(context.buildDriverProfileFromIdentity({},'',{},[rows[0]]).vehicleId,uuid(1));
});
test('occupation read retains only vehicle/boolean, ignores out-of-scope rows and invalidates late session responses',async()=>{
 const h=setup();h.window.ElaraSupabase.client.rpc=async()=>({data:[{vehicle_id:uuid(1),occupied:true,service_id:uuid(9000)},{vehicle_id:uuid(999),occupied:false}]});
 const rows=await h.op.vehicleOccupancy([uuid(1)]);assert.equal(rows.size,1);assert.equal(rows.get(uuid(1)),true);
 let release;h.window.ElaraSupabase.client.rpc=async()=>{await new Promise(r=>release=r);return {data:[{vehicle_id:uuid(1),occupied:false}]};};const pending=h.op.vehicleOccupancy([uuid(1)]);await new Promise(setImmediate);h.window.ElaraAuth.getCurrentUser=()=>({id:uuid(901)});release();await assert.rejects(pending,/sesión|cambi/);
});
