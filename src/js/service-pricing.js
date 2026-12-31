/* Monetary values cross RPC boundaries as decimal strings; no binary money arithmetic. */
'use strict';
window.ElaraCustomerCredit=(()=>{
 const cents=value=>{const s=String(value??'').trim().replace(',','.');if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(s))throw Error('Introduce un importe no negativo con un máximo de dos decimales.');const [a,b='']=s.split('.');return BigInt(a)*100n+BigInt(b.padEnd(2,'0'));};
 const amount=n=>(n/100n).toString()+'.'+(n%100n).toString().padStart(2,'0');
 const money=v=>new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(Number(v));
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function preview(total,wallet,use,received=null){const price=cents(total),available=cents(wallet?.available??'0'),applied=use?(available<price?available:price):0n,remaining=price-applied,cash=received===null?remaining:cents(received),generated=cash>remaining?cash-remaining:0n,pending=cash<remaining?remaining-cash:0n;return Object.fromEntries(Object.entries({price,available,applied,remaining,cash,generated,pending,balance:available-applied+generated}).map(([k,v])=>[k,amount(v)]));}
 const fields=wallet=>cents(wallet?.available??'0')>0n?`<label class="cash-close-confirm" data-credit-choice><input type="checkbox" name="useCredit"> Usar saldo a favor del cliente (${esc(money(wallet.available))})</label>`:'';
 const summary=(p,phase='recorded',collection=false)=>{const price=p.price??amount(cents(p.applied)+cents(p.cash)-cents(p.generated??'0')+cents(p.pending)),satisfied=amount(cents(price)-cents(p.pending));return '<dl class="credit-0110-summary" data-credit-breakdown>'+[[collection?'Deuda actual antes del cobro':'Precio definitivo del servicio',price],['Saldo a favor aplicado',p.applied],[phase==='ordinary'?'Efectivo a recibir':phase==='declared'?'Efectivo declarado':'Efectivo recibido',p.cash],[collection?'Importe satisfecho por este cobro':'Total satisfecho del servicio',satisfied],[collection?'Pendiente tras este cobro':'Importe pendiente',p.pending],['Saldo a favor generado por exceso',p.generated??'0.00'],['Saldo a favor restante del cliente',p.balance]].map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(money(value))+'</dd></div>').join('')+'</dl>';};
 function financial(p,wallet,use,different,reason=null){const reasonCode=cents(p.pending)>0n?String(reason??'').trim():null;if(cents(p.pending)>0n&&!reasonCode)throw Error('Indica el motivo del importe pendiente.');return {reason_code:reasonCode,use_credit:use===true,different:different===true,cash_received:p.cash,expected_credit_version:wallet?.version??null,expected_pending:p.price};}
 async function history(host,customer,current){
  if(!['administrativo','superadmin'].includes(window.ElaraAuth?.getActiveContext?.()))return;
  const owner=JSON.stringify([window.ElaraAuth?.getCurrentUser?.()?.id,window.ElaraAuth?.getCurrentUser?.()?.appSessionId,window.ElaraAuth?.getActiveContext?.()]),client=window.ElaraSupabase?.client,valid=()=>current()&&host.isConnected&&client===window.ElaraSupabase?.client&&owner===JSON.stringify([window.ElaraAuth?.getCurrentUser?.()?.id,window.ElaraAuth?.getCurrentUser?.()?.appSessionId,window.ElaraAuth?.getActiveContext?.()]);
  const section=document.createElement('section');section.className='new-customer-form__section';section.innerHTML='<h3 class="modal__section-title">Saldo a favor</h3><p role="status">Consultando saldo…</p>';host.append(section);let cursor=null,busy=false;
  const load=async()=>{if(busy||!valid())return;busy=true;try{const {data,error}=await client.rpc('get_customer_credit_history_0110',{p_customer_id:customer,p_before:cursor,p_limit:30});if(!valid())return;if(error||data?.contract!=='0110'||data.customer_id!==customer||!Array.isArray(data.items)||data.items.length>30)throw Error('No se pudo confirmar el saldo.');cents(data.available);section.innerHTML=`<h3 class="modal__section-title">Saldo a favor disponible: ${esc(money(data.available))}</h3><p>Obligación con el cliente; independiente de la custodia y la remuneración.</p>`+(data.items.length?data.items.map(m=>`<article class="service-financial-payment credit-0110-history" data-credit-kind="${m.kind==='generation'?'generation':'application'}"><strong>${esc(m.kind==='generation'?'Generación de saldo':'Aplicación de saldo')} · <span class="credit-0110-history__amount">${m.kind==='generation'?'+':'−'}${esc(money(m.amount))}</span></strong><time>${esc(new Intl.DateTimeFormat('es-ES',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Madrid'}).format(new Date(m.created_at)))}</time><span>${esc(m.service_reference)}</span><small>${esc(m.reference)}</small><small>Saldo tras el movimiento: ${esc(money(m.balance_after))}</small></article>`).join(''):'<p>Sin movimientos de saldo a favor.</p>');if(data.management_contract==='0111'&&window.ElaraCustomerCreditManagement)window.ElaraCustomerCreditManagement.presentHistory(section,data,{current:valid,refresh:async()=>{cursor=null;await load();}});if(data.items.length===30){const next=document.createElement('button');next.type='button';next.className='button button--secondary';next.textContent='Ver movimientos anteriores';next.onclick=()=>{cursor=data.items.at(-1).sequence;void load();};section.append(next);}}catch(e){if(valid())section.innerHTML='<h3 class="modal__section-title">Saldo a favor</h3><p role="alert">No se pudo consultar el saldo. Vuelve a abrir la ficha para reintentar la lectura.</p>';}finally{busy=false;}};
  await load();
 }
 return Object.freeze({cents,amount,money,preview,fields,summary,financial,history});
})();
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

