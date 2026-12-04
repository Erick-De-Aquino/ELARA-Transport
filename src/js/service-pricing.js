/* Monetary values cross RPC boundaries as decimal strings; no binary money arithmetic. */
'use strict';
window.ElaraServicePricing=(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function decimal(value,scale=2){
  const s=String(value??'').trim().replace(',','.');
  if(!new RegExp('^\\d{1,12}(?:\\.\\d{1,'+scale+'})?$').test(s))throw Error('Introduce un importe válido, sin separadores de miles.');
  const [whole,fraction='']=s.split('.');return BigInt(whole)*10n**BigInt(scale)+BigInt(fraction.padEnd(scale,'0'));
 }
 const fixed=(n,scale=2)=>{const unit=10n**BigInt(scale);return n/unit+'.'+String(n%unit).padStart(scale,'0');};
 function total(value){const n=decimal(value);if(n>99999999999999n)throw Error('El importe supera el máximo permitido.');return fixed(n);}
 function quote(value,rate){const cents=decimal(total(value)),r=decimal(rate,4);if(r>1000000n)throw Error('IVA no válido.');const divisor=1000000n+r,base=(cents*1000000n+divisor/2n)/divisor;return {total:fixed(cents),base:fixed(base),tax:fixed(cents-base),rate:fixed(r,4)};}
 const money=value=>{const [w,f]=total(value).split('.');return new Intl.NumberFormat('es-ES').format(BigInt(w))+','+f+' €';};
 const owner=()=>{const a=window.ElaraAuth,u=a?.getCurrentUser?.();return JSON.stringify([u?.id,u?.supabaseUserId,u?.appSessionId,a?.getActiveContext?.()]);};
 const admin=()=>Boolean(window.ElaraAuth?.getCurrentUser?.()&&['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.()));
 async function rpc(name,args){const response=await window.ElaraSupabase.client.rpc(name,args);if(response?.error)throw Object.assign(Error(response.error.message||'Operación rechazada.'),{code:response.error.code});if(response?.data==null)throw Error('Respuesta no confirmada.');return response.data;}
 const request=()=>window.crypto.randomUUID();
 let active=null;
 function breakdown(q){return `<dl class="modal__grid"><div class="modal__field"><dt>Base imponible</dt><dd>${money(q.base)}</dd></div><div class="modal__field"><dt>IVA (${esc(q.rate.replace(/0+$/,'').replace(/\.$/,''))} %)</dt><dd>${money(q.tax)}</dd></div><div class="modal__field"><dt>Total definitivo</dt><dd><strong>${money(q.total)}</strong></dd></div></dl>`;}
 async function open(id,previous,returnTo){
  if(active||!admin())return;
  const scope=owner(),route=window.location?.hash,client=window.ElaraSupabase.client;
  const view=document.querySelector('.view:not([hidden])'),current=()=>!view?.hidden&&(returnTo?.isCurrent?.()??true);
  let context=await rpc('get_service_pricing_context',{p_service_id:id});
  if(scope!==owner()||route!==window.location?.hash||client!==window.ElaraSupabase.client||!current())return;
  if(context.service_id!==id||context.currency!=='EUR'||context.pricing_status!=='draft'||['cancelled','no_show','not_performed'].includes(context.operational_status))throw Error('El servicio no admite finalización de precio.');
  if(active)return;
  const element=document.createElement('div');element.className='modal-backdrop service-pricing-modal';
  element.innerHTML=`<section class="modal modal--summary" role="dialog" aria-modal="true" aria-labelledby="service-pricing-title"><header class="modal__header"><div><h2 id="service-pricing-title">Finalizar precio</h2><p>Precio total acordado, IVA incluido. No registra ningún cobro.</p></div><button type="button" class="button button--muted" data-price-close>Cerrar</button></header><form class="modal__body modal__body--summary"><label class="field"><span>Precio total acordado (€)</span><input name="total" type="text" inputmode="decimal" required autocomplete="off" value="${esc(context.agreed_total??'')}"></label><div data-tax-review></div><div data-price-breakdown aria-live="polite"></div><p role="status" aria-live="polite"></p><footer class="modal__actions"><button class="button button--secondary" type="button" data-price-close>Cancelar</button><button class="button button--secondary" type="button" data-price-draft>Guardar precio acordado</button><button class="button button--primary" type="submit">Confirmar precio definitivo</button></footer></form></section>`;
  const bodyOverflow=document.body.style.overflow,shell=document.querySelector('.app-shell'),wasInert=shell?.hasAttribute('inert');
  document.body.append(element);document.body.style.overflow='hidden';shell?.setAttribute('inert','');
  const form=element.querySelector('form'),input=form.querySelector('input'),status=form.querySelector('[role=status]');let busy=false,sent=false,confirmed=false;
  const valid=()=>active?.element===element&&scope===owner()&&route===window.location?.hash&&client===window.ElaraSupabase.client&&admin()&&current();
  let observer;
  const close=()=>{if(busy)return;active=null;element.remove();document.body.style.overflow=bodyOverflow;if(!wasInert)shell?.removeAttribute('inert');observer?.disconnect();window.removeEventListener('hashchange',invalidate);window.removeEventListener('elara:auth-session-updated',invalidate);if(scope===owner()&&route===window.location?.hash&&current()){returnTo?.onClose?.(confirmed);if(!previous?.disabled)previous?.focus?.();}};
  const invalidate=()=>{if(scope!==owner()||route!==window.location?.hash||client!==window.ElaraSupabase.client||!admin()||!current()){busy=false;close();}};
  active={element,close};window.addEventListener('hashchange',invalidate);window.addEventListener('elara:auth-session-updated',invalidate);
  if(view&&window.MutationObserver){observer=new window.MutationObserver(invalidate);observer.observe(view,{attributes:true,attributeFilter:['hidden']});}
  const ready=()=>Boolean(context.tax_review?.id&&context.policy?.id&&context.operational_status==='completed');
  const preview=()=>{form.querySelector('[type=submit]').disabled=!ready()||busy||sent||confirmed;try{const amount=total(input.value);form.querySelector('[data-price-breakdown]').innerHTML=ready()?breakdown(quote(amount,context.policy.rate)):'<p>Desglose pendiente de revisión fiscal y porcentaje documentado para el devengo. Puedes guardar el precio acordado como borrador.</p>';status.textContent='';return true;}catch(error){form.querySelector('[data-price-breakdown]').replaceChildren();status.textContent=input.value?error.message:'';return false;}};
  const fiscal=()=>{
   const review=context.tax_review,dates=context.observed_dates||{},date=v=>v?new Date(v).toLocaleString('es-ES'):'Sin dato';
   form.querySelector('[data-tax-review]').innerHTML=`<h3>Devengo fiscal</h3><p>Programación: ${esc(date(dates.scheduled_start_at))}. Registro: ${esc(date(dates.created_at))}. Estas fechas no acreditan la prestación efectiva.</p><p>Acciones del conductor: ${esc((dates.driver_progress||[]).map(p=>date(p.started_at)+' → '+date(p.finished_at)).join('; ')||'Sin dato')}. Cierre operativo registrado: ${esc((dates.closure||[]).map(c=>date(c.closed_at)).join('; ')||'Sin dato')}.</p>${review?`<p>Prestación efectiva revisada: ${esc(date(review.tax_point_at))}. Evidencia: ${esc(review.evidence)}. Motivo: ${esc(review.reason)}. Revisor: ${esc(review.reviewed_by)} · ${esc(date(review.reviewed_at))}.</p>`:'<p>Falta revisión explícita de la prestación efectiva por Superadministrador.</p>'}<p>${context.policy?`IVA aplicable al devengo: ${esc(context.policy.rate)} %.`:'No existe un porcentaje documentado que cubra este devengo. Revisa el historial fiscal en Configuración.'}</p>${window.ElaraAuth?.getActiveContext?.()==='superadmin'?`<fieldset><legend>Revisar prestación efectiva</legend><p>Solo transporte ordinario ya realizado. Los anticipos, cobros externos y regímenes especiales requieren revisión fiscal fuera de este flujo.</p><label class="field"><span>Fecha y hora efectiva de prestación (zona de este navegador)</span><input name="tax_point" type="datetime-local"></label><label class="field"><span>Referencia documental que acredita la prestación</span><input name="tax_evidence" type="text" maxlength="2000"></label><label class="field"><span>Motivo y fundamento de la revisión</span><input name="tax_reason" type="text" maxlength="2000"></label><label><input name="ordinary" type="checkbox"> He verificado transporte ordinario sin anticipos ni régimen especial, incluidos cobros externos.</label><button type="button" class="button button--secondary" data-tax-save>Registrar revisión fiscal</button></fieldset>`:''}`;
   const save=form.querySelector('[data-tax-save]');if(save)save.onclick=async()=>{
    if(busy||sent||!valid())return;const fields=form.elements;let point;
    try{if(!fields.tax_point.value||!fields.ordinary.checked||fields.tax_evidence.value.trim().length<10||fields.tax_reason.value.trim().length<10)throw Error('Indica fecha efectiva, evidencia y motivo (mínimo 10 caracteres) y confirma el tratamiento ordinario sin anticipos.');point=new Date(fields.tax_point.value).toISOString();}catch(error){status.textContent=error.message;return;}
    busy=true;sent=true;const controls=[...form.querySelectorAll('input,button')];controls.forEach(b=>b.disabled=true);
    try{await rpc('admin_review_service_tax_point',{p_request_key:request(),p_service_id:id,p_tax_point_at:point,p_reason:fields.tax_reason.value,p_evidence:fields.tax_evidence.value,p_ordinary_no_advance:true,p_expected_review_id:context.tax_review?.id??null});const updated=await rpc('get_service_pricing_context',{p_service_id:id});if(!valid())return;if(updated.service_id!==id||updated.tax_review?.tax_point_at==null)throw Error('Revisión no confirmada.');context=updated;sent=false;fiscal();status.textContent='Revisión fiscal registrada. Revisa el desglose antes de confirmar.';}
    catch(error){if(valid()){status.textContent=error.message+' Cierra y consulta el estado antes de reintentar.';}}
    finally{busy=false;if(valid()){controls.filter(b=>b.isConnected).forEach(b=>b.disabled=sent);form.querySelector('[type=submit]').disabled=!ready()||sent;for(const b of element.querySelectorAll('[data-price-close]'))b.disabled=false;}}
   };preview();
  };
  fiscal();
  input.oninput=preview;preview();input.focus();
  for(const button of element.querySelectorAll('[data-price-close]'))button.onclick=close;
  element.onclick=e=>{if(e.target===element)close();};
  element.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}if(e.key==='Tab'){const controls=[...element.querySelectorAll('button,input')].filter(n=>!n.disabled);const first=controls[0],last=controls.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};
  const send=async finalize=>{
   if(busy||sent||!valid()||finalize&&!ready()||!preview())return;
   const amount=total(input.value),key=request();busy=true;sent=true;const controls=[...element.querySelectorAll('input,button')];controls.forEach(b=>b.disabled=true);status.textContent='Esperando confirmación del servidor…';
   try{
    const result=await rpc(finalize?'admin_finalize_service_total':'admin_set_service_agreed_price',finalize?{p_request_key:key,p_service_id:id,p_total:amount,p_policy_id:context.policy.id,p_notes:null,p_review_id:context.tax_review.id}:{p_request_key:key,p_service_id:id,p_total:amount,p_expected_total:context.agreed_total});
    if(!valid())return;
    const expected=finalize?result.total:result.agreed_total;
    if(result.service_id!==id||total(expected)!==amount)throw Error('Respuesta no confirmada.');
    confirmed=true;status.textContent=finalize?'Precio definitivo confirmado. No se ha registrado ningún cobro.':'Precio acordado guardado; sigue en borrador y no registra cobros.';
    window.dispatchEvent(new window.CustomEvent('elara:service-admin-confirmed'));
   }catch(error){if(valid()){status.textContent=error.code==='40001'?'El precio o IVA cambió. Cierra y vuelve a abrir para revisar el desglose.':error.message+' Consulta el estado antes de otro intento.';if(error.code&&error.code!=='40001')sent=false;}}
   finally{busy=false;if(valid()){controls.forEach(b=>b.disabled=sent||confirmed);form.querySelector('[type=submit]').disabled=!ready()||sent||confirmed;for(const b of element.querySelectorAll('[data-price-close]'))b.disabled=false;}}
  };
  form.onsubmit=e=>{e.preventDefault();void send(true);};form.querySelector('[data-price-draft]').onclick=()=>void send(false);
 }
 async function renderSettings(host,isCurrent){
  if(window.ElaraAuth?.getActiveContext?.()!=='superadmin')return;
  const scope=owner(),valid=()=>isCurrent()&&scope===owner()&&window.ElaraAuth?.getActiveContext?.()==='superadmin';
  const card=document.createElement('article');card.className='panel settings-card settings-card--wide';card.innerHTML='<h2>IVA de servicios</h2><p role="status">Cargando configuración fiscal…</p>';host.append(card);
  try{
   const policy=await rpc('get_service_tax_configuration',{});if(!valid())return;
   card.innerHTML=`<h2>IVA de servicios</h2><p>Vigente: ${esc(policy.rate)} %. El porcentaje se selecciona seg?n el devengo revisado; los precios definitivos conservan su desglose.</p><form class="form-grid"><label class="field"><span>Nuevo IVA (%)</span><input name="rate" inputmode="decimal" type="text" required></label><label class="field"><span>Vigencia (zona horaria de este navegador)</span><input name="effective" type="datetime-local"></label><label class="field"><span>Motivo</span><input name="reason" required maxlength="2000"></label><p>Sin fecha: aplicación inmediata. Con fecha: debe ser futura y posterior a las versiones ya programadas. Comprueba el tratamiento fiscal legal aplicable.</p><button class="button button--primary" type="submit">Guardar IVA</button><p role="status" aria-live="polite"></p></form><h3>Historial de IVA</h3><ul>${policy.history.map(p=>`<li>${esc(p.rate)} % · ${esc(new Date(p.effective_from).toLocaleString('es-ES'))} · ${esc(p.reason)}</li>`).join('')}</ul><form class="form-grid" data-tax-history><h3>Documentar periodo fiscal anterior</h3><p>Solo periodos anteriores al primer porcentaje del historial. Registra primero el periodo m?s reciente. No modifica intervalos existentes ni precios definitivos.</p><label class="field"><span>IVA hist?rico (%)</span><input name="historical_rate" inputmode="decimal" required></label><label class="field"><span>Inicio de vigencia acreditado (zona de este navegador)</span><input name="historical_effective" type="datetime-local" required></label><label class="field"><span>Fundamento legal y motivo</span><input name="historical_reason" minlength="10" maxlength="1000" required></label><label class="field"><span>Referencia documental</span><input name="historical_evidence" minlength="10" maxlength="900" required></label><button class="button button--secondary" type="submit">Registrar periodo documentado</button><p role="status" aria-live="polite"></p></form>`;
   const historyForm=card.querySelector('[data-tax-history]');let historySent=false;
   historyForm.onsubmit=async e=>{e.preventDefault();if(historySent||!valid()||!historyForm.reportValidity())return;const fields=historyForm.elements,status=historyForm.querySelector('[role=status]');let rate,effective;
    try{rate=fixed(decimal(fields.historical_rate.value,4),4);if(decimal(rate,4)>1000000n)throw Error('IVA no v?lido.');effective=new Date(fields.historical_effective.value).toISOString();}catch(error){status.textContent=error.message;return;}
    historySent=true;const controls=[...historyForm.querySelectorAll('input,button')];controls.forEach(b=>b.disabled=true);
    try{await rpc('admin_register_service_tax_history',{p_request_key:request(),p_rate:rate,p_effective_from:effective,p_reason:fields.historical_reason.value,p_evidence:fields.historical_evidence.value});if(valid()){card.remove();await renderSettings(host,isCurrent);}}
    catch(error){if(valid()){status.textContent=error.message+' Consulta el historial antes de reintentar.';if(error.code){historySent=false;controls.forEach(b=>b.disabled=false);}}}
   };
   const form=card.querySelector('form');let sent=false,busy=false;
   form.onsubmit=async e=>{e.preventDefault();if(sent||busy||!valid()||!form.reportValidity())return;const status=form.querySelector('[role=status]');let rate,effective;
    try{rate=fixed(decimal(form.elements.rate.value,4),4);if(decimal(rate,4)>1000000n)throw Error('El IVA debe estar entre 0 y 100 %.');effective=form.elements.effective.value?new Date(form.elements.effective.value).toISOString():null;}catch(error){status.textContent=error.message;return;}
    busy=true;sent=true;const controls=[...form.querySelectorAll('input,button')];controls.forEach(b=>b.disabled=true);
    try{await rpc('admin_set_service_tax_rate',{p_request_key:request(),p_rate:rate,p_effective_from:effective,p_reason:form.elements.reason.value});if(valid()){card.remove();await renderSettings(host,isCurrent);}}
    catch(error){if(valid()){status.textContent=error.message+' Revisa el historial antes de reintentar.';if(error.code)sent=false;}}
    finally{busy=false;if(valid()&&!sent)controls.forEach(b=>b.disabled=false);}
   };
  }catch(error){if(valid())card.querySelector('[role=status]').textContent='Configuración fiscal no disponible. '+error.message;}
 }
 return Object.freeze({decimal,total,quote,money,open,renderSettings});
})();
