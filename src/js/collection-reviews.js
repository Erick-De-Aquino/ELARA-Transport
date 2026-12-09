/* 0077 provisional reviews are declarations, never receivable balances. */
"use strict";
window.ElaraCollectionReviews=(()=>{
 const scope=()=>JSON.stringify([window.ElaraAuth?.getCurrentUser?.()?.id,window.ElaraAuth?.getCurrentUser?.()?.appSessionId,window.ElaraAuth?.getActiveContext?.()]);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=(n,c)=>n===null||n===undefined?'No establecido':new Intl.NumberFormat('es-ES',{style:'currency',currency:c||'EUR'}).format(Number(n));
 async function mount(host,isCurrent=()=>true){
  if(!host)return;const previous=host.querySelector('[data-collection-reviews]');if(previous){window.clearTimeout(previous.reviewTimer);previous.remove();}
  const box=document.createElement('section');box.dataset.collectionReviews='';box.className='new-customer-form__section';host.append(box);
  const owner=scope(),client=window.ElaraSupabase?.client,valid=()=>box.isConnected&&owner===scope()&&client===window.ElaraSupabase?.client&&isCurrent();
  box.refreshReview=()=>{if(valid())void mount(host,isCurrent);};
  const schedule=()=>{if(!valid()||!['superadmin','administrativo'].includes(window.ElaraAuth?.getActiveContext?.()))return;box.reviewTimer=window.setTimeout(()=>{if(!valid())return;if(document.visibilityState==='hidden'){schedule();return;}box.refreshReview();},10000);box.reviewTimer?.unref?.();};
  box.innerHTML='<h3>Pendientes de revisión</h3><p role="status">Consultando declaraciones de cobro…</p>';
  try{
   if(!['superadmin','administrativo'].includes(window.ElaraAuth?.getActiveContext?.()))throw Error();
   const rows=[],ids=new Set();let offset=0;
   for(;;){
    const r=await client.rpc('get_collection_review_cases',{p_offset:offset,p_limit:100});if(!valid())return;
    if(r.error||r.data?.contract!=='0077'||!Array.isArray(r.data.items))throw Error();
    for(const row of r.data.items){if(row.status!=='pending_review'||!row.id||ids.has(row.id))throw Error();ids.add(row.id);rows.push(row);}
    if(r.data.items.length<100)break;offset+=100;
   }
   if(!valid())return;
   box.innerHTML='<h3>Pendientes de revisión</h3><p>Declaraciones del conductor. No constituyen deuda confirmada ni se suman al importe exigible.</p>'+
    (rows.length?rows.map(r=>`<article class="incident-item"><div class="incident-item__content"><strong>${esc(r.service_code)}</strong><small>Cliente ${esc(r.customer_code)} · Conductor ${esc(r.driver_code)}</small><span>Pendiente de revisión · ${r.declaration==='partial'?'Cobro parcial declarado':'No cobrado'}</span><small>Recibido declarado: ${esc(money(r.declared_received,r.currency_code))}</small><small>Pagos contabilizados: ${esc(money(r.accounted_paid,r.currency_code))}</small><small>Referencia ${r.reference_kind==='final'?'definitiva':'prevista'}: ${esc(money(r.reference_amount,r.currency_code))}</small><span>${esc(r.reason)}</span>${r.receivable_id?'<small>Existe una deuda financiera vinculada; no sumar este expediente.</small>':''}</div></article>`).join(''):'<p role="status">Sin declaraciones pendientes de revisión.</p>');
  }catch{if(valid())box.innerHTML='<h3>Pendientes de revisión</h3><p role="status">La consulta de declaraciones no está disponible. Actualiza para volver a consultar; no se ha modificado ningún cobro.</p>';}
  finally{schedule();}
 }
 window.addEventListener('focus',()=>document.querySelectorAll('[data-collection-reviews]').forEach(x=>x.refreshReview?.()));
 window.addEventListener('elara:service-admin-confirmed',()=>document.querySelectorAll('[data-collection-reviews]').forEach(x=>x.refreshReview?.()));
 window.addEventListener('elara:auth-session-updated',()=>document.querySelectorAll('[data-collection-reviews]').forEach(x=>{window.clearTimeout(x.reviewTimer);x.remove();}));
 return Object.freeze({mount});
})();