// 0067: pricing and cash are distinct operations. Only the new driver contract is used here.
window.ElaraDriverPricing=(()=>{
 const auth=()=>window.ElaraAuth,owner=()=>JSON.stringify([auth()?.getCurrentUser?.()?.supabaseUserId||auth()?.getCurrentUser?.()?.id,auth()?.getActiveContext?.()]);
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const rpc=async(name,args)=>{const r=await window.ElaraSupabase.client.rpc(name,args);if(r.error)throw Object.assign(Error(r.error.message),{code:r.error.code});if(!r.data)throw Error('Respuesta de precio no confirmada.');return r.data;};
 const context=id=>rpc('get_service_price_lifecycle',{p_service_id:id});
 const money=(n,currency)=>new Intl.NumberFormat('es-ES',{style:'currency',currency}).format(Number(n));
 const storageKey=id=>'elara.0067.price/'+owner()+'/'+id;
 let busy=false;
 function read(id){const raw=window.sessionStorage.getItem(storageKey(id));if(!raw)return null;try{const p=JSON.parse(raw);if(p.p_service_id!==id||!/^[a-f0-9-]{36}$/i.test(p.p_request_key))throw Error();return p;}catch{throw Error('Intento de precio ambiguo. Conserva la sesión y solicita revisión; no se permite otro intento.');}}
 async function execute(id,values,valid=()=>true){
  if(busy)throw Error('Ya hay una confirmación de precio en curso.');busy=true;const scope=owner(),check=()=>{if(scope!==owner()||auth()?.getActiveContext?.()!=='conductor'||!valid())throw Error('La sesión o la vista cambió. Revisa el precio antes de continuar.');};
  try{
   check();let sent=read(id);const c=await context(id);check();if(c.service_id!==id)throw Error('Servicio de precio incompatible.');
   if(!sent){
    if(c.pricing_status==='finalized')return c;
    if(c.blocked_reason)throw Error(c.blocked_reason);
    const changed=values.changed===true,point=new Date(values.point),evidence=String(values.evidence||'').trim(),reason=String(values.reason||'').trim();
    if(!values.point||!Number.isFinite(point.getTime())||point.getTime()>Date.now()||!values.ordinary||evidence.length<10||changed&&(reason.length<10||reason.length>2000))throw Error('Confirma la fecha efectiva, su evidencia y el tratamiento ordinario; indica el motivo de los cambios.');
    const expected=values.expected??null;
    if(expected===null&&!changed)throw Error('No hay precio previsto. Indica el precio definitivo y su motivo.');
    sent={p_request_key:window.crypto.randomUUID(),p_service_id:id,p_changed:changed,p_total:changed?window.ElaraServicePricing.total(values.total):null,p_reason:changed?reason:null,p_expected_planned:expected,p_tax_point_at:point.toISOString(),p_evidence:evidence,p_ordinary_no_advance:true};
    window.sessionStorage.setItem(storageKey(id),JSON.stringify(sent));
   }
   // A late/lost operational reply is recovered through the authoritative status.
   if(c.operational_status!=='completed'){
    if(c.operational_status!=='in_progress')throw Error('Inicia y realiza el servicio antes de confirmar su precio.');
    try{await rpc('advance_driver_service_progress',{p_service_id:id,p_target_stage:'finished'});}catch(e){const latest=await context(id);check();if(latest.operational_status!=='completed')throw e;}
    check();await window.ElaraDriver?.refreshFinancialClose?.();
   }
   check();const result=await rpc('driver_finalize_service_price',sent);check();
   const expectedTotal=Number(sent.p_changed?sent.p_total:sent.p_expected_planned);
   if(result.service_id!==id||result.pricing_status!=='finalized'||Number(result.final_total)!==expectedTotal)throw Error('Respuesta de precio incierta. Reintenta únicamente esta misma confirmación.');
   return result;
  }finally{busy=false;}
 }
 async function render(body,id,attempt,reopen,valid=()=>true){
  const c=await context(id);if(!body.isConnected||!valid())return;
  if(c.service_id!==id)throw Error('Servicio de precio incompatible.');
  if(c.pricing_status==='finalized'){await reopen();return;}
  let frozen;try{frozen=read(id);}catch(e){body.textContent=e.message;return;}
  const planned=c.planned_total,hasPlanned=planned!==null&&planned!==undefined;
  const heading=body.closest('.modal')?.querySelector('h2');if(heading)heading.textContent='Confirmar precio del servicio';
  body.innerHTML=`<h3>Finalizar servicio y confirmar precio</h3><p>${hasPlanned?'Precio previsto: ':''}<strong>${hasPlanned?esc(money(planned,c.currency_code))+' · IVA incluido':'Precio previsto no establecido'}</strong></p><p>El precio definitivo y el efectivo recibido se confirman por separado.</p>
   ${c.blocked_reason?`<p role="alert">${esc(c.blocked_reason)}</p>`:''}
   <form data-driver-price><label>Condiciones del servicio<select name="changed"><option value="no" ${!hasPlanned?'disabled':''}>Servicio sin cambios — usar precio previsto</option><option value="yes">Servicio con cambios — indicar precio definitivo</option></select></label>
   <div data-price-change hidden><label>Nuevo precio definitivo, IVA incluido (€)<input name="total" inputmode="decimal"></label><label>Motivo del precio definitivo<input name="reason" minlength="10" maxlength="2000"></label></div>
   <fieldset><legend>Prestación efectiva</legend><p>Indica cuándo terminó realmente el transporte y una referencia que lo acredite. La programación y el registro administrativo no sustituyen esa evidencia.</p>
   <label>Fecha y hora efectiva (zona de este navegador)<input type="datetime-local" name="point" required></label><label>Referencia de la evidencia de prestación<input name="evidence" minlength="10" maxlength="2000" required></label>
   <label class="cash-close-confirm"><input type="checkbox" name="ordinary" required>Confirmo que el transporte ordinario se ha realizado, la fecha y evidencia son correctas y no hay anticipos, cobros externos ni tratamiento fiscal especial.</label></fieldset>
   <p role="status" aria-live="polite"></p><button class="button button--primary" type="submit">Confirmar precio y continuar con el efectivo</button></form>`;
  const form=body.querySelector('form'),fields=form.elements,status=form.querySelector('[role=status]'),submit=form.querySelector('[type=submit]');
  fields.changed.value=frozen?(frozen.p_changed?'yes':'no'):hasPlanned?'no':'yes';
  const update=()=>{const changed=fields.changed.value==='yes';form.querySelector('[data-price-change]').hidden=!changed;fields.total.required=changed;fields.reason.required=changed;};fields.changed.onchange=update;update();
  if(frozen){fields.total.value=frozen.p_total??'';fields.reason.value=frozen.p_reason??'';fields.evidence.value=frozen.p_evidence;fields.ordinary.checked=true;form.querySelectorAll('input,select').forEach(n=>n.disabled=true);status.textContent='Confirmación anterior sin respuesta segura. El mismo intento conserva fecha, importe y evidencia.';submit.textContent='Comprobar / reintentar el mismo precio';}
  if(c.blocked_reason&&!frozen)submit.disabled=true;
  if(c.operational_status==='in_progress'){
   const special=document.createElement('details');special.innerHTML='<summary>Falta evidencia o el caso requiere revisión fiscal</summary><p>Los anticipos, cobros externos y tratamientos especiales bloquean el precio, pero no la finalización operativa.</p>';body.append(special);
   const finish=document.createElement('button');finish.type='button';finish.className='button button--secondary';finish.textContent='Finalizar solo la operación; dejar precio pendiente';special.append(finish);
   finish.onclick=async()=>{if(busy||attempt.busy)return;attempt.busy=true;finish.disabled=true;try{if(!valid())throw Error('La sesión o la vista cambió.');try{await rpc('advance_driver_service_progress',{p_service_id:id,p_target_stage:'finished'});}catch(e){if((await context(id)).operational_status!=='completed')throw e;}if(!valid())throw Error('La sesión o la vista cambió.');await window.ElaraDriver?.refreshFinancialClose?.();status.textContent='Servicio completado. '+(c.blocked_reason||'Precio pendiente de evidencia o revisión fiscal. No se ha registrado efectivo.');special.remove();if(!submit.disabled)submit.focus();else{status.tabIndex=-1;status.focus();}}catch(e){status.textContent=e.message;finish.disabled=false;}finally{attempt.busy=false;}};
  }
  form.onsubmit=async e=>{
   e.preventDefault();if(busy||attempt.busy||submit.disabled)return;if(!frozen&&!form.reportValidity())return;
   attempt.busy=true;const controls=[...body.closest('.modal').querySelectorAll('button,input,select')];controls.forEach(n=>n.disabled=true);status.textContent='Confirmando precio… No se está registrando efectivo.';
   try{await execute(id,{changed:fields.changed.value==='yes',total:fields.total.value,reason:fields.reason.value,point:fields.point.value,evidence:fields.evidence.value,ordinary:fields.ordinary.checked,expected:planned},valid);attempt.busy=false;await reopen();}
   catch(error){status.textContent=error.message+' Si el resultado es incierto, reintenta esta misma confirmación; no crees otro intento.';frozen=read(id);if(frozen)form.querySelectorAll('input,select').forEach(n=>n.disabled=true);else form.querySelectorAll('input,select').forEach(n=>n.disabled=false);submit.textContent=frozen?'Reintentar el mismo precio':'Revisar y confirmar precio';}
   finally{attempt.busy=false;submit.disabled=false;const dismiss=body.closest('.modal')?.querySelector('[data-financial-dismiss]');if(dismiss)dismiss.disabled=false;}
  };fields.changed.focus();
 }
 return Object.freeze({context,execute,render});
})();

