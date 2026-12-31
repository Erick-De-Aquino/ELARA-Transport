/* 0050 cash-only financial close. Backend owns balances, receipts and custody.
 * Session storage is only a retry envelope; all financial facts come from RPC receipts.
 */
"use strict";
window.ElaraFinancialClose = (() => {
  const attempts=new Map(); let writing=false,dialog=null;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const uuid=v=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v||'');
  const auth=()=>window.ElaraAuth;
  const actor=()=>auth()?.getCurrentUser?.()?.supabaseUserId || auth()?.getCurrentUser?.()?.id;
  const isAdmin=()=>['administrativo','superadmin'].includes(auth()?.getActiveContext?.());
  async function rpc(name,args){const response=await window.ElaraSupabase.client.rpc(name,args);if(response?.error)throw Object.assign(new Error(response.error.message||'Operación rechazada.'),{code:response.error.code});if(!response||response.data==null)throw Error('Respuesta remota no confirmada.');return response.data;}
  const context=id=>rpc('get_service_financial_close_context',{p_service_id:id});
  function key(){if(window.crypto?.randomUUID)return window.crypto.randomUUID();const b=window.crypto?.getRandomValues?.(new Uint8Array(16));if(!b)throw Error('Generador seguro no disponible.');b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;}
  const journalKey=id=>`elara.0050.retry/${actor()}/${auth()?.getActiveContext?.()}/${id}`;
  function restore(id){
    let raw;try{raw=window.sessionStorage.getItem(journalKey(id));}catch(_){throw Error('No se puede conservar el intento. Habilita almacenamiento de sesión antes de cobrar.');}
    if(!raw)return null;
    try{const a=JSON.parse(raw),p=JSON.parse(a.sent);if(a.actor!==actor()||a.context!==auth()?.getActiveContext?.()||a.id!==id||!uuid(a.key)||p.p_request_key!==a.key||!['driver','admin','receivable'].includes(a.kind)||
      (a.kind==='receivable'&&!p.p_financial?p.p_receivable_id!==a.receivableId:p.p_service_id!==id))throw Error();return {...a,result:null,busy:false,operationalDone:false,refreshPending:false,recovered:true};}
    catch(_){throw Error('Intento de cobro ambiguo. Revisar estado del cobro: conserva esta sesión; no se permite otro intento.');}
  }
  function persist(a){
    const current=restore(a.id);if(current&&current.key!==a.key)throw Error('Existe otro intento pendiente. Revisar estado del cobro antes de continuar.');
    window.sessionStorage.setItem(journalKey(a.id),JSON.stringify({kind:a.kind,id:a.id,receivableId:a.receivableId,actor:a.actor,context:a.context,key:a.key,sent:a.sent}));
  }
  function forgetAttempt(a){
    check(a);window.sessionStorage.removeItem(journalKey(a.id));
    for(const [cachedKey,cached] of attempts)if(cached.id===a.id&&cached.actor===a.actor&&cached.context===a.context)attempts.delete(cachedKey);
  }
  function operation(kind,id,receivableId=null){if(!['driver','admin','receivable'].includes(kind)||!uuid(id)||!actor())throw Error('Operación o sesión no válida.');return restore(id)||{kind,id,receivableId,actor:actor(),context:auth().getActiveContext(),key:null,sent:null,result:null,busy:false,operationalDone:false,refreshPending:false};}
  function check(a){if(a.isCurrent&&!a.isCurrent())throw Error('La vista cambió. Vuelve a consultar la cuenta antes de cobrar.');if(a.actor!==actor()||a.context!==auth()?.getActiveContext?.())throw Error('La sesión/contexto cambió. Vuelve a la misma sesión y revisa el intento.');if(a.kind==='driver'?auth().getActiveContext()!=='conductor':!isAdmin())throw Error('Contexto no autorizado.');}
  function args(a,v,c){
    if(c.pricing_status!=='finalized')throw Error('Precio pendiente de Administración. El cierre financiero está bloqueado.');
    if(v.expectedPending!==undefined&&Number(v.expectedPending)!==Number(c.pending_amount)||v.expectedTotal!==undefined&&Number(v.expectedTotal)!==Number(c.total_amount))throw Object.assign(Error('La deuda o el precio cambiaron. Revisa los valores actualizados y confirma de nuevo.'),{code:'40001'});
    if(v.useCredit===true||v.different===true){
      const credit=window.ElaraCustomerCredit;
      if(v.useCredit===true&&v.creditVersion!==c.customer_credit?.version)throw Object.assign(Error('El saldo del cliente cambió. Actualiza el formulario y confirma de nuevo.'),{code:'40001'});
      const p=credit.preview(c.pending_amount,c.customer_credit,v.useCredit===true,v.different===true?v.amount:null);
      if(credit.cents(p.cash)>0n&&a.kind!=='driver'&&!uuid(v.account))throw Error('Selecciona la cuenta central/administrativa receptora.');
      if(!a.key)a.key=key();
      return {p_service_id:a.id,p_request_key:a.key,...(a.kind==='driver'?{}:{p_cash_account_id:credit.cents(p.cash)>0n?v.account:null}),p_financial:credit.financial(p,c.customer_credit,v.useCredit===true,v.different===true,v.reason)};
    }
    if(a.kind==='driver'&&v.cashAmount!==undefined&&!c.no_charge){
      const amount=Number(v.cashAmount),pending=Number(c.pending_amount);
      if(String(v.cashAmount).trim()===''||!Number.isFinite(amount)||amount<0||Math.abs(amount*100-Math.round(amount*100))>1e-7)throw Error('Introduce un importe válido con un máximo de dos decimales.');
      if(amount>pending)throw Error('El efectivo supera el saldo pendiente. Se requiere revisión administrativa.');
      if(v.expectedPending!==pending||c.financial_close==='resolved')throw Error('El saldo o el cierre ha cambiado. Cierra y vuelve a consultar antes de confirmar.');
      v={...v,amount,result:amount===0?'unpaid':amount===pending?'full':'partial'};
    }
    const result=c.no_charge?'no_charge':v.result,amount=result==='full'?Number(c.pending_amount):['unpaid','no_charge'].includes(result)?0:Number(v.amount),reason=String(v.reason||'').trim()||null;
    if(!['full','partial','unpaid','no_charge'].includes(result)||!Number.isFinite(amount)||amount<0||Math.abs(amount*100-Math.round(amount*100))>1e-7||
      (result==='full'&&amount<=0)||(result==='partial'&&(amount<=0||amount>=Number(c.pending_amount)))||((result==='partial'||result==='unpaid')&&!reason))throw Error('Revisa importe y motivo obligatorio.');
    if(!a.key)a.key=key();
    const p={p_payment_result:result,p_amount_received:amount,p_request_key:a.key,p_reason_code:reason,p_notes:String(v.notes||'').trim()||null};
    if(a.kind==='receivable')p.p_receivable_id=a.receivableId;else p.p_service_id=a.id;
    if(a.kind!=='driver'){if(!['unpaid','no_charge'].includes(result)&&!uuid(v.account))throw Error('Selecciona la cuenta central/administrativa receptora.');p.p_cash_account_id=result==='no_charge'?null:v.account||null;}
    return p;
  }
  async function execute(a,values,refresh=async()=>{},onOperationalComplete=async()=>{}){
    if(writing||a.busy)throw Error('Ya hay una operación en curso.');writing=true;a.busy=true;
    try{
      check(a);
      if(!a.result){
        const c=await context(a.id);check(a);
        if(a.recovered){
          const frozen=JSON.parse(a.sent),receipt=await rpc(frozen.p_financial?'get_customer_collection_receipt_0110':'get_financial_close_receipt',{p_service_id:a.id,p_request_key:a.key});check(a);
          if(receipt.status===(frozen.p_financial?'confirmed':'applied')){
            const p=JSON.parse(a.sent),r=receipt.result;
            if(p.p_financial?!creditReceipt(r,p,a.id):r?.service_id!==a.id||r.financial_close!=='resolved'||r.payment_result!==p.p_payment_result||Number(r.amount_received)!==p.p_amount_received)throw Error('Recibo incompatible. Revisar estado del cobro; no se permite otro intento.');
            a.result=r;a.operationalDone=true;
            try{await refresh(r);a.refreshPending=false;}catch(_){a.refreshPending=true;}
            return {result:r,refreshPending:a.refreshPending};
          }
          if(receipt.status!=='not_found')throw Error('Estado del intento ambiguo. Revisar estado del cobro.');
        }
        // Freeze the payload BEFORE completing; a retry never recalculates the received amount.
        if(!a.sent)a.sent=JSON.stringify(args(a,values,c));
        persist(a);
        if(a.kind==='driver'&&c.operational_status!=='completed'){
          if(c.operational_status!=='in_progress')throw Error('El servicio no está listo para finalizar.');
          try{await rpc('advance_driver_service_progress',{p_service_id:a.id,p_target_stage:'finished'});}
          catch(error){const recovered=await context(a.id);if(recovered.operational_status!=='completed')throw error;}
          a.operationalDone=true;
        }else a.operationalDone=c.operational_status==='completed';
        if(!a.operationalDone)throw Error('Completa primero el servicio mediante el flujo del conductor.');
        if(a.kind==='driver'&&!a.operationalRefreshed){
          try{await onOperationalComplete();a.operationalRefreshed=true;}catch(_){a.operationalRefreshed=false;}
        }
        check(a);
        const name=JSON.parse(a.sent).p_financial?(a.kind==='driver'?'close_driver_service_credit_0110':'close_admin_service_credit_0110'):a.kind==='driver'?'close_driver_service_financial':a.kind==='receivable'?'collect_receivable_cash':'close_admin_service_financial';
        a.rejected=false;
        let result;
        try{result=await rpc(name,JSON.parse(a.sent));}catch(error){a.rejected=['22023','23503','23514','42501','28000','0A000','40001'].includes(error.code);throw error;}
        const sent=JSON.parse(a.sent),paid=Number(result?.paid_amount),pending=Number(result?.pending_amount),total=Number(result?.total_amount);
        if(sent.p_financial?!creditReceipt(result,sent,a.id):!result||result.service_id!==a.id||result.financial_close!=='resolved'||result.payment_result!==sent.p_payment_result||Number(result.amount_received)!==sent.p_amount_received||
          ![paid,pending,total].every(Number.isFinite)||paid<0||pending<0||Math.abs(paid+pending-total)>0.001||
          (sent.p_amount_received>0&&(!uuid(result.payment_id)||!uuid(result.cash_movement_id))))throw Error('Respuesta financiera no confirmada; conserva este intento.');
        a.result=result;
      }
      try{await refresh(a.result);a.refreshPending=false;}catch(_){a.refreshPending=true;}
      return {result:a.result,refreshPending:a.refreshPending};
    }finally{writing=false;a.busy=false;}
  }
  async function reconfirmChangedContext(a,error,reopen){
    if(error.code!=='40001'||a.sent&&!a.rejected)return false;
    if(a.sent){
      const sent=JSON.parse(a.sent),receipt=await rpc(sent.p_financial?'get_customer_collection_receipt_0110':'get_financial_close_receipt',{p_service_id:a.id,p_request_key:a.key});
      if(receipt.status!=='not_found')return false;
    }
    forgetAttempt(a);await reopen();
    const status=dialog?.element?.querySelector('[data-financial-status]');
    if(status)status.textContent='Los saldos cambiaron. Se han actualizado los valores; revísalos y confirma de nuevo expresamente. No se ha registrado este intento.';
    return true;
  }
  function creditReceipt(r,p,id){
    try{const x=window.ElaraCustomerCredit.cents,f=p.p_financial;
      return r?.contract==='0110'&&r.service_id===id&&r.financial_close==='resolved'&&uuid(r.receipt_id)&&
        x(r.amount_received)===x(f.cash_received)&&x(r.paid_amount)+x(r.pending_amount)===x(r.total_amount)&&
        x(r.credit_applied)<=x(f.expected_pending)&&(!f.use_credit?x(r.credit_applied)===0n:true)&&
        x(r.pending_amount)===(x(f.expected_pending)>x(r.credit_applied)+x(f.cash_received)?x(f.expected_pending)-x(r.credit_applied)-x(f.cash_received):0n)&&
        (f.different||x(r.credit_applied)+x(f.cash_received)===x(f.expected_pending))&&
        x(r.credit_generated)===(x(f.cash_received)>x(f.expected_pending)-x(r.credit_applied)?x(f.cash_received)-(x(f.expected_pending)-x(r.credit_applied)):0n)&&
        (x(f.cash_received)===0n||uuid(r.payment_id)&&uuid(r.cash_movement_id))&&
        (x(r.credit_applied)===0n||uuid(r.credit_payment_id));
    }catch{return false;}
  }
  async function reload(a){
    check(a);a.latestContext=await context(a.id);
    if(a.kind==='driver'){
      await window.ElaraDriver?.refreshFinancialClose?.({finance:true});
    }else{
      const op=window.ElaraOperationalData;
      await Promise.all([op.readAll('v_admin_receivable_overview','receivable_id'),op.readRpc('get_admin_cash_movements')]);
      if(a.kind==='receivable'||(a.kind==='admin'&&a.isCurrent))await (window.ElaraReceivables?.refreshReceivables?.() ?? window.ElaraReceivables?.showReceivables?.());else await window.ElaraServices?.showServices?.();
    }
  }
  function reset(){if(dialog?.attempt?.busy)return;const previous=dialog;dialog=null;previous?.cleanup?.();previous?.element.remove();/* uncertain receipts remain keyed by actor */}
  const money=(value,currency)=>new Intl.NumberFormat('es-ES',{style:'currency',currency}).format(Number(value));
  function driverSummary(c){
    const facts=c.collection_summary;
    if(facts)return window.ElaraCustomerCredit.summary({price:c.total_amount,applied:facts.credit_applied,cash:facts.cash_received,pending:c.pending_amount,balance:c.customer_credit?.available??facts.credit_remaining??'0.00',generated:facts.credit_generated});
    return '<dl class="credit-0110-summary"><div><dt>Precio definitivo</dt><dd>'+esc(money(c.total_amount,c.currency_code))+'</dd></div><div><dt>Total satisfecho del servicio</dt><dd>'+esc(money(c.paid_amount,c.currency_code))+'</dd></div><div><dt>Importe pendiente</dt><dd>'+esc(money(c.pending_amount,c.currency_code))+'</dd></div></dl>';
  }
  const collectionStatus=c=>Number(c.pending_amount)>0?'Pendiente de cobro por Administración.':'Servicio completamente pagado.';
  function showDriverDetail(element,body,c){element.querySelector('h2').textContent='Detalle del cobro';body.innerHTML=driverSummary(c)+'<p>'+collectionStatus(c)+'</p>';}

  const paymentResultLabel=value=>({full:'Cobro completo',partial:'Cobro parcial',unpaid:'Sin cobro',no_charge:'Sin importe a cobrar'}[value]||'Cobro registrado');
  function paymentHistory(c){return (c.payments||[]).length?'<div class="credit-0110-payments">'+c.payments.map((p,i)=>'<div><span>Pago '+(i+1)+' · '+esc(({completed:'Completado',pending:'Pendiente',cancelled:'Anulado',reversed:'Revertido'}[p.status]||'Estado no disponible'))+'</span><strong>'+esc(money(p.amount,c.currency_code))+'</strong><small>Referencia: '+esc(p.human_code||p.reference||p.payment_id)+'</small></div>').join('')+'</div>':'<p>Sin pagos registrados.</p>';}
  function presentPaidDetail(element,body,form,c){element.querySelector('h2').textContent='Detalle del cobro';form.hidden=true;const detail=body.querySelector('[data-financial-summary]');if(detail?.tagName==='DETAILS')detail.open=true;const status=document.createElement('p');status.textContent=collectionStatus(c);body.append(status);}
  function mountDriverDialog(element,a){
    const previousFocus=document.activeElement,overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    const dismiss=()=>{if(!a.busy)reset();};
    element.querySelector('[data-financial-dismiss]').onclick=dismiss;
    element.querySelector('[data-financial-dismiss]').classList.add('button','button--secondary');
    const keyboard=event=>{
      if(event.key==='Escape'){event.preventDefault();dismiss();}
      if(event.key!=='Tab')return;
      const nodes=[...element.querySelectorAll('button,input,textarea,select,summary')].filter(n=>!n.disabled&&!n.hidden&&!n.closest('[hidden]')&&(!n.closest('details:not([open])')||n.matches('summary'))&&(typeof n.getClientRects!=='function'||n.getClientRects().length>0));
      const first=nodes[0],last=nodes[nodes.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    };
    element.addEventListener('keydown',keyboard);
    dialog.cleanup=()=>{element.removeEventListener('keydown',keyboard);document.body.style.overflow=overflow;const target=previousFocus?.isConnected?previousFocus:document.querySelector(`[data-financial-kind="driver"][data-financial-id="${a.id}"]`);target?.focus();};
    element.querySelector('[data-financial-dismiss]').focus();
  }
  function driverCashForm(element,body,a,c,isCurrent){
    const frozen=a.sent?JSON.parse(a.sent):null,identity=window.ElaraDriver?.financialServiceIdentity?.(a.id);
    body.innerHTML=`<p class="panel__eyebrow">${esc(identity?.number||a.id)}</p><h3>${esc(identity?.customer||'Cliente sin identificar')}</h3>
      <div data-financial-summary>${driverSummary(c)}</div><p>Confirma únicamente el efectivo que has recibido. El precio lo establece Administración.</p>
      <form data-financial-form>${window.ElaraCustomerCredit.fields(c.customer_credit)}${field('amount','Importe recibido en efectivo','number',frozen?.p_financial?.cash_received??frozen?.p_amount_received??c.pending_amount)}
      <button type="button" class="button button--secondary" data-credit-different>Pago diferente</button>
      <p data-financial-pending aria-live="polite"></p>
      <div data-cash-reason hidden>${field('reason','Motivo del importe pendiente','text',frozen?.p_reason_code||'')}<label>Observaciones (opcional)<textarea name="notes" maxlength="2000">${esc(frozen?.p_notes||'')}</textarea></label></div>
      <label class="cash-close-confirm"><input type="checkbox" name="confirmed"><span data-cash-attestation>Confirmo que he recibido el efectivo indicado y que los datos son correctos.</span></label>
      <p data-financial-status role="status" aria-live="polite"></p><button class="button button--primary" type="submit">Confirmar recepción de efectivo</button></form>`;
    const form=body.querySelector('form'),status=form.querySelector('[data-financial-status]'),submit=form.querySelector('[type=submit]');let different=frozen?.p_financial?.different===true;
    const update=()=>{
      const raw=form.elements.amount.value,received=Number(raw),pending=Number(c.pending_amount),valid=raw.trim()!==''&&Number.isFinite(received)&&received>=0&&Math.abs(received*100-Math.round(received*100))<1e-7;
      const short=valid&&received<pending;
      if(form.elements.useCredit?.checked===true||different){
        
        try{const p=window.ElaraCustomerCredit.preview(c.pending_amount,c.customer_credit,form.elements.useCredit?.checked===true,form.elements.amount.value);const owes=window.ElaraCustomerCredit.cents(p.pending)>0n;form.querySelector('[data-cash-reason]').hidden=!owes;form.elements.reason.required=owes;if(!owes)form.elements.reason.value='';form.querySelector('[data-financial-pending]').innerHTML=window.ElaraCustomerCredit.summary(p,different?'declared':'ordinary',true);form.querySelector('[data-cash-attestation]').textContent=window.ElaraCustomerCredit.cents(p.cash)===0n?'Confirmo la aplicación del saldo a favor sin recibir efectivo.':'Confirmo el efectivo declarado y los datos indicados.';submit.textContent=window.ElaraCustomerCredit.cents(p.cash)===0n?'Confirmar aplicación de saldo':'Confirmar recepción de efectivo';submit.disabled=!a.sent&&(!c.cash_account_ready&&window.ElaraCustomerCredit.cents(p.cash)>0n);}catch(e){form.querySelector('[data-financial-pending]').textContent=e.message;submit.disabled=!a.sent;}return;
      }
      form.querySelector('[data-cash-reason]').hidden=!short;form.elements.reason.required=short;
      form.querySelector('[data-financial-pending]').textContent=!valid?'Introduce un importe válido con un máximo de dos decimales.':received>pending?'El importe supera el saldo pendiente. Se requiere revisión administrativa.':`${received===0?'Sin cobro':short?'Cobro parcial':'Cobro completo'} · Quedará pendiente: ${money((Math.round(pending*100)-Math.round(received*100))/100,c.currency_code)}`;
      submit.disabled=!a.sent&&(!valid||received>pending||(!c.cash_account_ready&&received>0));
      if(!c.cash_account_ready)status.textContent='Administración debe preparar tu caja individual antes de registrar efectivo. Puedes declarar un impago con su motivo.';
    };
    form.querySelector('[data-credit-different]').onclick=()=>{different=true;form.elements.confirmed.checked=false;update();form.elements.amount.focus();};
    if(form.elements.useCredit)form.elements.useCredit.onchange=()=>{const p=window.ElaraCustomerCredit.preview(c.pending_amount,c.customer_credit,form.elements.useCredit.checked);if(!different)form.elements.amount.value=p.cash;form.elements.confirmed.checked=false;update();};
    form.elements.amount.oninput=()=>{form.elements.confirmed.checked=false;if(form.elements.useCredit?.checked)different=true;update();};update();
    if(frozen){form.querySelectorAll('input,textarea').forEach(n=>n.disabled=true);submit.textContent='Comprobar / reintentar el mismo registro';status.textContent='Respuesta anterior sin confirmar. Se conserva el mismo importe y la misma referencia; no registres otro cobro.';}
    else form.elements.amount.focus();
    form.onsubmit=async event=>{
      event.preventDefault();if(writing||a.busy||submit.disabled)return;
      if(!a.sent&&(!form.elements.confirmed.checked||!form.reportValidity())){status.textContent='Revisa el importe, indica el motivo si queda pendiente y confirma la recepción real.';return;}
      const values={expectedTotal:Number(c.total_amount),cashAmount:form.elements.amount.value,amount:form.elements.amount.value,expectedPending:Number(c.pending_amount),reason:form.elements.reason.value,notes:form.elements.notes.value,useCredit:form.elements.useCredit?.checked===true,creditVersion:c.customer_credit?.version,different};
      const controls=[...element.querySelectorAll('button,input,textarea')];controls.forEach(n=>n.disabled=true);status.textContent='Registrando efectivo… Espera la confirmación.';
      try{
        const outcome=await execute(a,values,()=>reload(a),()=>window.ElaraDriver?.refreshFinancialClose?.());
        body.querySelector('[data-financial-summary]').innerHTML=driverSummary(a.latestContext||outcome.result);
        form.querySelectorAll('input,textarea').forEach(n=>n.disabled=true);
        form.querySelector('.cash-close-confirm').hidden=true;
        status.textContent=outcome.refreshPending?'Recepción confirmada. La actualización de las consultas está pendiente.':'Cierre registrado. '+collectionStatus(a.latestContext||outcome.result);
        submit.textContent='Actualizar información';if(Number((a.latestContext||outcome.result).pending_amount)===0)presentPaidDetail(element,body,form,a.latestContext||outcome.result);
      }catch(error){
        try{if(await reconfirmChangedContext(a,error,()=>open('driver',a.id,null,false,isCurrent)))return;}catch(refreshError){status.textContent=refreshError.message;return;}
        status.textContent=error.message+(a.sent?' Respuesta sin confirmar: comprueba o reintenta este mismo registro.':' No se ha registrado efectivo.');
        if(!a.sent){form.querySelectorAll('input,textarea').forEach(n=>n.disabled=false);update();}
        else form.querySelectorAll('input,textarea').forEach(n=>n.disabled=true);
        if(a.rejected&&!body.querySelector('[data-financial-correct]')){
          const correct=document.createElement('button');correct.type='button';correct.dataset.financialCorrect='';correct.textContent='Revisar datos rechazados';body.append(correct);
          correct.onclick=async()=>{if(writing)return;try{const receipt=await rpc(JSON.parse(a.sent).p_financial?'get_customer_collection_receipt_0110':'get_financial_close_receipt',{p_service_id:a.id,p_request_key:a.key});if(receipt.status==='not_found')forgetAttempt(a);await open('driver',a.id,null,false,isCurrent);}catch(e){status.textContent=e.message;}};
        }
      }finally{element.querySelector('[data-financial-dismiss]').disabled=false;submit.disabled=false;submit.focus();}
    };
  }
  function field(name,label,type='text',value=''){return `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${type==='number'?'min="0" step="0.01"':''}></label>`;}
  function reviewOnly(id,message){
    const element=document.createElement('div');element.className='modal-backdrop';
    element.innerHTML='<section class="modal financial-close-modal" role="dialog" aria-modal="true" aria-labelledby="financial-review-title"><header class="modal__header"><h2 id="financial-review-title">Revisar estado del cobro</h2><button type="button" data-financial-dismiss>Cerrar</button></header><div class="modal__body" data-financial-body role="status"></div></section>';
    document.body.append(element);dialog={element};
    const body=element.querySelector('[data-financial-body]');body.textContent=message;
    element.querySelector('[data-financial-dismiss]').onclick=()=>{element.remove();if(dialog?.element===element)dialog=null;};
    const review=document.createElement('button');review.type='button';review.textContent='Revisar estado del cobro';body.append(review);
    review.onclick=async()=>{review.disabled=true;try{const c=await context(id);body.textContent=`Estado remoto: ${c.financial_close}. Pagado: ${c.paid_amount}; pendiente: ${c.pending_amount} ${c.currency_code}. ${c.last_receipt?'Existe un recibo propio aplicado.':'No se puede identificar inequívocamente el intento anterior.'} El intento local requiere revisión; no se habilita otro cobro.`;}catch(error){body.textContent=error.message;review.disabled=false;body.append(review);}};
  }
  async function open(kind,id,receivableId=null,additional=false,isCurrent=null){
    if(writing)return;
    if(dialog){if(dialog.attempt?.busy)return;reset();}
    const requestedKind=kind,requestedReceivableId=receivableId;
    const mapKey=`${actor()}/${auth()?.getActiveContext?.()}/${kind}/${id}`;
    let a;try{a=attempts.get(mapKey);if(!a){a=operation(kind,id,receivableId);attempts.set(mapKey,a);}if(isCurrent)a.isCurrent=isCurrent;check(a);}catch(error){return reviewOnly(id,error.message);}kind=a.kind;receivableId=a.receivableId;
    const element=document.createElement('div');element.className='modal-backdrop';element.id='financial-close-dialog';
    element.innerHTML='<section class="modal financial-close-modal credit-0110-presentation" role="dialog" aria-modal="true" aria-labelledby="financial-close-title"><header class="modal__header"><h2 id="financial-close-title">Cierre financiero · efectivo</h2><button type="button" class="button button--secondary" data-financial-dismiss>Cerrar</button></header><div class="modal__body" data-financial-body role="status">Consultando precio y saldo remotos…</div></section>';
    document.body.append(element);dialog={element,attempt:a};
    element.querySelector('[data-financial-dismiss]').onclick=()=>{if(!a.busy){element.remove();if(dialog?.element===element)dialog=null;}};
    if(kind==='driver'){element.querySelector('h2').textContent='Confirmar efectivo';mountDriverDialog(element,a);}
    try{
      const c=await context(id);check(a);if(!element.isConnected)return;
      a.operationalDone=c.operational_status==='completed';
      if(kind==='driver'&&a.operationalDone){try{await window.ElaraDriver?.refreshFinancialClose?.();}catch(_){/* Context above remains authoritative; no operational mutation is retried. */}}
      const body=element.querySelector('[data-financial-body]');body.removeAttribute('role');
      let recovered=null;
      if(a.sent){const p=JSON.parse(a.sent),receipt=await rpc(p.p_financial?'get_customer_collection_receipt_0110':'get_financial_close_receipt',{p_service_id:id,p_request_key:a.key});check(a);if(receipt.status===(p.p_financial?'confirmed':'applied')){if(p.p_financial?!creditReceipt(receipt.result,p,id):receipt.result?.service_id!==id||receipt.result.payment_result!==p.p_payment_result||Number(receipt.result.amount_received)!==p.p_amount_received)throw Error('Recibo incompatible; revisar estado del cobro.');recovered=receipt.result;a.result=recovered;}else if(receipt.status!=='not_found')throw Error('Estado ambiguo; revisar estado del cobro.');}
      else if(!additional&&c.last_receipt)recovered=c.last_receipt.result;
      if(recovered){
        if(kind==='driver'){showDriverDetail(element,body,c);return;}
        element.querySelector('h2').textContent='Detalle del cobro';body.innerHTML=driverSummary(c)+paymentHistory(c);const receiptStatus=document.createElement('p');receiptStatus.textContent=`${c.no_charge?'Sin importe a cobrar. ':''}${paymentResultLabel(recovered.payment_result)}. Efectivo registrado: ${money(recovered.amount_received,c.currency_code)}. Deuda actual: ${money(c.pending_amount,c.currency_code)}.`;body.append(receiptStatus);
        if(kind!=='driver'&&Number(c.pending_amount)>0){const next=document.createElement('button');next.type='button';next.textContent='Iniciar un nuevo cobro adicional sobre el saldo';body.append(next);next.onclick=async()=>{try{forgetAttempt(a);await open(requestedKind,id,requestedReceivableId,true,isCurrent);}catch(error){window.ElaraNotifications?.showToast(error.message,'error');}};}return;
      }
      if(kind==='driver'&&(c.financial_close==='resolved'||Number(c.pending_amount)===0)&&c.pricing_status==='finalized'&&!c.no_charge&&!a.sent){showDriverDetail(element,body,c);return;}
      if(Number(c.pending_amount)===0&&c.pricing_status==='finalized'&&!c.no_charge&&!a.sent){showDriverDetail(element,body,c);body.insertAdjacentHTML('beforeend',paymentHistory(c));return;}
      if(c.pricing_status!=='finalized'){
        if(kind==='driver'&&window.ElaraDriverPricing){await window.ElaraDriverPricing.render(body,id,a,()=>open('driver',id,null,false,isCurrent),()=>{try{check(a);return element.isConnected;}catch{return false;}});return;}
        body.textContent=`${c.operational_status==='completed'?'Servicio completado; cierre financiero pendiente. ':''}Precio en borrador: Administración debe finalizar el precio. No se registrará ningún cobro.`;
        if(kind==='driver'&&c.operational_status!=='completed'){
          const finish=document.createElement('button');finish.type='button';finish.textContent='Completar servicio; dejar cierre financiero pendiente';body.append(finish);
          finish.onclick=async()=>{if(writing)return;writing=true;a.busy=true;finish.disabled=true;try{check(a);await rpc('advance_driver_service_progress',{p_service_id:id,p_target_stage:'finished'});a.operationalDone=true;await window.ElaraDriver?.refreshFinancialClose?.();body.textContent='Servicio completado; cierre financiero pendiente de precio. Reabre desde Historial después de que Administración fije el precio.';}catch(error){body.textContent=(a.operationalDone?'Servicio completado; cierre financiero pendiente. Actualización de la vista pendiente. ':'Resultado operativo pendiente de comprobar. Reabre desde Historial o Servicios. ')+error.message;}finally{writing=false;a.busy=false;}};
        }return;
      }
      if(c.no_charge){
        body.textContent='Sin importe a cobrar. Resolver el cierre sin pago, movimiento de caja ni CxC.';
        const resolve=document.createElement('button');resolve.type='button';resolve.textContent=a.operationalDone?'Resolver cierre sin importe':'Finalizar servicio sin importe';body.append(resolve);
        resolve.onclick=async()=>{if(writing||a.busy)return;resolve.disabled=true;try{await execute(a,{},()=>reload(a),()=>window.ElaraDriver?.refreshFinancialClose?.());body.textContent='Sin importe a cobrar. Cierre financiero resuelto.';}catch(e){body.textContent=e.message;resolve.disabled=false;body.append(resolve);}};return;
      }
      if(kind==='driver'){driverCashForm(element,body,a,c,isCurrent);return;}
      let accounts=[];if(kind!=='driver'){const op=window.ElaraOperationalData,rows=await op.readAll('cash_accounts');op.indexRecords({cash_accounts:rows});accounts=rows.filter(r=>op.isOperationalRecord(r)&&r.status==='active'&&['central','administrative'].includes(r.account_type)&&r.currency_code===c.currency_code);}
      check(a);if(!element.isConnected)return;
      const frozen=a.sent?JSON.parse(a.sent):null;
      body.innerHTML=`<details data-financial-summary><summary>Detalle de los cobros registrados</summary>${driverSummary(c)}<div data-financial-payments>${paymentHistory(c)}</div></details>
       <p>${kind==='driver'?'El efectivo queda en tu cuenta de conductor; no entra en central.':'Cobro administrativo en la cuenta central/administrativa receptora. No utilices este flujo para efectivo bajo custodia de un conductor.'}</p>
       ${kind==='driver'&&!c.cash_account_ready?'<p>Administración debe preparar tu cuenta driver antes de registrar efectivo. No cobrado no requiere cuenta.</p>':''}
       <form data-financial-form>${window.ElaraCustomerCredit.fields(c.customer_credit)}<label>Resultado del cobro<select name="result"><option value="full">Cobrado completo</option><option value="partial">Cobrado parcialmente</option><option value="unpaid">No cobrado</option><option value="different">Pago diferente</option></select></label>
       ${field('amount','Efectivo declarado (€)','number',frozen?.p_amount_received??'')}
       <div data-financial-pending aria-live="polite"></div>${field('reason','Motivo obligatorio si parcial/no cobrado','text',frozen?.p_reason_code||'')}
       <details class="credit-0110-notes"><summary>Observaciones (opcional)</summary><label>Observaciones<textarea name="notes" maxlength="2000">${esc(frozen?.p_notes||'')}</textarea></label></details>
       ${kind==='driver'?'':`<label>Cuenta receptora<select name="account"><option value="">Selecciona…</option>${accounts.map(r=>`<option value="${esc(r.id)}">${esc(r.name)} · ${esc(r.account_type==='central'?'Caja central':'Caja administrativa')}</option>`).join('')}</select></label>`}
       ${kind!=='driver'&&!accounts.length?'<p role="status">No hay cuentas centrales o administrativas admisibles en esta lectura. No registres el cobro en otra caja; revisa disponibilidad y permisos con Administración.</p>':''}
       <p data-financial-status role="status" aria-live="polite">${a.operationalDone?(c.financial_close==='resolved'?'Cierre inicial registrado; cobro adicional sobre el saldo.':'Servicio completado; cierre financiero pendiente.'):''}</p>
       <button type="submit" class="button button--primary">${c.operational_status==='completed'?'Registrar / reintentar cierre financiero':'Finalizar servicio y registrar cierre'}</button></form>`;
      const form=body.querySelector('form'),status=form.querySelector('[data-financial-status]');
      if(frozen){form.elements.result.value=frozen.p_financial?'different':frozen.p_payment_result;if(form.elements.account)form.elements.account.value=frozen.p_cash_account_id||'';}
      const update=()=>{
        const mode=form.elements.result.value,use=form.elements.useCredit?.checked===true,extended=use||mode==='different',submit=form.querySelector('[type=submit]');
        form.elements.amount.disabled=!['partial','different'].includes(mode)||Boolean(a.sent);form.elements.amount.closest('label').hidden=!['partial','different'].includes(mode);
        try{
          let cash,owes;
          if(extended){const p=window.ElaraCustomerCredit.preview(c.pending_amount,c.customer_credit,use,mode==='full'?null:mode==='unpaid'?'0.00':form.elements.amount.value);cash=window.ElaraCustomerCredit.cents(p.cash);owes=window.ElaraCustomerCredit.cents(p.pending)>0n;form.querySelector('[data-financial-pending]').innerHTML=window.ElaraCustomerCredit.summary(p,mode==='full'?'ordinary':'declared',true);}
          else{const received=mode==='full'?Number(c.pending_amount):mode==='unpaid'?0:Number(form.elements.amount.value);if(!Number.isFinite(received)||received<0||received>Number(c.pending_amount)||mode==='partial'&&(received<=0||received>=Number(c.pending_amount)))throw Error('Revisa el importe del cobro.');cash=window.ElaraCustomerCredit.cents(received.toFixed(2));owes=mode!=='full';form.querySelector('[data-financial-pending]').innerHTML='<dl class="credit-0110-summary"><div><dt>Deuda actual antes del cobro</dt><dd>'+esc(money(c.pending_amount,c.currency_code))+'</dd></div><div><dt>Efectivo '+(mode==='full'?'a recibir':'declarado')+'</dt><dd>'+esc(money(received,c.currency_code))+'</dd></div><div><dt>Pendiente tras este cobro</dt><dd>'+esc(money((Number(c.pending_amount)-received).toFixed(2),c.currency_code))+'</dd></div></dl>';}
          form.elements.reason.closest('label').hidden=!owes;form.elements.reason.required=owes;if(!owes)form.elements.reason.value='';
          const account=form.elements.account;if(account){account.closest('label').hidden=cash===0n;account.required=cash>0n;account.disabled=cash===0n||Boolean(a.sent);}
          submit.disabled=!a.sent&&(cash>0n&&account&&!uuid(account.value)||owes&&!form.elements.reason.value.trim());
          if(!a.sent)status.textContent=submit.disabled?(cash>0n&&account&&!uuid(account.value)?'Selecciona la cuenta receptora del efectivo.':'Indica el motivo del importe pendiente.'):'';
        }catch(error){form.querySelector('[data-financial-pending]').textContent=error.message;submit.disabled=!a.sent;}
      };
      if(form.elements.useCredit)form.elements.useCredit.onchange=update;
      form.elements.result.onchange=update;form.elements.amount.oninput=update;if(form.elements.account)form.elements.account.onchange=update;form.elements.reason.oninput=update;update();
      if(a.sent)form.querySelectorAll('input,select,textarea').forEach(el=>el.disabled=true);
      form.onsubmit=async event=>{
        event.preventDefault();if(writing||a.busy||form.querySelector('[type=submit]').disabled)return;
        const values={result:form.elements.result.value,amount:form.elements.result.value==='unpaid'?'0.00':form.elements.amount.value,reason:form.elements.reason.value,notes:form.elements.notes.value,account:form.elements.account?.value,useCredit:form.elements.useCredit?.checked===true,creditVersion:c.customer_credit?.version,expectedPending:Number(c.pending_amount),expectedTotal:Number(c.total_amount),different:['different','partial','unpaid'].includes(form.elements.result.value)&&form.elements.useCredit?.checked===true||form.elements.result.value==='different'};
        const controls=[...element.querySelectorAll('button,input,select,textarea')];controls.forEach(el=>el.disabled=true);status.textContent='Esperando confirmación remota…';
        try{const result=await execute(a,values,()=>reload(a),()=>window.ElaraDriver?.refreshFinancialClose?.());const current=a.latestContext||a.result;status.textContent=result.refreshPending?'Cierre confirmado; actualización pendiente. Reintenta para actualizar solo lecturas.':`Cierre confirmado. Pendiente actual: ${current.pending_amount} ${current.currency_code}.`;const summary=body.querySelector('[data-financial-summary]');if(summary)summary.innerHTML=(summary.tagName==='DETAILS'?'<summary>Detalle de los cobros registrados</summary>':'')+driverSummary(current)+'<div data-financial-payments>'+paymentHistory(current)+'</div>';const payments=body.querySelector('[data-financial-payments]');if(payments&&current.payments)payments.innerHTML=paymentHistory(current);form.querySelector('[type="submit"]').textContent='Actualizar lectura';if(Number(current.pending_amount)===0)presentPaidDetail(element,body,form,current);}
        catch(error){try{if(await reconfirmChangedContext(a,error,()=>open(requestedKind,id,requestedReceivableId,false,isCurrent)))return;}catch(refreshError){status.textContent=refreshError.message;return;}status.textContent=`${a.operationalDone?'Servicio completado; cierre financiero pendiente. ':''}${error.message} ${a.sent?'Reintenta este mismo intento; no registres otro cobro sin revisar el resultado.':''}`;}
        finally{
          controls.filter(el=>el.tagName==='BUTTON').forEach(el=>el.disabled=false);
          if(!a.sent){controls.forEach(el=>el.disabled=false);update();}
          if(a.rejected&&!body.querySelector('[data-financial-correct]')){
            const correct=document.createElement('button');correct.type='button';correct.dataset.financialCorrect='';correct.textContent='Corregir datos del intento rechazado';body.append(correct);
            correct.onclick=async()=>{if(writing)return;try{const receipt=await rpc(JSON.parse(a.sent).p_financial?'get_customer_collection_receipt_0110':'get_financial_close_receipt',{p_service_id:id,p_request_key:a.key});if(receipt.status!=='not_found')return open(kind,id,receivableId,false,isCurrent);forgetAttempt(a);await open(requestedKind,id,requestedReceivableId,false,isCurrent);}catch(error){status.textContent=error.message;}};
          }
        }
      };
    }catch(error){if(element.isConnected){const body=element.querySelector('[data-financial-body]');body.textContent=error.message;const review=document.createElement('button');review.type='button';review.textContent='Revisar estado del cobro';body.append(review);review.onclick=()=>{attempts.delete(mapKey);void open(kind,id,receivableId).catch(e=>window.ElaraNotifications?.showToast(e.message,'error'));};}}
  }
  // Eligibility is read from the existing scoped/RLS-protected operational client.
  async function canProvisionDriver(driver){
    if(!isAdmin()||!driver||driver.administrative_status!=='active'||driver.inactive_at)return false;
    const op=window.ElaraOperationalData;
    if(!op.isOperationalRecord(driver))return false;
    const accounts=await op.readAll('cash_accounts','id',{column:'driver_id',values:[driver.id]});
    // Inactive accounts require separate review in the existing contract as well.
    return !accounts.some(a=>a.driver_id===driver.id);
  }
  let provisioning=false;
  async function provisionDriver(id,button){
    if(provisioning||writing)return;
    provisioning=true;
    const user=()=>JSON.stringify([actor(),auth()?.getCurrentUser?.()?.appSessionId,auth()?.getActiveContext?.()]);
    const expected=user(),route=window.location?.hash,view=document.getElementById('colaboradores');
    const current=()=>user()===expected&&window.location?.hash===route&&isAdmin()&&view&&!view.hidden&&button?.isConnected&&!button.closest('[hidden]');
    let element,observer,invalidate,confirmed=false;
    if(button)button.disabled=true;
    try{
      if(!current())throw Error('Contexto administrativo no válido.');
      const op=window.ElaraOperationalData;
      await op.loadIdentity({tables:['persons','drivers']});
      const driver=op.getCollection('drivers').find(d=>d.id===id);
      if(!await canProvisionDriver(driver))throw Error('Cuenta existente o conductor no elegible. Reabre la ficha para revisar.');
      if(!current())return;
      element=document.createElement('div');element.className='modal-backdrop';
      element.innerHTML='<section class="modal financial-close-modal" role="dialog" aria-modal="true" aria-labelledby="driver-provision-title"><header class="modal__header"><h2 id="driver-provision-title">Preparar cuenta de efectivo</h2></header><div class="modal__body"><p data-provision-identity></p><p>Se solicitará una cuenta individual EUR, con saldo inicial cero. Esta acción no traslada fondos. La integridad financiera debe comprobarse mediante las lecturas y auditorías correspondientes.</p><p role="status" aria-live="polite"></p><div class="modal__actions"><button type="button" data-provision-cancel>Cancelar</button><button type="button" data-provision-confirm>Confirmar preparación</button></div></div></section>';
      element.querySelector('[data-provision-identity]').textContent=(driver.human_code||id)+' · '+op.personName(driver.person_id);
      document.body.append(element);
      await new Promise(resolve=>{
        const cancel=()=>{element.remove();resolve();};
        invalidate=()=>{if(!current()){if(writing)element.remove();else cancel();}};
        window.addEventListener('hashchange',invalidate);
        window.addEventListener('elara:auth-session-updated',invalidate);
        if(window.MutationObserver){observer=new window.MutationObserver(invalidate);observer.observe(view,{attributes:true,childList:true,subtree:true});observer.observe(button.closest('#collaborator-detail-modal'),{attributes:true,childList:true,subtree:true});}
        element.querySelector('[data-provision-cancel]').onclick=cancel;
        element.onclick=e=>{if(e.target===element)cancel();};
        element.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();cancel();}else if(e.key==='Tab'){const buttons=[...element.querySelectorAll('button')];const target=e.shiftKey?buttons[0]:buttons[buttons.length-1];if(document.activeElement===target){e.preventDefault();buttons[e.shiftKey?buttons.length-1:0].focus();}}};
        element.querySelector('[data-provision-confirm]').onclick=async()=>{
          if(writing)return;
          if(!current()){cancel();return;}
          writing=true;
          element.onclick=null;element.onkeydown=e=>{e.stopPropagation();if(e.key==='Tab'||e.key==='Escape')e.preventDefault();};
          for(const b of element.querySelectorAll('button'))b.disabled=true;
          const status=element.querySelector('[role="status"]');status.textContent='Esperando confirmación del servidor…';
          try{
            await op.loadIdentity({tables:['persons','drivers']});
            if(!await canProvisionDriver(op.getCollection('drivers').find(d=>d.id===id)))throw Error('Cuenta existente o conductor no elegible.');
            if(!current())throw Error('La sesión o la ficha cambió.');
            const result=await rpc('provision_driver_cash_account',{p_driver_id:id});
            if(!uuid(result))throw Error('Respuesta no confirmada; consulta la cuenta y la auditoría antes de reintentar.');
            confirmed=true;
            if(current()){
              button.remove();
              try{await button.refreshDriverDetail?.();}catch(_){throw Error('Provisión confirmada; no se pudo actualizar la ficha. Reabre y verifica la cuenta y la auditoría.');}
              if(user()===expected&&view&&!view.hidden)window.ElaraNotifications?.showToast('Provisión confirmada por el servidor. Verifica la cuenta y la auditoría.','success');
            }
            element.remove();resolve();
          }catch(error){
            if(!current()){cancel();return;}
            status.textContent=error.message+' No se repetirá automáticamente la solicitud.';
            const close=element.querySelector('[data-provision-cancel]');close.disabled=false;close.textContent='Cerrar';close.onclick=cancel;
            element.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();cancel();}else if(e.key==='Tab'){e.preventDefault();close.focus();}};
          }finally{writing=false;}
        };
        element.querySelector('[data-provision-cancel]').focus?.();
      });
    }finally{observer?.disconnect();if(invalidate){window.removeEventListener('hashchange',invalidate);window.removeEventListener('elara:auth-session-updated',invalidate);}element?.remove();provisioning=false;if(button&&!confirmed)button.disabled=false;}
  }
  async function adminTool(kind,id,button){
    if(kind==='provision')return provisionDriver(id,button);
    if(kind==='pricing'&&window.ElaraServicePricing)return window.ElaraServicePricing.open(id,button);
    if(writing)return;if(!isAdmin())throw Error('Se requiere Administración.');
    const expectedActor=actor();
    const op=window.ElaraOperationalData;await op.loadIdentity();
    if(actor()!==expectedActor||!isAdmin())throw Error('La sesión cambió.');
    if(!op.getCollection('services').some(s=>s.id===id))throw Error('Servicio no operativo.');
    const c=await context(id);if(c.pricing_status==='finalized')throw Error('Precio ya finalizado; revisa el detalle remoto.');
    if(dialog?.attempt?.busy)return;if(dialog)reset();
    const element=document.createElement('div');element.className='modal-backdrop';
    element.innerHTML=`<section class="modal financial-close-modal" role="dialog" aria-modal="true" aria-labelledby="financial-pricing-title"><header class="modal__header"><h2 id="financial-pricing-title">Finalizar precio</h2><button type="button" data-financial-dismiss>Cerrar</button></header><form class="modal__body">${field('base','Base del servicio','number')}${field('tax','Impuesto (%) explícito','number')}<p>El conductor no puede modificar este precio.</p><p role="status"></p><button type="submit">Finalizar precio definitivo</button></form></section>`;
    document.body.append(element);dialog={element};element.querySelector('[data-financial-dismiss]').onclick=()=>{if(!writing){element.remove();dialog=null;}};
    element.querySelector('form').onsubmit=async e=>{e.preventDefault();if(writing)return;const form=e.target,base=Number(form.elements.base.value),tax=Number(form.elements.tax.value);if(!form.elements.base.value||!form.elements.tax.value||!Number.isFinite(base)||base<0||!Number.isFinite(tax)||tax<0||tax>100){form.querySelector('[role="status"]').textContent='Revisa base e impuesto explícito.';return;}
      writing=true;const buttons=[...element.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
      try{if(!isAdmin()||actor()!==expectedActor)throw Error('Contexto administrativo no válido.');await rpc('finalize_service_pricing',{p_service_id:id,p_base_amount:base,p_tax_rate:tax,p_notes:null});await context(id);form.querySelector('[role="status"]').textContent='Precio finalizado y consultado.';}
      catch(error){form.querySelector('[role="status"]').textContent='Revisa el precio remoto antes de otro intento. '+error.message;}
      finally{writing=false;buttons[0].disabled=false;/* no blind retry of the one-shot pricing RPC */}
    };
  }
  document.addEventListener('click',event=>{const b=event.target.closest?.('[data-financial-kind]');if(!b)return;const kind=b.dataset.financialKind,id=b.dataset.financialId;const task=['pricing','provision'].includes(kind)?adminTool(kind,id,b):open(kind,id,b.dataset.receivableId);void task.catch(error=>window.ElaraNotifications?.showToast(error.message,'error'));});
  return Object.freeze({operation,args,execute,context,open,reset,canProvisionDriver});
})();
