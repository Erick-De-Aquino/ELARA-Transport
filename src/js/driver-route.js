/* Persistent active route editor. All authorization and writes belong to 0102. */
(() => {
  'use strict';
  let state=null,sequence=0;
  const element=id=>document.getElementById(id);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const owner=()=>JSON.stringify([window.ElaraAuth?.getCurrentUser?.()?.id,window.ElaraAuth?.getCurrentUser?.()?.driverId,window.ElaraAuth?.getActiveContext?.()]);
  const key=s=>'elara.route.0102/'+s.owner+'/'+s.service;
  const valid=s=>state===s&&s.sequence===sequence&&s.owner===owner()&&s.client===window.ElaraSupabase?.client&&s.view===window.ElaraDriver?.routeViewKey?.()&&!element('driver-route-change-modal')?.hidden;
  const location=row=>({id:row.id,label:row.label,address:row.address||row.label});
  const text=row=>row.address||row.label;
  function message(error){
    if(['28000','42501'].includes(error?.code))return 'Tu sesión no permite modificar este trayecto. Vuelve a iniciar sesión.';
    if(error?.code==='40001')return 'El servicio cambió. Cierra y vuelve a abrir el trayecto antes de guardar.';
    if(error?.code==='23514')return 'El servicio ya no admite este cambio. Revisa su estado y actualiza el trayecto.';
    if(['22023','22P02'].includes(error?.code))return 'Revisa el destino y las paradas. No se ha guardado el cambio.';
    if(error?.code==='23505')return 'La confirmación no coincide con la solicitud anterior. Consulta el servicio antes de repetirla.';
    return 'No se conoce el resultado. Reintenta la misma confirmación para consultar el guardado; no se modificará el precio.';
  }
  async function rpc(s,name,args){const r=await s.client.rpc(name,args);if(r?.error)throw r.error;if(!r?.data)throw Error('Missing backend result');return r.data;}
  function status(s,text){if(valid(s))element('driver-route-change-error').textContent=text,element('driver-route-change-error').hidden=false;}
  function busy(s,value){
    if(!valid(s))return;
    s.busy=value;
    for(const input of element('driver-real-route-editor').querySelectorAll('input,button'))input.disabled=value||!!s.pending;
    const submit=element('driver-route-change-form').querySelector('[type=submit]');
    submit.disabled=value||(!s.context?.can_edit&&!s.pending);submit.textContent=value?'Guardando…':s.pending?'Consultar / reintentar guardado':'Guardar cambio';
  }
  function render(s){
    if(!valid(s))return;
    const route=s.context.route,origin=route.find(x=>x.location_type==='origin');
    const history=s.context.history||[];
    element('driver-real-route-editor').innerHTML=`
      <label class="field"><span>Origen · no editable</span><input value="${escape(text(origin))}" readonly aria-readonly="true"></label>
      <label class="field"><span>Destino final</span><input data-real-route-destination value="${escape(text(s.destination))}" maxlength="2000" required></label>
      <div class="driver-route-change-itinerary"><ol>${s.stops.map((stop,index)=>`
        <li class="driver-route-change-step"><span>${index+1}</span><label class="field"><span>Parada ${index+1}</span><input data-real-route-stop="${index}" value="${escape(text(stop))}" maxlength="2000" required></label><button type="button" class="driver-route-change-remove" data-real-route-remove="${index}" aria-label="Eliminar parada ${index+1}">×</button></li>`).join('')}</ol></div>
      <button type="button" class="button button--secondary" data-real-route-add ${s.stops.length>=20?'disabled':''}>Añadir parada</button>
      ${history.length?`<details><summary>Historial de trayecto (${s.context.history_count})</summary><ol>${history.map(h=>`<li>${escape(new Date(h.occurred_at).toLocaleString('es-ES'))} · ${escape(h.next_route.find(x=>x.location_type==='destination')?.label)} · ${h.next_route.filter(x=>x.location_type==='stop').length} paradas</li>`).join('')}</ol>${s.context.history_count>20?'<p>Se muestran los últimos 20 cambios. La auditoría conserva el historial completo.</p>':''}</details>`:''}`;
    element('driver-real-route-editor').oninput=event=>{
      if(s.busy||s.pending||!valid(s))return;
      const input=event.target;
      if(input.hasAttribute('data-real-route-destination'))s.destination={...s.destination,address:input.value,label:input.value};
      if(input.hasAttribute('data-real-route-stop')){const i=Number(input.dataset.realRouteStop);s.stops[i]={...s.stops[i],address:input.value,label:input.value};}
    };
    busy(s,false);
  }
  async function open(service,assignment){
    const modal=element('driver-route-change-modal'),form=element('driver-route-change-form');
    if(!modal||!form||!service)return;
    const returnFocus=document.activeElement;
    close();modal.hidden=false;form.reset();
    for(const node of [element('driver-route-change-itinerary'),form.querySelector('fieldset'),element('driver-new-destination')?.closest('label')])if(node)node.hidden=true;
    // Error/status remains visible outside the hidden legacy label.
    form.append(element('driver-route-change-error'));
    element('driver-route-change-error').hidden=true;
    const editor=element('driver-real-route-editor');editor.hidden=false;editor.innerHTML='<p role="status">Cargando trayecto…</p>';
    const s=state={sequence:++sequence,owner:owner(),view:window.ElaraDriver?.routeViewKey?.(),client:window.ElaraSupabase?.client,service,assignment,returnFocus,context:null,pending:null,busy:true};
    form.querySelector('[type=submit]').disabled=true;
    try{
      if(window.ElaraAuth?.getActiveContext?.()!=='conductor'||!s.client)throw {code:'42501'};
      const context=await rpc(s,'get_service_route_context',{p_service_id:service});if(!valid(s))return;
      if(context.contract!=='0102'||context.service_id!==service||!Array.isArray(context.route)||!context.route.some(x=>x.location_type==='origin')||!context.route.some(x=>x.location_type==='destination'))throw Error('Invalid route context');
      s.context=context;s.pending=JSON.parse(window.sessionStorage.getItem(key(s))||'null');
      if(!context.can_edit&&!s.pending)throw {code:'23514'};
      if(context.can_edit&&context.assignment_id!==assignment)throw {code:'40001'};
      s.destination=s.pending?.p_destination||location(context.route.find(x=>x.location_type==='destination'));
      s.stops=s.pending?.p_stops||context.route.filter(x=>x.location_type==='stop').map(location);
      render(s);if(s.pending)status(s,'Hay un guardado sin confirmar. Consulta la misma solicitud antes de editar.');
      editor.querySelector('[data-real-route-destination]')?.focus();
    }catch(error){if(valid(s)){editor.innerHTML='';status(s,error?.code?message(error):'No se pudo cargar un trayecto autorizado. Cierra y vuelve a intentarlo.');form.querySelector('[type=submit]').disabled=true;}}
  }
  function handleClick(event){
    const s=state;if(!s||!valid(s)||s.busy||s.pending||!s.context)return;
    const add=event.target.closest('[data-real-route-add]'),remove=event.target.closest('[data-real-route-remove]');
    if(add&&s.stops.length<20){s.stops.push({address:'',label:''});render(s);element('driver-real-route-editor').querySelector(`[data-real-route-stop="${s.stops.length-1}"]`)?.focus();}
    if(remove){s.stops.splice(Number(remove.dataset.realRouteRemove),1);render(s);element('driver-real-route-editor').querySelector('[data-real-route-add]')?.focus();}
  }
  async function save(event){
    event?.preventDefault();const s=state;if(!s||!valid(s)||s.busy||!s.context)return;
    try{
      if(!s.pending){
        if(!s.context.can_edit)throw {code:'23514'};
        if(![s.destination,...s.stops].every(x=>typeof x.address==='string'&&x.address.trim()&&x.address.length<=2000)||s.stops.length>20)throw {code:'22023'};
        s.pending={p_request_key:window.crypto.randomUUID(),p_service_id:s.service,p_assignment_id:s.assignment,p_expected_version:s.context.version,p_destination:s.destination,p_stops:s.stops};
        window.sessionStorage.setItem(key(s),JSON.stringify(s.pending));
      }
      busy(s,true);const result=await rpc(s,'update_driver_service_route',s.pending);if(!valid(s))return;
      if(result.contract!=='0102'||result.persisted!==true||result.service_id!==s.service||result.assignment_id!==s.pending.p_assignment_id||result.request_key!==s.pending.p_request_key||!result.change_id||!result.version||!Array.isArray(result.route))throw Error('Unconfirmed persistence');
      // The confirmed projection must match the requested destination/stops.
      const stops=result.route.filter(x=>x.location_type==='stop'),destination=result.route.find(x=>x.location_type==='destination');
      if(destination?.address!==s.pending.p_destination.address.trim()||stops.length!==s.pending.p_stops.length||stops.some((x,i)=>x.address!==s.pending.p_stops[i].address.trim()))throw Error('Unexpected persisted route');
      window.sessionStorage.removeItem(key(s));
      close();modalHide();window.ElaraDriver?.routeSaved?.(result);
      window.ElaraNotifications?.showToast('Trayecto guardado. El precio no se ha modificado.','success');
    }catch(error){
      if(!valid(s))return;
      if(['28000','42501','40001','23514','22023','22P02','23505'].includes(error?.code)){window.sessionStorage.removeItem(key(s));s.pending=null;s.context.can_edit=false;}
      status(s,message(error));busy(s,false);
    }
  }
  function modalHide(){const m=element('driver-route-change-modal');if(m)m.hidden=true;}
  function close(){const focus=state?.returnFocus;sequence++;state=null;const editor=element('driver-real-route-editor');if(editor){editor.hidden=true;editor.oninput=null;}
    const form=element('driver-route-change-form');if(form){for(const node of [element('driver-route-change-itinerary'),form.querySelector('fieldset'),element('driver-new-destination')?.closest('label')])if(node)node.hidden=false;form.querySelector('[type=submit]').disabled=false;form.querySelector('[type=submit]').textContent='Guardar cambio';}if(focus?.isConnected)focus.focus();}
  window.ElaraDriverRoute={open,save,handleClick,close,active:()=>!!state};
})();