// 0071: one atomic server operation; persisted envelopes are retry instructions, not proof of cash.
window.ElaraDriverQuickClose=(()=>{
 const auth=()=>window.ElaraAuth,scope=()=>JSON.stringify([auth()?.getCurrentUser?.()?.supabaseUserId||auth()?.getCurrentUser?.()?.id,auth()?.getCurrentUser?.()?.appSessionId,auth()?.getActiveContext?.()]);
 const key=id=>'elara.0071.close/'+scope()+'/'+id;
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const rpc=async(name,args)=>{const r=await window.ElaraSupabase.client.rpc(name,args);if(r.error)throw Object.assign(Error('Solicitud rechazada.'),{code:r.error.code});if(!r.data)throw Error('Resultado incierto.');return r.data;};
 const read=id=>{const raw=window.sessionStorage.getItem(key(id));if(!raw)return null;try{const p=JSON.parse(raw);if(p.p_service_id!==id||!/^[a-f0-9-]{36}$/i.test(p.p_request_key))throw Error();return p;}catch{throw Error('Hay un intento pendiente de revisión. No registres otro cobro.');}};
 let writing=false,dialog=null;
 const cents=value=>BigInt(window.ElaraServicePricing.total(value).replace('.',''));
 const rejected=e=>['22023','23514','23503','23505','40001','42501','28000','0A000','P0001'].includes(e?.code);
 const message=e=>e.code==='40001'?'Los datos o la hora de confirmación han cambiado. Actualiza antes de continuar.':e.code==='42501'||e.code==='28000'?'La sesión no permite cerrar este servicio. Vuelve a entrar.':rejected(e)?'No se ha aplicado el cierre. Revisa el precio, la asignación y los requisitos fiscales.':'No se conoce el resultado. Consulta el estado antes de reintentar; no vuelvas a cobrar al cliente.';
 function verified(r,id,k,p){
  if(p?._credit){const credit=window.ElaraCustomerCredit,expected=credit.preview(p._effectiveTotal,{available:p._creditAvailable},p._financial.use_credit,p._financial.cash_received),cash=r?.cash;
   if(r?.validation_contract!=='0110'||r.service_id!==id||r.request_key!==k||r.operational_status!=='completed'||r.financial_pending||cash?.contract!=='0110'||cash.service_id!==id||cents(r.price?.final_total)!==cents(p._effectiveTotal)||cents(cash.total_amount)!==cents(p._effectiveTotal)||cents(cash.amount_received)!==cents(expected.cash)||cents(cash.credit_applied)!==cents(expected.applied)||cents(cash.credit_generated)!==cents(expected.generated)||cents(cash.pending_amount)!==cents(expected.pending)||cents(cash.paid_amount)+cents(cash.pending_amount)!==cents(cash.total_amount))throw Error('Resultado de saldo o cobro incierto. Conserva el mismo intento.');return r;
  }
  if(p?._serverOrdinary&&r?.validation_contract!=='0090')throw Error('Resultado incierto.');if(p?._coordinated&&(!['debt_confirmed','pending_review','information_pending','financial_close_confirmed'].includes(r?.collection_outcome?.status)||p._declaration&&!['debt_confirmed','pending_review'].includes(r.collection_outcome.status)||!p._declaration&&r.collection_outcome.status!==(p.p_mode==='defer'?'information_pending':'financial_close_confirmed')))throw Error('Resultado incierto.');if(r?.service_id!==id||r?.request_key!==k||r?.operational_status!=='completed'||!r.financial_pending&&(!r.price||!r.cash||r.cash.service_id!==id||Number(r.cash.total_amount)!==Number(r.price.final_total)))throw Error('Resultado incierto.');if(p?._coordinated&&(r.contract!=='0082'||!r.collection_outcome)||p?._declaration&&!r.collection_review_id||p?._review&&!r.collection_review_id)throw Error('Resultado incierto.');if(p&&(r.financial_pending!==(p.p_mode==='defer')||!r.financial_pending&&(Number(r.price.final_total)!==Number(p._effectiveTotal??(p.p_changed?p.p_total:p.p_expected_planned))||Number(r.cash.amount_received)!==Number(p.p_received)||cents(r.cash.pending_amount)!==cents(r.price.final_total)-cents(p.p_received))))throw Error('Resultado incierto.');return r;
 }
 async function execute(id,values,valid=()=>true){
  if(writing)throw Error('Ya se está procesando el cierre.');writing=true;const owner=scope(),check=()=>{if(owner!==scope()||auth()?.getActiveContext?.()!=='conductor'||!valid())throw Error('La sesión o vista cambió.');};
  try{
   check();let p=read(id);
   if(p){const receipt=await rpc(p._credit?'get_customer_collection_receipt_0110':p._coordinated?'get_driver_collection_close_receipt':p._review?'get_driver_collection_review_receipt':'get_driver_quick_close_receipt',{p_service_id:id,p_request_key:p.p_request_key});check();if(receipt.status==='confirmed')return verified(receipt.result,id,p.p_request_key,p);if(receipt.status!=='not_found')throw Error('Resultado incierto.');}
   if(!p){
    const [c,v]=await Promise.all([rpc('get_service_price_lifecycle',{p_service_id:id}),rpc('get_service_edit_context',{p_service_id:id})]);check();
    if(c.service_id!==id||c.operational_status!=='in_progress'||v.assignment_status!=='accepted')throw Error('Actualiza el servicio antes de cerrar.');
    if(c.planned_total!==values.expected||v.version!==values.version||v.assignment_id!==values.assignment)throw Error('El servicio cambió. Actualiza antes de cerrar.');
    const declaration=values.declaration||(['unpaid','partial'].includes(values.mode)?values.mode:null);
    if(declaration&&!['unpaid','partial'].includes(declaration))throw Error('Revisa la declaración de cobro.');
    const mode=declaration&&(values.mode==='defer'||c.blocked_reason||!['draft','finalized'].includes(c.pricing_status)||c.planned_total==null&&c.final_total==null&&!values.changed)?'defer':values.mode||'full',changed=values.changed===true,reason=String(values.reason||'').trim();
    if(mode!=='defer'&&(c.blocked_reason||!['draft','finalized'].includes(c.pricing_status)))throw Error('El cierre fiscal requiere revisión. Puedes finalizar dejando el cierre financiero pendiente.');
    const total=mode==='defer'?null:window.ElaraServicePricing.total(changed?values.total:c.pricing_status==='finalized'?c.final_total:c.planned_total);
    if(mode!=='defer'&&changed&&reason.length<10)throw Error('Indica un motivo de al menos 10 caracteres.');
    const creditMode=mode!=='defer'&&(values.useCredit===true||values.different===true),creditPreview=creditMode?window.ElaraCustomerCredit.preview(total,c.customer_credit,values.useCredit,values.different?values.received:null):null;
    if(creditMode&&values.useCredit&&values.creditVersion!==c.customer_credit?.version)throw Object.assign(Error('El saldo del cliente cambió. Actualiza y vuelve a confirmar los importes.'),{code:'40001'});
    const received=creditMode?creditPreview.cash:mode==='full'?total:mode==='partial'?window.ElaraServicePricing.total(values.received):'0.00';
    if(!creditMode&&mode!=='defer'&&(!['full','partial','unpaid','no_charge'].includes(mode)||mode==='full'&&Number(total)<=0||mode==='partial'&&!(Number(received)>0&&Number(received)<Number(total))||['partial','unpaid'].includes(mode)&&!values.paymentReason))throw Error('Revisa el importe recibido y su motivo.');
    p={p_request_key:window.crypto.randomUUID(),p_service_id:id,p_expected_assignment:v.assignment_id,p_expected_version:v.version,p_expected_planned:c.planned_total,p_changed:changed,p_total:changed?total:null,p_reason:changed?reason:null,p_mode:mode,p_received:received,p_payment_reason:values.paymentReason||null,p_action_at:new Date().toISOString(),p_ordinary_no_advance:mode!=='defer'};
    const capacity=await rpc('get_collection_review_automation',{p_case_ids:[]});check();if(capacity.contract!=='0082')throw Error('La finalización segura no está disponible. Actualiza la aplicación.');
    p._serverOrdinary=mode!=='defer';if(p._serverOrdinary){p._effectiveTotal=total;delete p.p_action_at;delete p.p_ordinary_no_advance;}
    if(creditMode){p._credit=true;p._financial=window.ElaraCustomerCredit.financial(creditPreview,c.customer_credit,values.useCredit,values.different,values.paymentReason);p.p_payment_reason=p._financial.reason_code;p._creditAvailable=c.customer_credit?.available??'0';p.p_mode='full';}
    p._coordinated=true;p._declaration=declaration;p._declaredReceived=declaration==='partial'?window.ElaraServicePricing.total(values.received):declaration==='unpaid'?'0.00':null;
    if(declaration&&(!values.paymentReason||declaration==='partial'&&Number(p._declaredReceived)<=0))throw Error('Indica el importe parcial y el motivo.');
    if(mode==='defer'){p.p_changed=false;p.p_total=null;p.p_reason=null;}
    window.sessionStorage.setItem(key(id),JSON.stringify(p));
   }
   check();const {_serverOrdinary,_effectiveTotal,_review,_coordinated,_declaration,_declaredReceived,_credit,_financial,_creditAvailable,...closeArgs}=p;const r=await rpc(_credit?'driver_complete_service_credit_0110':_serverOrdinary?'driver_complete_service_ordinary':_coordinated?'driver_close_service_collection':_review?'driver_defer_service_with_collection_review':'driver_quick_close_service',_credit?{p_close:closeArgs,p_financial:_financial}:_serverOrdinary?{p_close:closeArgs}:_coordinated?{p_close:closeArgs,p_declaration:_declaration,p_declared_received:_declaredReceived,p_reason:_declaration?p.p_payment_reason:null}:_review?{p_close:closeArgs,p_declaration:_review.declaration,p_declared_received:_review.amount,p_reason:_review.reason}:p);check();if(_review&&!r.collection_review_id)throw Error('Resultado incierto.');return verified(r,id,p.p_request_key,p);
  }finally{writing=false;}
 }
 async function open(id,opener=document.activeElement){
  if(writing||dialog)return;
  const owner=scope(),route=window.location?.hash,valid=()=>owner===scope()&&auth()?.getActiveContext?.()==='conductor'&&window.location?.hash===route;
  const element=document.createElement('div');element.className='modal-backdrop quick-close-backdrop';
  element.innerHTML='<section class="modal driver-quick-close" role="dialog" aria-modal="true" aria-labelledby="quick-close-title"><header class="modal__header"><h2 id="quick-close-title">Finalizar servicio</h2><button class="button button--secondary" type="button" data-quick-close>Cerrar</button></header><div class="modal__body" data-quick-body><p role="status">Consultando servicio…</p></div></section>';
  const previousOverflow=document.body.style.overflow;document.body.style.overflow='hidden';document.body.append(element);dialog=element;
  const viewport=window.visualViewport,resize=()=>{element.style.setProperty('--quick-viewport-height',`${viewport?.height||window.innerHeight}px`);element.style.setProperty('--quick-viewport-top',`${viewport?.offsetTop||0}px`);};resize();viewport?.addEventListener('resize',resize);viewport?.addEventListener('scroll',resize);window.addEventListener('resize',resize);
  const close=()=>{if(writing)return;viewport?.removeEventListener('resize',resize);viewport?.removeEventListener('scroll',resize);window.removeEventListener('resize',resize);window.removeEventListener('hashchange',invalidate);window.removeEventListener('elara:auth-session-updated',invalidate);element.remove();document.body.style.overflow=previousOverflow;dialog=null;if(opener?.isConnected)opener.focus?.();};
  const invalidate=()=>{if(!valid()&&!writing)close();};window.addEventListener('hashchange',invalidate);window.addEventListener('elara:auth-session-updated',invalidate);
  element.querySelector('[data-quick-close]').onclick=close;
  element.querySelector('[data-quick-close]').focus();
  element.onclick=e=>{if(e.target===element)close();};
  element.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}if(e.key==='Tab'){const controls=[...element.querySelectorAll('button,input,textarea,select')].filter(n=>!n.disabled&&!n.closest('[hidden]')),first=controls[0],last=controls.at(-1);if(!controls.length){e.preventDefault();element.querySelector('[data-quick-status]')?.focus();}else if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};
  const body=element.querySelector('[data-quick-body]');
  try{
   let frozen=read(id);const [c,v]=await Promise.all([rpc('get_service_price_lifecycle',{p_service_id:id}),rpc('get_service_edit_context',{p_service_id:id})]);if(!valid()){close();return;}
   if(!frozen&&c.operational_status!=='in_progress'){body.innerHTML='<p>Este servicio requiere consultar su cierre existente.</p><button class="button button--secondary" type="button" data-existing>Consultar cierre</button>';body.querySelector('[data-existing]').onclick=()=>{close();void window.ElaraFinancialClose.open('driver',id);};return;}
   const identity=window.ElaraDriver?.financialServiceIdentity?.(id)||{},money=n=>new Intl.NumberFormat('es-ES',{style:'currency',currency:c.currency_code||'EUR'}).format(Number(n));
   let currentPrice=c.pricing_status==='finalized'?c.final_total:c.planned_total;
   let missing=currentPrice===null||currentPrice===undefined;
   body.innerHTML=`<p class="driver-quick-reference">${esc(identity.number||'Servicio')} · ${esc(identity.customer||'')}</p><p class="driver-quick-amount">${missing?'Precio previsto no establecido':esc(money(currentPrice))}</p><p data-quick-original>Precio previsto: ${missing?'no establecido':esc(money(currentPrice))} · IVA incluido</p><p data-quick-amount-label>Precio del servicio</p>
    <form novalidate><div data-credit-controls>${window.ElaraCustomerCredit.fields(c.customer_credit)}</div><div data-credit-preview hidden aria-live="polite"></div><div data-quick-change hidden><label class="field">Nuevo precio final, IVA incluido<input name="total" inputmode="decimal" maxlength="18" autocomplete="off"></label><label class="field">Motivo del cambio<textarea name="reason" minlength="10" maxlength="2000"></textarea></label><button class="button button--secondary" type="button" data-quick-back>Volver sin guardar</button></div>
    <p class="driver-quick-attestation">Confirma el dinero recibido al terminar el servicio.</p>
    <p role="status" tabindex="-1" aria-live="polite" data-quick-status>${c.blocked_reason?'El registro definitivo requiere revisión fiscal. El precio previsto se conserva.':''}</p>
    <button class="button button--primary" type="submit" data-quick-paid ${missing||c.blocked_reason||Number(currentPrice)<=0?'disabled':''}>Cobrado</button>
    <button class="button button--secondary" class="button button--secondary" type="button" data-quick-edit>Modificar precio</button>
    <button class="button button--secondary" type="button" data-quick-exception>Pago diferente</button>
    <div data-quick-exception-fields hidden><label class="field">Efectivo declarado (€)<input name="received" value="0" inputmode="decimal" autocomplete="off"></label><label class="field" data-payment-reason>Motivo<select name="paymentReason"><option value="customer_shortfall">El cliente pagará después</option><option value="other">Otro motivo</option><option value="review_required">Anticipo u otra situación especial</option></select></label><div class="vehicle-form-actions"><button class="button button--primary" type="button" data-quick-different>Confirmar</button><button class="button button--secondary" type="button" data-quick-cancel>Cancelar</button></div></div></form>`;
   const form=body.querySelector('form'),status=body.querySelector('[data-quick-status]'),change=form.querySelector('[data-quick-change]'),paid=form.querySelector('[data-quick-paid]');let changed=false,incomplete=false;
   const controls=()=>[...element.querySelectorAll('button,input,textarea,select')];
   const preview=()=>{const n=changed?form.elements.total.value:currentPrice;try{const total=window.ElaraServicePricing.total(n),use=form.elements.useCredit?.checked===true,p=window.ElaraCustomerCredit.preview(total,c.customer_credit,use,incomplete?form.elements.received.value:null);body.querySelector('.driver-quick-amount').textContent=money(use?p.cash:total);body.querySelector('[data-quick-amount-label]').textContent='Efectivo a recibir';const breakdown=body.querySelector('[data-credit-preview]');breakdown.hidden=!use&&!incomplete;breakdown.innerHTML=use||incomplete?window.ElaraCustomerCredit.summary(p,incomplete?'declared':'ordinary'):'';const owes=window.ElaraCustomerCredit.cents(p.pending)>0n;form.querySelector('[data-payment-reason]').hidden=!owes;form.elements.paymentReason.required=owes;form.elements.paymentReason.disabled=!owes;if(!owes)form.elements.paymentReason.value='';else if(!form.elements.paymentReason.value)form.elements.paymentReason.value='customer_shortfall';body.querySelector('.driver-quick-attestation').textContent=use&&window.ElaraCustomerCredit.cents(p.cash)===0n?'Confirma la aplicación del saldo a favor. No se recibe efectivo.':'Confirma el efectivo a recibir al terminar el servicio.';paid.disabled=Boolean(c.blocked_reason)||(Number(total)<=0&&!use)||changed&&(form.elements.reason.value.trim().length<10||form.elements.reason.value.trim().length>2000);
    status.textContent=changed&&form.elements.reason.value.trim().length>2000?'El motivo no puede superar 2000 caracteres.':changed&&form.elements.reason.value.trim().length<10?'Explica el cambio de precio con al menos 10 caracteres.':c.blocked_reason?'El registro definitivo requiere revisión fiscal.':'';
   }catch{body.querySelector('.driver-quick-amount').textContent='Importe no válido';status.textContent='Introduce un importe válido con un máximo de dos decimales.';paid.disabled=true;}};
   form.elements.total.oninput=preview;form.elements.reason.oninput=preview;
   if(form.elements.useCredit)form.elements.useCredit.onchange=preview;
   form.elements.received.oninput=preview;
   form.querySelector('[data-quick-edit]').onclick=()=>{changed=true;form.querySelector('[data-quick-edit]').hidden=true;change.hidden=false;form.elements.total.value=missing?'':String(currentPrice);form.elements.reason.required=true;preview();form.elements.total.focus();};
   form.querySelector('[data-quick-back]').onclick=()=>{changed=false;form.querySelector('[data-quick-edit]').hidden=false;change.hidden=true;status.textContent='';form.elements.reason.required=false;body.querySelector('.driver-quick-amount').textContent=missing?'Precio previsto no establecido':money(currentPrice);paid.disabled=missing||Boolean(c.blocked_reason)||Number(currentPrice)<=0;preview();paid.focus();};
   const showIncomplete=on=>{incomplete=on;form.querySelector('[data-quick-exception-fields]').hidden=!on;change.hidden=on||!changed;for(const n of body.querySelectorAll('.driver-quick-reference,.driver-quick-amount,[data-quick-original],[data-quick-amount-label],.driver-quick-attestation,[data-quick-paid],[data-quick-edit],[data-quick-exception]'))n.hidden=on||(n.hasAttribute('data-quick-edit')&&changed);element.querySelector('[data-quick-close]').hidden=false;element.querySelector('#quick-close-title').textContent=on?'Cobro incompleto':'Finalizar servicio';status.textContent='';};
   form.querySelector('[data-quick-exception]').onclick=()=>{form.elements.received.value='0';form.elements.paymentReason.value='customer_shortfall';showIncomplete(true);element.querySelector('#quick-close-title').textContent='Pago diferente';preview();form.elements.received.focus();};
   form.querySelector('[data-quick-cancel]').onclick=()=>{showIncomplete(false);form.elements.received.value='0';preview();paid.focus();};
   const send=async (mode,declaration=null)=>{
    if(writing||!valid())return;controls().forEach(b=>b.disabled=true);status.textContent='Esperando confirmación del servidor…';status.focus();
    try{
     const r=await execute(id,{expected:c.planned_total,version:v.version,assignment:v.assignment_id,changed,total:form.elements.total.value,reason:form.elements.reason.value,mode,declaration,received:form.elements.received.value,paymentReason:form.querySelector('[data-payment-reason]').hidden?null:form.elements.paymentReason.value,useCredit:form.elements.useCredit?.checked===true,creditVersion:c.customer_credit?.version,different:incomplete},valid);
     if(!valid()){close();return;}
     body.innerHTML=`<h3 tabindex="-1">Cierre confirmado</h3><p role="status">${r.collection_outcome?.status==='debt_confirmed'?'Servicio finalizado. '+(Number(r.cash?.amount_received)>0?'Efectivo registrado: '+esc(money(r.cash.amount_received))+'. ':'No se ha registrado efectivo en esta operación. ')+'Cuenta por cobrar confirmada; saldo pendiente: '+esc(money(r.collection_outcome.pending))+'.':r.collection_review_id&&r.financial_pending?'Servicio finalizado. Declaración pendiente de revisión; no se ha registrado efectivo.':r.financial_pending?'Servicio finalizado. Información de cobro pendiente; no se ha declarado impago ni registrado efectivo.':`Efectivo registrado: ${esc(money(r.cash.amount_received))}. Pendiente: ${esc(money(r.cash.pending_amount))}.`}</p>`;
     element.querySelector('[data-quick-close]').hidden=false;body.querySelector('h3').focus();
     if(r.cash?.contract==='0110')body.insertAdjacentHTML('beforeend',window.ElaraCustomerCredit.summary({applied:r.cash.credit_applied,cash:r.cash.amount_received,pending:r.cash.pending_amount,balance:r.cash.credit_remaining,generated:r.cash.credit_generated}));
     window.dispatchEvent(new window.CustomEvent('elara:service-admin-confirmed'));
     try{await window.ElaraDriver?.refreshFinancialClose?.();}catch{body.insertAdjacentHTML('beforeend','<p>Actualización de la vista pendiente. El cierre ya está confirmado.</p>');}
    }catch(e){if(valid()){frozen=read(id);status.textContent=frozen?message(e):(e.code?message(e):e.message)+' No se ha enviado ningún cierre.';if(rejected(e)&&frozen){const receipt=await rpc(frozen._credit?'get_customer_collection_receipt_0110':frozen._coordinated?'get_driver_collection_close_receipt':frozen._review?'get_driver_collection_review_receipt':'get_driver_quick_close_receipt',{p_service_id:id,p_request_key:frozen.p_request_key}).catch(()=>null);if(receipt?.status==='not_found'){window.sessionStorage.removeItem(key(id));frozen=null;}}if(e.code==='40001'&&!frozen){try{const [freshPrice,freshEdit]=await Promise.all([rpc('get_service_price_lifecycle',{p_service_id:id}),rpc('get_service_edit_context',{p_service_id:id})]);if(valid()){Object.assign(c,freshPrice);Object.assign(v,freshEdit);currentPrice=c.pricing_status==='finalized'?c.final_total:c.planned_total;missing=currentPrice==null;const creditControls=form.querySelector('[data-credit-controls]');creditControls.innerHTML=window.ElaraCustomerCredit.fields(c.customer_credit);if(form.elements.useCredit)form.elements.useCredit.onchange=preview;preview();status.textContent='El saldo o el servicio cambiaron. Revisa los importes actualizados y vuelve a confirmar.';}}catch{status.textContent='No se pudo actualizar el saldo. Cierra y vuelve a abrir antes de confirmar.';}}if(frozen){for(const b of form.querySelectorAll('button'))b.hidden=true;const retry=document.createElement('button');retry.type='button';retry.className='button button--secondary';retry.textContent='Consultar resultado / reintentar el mismo cierre';retry.onclick=()=>void send(mode);form.append(retry);}}}
    finally{element.querySelector('[data-quick-close]').disabled=false;if(form.isConnected&&!read(id)){controls().forEach(b=>b.disabled=false);const feedback=status.textContent;preview();if(feedback)status.textContent=feedback;}else if(form.isConnected)for(const b of form.querySelectorAll('button'))if(!b.hidden)b.disabled=false;if(!valid())close();}
   };
   const confirmIncomplete=()=>{try{window.ElaraCustomerCredit.cents(form.elements.received.value);}catch(e){status.textContent=e.message;return;}const reference=changed?form.elements.total.value:currentPrice,missingPrice=reference===null||reference===undefined||reference==='';if(missingPrice||form.elements.paymentReason.value==='review_required'){const n=Number(form.elements.received.value.replace(',','.')),mode=n===0?'unpaid':'partial';void send('defer',mode);return;}void send('full');};
   form.onsubmit=e=>{e.preventDefault();if(incomplete)confirmIncomplete();else void send('full');};
   form.querySelector('[data-quick-different]').onclick=confirmIncomplete;
   if(frozen){for(const b of form.querySelectorAll('button'))b.hidden=true;const retry=document.createElement('button');retry.type='button';retry.className='button button--secondary';retry.textContent='Consultar resultado / reintentar el mismo cierre';retry.onclick=()=>void send(frozen.p_mode);form.append(retry);status.textContent='Existe un cierre enviado. Consulta su resultado; no registres un nuevo cobro.';retry.focus();}else{preview();paid.focus();}
  }catch(e){body.textContent=message(e);element.querySelector('[data-quick-close]').focus();}
 }
 return Object.freeze({open,execute,message});
})();
