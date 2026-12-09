/* 0077 provisional reviews are declarations, never receivable balances. */
"use strict";
window.ElaraCollectionReviews=(()=>{
 const scope=()=>JSON.stringify([window.ElaraAuth?.getCurrentUser?.()?.id,window.ElaraAuth?.getCurrentUser?.()?.appSessionId,window.ElaraAuth?.getActiveContext?.()]);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=(n,c)=>n===null||n===undefined?'No establecido':new Intl.NumberFormat('es-ES',{style:'currency',currency:c||'EUR'}).format(Number(n));
 const admin=()=>['superadmin','administrativo'].includes(window.ElaraAuth?.getActiveContext?.());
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
   const c=await rpc('get_collection_review_resolution_context',{p_case_id:id});if(c?.contract!=='0078'||c.case_id!==id)throw Error('contract');
   const h=await rpc('get_collection_review_resolution_history',{p_case_id:id});if(h?.contract!=='0078')throw Error('contract');
   body.innerHTML=`<section class="new-customer-form__section"><h3>${esc(c.service_code)}</h3><p>Cliente ${esc(c.customer_code)} · Ejecutante ${esc(c.driver_code)}</p><p>Recibido declarado: ${esc(money(c.declared_received,c.currency))}</p><p>Pagos contabilizados: ${esc(money(c.paid,c.currency))} · Pendiente: ${esc(money(c.pending,c.currency))}</p><p>${c.pricing_status==='finalized'?'Precio definitivo: '+esc(money(c.total,c.currency)):'Precio todavía provisional: no se puede resolver financieramente.'}</p></section>`;
   if(c.status==='resolved'){if(pending()?.p_case_id===id)remember(null);const label={confirm_debt:'Deuda confirmada.',link_payments:'Pagos contabilizados vinculados.',no_debt:'Sin deuda.'}[c.resolution?.decision]||'';body.insertAdjacentHTML('beforeend',`<p role="status">Expediente resuelto. ${label}</p><p>${esc(h.resolutions?.[0]?.reason)}</p>`);return;}
   const choices=[['confirm_debt','Confirmar deuda',c.can_confirm_debt],['link_payments','Vincular pagos contabilizados',c.can_link_payments],['no_debt','Resolver sin deuda',c.can_no_debt]].filter(x=>x[2]);
   const frozen=pending();
   if(frozen&&frozen.p_case_id!==id){body.insertAdjacentHTML('beforeend','<p role="status">Hay una resolución de otro expediente pendiente de comprobar. Revísala antes de iniciar otra.</p>');return;}
   body.insertAdjacentHTML('beforeend',`<form data-review-form><label class="field">Decisión<select name="decision" required>${choices.map(x=>`<option value="${x[0]}">${x[1]}</option>`).join('')}</select></label><label class="field">Motivo<textarea name="reason" minlength="10" maxlength="1000" required></textarea></label><label class="checkbox-field"><input name="confirm" type="checkbox" required> Confirmo la resolución indicada, sin registrar un nuevo cobro.</label><p role="status" tabindex="-1" data-review-status></p><div class="modal__actions"><button class="button button--primary" type="submit" ${choices.length?'':'disabled'}>Confirmar resolución</button><button type="button" class="button button--secondary" data-review-reconcile hidden>Comprobar resultado / reintentar la misma solicitud</button></div></form>`);
   const form=body.querySelector('form'),status=body.querySelector('[data-review-status]'),retry=body.querySelector('[data-review-reconcile]');let request=frozen;
   const lock=()=>{for(const n of form.querySelectorAll('input,textarea,select,button'))n.disabled=e.busy||Boolean(request)&&n!==retry||n.type==='submit'&&!choices.length;retry.hidden=!request;};
   const success=result=>{if(result?.contract!=='0078'||result.case_id!==id||result.status!=='resolved'||!result.resolution_id)throw Error('uncertain');remember(null);request=null;body.innerHTML='<h3 tabindex="-1">Resolución confirmada</h3><p role="status">Se ha resuelto el expediente. No se ha registrado ningún nuevo cobro.</p>';body.querySelector('h3').focus();window.dispatchEvent(new window.CustomEvent('elara:service-admin-confirmed'));};
   const known=err=>['22023','23514','23505','40001','42501','28000'].includes(err?.code);
   const run=async reconcile=>{if(e.busy||!valid())return;if(!request){if(!form.reportValidity()||!form.elements.confirm.checked)return;request={p_case_id:id,p_expected_version:c.version,p_request_key:window.crypto.randomUUID(),p_decision:form.elements.decision.value,p_reason:form.elements.reason.value.trim()};try{remember(request);}catch{request=null;status.textContent='No se puede conservar la solicitud de forma segura. No se ha enviado.';return;}}
    e.busy=true;lock();try{if(reconcile){const r=await rpc('get_collection_review_resolution_receipt',{p_case_id:id,p_request_key:request.p_request_key});if(r?.status==='confirmed'){success(r.result);return;}if(r?.status!=='not_found')throw Error('uncertain');}
     success(await rpc('resolve_collection_review_case',request));
    }catch(err){if(!valid())return;if(known(err)){remember(null);request=null;status.textContent=err.code==='40001'?'Los datos han cambiado. Cierra y vuelve a abrir para revisarlos. No se ha aplicado esta resolución.':'No se ha podido resolver con los datos y permisos actuales. No se ha aplicado esta resolución.';form.querySelector('[type=submit]').disabled=true;}else{status.textContent='Resultado pendiente de comprobar. No envíes otra resolución; conserva esta misma solicitud.';}}
    finally{e.busy=false;if(valid()&&body.contains(form)){lock();if(!request&&status.textContent)form.querySelector('[type=submit]').disabled=true;}}
   };
   form.onsubmit=ev=>{ev.preventDefault();void run(false);};retry.onclick=()=>void run(true);lock();if(!choices.length&&!request)status.textContent='Falta precio definitivo o conciliación. El expediente permanece pendiente.';if(request)status.textContent='Existe una solicitud enviada pendiente de comprobar.';form.elements.decision.focus();
  }catch{if(valid())body.textContent='La revisión no está disponible. No se ha enviado ninguna resolución.';}
 }
 async function mount(host,isCurrent=()=>true){
  if(!host)return;const previous=host.querySelector('[data-collection-reviews]');if(previous){window.clearTimeout(previous.reviewTimer);previous.remove();}
  const box=document.createElement('section');box.dataset.collectionReviews='';box.className='new-customer-form__section';host.append(box);
  const owner=scope(),client=window.ElaraSupabase?.client,valid=()=>box.isConnected&&owner===scope()&&client===window.ElaraSupabase?.client&&isCurrent();
  box.refreshReview=()=>{if(valid())void mount(host,isCurrent);};
  const schedule=()=>{if(!valid()||!['superadmin','administrativo'].includes(window.ElaraAuth?.getActiveContext?.()))return;box.reviewTimer=window.setTimeout(()=>{if(!valid())return;if(document.visibilityState==='hidden'){schedule();return;}box.refreshReview();},10000);box.reviewTimer?.unref?.();};
  box.innerHTML='<h3>Pendientes de revisión</h3><p role="status">Consultando declaraciones de cobro…</p>';
  try{
   if(!['superadmin','administrativo'].includes(window.ElaraAuth?.getActiveContext?.()))throw Error();
   const rows=[],ids=new Set(),states=new Map();let offset=0,capable=true;
   for(;;){
    const r=await client.rpc('get_collection_review_cases',{p_offset:offset,p_limit:100});if(!valid())return;
    if(r.error||r.data?.contract!=='0077'||!Array.isArray(r.data.items))throw Error();
    for(const row of r.data.items){if(row.status!=='pending_review'||!row.id||ids.has(row.id))throw Error();ids.add(row.id);rows.push(row);}
    if(r.data.items.length){const st=await client.rpc('get_collection_review_resolution_states',{p_case_ids:r.data.items.map(x=>x.id)});if(!valid())return;if(st.error?.code==='PGRST202')capable=false;else{if(st.error||st.data?.contract!=='0078'||!Array.isArray(st.data.items)||st.data.items.length!==r.data.items.length)throw Error();for(const x of st.data.items){if(!r.data.items.some(y=>y.id===x.case_id)||states.has(x.case_id)||!['resolved','pending_review'].includes(x.status))throw Error();states.set(x.case_id,x);}}}
    if(r.data.items.length<100)break;offset+=100;
   }
   if(!valid())return;
   box.innerHTML='<h3>Pendientes de revisión</h3><p>Declaraciones del conductor. No constituyen deuda confirmada ni se suman al importe exigible.</p>'+
    (rows.filter(r=>states.get(r.id)?.status!=='resolved').length?rows.filter(r=>states.get(r.id)?.status!=='resolved').map(r=>`<article class="incident-item"><div class="incident-item__content"><strong>${esc(r.service_code)}</strong><small>Cliente ${esc(r.customer_code)} · Conductor ${esc(r.driver_code)}</small><span>Pendiente de revisión · ${r.declaration==='partial'?'Cobro parcial declarado':'No cobrado'}</span><small>Recibido declarado: ${esc(money(r.declared_received,r.currency_code))}</small><small>Pagos contabilizados: ${esc(money(r.accounted_paid,r.currency_code))}</small><small>Referencia ${r.reference_kind==='final'?'definitiva':'prevista'}: ${esc(money(r.reference_amount,r.currency_code))}</small><span>${esc(r.reason)}</span>${r.receivable_id?'<small>Existe una deuda financiera vinculada; no sumar este expediente.</small>':''}${capable?`<button type="button" class="button button--secondary" data-review-open="${esc(r.id)}">Revisar</button>`:''}</div></article>`).join(''):'<p role="status">Sin declaraciones pendientes de revisión.</p>')+
    (rows.some(r=>states.get(r.id)?.status==='resolved')?`<details><summary>Historial de expedientes resueltos</summary>${rows.filter(r=>states.get(r.id)?.status==='resolved').map(r=>`<p>${esc(r.service_code)} · Resuelto <button type="button" class="button button--secondary" data-review-open="${esc(r.id)}">Ver resolución</button></p>`).join('')}</details>`:'');
   for(const b of box.querySelectorAll('[data-review-open]'))b.onclick=()=>void open(b.dataset.reviewOpen,b);
  }catch{if(valid())box.innerHTML='<h3>Pendientes de revisión</h3><p role="status">La consulta de declaraciones no está disponible. Actualiza para volver a consultar; no se ha modificado ningún cobro.</p>';}
  finally{schedule();}
 }
 window.addEventListener('focus',()=>document.querySelectorAll('[data-collection-reviews]').forEach(x=>x.refreshReview?.()));
 window.addEventListener('elara:service-admin-confirmed',()=>document.querySelectorAll('[data-collection-reviews]').forEach(x=>x.refreshReview?.()));
 window.addEventListener('elara:auth-session-updated',()=>{if(editor){editor.busy=false;editor.close();}document.querySelectorAll('[data-collection-reviews]').forEach(x=>{window.clearTimeout(x.reviewTimer);x.remove();});});
 return Object.freeze({mount,open});
})();
