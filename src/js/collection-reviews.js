/* 0077 provisional reviews are declarations, never receivable balances. */
"use strict";
window.ElaraCollectionReviews=(()=>{
 let help=null;
 const closeHelp=()=>{if(!help)return;const {box,opener,owner}=help;help=null;box.remove();if(owner===scope()&&opener?.isConnected)opener.focus();};
 function showHelp(opener){closeHelp();if(!admin())return;const box=document.createElement('div');box.className='modal-backdrop';box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-labelledby','collection-help-title');box.innerHTML='<section class="modal modal--wizard"><header class="modal__header"><div><h2 id="collection-help-title">Alertas administrativas</h2></div><div class="modal__header-actions"><button class="button button--compact button--muted" type="button">Cerrar</button></div></header><div class="modal__body modal__body--summary modal__body--wizard service-summary new-customer-form"><section class="new-customer-form__section"><h3 class="modal__section-title">Incidencia administrativa</h3><p>Situación operativa comunicada que requiere atención. Conserva su propio seguimiento.</p></section><section class="new-customer-form__section"><h3 class="modal__section-title">Declaración pendiente de revisión</h3><p>Impago o cobro parcial declarado. No es una deuda confirmada ni acredita efectivo recibido.</p></section><section class="new-customer-form__section"><h3 class="modal__section-title">Deuda confirmada pendiente de cobro</h3><p>Saldo exigible contabilizado en una CxC. Desaparece del seguimiento cuando una lectura válida confirma que está saldada; su historial permanece.</p></section><p>Un expediente y su CxC vinculada no se suman como dos deudas. Cobro, custodia, rendición y comisión son conceptos independientes.</p></div></section>';document.body.append(box);help={box,opener,owner:scope()};const close=box.querySelector('button');close.onclick=closeHelp;box.onclick=e=>{if(e.target===box)closeHelp();};box.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();closeHelp();}if(e.key==='Tab'){e.preventDefault();close.focus();}};close.focus();}
 const automationReason=code=>({final_price_required:"Precio definitivo",fiscal_validation_required:"Validaci\u00f3n fiscal del precio",declared_cash_not_accounted:"Acreditar el efectivo declarado",declaration_payment_conflict:"Conciliar declaraci\u00f3n y pagos",previous_payment_requires_review:"Revisar pagos anteriores",payment_reconciliation_required:"Conciliar pagos y custodia",financial_operation_in_progress:"Otra operaci\u00f3n financiera en curso"}[code]||"Revisar coherencia financiera");
 const scope=()=>JSON.stringify([window.ElaraAuth?.getCurrentUser?.()?.id,window.ElaraAuth?.getCurrentUser?.()?.appSessionId,window.ElaraAuth?.getActiveContext?.()]);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=(n,c)=>n===null||n===undefined?'No establecido':new Intl.NumberFormat('es-ES',{style:'currency',currency:c||'EUR'}).format(Number(n));
 const admin=()=>['superadmin','administrativo'].includes(window.ElaraAuth?.getActiveContext?.());
 const receiptWhen=(result,evidence)=>{const at=result?.receipt_time?.lower_bound||evidence?.received_at;if(!at||!Number.isFinite(Date.parse(at)))return 'Fecha conservada en el pago original';return new Intl.DateTimeFormat('es-ES',{dateStyle:'short',timeStyle:result?.receipt_time?.precision==='exact'?'medium':'short',timeZone:'Europe/Madrid'}).format(new Date(at))+' Europe/Madrid';};
 let editor=null;
 const storageKey=()=> 'elara-review-resolution:'+scope();
 const pending=()=>{try{return JSON.parse(window.sessionStorage.getItem(storageKey())||'null');}catch{return null;}};
 const remember=v=>{if(v)window.sessionStorage.setItem(storageKey(),JSON.stringify(v));else window.sessionStorage.removeItem(storageKey());};
 async function open(id,opener){
  if(!admin()||editor?.busy)return;
  if(editor)editor.close();
  const owner=scope(),client=window.ElaraSupabase?.client,box=document.createElement('div');box.className='modal-backdrop';box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-labelledby','collection-review-title');
  box.innerHTML='<section class="modal modal--summary modal--wizard"><header class="modal__header"><h2 id="collection-review-title">Revisar cobro pendiente</h2><button type="button" class="button button--muted" data-review-close>Cerrar</button></header><div class="modal__body modal__body--summary new-customer-form" data-review-body><p role="status">Consultando…</p></div></section>';document.body.append(box);
  const e={busy:false,close:()=>{if(e.busy)return;box.remove();if(editor===e)editor=null;if(owner===scope()&&opener?.isConnected)opener.focus();}};editor=e;
  const valid=()=>editor===e&&box.isConnected&&owner===scope()&&client===window.ElaraSupabase?.client&&admin(),body=box.querySelector('[data-review-body]');
  box.querySelector('[data-review-close]').onclick=e.close;
  box.querySelector('[data-review-close]').focus();
  box.addEventListener('keydown',ev=>{if(ev.key==='Escape'){ev.preventDefault();e.close();}if(ev.key==='Tab'){const nodes=[...box.querySelectorAll('button,input,textarea,select')].filter(n=>!n.disabled&&!n.hidden);const first=nodes[0],last=nodes.at(-1);if(ev.shiftKey&&document.activeElement===first){ev.preventDefault();last.focus();}else if(!ev.shiftKey&&document.activeElement===last){ev.preventDefault();first.focus();}}});
  const rpc=async(name,args)=>{const r=await client.rpc(name,args);if(!valid())throw Error('scope');if(r.error)throw r.error;return r.data;};
  try{
   let c=await rpc('get_collection_review_resolution_context',{p_case_id:id});if(c?.contract!=='0078'||c.case_id!==id)throw Error('contract');
   let cash=null;
   if(window.ElaraAuth?.getActiveContext?.()==='superadmin'){
    try{const r=await client.rpc('get_collection_review_cash_context',{p_case_id:id});if(!valid())return;if(r.error)throw r.error;if(r.data?.cash_contract!=='0079'||r.data.case_id!==id)throw Error('contract');cash=r.data;c=cash;}catch{cash=null;}
   }
   const h=await rpc('get_collection_review_resolution_history',{p_case_id:id});if(h?.contract!=='0078')throw Error('contract');
   body.innerHTML=`<section class="new-customer-form__section"><h3>${esc(c.service_code)}</h3><p>Cliente ${esc(c.customer_code)} · Ejecutante ${esc(c.driver_code)}</p><p>Recibido declarado: ${esc(money(c.declared_received,c.currency))}</p><p>Pagos contabilizados: ${esc(money(c.paid,c.currency))} · Pendiente: ${esc(money(c.pending,c.currency))}</p><p>${c.pricing_status==='finalized'?'Precio definitivo: '+esc(money(c.total,c.currency)):'Precio todavía provisional: no se puede resolver financieramente.'}</p></section>`;
   if(c.status==='resolved'){if(pending()?.p_case_id===id)remember(null);const label={confirm_debt:'Deuda confirmada.',link_payments:'Pagos contabilizados vinculados.',no_debt:'Sin deuda.',credit_cash:'Efectivo acreditado; custodia del receptor registrada.'}[c.resolution?.decision]||'';body.insertAdjacentHTML('beforeend',`<p role="status">Expediente resuelto. ${label}</p><p>${esc(h.resolutions?.[0]?.reason)}</p>${c.resolution?.contract==='0079'?`<p>Pago ${esc(c.resolution.payment_code)} · Movimiento ${esc(c.resolution.cash_movement_code)}</p><p>Receptor ${esc(c.resolution.receiver_name)} · Custodia ${esc(c.resolution.cash_account_name)}</p><p>Recepción: ${esc(receiptWhen(c.resolution,cash?.cash_evidence))}</p><p>Precisión de recepción: ${esc(c.resolution.receipt_time?.precision)} · Registro administrativo: ${esc(c.resolution.recorded_at)}</p><p>${esc(cash?.cash_evidence?.evidence||'Evidencia conservada en auditoría.')}</p>`:''}`);return;}
   const choices=[['confirm_debt','Confirmar deuda',c.can_confirm_debt],['link_payments','Vincular pagos contabilizados',c.can_link_payments],['no_debt','Resolver sin deuda',c.can_no_debt],['credit_cash','Acreditar efectivo realmente recibido',cash?.accounts?.length&&(cash.can_credit_cash||cash.completed_payments?.some(p=>p.method==='cash'&&cash.accounts.some(a=>a.id===p.cash_account_id)))]].filter(x=>x[2]);
   if(cash?.status==='pending_review'&&!cash.accounts?.length)body.insertAdjacentHTML('beforeend','<p role="status">No hay una custodia personal activa compatible. La acreditación requiere revisión; no se creará una cuenta automáticamente.</p>');
   const frozen=pending();
   if(frozen&&frozen.p_case_id!==id){body.insertAdjacentHTML('beforeend','<p role="status">Hay una resolución de otro expediente pendiente de comprobar. Revísala antes de iniciar otra.</p>');return;}
   body.insertAdjacentHTML('beforeend',`<form data-review-form><label class="field">Decisión<select name="decision" required>${choices.map(x=>`<option value="${x[0]}">${x[1]}</option>`).join('')}</select></label><fieldset data-cash-fields hidden disabled><legend>Efectivo recibido · registro retrospectivo</legend><p>Ejecutante: ${esc(cash?.executing_driver_name||c.driver_code)}. La recepción y la rendición son operaciones diferentes.</p><label class="field">Recepción<select name="cash_mode"><option value="new_cash" ${cash?.can_credit_cash?'':'disabled'}>Efectivo todavía no contabilizado</option>${(cash?.completed_payments||[]).filter(p=>p.method==='cash'&&p.cash_account_id).map(p=>`<option value="${esc(p.id)}">Vincular ${esc(p.code)} · ${esc(money(p.amount,c.currency))}</option>`).join('')}</select></label><label class="field">Receptor y custodia<select name="cash_account" required><option value="">Selecciona al receptor real</option>${(cash?.accounts||[]).map(a=>`<option value="${esc(a.id)}">${esc(a.receiver)} · ${esc(a.label)}</option>`).join('')}</select></label><div data-cash-new><label class="field">Importe realmente recibido<input name="cash_amount" type="number" min="0.01" max="${esc(c.pending)}" step="0.01" value="${esc(c.pending)}" required></label><label class="field">Fecha del cobro · Europe/Madrid<input name="cash_date" type="date" required></label><label class="field">Precisión<select name="cash_precision"><option value="minute">Minuto declarado</option><option value="exact">Instante con segundos acreditados</option></select></label><label class="field">Hora efectiva<input name="cash_time" type="time" step="60" required></label><small>Con precisión de minuto, :00 representa su límite inferior; no segundos observados. No fue un anticipo.</small></div><label class="field">Evidencia de recepción<textarea name="cash_evidence" minlength="10" maxlength="1000" required></textarea></label>${cash?.payment_ids?.length?'<label class="field">Conciliación con pagos ya contabilizados<textarea name="cash_reconciliation" minlength="10" maxlength="1000" required></textarea></label>':''}</fieldset><label class="field"><span data-review-reason-label>Motivo</span><textarea name="reason" minlength="10" maxlength="1000" required></textarea></label><label class="checkbox-field"><input name="confirm" type="checkbox" required> <span data-review-confirm-label>Confirmo la resolución indicada, sin registrar un nuevo cobro.</span></label><p role="status" tabindex="-1" data-review-status></p><div class="modal__actions"><button class="button button--primary" type="submit" ${choices.length?'':'disabled'}>Confirmar resolución</button><button type="button" class="button button--secondary" data-review-reconcile hidden>Comprobar resultado / reintentar la misma solicitud</button></div></form>`);
   const form=body.querySelector('form'),status=body.querySelector('[data-review-status]'),retry=body.querySelector('[data-review-reconcile]');let request=frozen;
   const syncCash=()=>{
    const active=form.elements.decision.value==='credit_cash',field=form.querySelector('[data-cash-fields]'),linked=active&&form.elements.cash_mode.value!=='new_cash';
    field.hidden=!active;field.disabled=!active||e.busy||Boolean(request);
    for(const n of field.querySelectorAll('input,select,textarea'))n.disabled=!active||e.busy||Boolean(request)||linked&&['cash_amount','cash_date','cash_time','cash_precision'].includes(n.name);
    form.querySelector('[data-cash-new]').hidden=linked;
    if(linked){const p=cash.completed_payments.find(p=>p.id===form.elements.cash_mode.value);form.elements.cash_account.value=p?.cash_account_id||'';form.elements.cash_account.disabled=true;}
    form.elements.cash_time.step=form.elements.cash_precision.value==='exact'?'1':'60';
    form.querySelector('[data-review-reason-label]').textContent=active?'Motivo / conciliación de la declaración':'Motivo';
    form.querySelector('[data-review-confirm-label]').textContent=active?'Confirmo la recepción acreditada, su receptor y su custodia, sin duplicar pagos.':'Confirmo la resolución indicada, sin registrar un nuevo cobro.';
   };
   if(cash&&!cash.can_credit_cash&&cash.completed_payments?.length)form.elements.cash_mode.value=cash.completed_payments.find(p=>p.method==='cash'&&p.cash_account_id)?.id||'new_cash';
   form.elements.decision.onchange=syncCash;form.elements.cash_mode.onchange=syncCash;form.elements.cash_precision.onchange=syncCash;
   const lock=()=>{for(const n of form.querySelectorAll('input,textarea,select,button'))n.disabled=e.busy||Boolean(request)&&n!==retry||n.type==='submit'&&!choices.length;retry.hidden=!request;syncCash();};
   const success=result=>{if(!['0078','0079'].includes(result?.contract)||result.case_id!==id||result.status!=='resolved'||!result.resolution_id)throw Error('uncertain');remember(null);request=null;body.innerHTML='<h3 tabindex="-1">Resolución confirmada</h3><p role="status">'+(result.contract==='0079'?(result.mode==='new_cash'?'Efectivo acreditado una sola vez en la custodia del receptor.':'Pago existente vinculado, sin otro ingreso.'):'Se ha resuelto el expediente. No se ha registrado ningún nuevo cobro.')+'</p>'+(result.contract==='0079'?'<p>Pago '+esc(result.payment_code)+' · Movimiento '+esc(result.cash_movement_code)+' · Saldo pendiente '+esc(money(result.pending,c.currency))+'</p>':'');body.querySelector('h3').focus();window.dispatchEvent(new window.CustomEvent('elara:service-admin-confirmed'));};
   const known=err=>['22023','23514','23505','40001','42501','28000'].includes(err?.code);
   const run=async reconcile=>{if(e.busy||!valid())return;if(!request){if(!form.reportValidity()||!form.elements.confirm.checked)return;request={p_case_id:id,p_expected_version:c.version,p_request_key:window.crypto.randomUUID(),p_decision:form.elements.decision.value,p_reason:form.elements.reason.value.trim()};if(form.elements.decision.value==='credit_cash'){
      try{if(!cash)throw Error('La acreditación no está disponible.');const mode=form.elements.cash_mode.value==='new_cash'?'new_cash':'link_existing',account=cash.accounts.find(a=>a.id===form.elements.cash_account.value);if(!account)throw Error('Selecciona una custodia válida para el receptor.');let received=null;
       if(mode==='new_cash'){if(typeof window.serviceAdminMadridInstant!=='function')throw Error('La conversión horaria no está disponible.');const time=form.elements.cash_time.value,precision=form.elements.cash_precision.value;if(precision==='exact'&&!/^\d{2}:\d{2}:\d{2}$/.test(time))throw Error('Indica los segundos acreditados.');const minute=window.serviceAdminMadridInstant(form.elements.cash_date.value,time.slice(0,5));received=new Date(Date.parse(minute)+(precision==='exact'?Number(time.slice(6))*1000:0)).toISOString();}
       request={p_case_id:id,p_expected_version:c.version,p_request_key:request.p_request_key,p_details:{mode,amount:mode==='new_cash'?form.elements.cash_amount.value:null,cash_account_id:account.id,receiver_person_id:account.person_id,received_at:received,precision:mode==='new_cash'?form.elements.cash_precision.value:null,timezone:'Europe/Madrid',evidence:form.elements.cash_evidence.value.trim(),reason:form.elements.reason.value.trim(),payment_ids:cash.payment_ids,reconciliation:form.elements.cash_reconciliation?.value.trim()||null,existing_payment_id:mode==='link_existing'?form.elements.cash_mode.value:null}};
      }catch(err){request=null;status.textContent=err.message;return;}
     }try{remember(request);}catch{request=null;status.textContent='No se puede conservar la solicitud de forma segura. No se ha enviado.';return;}}
    e.busy=true;lock();try{if(reconcile){const r=await rpc('get_collection_review_resolution_receipt',{p_case_id:id,p_request_key:request.p_request_key});if(r?.status==='confirmed'){success(r.result);return;}if(r?.status!=='not_found')throw Error('uncertain');}
     success(await rpc(request.p_details?'credit_collection_review_cash':'resolve_collection_review_case',request));
    }catch(err){if(!valid())return;if(known(err)){remember(null);request=null;status.textContent=err.code==='40001'?'Los datos han cambiado. Cierra y vuelve a abrir para revisarlos. No se ha aplicado esta resolución.':'No se ha podido resolver con los datos y permisos actuales. No se ha aplicado esta resolución.';form.querySelector('[type=submit]').disabled=true;}else{status.textContent='Resultado pendiente de comprobar. No envíes otra resolución; conserva esta misma solicitud.';}}
    finally{e.busy=false;if(valid()&&body.contains(form)){lock();if(!request&&status.textContent)form.querySelector('[type=submit]').disabled=true;}}
   };
   form.onsubmit=ev=>{ev.preventDefault();void run(false);};retry.onclick=()=>void run(true);lock();if(!choices.length&&!request)status.textContent='Falta precio definitivo o conciliación. El expediente permanece pendiente.';if(request)status.textContent='Existe una solicitud enviada pendiente de comprobar.';form.elements.decision.focus();
  }catch{if(valid())body.textContent='La revisión no está disponible. No se ha enviado ninguna resolución.';}
 }
 // Keep nodes, focus and expanded history while refreshing data.
 function patch(parent,markup){
  const focused=parent.contains(document.activeElement)?document.activeElement:null;
  const template=document.createElement('div');template.innerHTML=markup;
  const key=n=>n.nodeType===1?(n.getAttribute('data-review-key')||n.getAttribute('data-debt-key')):null;
  const children=(a,b)=>{let cursor=a.firstChild;for(const desired of [...b.childNodes]){
   const k=key(desired);let current=k?[...a.childNodes].find(n=>key(n)===k):cursor;
   if(!current||current.nodeType!==desired.nodeType||current.nodeName!==desired.nodeName||key(current)!==k){current=desired.cloneNode(true);a.insertBefore(current,cursor);}
   else{if(current!==cursor)a.insertBefore(current,cursor);if(current.nodeType===3){if(current.nodeValue!==desired.nodeValue)current.nodeValue=desired.nodeValue;}else{
    for(const attr of [...current.attributes])if(!(current.tagName==='DETAILS'&&attr.name==='open')&&!desired.hasAttribute(attr.name))current.removeAttribute(attr.name);
    for(const attr of [...desired.attributes])if(!(current.tagName==='DETAILS'&&attr.name==='open')&&current.getAttribute(attr.name)!==attr.value)current.setAttribute(attr.name,attr.value);
    children(current,desired);
   }}cursor=current.nextSibling;
  }while(cursor){const next=cursor.nextSibling;cursor.remove();cursor=next;}};
  children(parent,template);
  if(focused?.isConnected&&document.activeElement!==focused)focused.focus({preventScroll:true});
 }
 async function mount(host,isCurrent=()=>true,options={}){
  if(!host)return;const previous=host.querySelector('[data-collection-reviews]');
  if(previous?.reviewOwner===scope()&&previous.reviewClient===window.ElaraSupabase?.client){previous.reviewCurrent=isCurrent;return previous.refreshReview();}
  if(previous){window.clearTimeout(previous.reviewTimer);previous.reviewHelpButton?.remove();previous.remove();}if(!admin())return;
  const box=document.createElement('section');box.dataset.collectionReviews='';box.className='new-customer-form__section';host.append(box);
  box.reviewOwner=scope();box.reviewClient=window.ElaraSupabase?.client;box.reviewCurrent=isCurrent;
  const owner=scope(),client=box.reviewClient,valid=()=>box.isConnected&&owner===scope()&&client===window.ElaraSupabase?.client&&admin()&&box.reviewCurrent();
  box.innerHTML='<div data-review-content><h3>Declaraciones pendientes de revisión</h3><p role="status">Consultando declaraciones de cobro…</p></div><p data-review-warning role="status" hidden></p>'+(options.receivables?'<div data-debt-content><h3>Deudas confirmadas pendientes de cobro</h3><p role="status">Consultando deudas confirmadas…</p></div><p data-debt-warning role="status" hidden></p>':'');
  const reviewBox=box.querySelector('[data-review-content]'),debtBox=box.querySelector('[data-debt-content]');let ticket=0,reviewGood=false,debtGood=false;
  const warning=(selector,failed,good)=>{const n=box.querySelector(selector);n.hidden=!failed;n.textContent=failed?(good?'No se ha podido actualizar. Se conserva el último resultado; podría estar desactualizado.':'La consulta no está disponible. Actualiza para volver a consultar.'):'';};
  const schedule=()=>{window.clearTimeout(box.reviewTimer);if(!valid())return;box.reviewTimer=window.setTimeout(()=>{if(!valid())return;if(document.visibilityState==='hidden'){schedule();return;}void box.refreshReview();},10000);box.reviewTimer?.unref?.();};
  box.refreshReview=async()=>{
   if(!valid()){if(owner!==scope()||client!==window.ElaraSupabase?.client){window.clearTimeout(box.reviewTimer);box.reviewHelpButton?.remove();box.remove();}return;}
   const request=++ticket;window.clearTimeout(box.reviewTimer);const current=()=>valid()&&request===ticket;
   const loadReviews=async()=>{
    const rows=[],ids=new Set(),states=new Map();let offset=0,capable=true;
    for(;;){const r=await client.rpc('get_collection_review_cases',{p_offset:offset,p_limit:100});if(!current())return null;
     if(r.error||r.data?.contract!=='0077'||!Array.isArray(r.data.items))throw Error();
     for(const row of r.data.items){if(row.status!=='pending_review'||!row.id||ids.has(row.id))throw Error();ids.add(row.id);rows.push(row);}
     if(r.data.items.length){const st=await client.rpc('get_collection_review_resolution_states',{p_case_ids:r.data.items.map(x=>x.id)});if(!current())return null;if(st.error?.code==='PGRST202')capable=false;else{if(st.error||st.data?.contract!=='0078'||!Array.isArray(st.data.items)||st.data.items.length!==r.data.items.length)throw Error();for(const x of st.data.items){if(!r.data.items.some(y=>y.id===x.case_id)||states.has(x.case_id)||!['resolved','pending_review'].includes(x.status))throw Error();states.set(x.case_id,x);}}}
     if(r.data.items.length){const auto=await client.rpc('get_collection_review_automation',{p_case_ids:r.data.items.map(x=>x.id)});if(!current())return null;
      if(auto.error&&auto.error.code!=='PGRST202')throw Error();
      if(!auto.error){if(auto.data?.contract!=='0082'||!Array.isArray(auto.data.items))throw Error();for(const x of auto.data.items){const row=rows.find(y=>y.id===x.case_id);if(!row)throw Error();row.automation=x.result;}}
     }
     if(r.data.items.length<100)break;offset+=100;
    }return {rows,states,capable};
   };
   const loadDebts=async()=>{
    const op=window.ElaraOperationalData;if(!op?.readAll||!op.isOperationalRecord)throw Error();
    const rows=await op.readAll('v_admin_receivable_overview','receivable_id');if(!current())return null;if(!Array.isArray(rows))throw Error();const seen=new Set(),result=[];
    for(const row of rows){if(!op.isOperationalRecord(row))continue;if(!row.receivable_id||seen.has(row.receivable_id))throw Error();seen.add(row.receivable_id);
     if(!['open','overdue','partial','paid','cancelled','written_off'].includes(row.status)||!/^\d+(?:\.\d{1,2})?$/.test(String(row.pending_amount)))throw Error();
     if(['open','overdue','partial'].includes(row.status)&&Number(row.pending_amount)>0)result.push(row);
    }return result.sort((a,b)=>String(a.due_at||'9999').localeCompare(String(b.due_at||'9999'))||String(a.receivable_id).localeCompare(String(b.receivable_id)));
   };
   const [reviewResult,debtResult]=await Promise.allSettled([loadReviews(),debtBox?loadDebts():Promise.resolve(null)]);
   if(!current()){if(owner!==scope()||client!==window.ElaraSupabase?.client){box.reviewHelpButton?.remove();box.remove();}return;}
   const debts=debtResult.status==='fulfilled'?debtResult.value:null;
   if(reviewResult.status==='fulfilled'&&reviewResult.value){const {rows,states,capable}=reviewResult.value;
   const markup='<h3>Declaraciones pendientes de revisión</h3>'+
    (rows.filter(r=>states.get(r.id)?.status!=='resolved').length?rows.filter(r=>states.get(r.id)?.status!=='resolved').map(r=>`<article class="incident-item" data-review-key="${esc(r.id)}"><div class="incident-item__content"><strong>${esc(r.service_code)}</strong><small>Cliente ${esc(r.customer_code)} · Conductor ${esc(r.driver_code)}</small><span>Pendiente de revisión · ${r.declaration==='partial'?'Cobro parcial declarado':'No cobrado'}</span><small>Recibido declarado: ${esc(money(r.declared_received,r.currency_code))}</small><small>Pagos contabilizados: ${esc(money(r.accounted_paid,r.currency_code))}</small><small>Referencia ${r.reference_kind==='final'?'definitiva':'prevista'}: ${esc(money(r.reference_amount,r.currency_code))}</small><span>${esc(r.reason)}</span>${r.automation?.blocked_reason?`<small>Validación pendiente: ${esc(automationReason(r.automation.blocked_reason))}</small>`:''}${r.receivable_id?`<small>Vinculado a CxC ${esc(debts?.find(d=>d.receivable_id===r.receivable_id)?.human_code||'existente')}; saldo en deudas confirmadas. No sumar esta declaración.</small>`:''}${capable?`<button type="button" class="button button--secondary" data-review-open="${esc(r.id)}">Revisar</button>`:''}</div></article>`).join(''):'<p role="status">Sin declaraciones pendientes de revisión.</p>')+
    (rows.some(r=>states.get(r.id)?.status==='resolved')?`<details><summary>Historial de expedientes resueltos</summary>${rows.filter(r=>states.get(r.id)?.status==='resolved').map(r=>`<p>${esc(r.service_code)} · Resuelto <button type="button" class="button button--secondary" data-review-open="${esc(r.id)}">Ver resolución</button></p>`).join('')}</details>`:'');

    patch(reviewBox,markup);reviewGood=true;
    for(const b of reviewBox.querySelectorAll('[data-review-open]'))b.onclick=()=>{if(valid())void open(b.dataset.reviewOpen,b);};
   }
   if(reviewResult.status==='rejected'&&!reviewGood)patch(reviewBox,'<h3>Declaraciones pendientes de revisión</h3>');
   warning('[data-review-warning]',reviewResult.status==='rejected',reviewGood);
   if(debtBox){if(debts){patch(debtBox,'<h3>Deudas confirmadas pendientes de cobro</h3>'+(debts.length?debts.map(r=>`<article class="incident-item" data-debt-key="${esc(r.receivable_id)}"><div class="incident-item__content"><strong>${esc(r.human_code)} · ${esc(r.service_human_code)}</strong><span>${esc(r.customer_display_name||r.customer_human_code||'Cliente no disponible')}</span><span>Deuda confirmada pendiente de cobro · ${esc(money(r.pending_amount,r.currency_code))}</span><button type="button" class="button button--compact button--muted" data-debt-open="${esc(r.receivable_id)}">Ver cuenta por cobrar</button></div></article>`).join(''):'<p role="status">Sin deudas confirmadas pendientes de cobro.</p>'));debtGood=true;
     for(const b of debtBox.querySelectorAll('[data-debt-open]'))b.onclick=()=>{if(valid())window.ElaraReceivables?.navigateToReceivable?.(b.dataset.debtOpen);};
    }if(debtResult.status==='rejected'&&!debtGood)patch(debtBox,'<h3>Deudas confirmadas pendientes de cobro</h3>');warning('[data-debt-warning]',debtResult.status==='rejected',debtGood);
   }schedule();
  };const actions=host.querySelector('.incident-panel-actions');if(actions){const helpButton=document.createElement('button');helpButton.type='button';helpButton.className='button button--compact button--muted';helpButton.setAttribute('aria-label','Información sobre alertas administrativas');helpButton.dataset.collectionHelp='';helpButton.textContent='ⓘ';helpButton.onclick=()=>{if(valid())showHelp(helpButton);};actions.insertBefore(helpButton,actions.querySelector('#incidents-history-action'));box.reviewHelpButton=helpButton;}return box.refreshReview();
 }
 window.addEventListener('focus',()=>document.querySelectorAll('[data-collection-reviews]').forEach(x=>x.refreshReview?.()));
 window.addEventListener('elara:service-admin-confirmed',()=>document.querySelectorAll('[data-collection-reviews]').forEach(x=>x.refreshReview?.()));
 window.addEventListener('elara:auth-session-updated',()=>{if(editor){editor.busy=false;editor.close();}document.querySelectorAll('[data-collection-reviews]').forEach(x=>{window.clearTimeout(x.reviewTimer);x.reviewHelpButton?.remove();x.remove();});});
 window.addEventListener('elara:auth-session-updated',closeHelp);
 return Object.freeze({mount,open});
})();
