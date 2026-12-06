const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('vm');
const {setup}=require('./driver-history-presentation-harness.cjs');
const service='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const row=(extra={})=>({service_id:service,human_code:'LOCAL',assignment_id:'current',assignment_status:'pending_acceptance',operational_status:'pending',scheduled_start_at:'2099-01-03T22:00:00Z',...extra});
function fixture(){const h=setup(),c=h.context,calls=[],toasts=[];c.ensureDriverCanOperate=()=>true;c.renderDriverServices=()=>{};c.isDriverProfileAdministrativelyActive=()=>true;c.window.ElaraNotifications={showToast:(...v)=>toasts.push(v)};c.loadDriverServices=async()=>[];c.window.ElaraSupabase={client:{rpc:async(name,args)=>{calls.push({name,args});return {data:'current'};}}};const s=c.adaptDriverServiceOverviewRow({...row(),acceptanceVersion:'displayed'});vm.runInContext('driverServices='+JSON.stringify([s]),c);return {...h,c,calls,toasts,s};}
test('historical accepted and current pending rows collapse to the current assignment in either order',()=>{
 const h=fixture(),old=row({assignment_id:'old',assignment_status:'ended',accepted_at:'2099-01-01',ended_at:'2099-01-02'}),current=row();
 for(const rows of [[old,current],[current,old]]){const selected=h.c.selectDriverServiceOverviewRows(rows);assert.equal(selected.length,1);assert.equal(selected[0],current);}
 assert.equal(h.c.selectDriverServiceOverviewRows([old]).length,0);
});
test('terminal history stays terminal, deduplicated and deterministic without an active assignment',()=>{
 const h=fixture(),a=row({assignment_id:'a',assignment_status:'ended',operational_status:'completed',ended_at:'2099-01-02'}),b={...a,assignment_id:'b',ended_at:'2099-01-03'};
 for(const rows of [[a,b],[b,a]]){const selected=h.c.selectDriverServiceOverviewRows(rows);assert.equal(selected.length,1);assert.equal(selected[0],b);assert.equal(h.c.adaptDriverServiceOverviewRow(selected[0]).status,'finalizado');}
});
test('multiple current assignments block loading instead of selecting an arbitrary one',()=>{const h=fixture();assert.throws(()=>h.c.selectDriverServiceOverviewRows([row(),row({assignment_id:'other'})]),/asignación vigente única/);});
test('actual delegated accept button sends its displayed assignment/version, never a legacy RPC',async()=>{
 const h=fixture();h.c.bindDriverEvents();const div=h.document.createElement('div');div.innerHTML=h.c.getRealDriverServicePrimaryAction(h.s);h.document.body.append(div);div.querySelector('button').click();await new Promise(r=>setImmediate(r));assert.equal(h.calls.length,1);assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0])),{name:'accept_driver_service_versioned',args:{p_service_id:service,p_assignment_id:'current',p_expected_version:'displayed'}});
});
test('old button after same-driver reassignment or version refresh cannot accept unseen conditions',async()=>{
 for(const [id,version]of [['old','displayed'],['current','obsolete'],[undefined,undefined]]){const h=fixture();await h.c.acceptDriverAssignment(h.s.id,id,version);assert.equal(h.calls.length,0);assert.match(h.toasts[0][0],/Actualiza y revisa/);}
});
test('double click shares the in-flight acceptance and cannot duplicate the RPC',async()=>{
 const h=fixture();let done;h.c.window.ElaraSupabase.client.rpc=async(name,args)=>{h.calls.push({name,args});await new Promise(r=>done=r);return {data:'current'};};const first=h.c.acceptDriverAssignment(h.s.id,'current','displayed');await h.c.acceptDriverAssignment(h.s.id,'current','displayed');assert.equal(h.calls.length,1);done();await first;
});
test('a removed service after reassignment to another driver cannot fall through to mock acceptance',async()=>{const h=fixture();vm.runInContext('driverServices=[]',h.c);await h.c.acceptDriverAssignment(h.s.id,'current','displayed');assert.equal(h.calls.length,0);assert.match(h.toasts[0][0],/Actualiza y revisa/);assert.doesNotMatch(h.toasts[0][0],/mock|correctamente/);});
test('ended pending assignment cannot call acceptance even when its local status says assigned',async()=>{const h=fixture();h.s.endedAt='2099-01-02';await h.c.acceptRealDriverService(h.s);assert.equal(h.calls.length,0);assert.match(h.toasts[0][0],/no está vigente/);});
test('stale version and replaced assignment refresh for review; genuine permission error is distinct',async()=>{
 for(const error of [{code:'40001',message:'Conditions changed; refresh and review.'},{code:'42501',message:'Own current assignment required.'},{code:'42501',message:'Conductor context required.'}]){const h=fixture();let reads=0;h.c.loadDriverServices=async()=>{reads++;return [];};h.c.window.ElaraSupabase.client.rpc=async()=>({error});await h.c.acceptRealDriverService(h.s);assert.equal(reads,error.message.includes('Conductor context')?0:1);assert.match(h.toasts[0][0],error.message.includes('Conductor context')?/permiso/:/Revisa los datos actualizados/);assert.doesNotMatch(h.toasts[0][0],/42501|40001|ya no esta pendiente/);}
});
test('version lookup rejects ended, mismatched and changed assignments rather than inventing a version',async()=>{
 const h=fixture();let calls=0;h.c.window.ElaraSupabase.client.rpc=async()=>{calls++;return {data:{version:'v',assignment_id:'different',assignment_status:'pending_acceptance',scheduled_start_at:row().scheduled_start_at}};};assert.equal(await h.c.fetchDriverAcceptanceVersion(row({ended_at:'2099-01-02'})),null);assert.equal(calls,0);assert.equal(await h.c.fetchDriverAcceptanceVersion(row()),null);assert.equal(calls,1);
});
test('overview enriches only current rows and rejects a revision changed during its reads',async()=>{
 const h=fixture();let contexts=0;h.c.window.ElaraOperationalData={isOperationalRecord:r=>!r.excluded,readServiceItineraries:async()=>new Map(),serviceLocationText:()=>''};h.c.window.ElaraSupabase.client.rpc=async name=>name==='get_driver_service_overview'?{data:[row({assignment_id:'old',assignment_status:'ended',ended_at:'2099-01-02',accepted_at:'2099-01-01'}),row(),row({service_id:'qa',excluded:true})]}:{data:{version:'v'+(++contexts),assignment_id:'current',assignment_status:'pending_acceptance',scheduled_start_at:row().scheduled_start_at}};
 const selected=await h.c.fetchDriverServiceOverview();assert.equal(selected.length,1);assert.equal(selected[0].assignment_id,'current');assert.equal(selected[0].acceptanceVersion,null);assert.equal(contexts,2);
});
