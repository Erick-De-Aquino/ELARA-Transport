// Isolated transport simulator. No credentials, real accounts or production URL.
window.toasts=[];window.ElaraNotifications={showToast:(message,type)=>toasts.push({message,type})};
window.ElaraDriver.routeViewKey=()=>1;
const copy=value=>JSON.parse(JSON.stringify(value));
window.routeDB=JSON.parse(localStorage.getItem('itinerary-0105')||'null')||{version:1,stage:'on_way',destinationArrived:false,history:[],receipts:{},progress:{},writes:0,route:[{id:'11111111-1111-4111-8111-111111111111',location_type:'origin',sort_order:0,label:'Origen fijo',address:'Origen fijo'},{id:'22222222-2222-4222-8222-222222222222',location_type:'destination',sort_order:1,label:'Destino final',address:'Destino final'}]};
const store=()=>localStorage.setItem('itinerary-0105',JSON.stringify(routeDB));
function current(){
 const route=routeDB.route.map(x=>({...x,progress:routeDB.progress[x.id]||'pending'})),stops=route.filter(x=>x.location_type==='stop'),waiting=stops.find(x=>x.progress==='waiting');
 const phase=routeDB.stage==='on_way'?'on_way':routeDB.stage==='waiting_passenger'?'waiting_pickup':waiting?'waiting_stop':routeDB.destinationArrived?'at_destination':'on_board';
 const point=['on_way','waiting_pickup'].includes(phase)?route[0]:waiting||stops.find(x=>x.progress==='pending')||route.at(-1);
 return {contract:'0105',service_id:fixture.centralServiceId,assignment_id:fixture.assignmentId,can_edit:true,status:'in_progress',version:'v'+routeDB.version,phase,current_point:point,next_action:phase==='at_destination'?'finish':phase==='waiting_pickup'?'board':phase==='waiting_stop'?'continue':'arrive',route,agreed_total:'25.00',history:routeDB.history,history_count:routeDB.history.length};
}
function refreshFixture(){fixture.itineraryContext=current();fixture.driverStage=routeDB.stage;fixture.status=({on_way:'en_camino',waiting_passenger:'esperando_pasajero',passenger_on_board:'pasajero_a_bordo',finishing:'en_servicio'})[routeDB.stage];fixture.stops=routeDB.route.filter(x=>x.location_type==='stop').map(x=>x.label);fixture.destination=routeDB.route.at(-1).label;return fixture;}
window.ElaraSupabase.client.rpc=async(name,args)=>{
 calls.push({name,args:copy(args)});
 if(name==='get_driver_itinerary_context')return {data:current()};
 if(!['advance_driver_itinerary','update_driver_itinerary'].includes(name))throw Error('Forbidden fixture RPC '+name);
 if(window.writeError)return {error:{code:writeError}};
 if(routeDB.receipts[args.p_request_key])return {data:copy(routeDB.receipts[args.p_request_key])};
 const c=current();if(args.p_expected_version!==c.version)return {error:{code:'40001'}};
 if(name==='advance_driver_itinerary'){
  if(args.p_location_id!==c.current_point.id||args.p_action!==c.next_action)return {error:{code:'23514'}};
  if(c.phase==='on_way')routeDB.stage='waiting_passenger';else if(c.phase==='waiting_pickup')routeDB.stage='passenger_on_board';
  else if(c.phase==='waiting_stop')routeDB.progress[args.p_location_id]='completed';
  else if(c.current_point.location_type==='stop')routeDB.progress[args.p_location_id]='waiting';else{routeDB.stage='finishing';routeDB.destinationArrived=true;}
 }else{
  const before=copy(routeDB.route),protectedStops=before.filter(x=>['waiting','completed'].includes(routeDB.progress[x.id]));
  if(protectedStops.some((x,i)=>args.p_stops[i]?.id!==x.id||args.p_stops[i].address!==x.address))return {error:{code:'23514'}};
  routeDB.route=[before[0],...args.p_stops.map((x,i)=>({...x,id:x.id||crypto.randomUUID(),location_type:'stop',sort_order:i+1})),{...args.p_destination,id:before.at(-1).id,location_type:'destination',sort_order:args.p_stops.length+1}];routeDB.destinationArrived=false;
  routeDB.history.push({occurred_at:new Date().toISOString(),next_route:copy(routeDB.route)});
 }
 routeDB.version++;routeDB.writes++;const result={...current(),persisted:true,request_key:args.p_request_key,change_id:crypto.randomUUID()};routeDB.receipts[args.p_request_key]=copy(result);store();
 if(window.loseAdvance&&name==='advance_driver_itinerary'){window.loseAdvance=false;throw Error('Simulated lost response');}
 return {data:result};
};
// Rendering/transport boundary is simulated; the editor, slider and advance controller are real.
driverProfile={id:'synthetic-profile',administrativeStatus:'Activo'};getDriverCollaboratorById=()=>null;
loadDriverServices=async()=>[refreshFixture()];renderDriverServices=()=>renderActiveService(fixture);
window.ElaraDriver.routeSaved=result=>{applyPersistedDriverRoute(result);refreshFixture();renderActiveService(fixture);};
document.getElementById('driver-route-change-form').addEventListener('submit',saveRouteChange);
document.getElementById('driver-route-change-form').addEventListener('click',handleRouteChangeClick);
document.addEventListener('click',event=>{if(event.target.closest('[data-driver-action=route-change]'))openRouteChange(fixture.id);if(event.target.closest('[data-modal-close]')){discardRouteChangeDraft();document.getElementById('driver-route-change-modal').hidden=true;}});
refreshFixture();driverServices=[fixture];renderActiveService(fixture);window.ready=true;
