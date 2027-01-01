/* LOCAL PRESENTATION FIXTURE ONLY. No Supabase client, login or network calls. */
(()=>{'use strict';
 const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid',year:'numeric',month:'2-digit'}).format(new Date());
 let role='superadmin',owner=uid(900),scenario='normal';
 // Presentation examples, not production rates: A=35% v4, B=70% v3.
 // One dated individual agreement example uses 40%; no economic engine runs here.
 let rows=Array.from({length:64},(_,i)=>{
  const ordinary=i<4,driver=ordinary?i:i%2,parent=ordinary?i:driver;
  const status=ordinary?['approved','approved','draft','in_review'][i]:i===4?'draft':i===5?'in_review':i<26?'approved':'paid';
  const negative=i===7,exception=i===6,amount=i===0?'100.00':negative?'-70.21':exception?'40.12':driver%2?'70.21':'35.11',payable=negative?'0.00':amount;
  return {id:uid(i+1),ordinary_id:uid(parent+1),ordinary_reference:'SET-LOCAL-'+String(parent+1).padStart(3,'0'),ordinary_version:4,
   document_type:ordinary?'ordinary':'complementary',human_code:ordinary?'SET-LOCAL-'+String(i+1).padStart(3,'0'):'COM-'+uid(i+1),
   driver_id:uid(driver+500),driver_name:'Conductor local '+String.fromCharCode(65+driver),driver_type_snapshot:driver%2?'external_collaborator':'internal_driver',origin:'real',
   period_start:month+'-01',period_end:month+'-'+new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate(),
   row_version:4,lifecycle_version:2,calculation_version:driver%2?3:4,status,currency_code:'EUR',service_count:1,
   economic_base_amount:negative?'-100.30':'100.30',gross_eligible_amount:negative?'-100.30':'100.30',driver_amount:amount,
   approved_amount:['approved','paid'].includes(status)?amount:'0.00',payable_amount:payable,paid_amount:status==='paid'?payable:'0.00',pending_amount:status==='paid'?'0.00':payable,
   payment_status:status==='paid'?'paid':negative?'not_payable':'unpaid',driver_percentage:exception?'40.0000':driver%2?'70.0000':'35.0000',variable_percentage:false,is_payable:!negative,
   created_at:month+'-15T10:00:00Z',approved_at:(status==='approved'||(ordinary&&status==='paid'))?month+'-16T10:00:00Z':null,
   regularization_reason:ordinary?null:negative?'Reversión total autorizada de muestra':exception?'Alta tardía · acuerdo individual de muestra':'Alta tardía del servicio · motivo de muestra para revisión local'};
 });
 // Explicit multi-period samples. The two references below reproduce the approved
 // presentation scenario only; these UUIDs are synthetic and never access REAL.
 rows[0]={...rows[0],human_code:'SET-000008',driver_name:'Erick · muestra',status:'draft',period_start:'2026-12-01',driver_amount:'184.46',payable_amount:'184.46',pending_amount:'184.46',approved_amount:'0.00',approved_at:null,service_count:27};
 rows[1]={...rows[1],human_code:'SET-000009',driver_name:'Roner · muestra',status:'draft',period_start:'2026-12-01',driver_amount:'192.49',payable_amount:'192.49',pending_amount:'192.49',approved_amount:'0.00',approved_at:null,service_count:24};
 rows[2].period_start='2025-12-01';rows[3].period_start='2026-11-01';
 rows[8]={...rows[8],period_start:'2026-12-01',pending_amount:'15.11',paid_amount:'20.00',payment_status:'partial'};
 rows.push(...Array.from({length:60},(_,i)=>({...rows[2],id:uid(200+i),human_code:'SET-MUESTRA-'+String(i+1).padStart(3,'0'),period_start:i<30?'2026-12-01':'2027-01-01',created_at:'2027-01-01T10:00:00Z'})));
 rows.push({...rows[2],id:uid(300),human_code:'SET-HEREDADA',lifecycle_version:1,status:'generated',period_start:'2025-12-01'}, {...rows[2],id:uid(301),human_code:'SET-ANULADA',lifecycle_version:1,status:'cancelled',period_start:'2025-12-01'});
 rows=rows.map(r=>({...r,period_end:r.period_start.slice(0,7)+'-'+new Date(Number(r.period_start.slice(0,4)),Number(r.period_start.slice(5,7)),0).getDate()}));
 // Scalar presentation samples from the existing local audit, with synthetic IDs.
 const auditedServiceSamples={"Erick":[["2026-12-03","20.00","18.18","6.36"],["2026-12-04","20.00","18.18","6.36"],["2026-12-06","20.00","18.18","6.36"],["2026-12-08","20.00","18.18","6.36"],["2026-12-07","20.00","18.18","6.36"],["2026-12-10","20.00","18.18","6.36"],["2026-12-10","20.00","18.18","6.36"],["2026-12-10","20.00","18.18","6.36"],["2026-12-29","20.00","18.18","6.36"],["2026-12-15","20.00","18.18","6.36"],["2026-12-15","20.00","18.18","6.36"],["2026-12-16","20.00","18.18","6.36"],["2026-12-18","20.00","18.18","6.36"],["2026-12-18","20.00","18.18","6.36"],["2026-12-24","20.00","18.18","6.36"],["2026-12-18","20.00","18.18","6.36"],["2026-12-22","20.00","18.18","6.36"],["2026-12-23","20.00","18.18","6.36"],["2026-12-24","40.00","36.36","12.73"],["2026-12-24","15.00","13.64","4.77"],["2026-12-24","35.00","31.82","11.14"],["2026-12-27","20.00","18.18","6.36"],["2026-12-26","20.00","18.18","6.36"],["2026-12-29","20.00","18.18","6.36"],["2026-12-30","20.00","18.18","6.36"],["2026-12-30","20.00","18.18","6.36"],["2026-12-31","30.00","27.27","9.54"]],"Roner":[["2026-12-03","15.00","13.64","4.77"],["2026-12-05","15.00","13.64","4.77"],["2026-12-06","45.00","40.91","14.32"],["2026-12-17","15.00","13.64","4.77"],["2026-12-09","45.00","40.91","14.32"],["2026-12-09","25.00","22.73","7.96"],["2026-12-09","25.00","22.73","7.96"],["2026-12-11","50.00","45.45","15.91"],["2026-12-24","20.00","18.18","6.36"],["2026-12-17","15.00","13.64","4.77"],["2026-12-19","20.00","18.18","6.36"],["2026-12-19","15.00","13.64","4.77"],["2026-12-20","20.00","18.18","6.36"],["2026-12-25","25.00","22.73","7.96"],["2026-12-20","20.00","18.18","6.36"],["2026-12-21","20.00","18.18","6.36"],["2026-12-22","25.00","22.73","7.96"],["2026-12-22","20.00","18.18","6.36"],["2026-12-24","25.00","22.73","7.96"],["2026-12-25","20.00","18.18","6.36"],["2026-12-25","40.00","36.36","12.73"],["2026-12-31","30.00","27.27","9.54"],["2026-12-29","30.00","27.27","9.54"],["2026-12-30","25.00","22.73","7.96"]]};
 Object.assign(rows[0],{gross_eligible_amount:'580.00',economic_base_amount:'527.23',driver_percentage:'35.0000',driver_type_snapshot:'internal_driver',calculation_version:4});
 Object.assign(rows[1],{gross_eligible_amount:'605.00',economic_base_amount:'550.01',driver_percentage:'35.0000',driver_type_snapshot:'internal_driver',calculation_version:4});
 const initialRows=JSON.parse(JSON.stringify(rows));
 function actions(r){const admin=role!=='conductor',sup=role==='superadmin',mutable=r.status==='draft'||(r.status==='in_review'&&sup);return {view:true,approve:admin&&mutable&&(sup||r.is_payable),approve_batch:admin&&r.document_type==='ordinary'&&mutable,review:admin&&r.status==='draft',edit_notes:admin&&mutable,reverse_total:sup,resolve_review:sup&&r.status==='in_review',pay:admin&&r.status==='approved'&&r.is_payable,rectify_partial:false};}
 const visible=()=>rows.filter(r=>role!=='conductor'||(r.driver_id===(owner===uid(901)?uid(501):uid(500))&&['approved','paid'].includes(r.status))).map(r=>({...r,payment_contract:'0109',actions:actions(r)}));
 // Exact addition of fixed fixture decimals only, never production calculations.
 function summary(base){const count=s=>base.filter(r=>r.status===s).length,sum=(k,selected=base)=>{const n=selected.reduce((n,r)=>n+BigInt(r[k].replace('.','')),0n);return (n<0n?'-':'')+(n<0n?-n:n)/100n+'.'+String((n<0n?-n:n)%100n).padStart(2,'0');};return {settlement_count:base.length,service_count:base.length,draft:count('draft'),in_review:count('in_review'),approved:count('approved'),paid_in_full:count('paid'),generated:0,currencies:[{currency_code:'EUR',approved_pending:sum('pending_amount',base.filter(r=>r.status==='approved')),approved_amount:sum('approved_amount'),paid_amount:sum('paid_amount'),pending_amount:sum('pending_amount')}]};}
 window.ElaraAuth={getCurrentUser:()=>({id:owner,driverId:owner===uid(901)?uid(501):uid(500),driverIdentityStatus:'resolved',appSessionId:uid(800)}),getActiveContext:()=>role};
 const receipts=new Map(),paidRequests=new Map(),actionRequests=new Map();let physicalCash=20,custodyCash=new Map(),staleOnce=true,revision=0;
 // Explicit synthetic opening ledger, not reconstruction from a balance.
 // Current cash/custody fixtures are the snapshot AFTER these opening records.
 const openingPayments=[{id:uid(700009),document_id:uid(9),reference:'SETPAY-MUESTRA-INICIAL-009',cash:'20.00'},...Array.from({length:38},(_,n)=>{const index=n+26;return {id:uid(700100+n),document_id:uid(index+1),reference:'SETPAY-MUESTRA-INICIAL-'+String(index+1).padStart(3,'0'),cash:index%2?'70.21':'35.11'};})];
 const scenarioRows={normal:null,zero:[0,1,6,8],nocustody:[0,6,8,26,27],excess:[0,6,8],stale:[0,1,6,8,26,27],empty:[],error:[]};
 function resetScenario(){rows=JSON.parse(JSON.stringify(initialRows.filter((r,i)=>scenarioRows[scenario]===null||scenarioRows[scenario].includes(i))));receipts.clear();paidRequests.clear();actionRequests.clear();
  for(const p of openingPayments){const r=rows.find(r=>r.id===p.document_id);if(r)receipts.set(r.id,[{...p,date:'2027-01-01T09:00:00Z',document_reference:r.human_code,document_type:r.document_type,currency:r.currency_code,offset:'0.00',total:p.cash,notes:'Pago previo explícito de la muestra local',sources:[]}]);}
  for(const r of rows)if(Math.round(Number(r.paid_amount)*100)!==(receipts.get(r.id)||[]).reduce((n,p)=>n+Math.round(Number(p.total)*100),0))throw Error('La preparación de la muestra no concilia. No se reconstruyen pagos a partir del saldo.');
  physicalCash=scenario==='zero'?0:20;custodyCash=new Map([...new Set(rows.map(r=>r.driver_id))].map(id=>[id,scenario==='zero'||scenario==='nocustody'?0:scenario==='excess'?150:70]));staleOnce=true;revision++;window.sessionStorage.clear();}
 resetScenario();
 function showScenarioState(){const element=document.getElementById('review-scenario-state');if(element)element.textContent=`${document.getElementById('review-scenario').selectedOptions[0].textContent} · ${rows.length} documentos · Caja ${physicalCash.toFixed(2)} € · Custodia A ${(custodyCash.get(uid(500))||0).toFixed(2)} € · Custodia B ${(custodyCash.get(uid(501))||0).toFixed(2)} €`;}
 function position(r){return {contract:'0109',id:r.id,document_type:r.document_type,reference:r.human_code,driver_name:r.driver_name,period:r.period_start,currency:'EUR',pending:r.pending_amount,custody:(custodyCash.get(r.driver_id)||0).toFixed(2),cash_available:physicalCash.toFixed(2),version:'a'.repeat(56)+String(revision).padStart(8,'0')};}
 window.reviewShowFinances0109=async()=>{driverProfile={id:owner===uid(901)?uid(501):uid(500)};window.ElaraMonthlySettlements.close();for(const v of document.querySelectorAll('.view'))v.hidden=v.id!=='mis-finanzas';document.getElementById('page-title').textContent='Mis finanzas';await loadDriverCashFinances({force:true});renderDriverFinanceSummary();renderDriverFinanceHistory();await loadDriverSettlementPayments0109();};
 window.ElaraSupabase={client:{from(){return {select(){return this;},in(){return this;},gt(){return this;},order(){return this;},then(resolve){return Promise.resolve({data:[]}).then(resolve);},async limit(){return {data:[]};}};},async rpc(name,p={}){
  if(scenario==='error')return {error:{code:'LOCAL_REVIEW_ERROR',message:'Error de lectura de muestra. No hay conexión a producción.'}};
  if(name==='get_driver_cash_finance_summary'){const driver=owner===uid(901)?uid(501):uid(500),offset=visible().flatMap(r=>receipts.get(r.id)||[]).reduce((sum,p)=>sum+Number(p.offset),0);return {data:{driver_id:driver,currency_code:'EUR',cash_collected_amount:(custodyCash.get(driver)||0)+offset,remitted_amount:offset,pending_remittance_amount:custodyCash.get(driver)||0}};}
  if(name==='get_settlement_payment_context_0109'){const r=visible().find(r=>r.id===p.p_id&&r.document_type===p.p_document_type);return role==='conductor'||!r||r.status!=='approved'?{error:{code:'42501',message:'No autorizado en esta muestra'}}:{data:position(r)};}
  if(name==='pay_settlement_cash_0109'){if(paidRequests.has(p.p_request_key))return {data:paidRequests.get(p.p_request_key)};
   const r=rows.find(r=>r.id===p.p_id);if(scenario==='stale'&&staleOnce){staleOnce=false;custodyCash.set(r.driver_id,50);revision++;showScenarioState();return {error:{code:'40001',message:'Saldos de muestra actualizados'}};}
   const q=position(r);if(p.p_expected_version!==q.version)return {error:{code:'40001',message:'Saldos de muestra actualizados'}};const cash=Number(p.p_cash),offset=p.p_use_custody?Math.min(Number(q.pending),Number(q.custody)):0,total=cash+offset,pending=Number(q.pending)-total;
   if(role==='conductor'||r.status!=='approved'||total<=0||pending<0||cash>Number(q.cash_available))return {error:{code:'23514',message:'Pago de muestra no elegible'}};
   const result={contract:'0109',id:r.id,document_type:r.document_type,request_key:p.p_request_key,payment_id:uid(9001+paidRequests.size),cash_movement_id:cash?uid(9501+paidRequests.size):null,cash:cash.toFixed(2),offset:offset.toFixed(2),total:total.toFixed(2),pending:pending.toFixed(2),status:pending===0?'paid':'approved'};
   const note=cash>0&&offset>0?'Pago combinado de Caja central y compensación de custodia de ':offset>0?'Compensación aplicada al pago de ':'Pago exclusivo desde Caja central de ';
   paidRequests.set(p.p_request_key,result);receipts.set(r.id,[...(receipts.get(r.id)||[]),{id:result.payment_id,reference:'SETPAY-LOCAL-'+(paidRequests.size),date:month+'-28T15:00:00Z',document_reference:r.human_code,document_id:r.id,document_type:r.document_type,currency:'EUR',cash:result.cash,offset:result.offset,total:result.total,notes:note+r.human_code,sources:offset?[{reference:'CASH-LOCAL-001',amount:result.offset}]:[]}]);
   r.pending_amount=result.pending;r.paid_amount=(Number(r.paid_amount)+total).toFixed(2);r.status=result.status;r.payment_status=pending===0?'paid':'partial';r.row_version++;physicalCash-=cash;custodyCash.set(r.driver_id,(custodyCash.get(r.driver_id)||0)-offset);revision++;showScenarioState();return {data:result};}
  if(name==='get_settlement_payments_0109'){const r=visible().find(r=>r.id===p.p_id);return r?{data:{contract:'0109',id:r.id,payments:receipts.get(r.id)||[]}}:{error:{code:'42501',message:'No autorizado'}};}
  if(name==='get_driver_settlement_payment_history_0109')return {data:{contract:'0109',payments:visible().flatMap(r=>receipts.get(r.id)||[])}};
  if(name==='get_settlement_attention_0096')return {data:{contract:'0096',requires_attention:role==='superadmin'}};
  if(name==='preview_monthly_generation_0107'){
   const day=new Date(month+'-01T12:00:00Z');day.setUTCMonth(day.getUTCMonth()-1);const latest=day.toISOString().slice(0,10),period=p.p_period||latest;
   if(role!=='superadmin'||period>latest||period<'2026-12-01')return {error:{code:'42501',message:'Selecciona un período cerrado autorizado'}};
   return {data:{contract:'0107',period,latest_closed_period:latest,driver_count:0,service_count:0,total_amount:'0.00',currency_code:'EUR',version:'a'.repeat(64),can_generate:false,rows:[]}};
  }
  if(['approve_monthly_settlements','change_monthly_settlement','change_monthly_complementary'].includes(name)){
   const key=p.p_request_key||p.p_request,prior=actionRequests.get(key),signature=JSON.stringify([name,p]);if(prior)return prior.signature===signature?{data:prior.result}:{error:{code:'23505',message:'La solicitud no coincide con la original'}};
   const selected=name==='approve_monthly_settlements'?(p.p_rows||[]).map(x=>({r:rows.find(r=>r.id===x.id),version:x.version,reason:x.review_reason})):[{r:rows.find(r=>r.id===p.p_id),version:p.p_version,reason:p.p_reason||p.p_note}];
   if(role==='conductor'||!p.p_confirm||!selected.length||selected.some(x=>!x.r||x.r.row_version!==Number(x.version)||!['draft','in_review'].includes(x.r.status)||x.r.status==='in_review'&&role!=='superadmin')||name==='approve_monthly_settlements'&&selected.some(x=>x.r.period_start!==p.p_period||x.r.document_type!=='ordinary'||x.r.status==='in_review'&&!x.reason?.trim()))return {error:{code:'40001',message:'Selección de muestra no autorizada o desactualizada'}};
   const op=name==='approve_monthly_settlements'?'approve':p.p_action;
   if(['review','review_note'].includes(op)&&!selected[0].reason?.trim())return {error:{code:'23514',message:'El motivo es obligatorio'}};
   for(const {r,reason} of selected){if(op==='approve'){r.status='approved';r.approved_amount=r.driver_amount;r.approved_at=new Date().toISOString();}else if(op==='review'){r.status='in_review';r.local_review_note=reason;}else if(op==='review_note')r.local_review_note=reason;else r.local_notes=reason;r.row_version++;r.local_history=[...(r.local_history||[]),{operation:op,reason:reason||'Aprobación de muestra sin pagos ni reserva de efectivo',recorded_at:new Date().toISOString()}];}
   const r=selected[0].r,result=name==='approve_monthly_settlements'?{contract:'0093',approved:selected.map(({r})=>({id:r.id,version:r.row_version,status:r.status,amount:r.driver_amount}))}:name==='change_monthly_complementary'?{contract:'0095',complementary:{id:r.id,row_version:r.row_version,status:r.status,net_amount:r.driver_amount}}:{contract:'0093',settlement_id:r.id};actionRequests.set(key,{signature,result});return {data:result};
  }
  if(name==='list_settlement_workspace_0112')return role==='conductor'?{error:{code:'42501',message:'Acceso administrativo requerido'}}:{data:window.ElaraWorkspaceFixture0112.list(visible(),p,role)};
  if(name==='list_settlements_unified_0096'){
   const base=scenario==='empty'||p.p_year!==Number(month.slice(0,4))||p.p_month!==Number(month.slice(5,7))?[]:visible();let result=base;
   for(const [key,param] of [['document_type','p_document_type'],['driver_id','p_driver_id'],['status','p_status'],['driver_type_snapshot','p_driver_type']])if(p[param])result=result.filter(r=>r[key]===p[param]);
   if(p.p_search)result=result.filter(r=>(r.human_code+' '+r.driver_name+' '+r.ordinary_reference).toLowerCase().includes(p.p_search.toLowerCase()));
   if(p.p_payment_status)result=result.filter(r=>r.payment_status===p.p_payment_status);
   return {data:{contract:'0096',permissions:{admin:role!=='conductor',superadmin:role==='superadmin'},rows:result.slice(p.p_offset,p.p_offset+p.p_limit),total_count:result.length,
    summary:summary(base),filter_options:[...new Map(base.map(r=>[r.driver_id,{driver_id:r.driver_id,driver_name:r.driver_name}])).values()]}};
  }
  if(name==='get_settlement_detail_0096'){
   const r=visible().find(x=>x.id===p.p_id&&x.document_type===p.p_document_type);if(!r)return {error:{code:'42501',message:'Detalle no disponible para esta muestra.'}};
   const negative=r.driver_amount.startsWith('-'),source=negative?rows.find(x=>x.id===r.ordinary_id):r;
   const economic={version:source.calculation_version,agreement_id:source.driver_percentage==='40.0000'?uid(850):null,taxable_base:source.economic_base_amount};
   const item={id:uid(1000+Number(source.id.slice(-5))),service_human_code:'SRV-LOCAL-'+source.human_code,occurred_on:source.period_start,eligible_amount:source.economic_base_amount,driver_amount_snapshot:source.driver_amount,driver_percentage_snapshot:source.driver_percentage,economic_snapshot:economic,can_reverse:role==='superadmin'&&source.id!==uid(2)};
   // Complete illustrative service list, not a capped visual example. Exact
   // distribution of fixture totals only; no remuneration engine is simulated.
   const split=(value,n,index)=>{const amount=Math.round(Number(value)*100),part=Math.trunc(amount/n),last=amount-part*(n-1);return ((index===n-1?last:part)/100).toFixed(2);};
   const detailItems=Array.from({length:r.service_count},(_,index)=>({...item,id:uid(100000+Number(r.id.slice(-5))*100+index),service_human_code:'SRV-MUESTRA-'+String(Number(r.id.slice(-5))*100+index+1).padStart(6,'0'),eligible_amount:split(r.economic_base_amount,r.service_count,index),driver_amount_snapshot:split(r.driver_amount,r.service_count,index),economic_snapshot:{...economic,taxable_base:split(r.economic_base_amount,r.service_count,index)}}));
   const samples=r.id===uid(1)?auditedServiceSamples.Erick:r.id===uid(2)?auditedServiceSamples.Roner:null;
   if(samples)for(const [i,sample] of samples.entries())Object.assign(detailItems[i],{occurred_on:sample[0],eligible_amount:sample[2],driver_amount_snapshot:sample[3],driver_percentage_snapshot:'35.0000',economic_snapshot:{version:4,taxable_base:sample[2],service_price:sample[1]}});
   return {data:{contract:'0096',settlement:r,ordinary:{id:r.ordinary_id,human_code:r.ordinary_reference,row_version:4,driver_id:r.driver_id,origin:r.origin,period_start:r.period_start},notes:role==='conductor'?null:r.local_notes??'Porcentajes e importes ilustrativos de muestra, sin conexión con las reglas de producción.',review_note:role==='conductor'?null:r.local_review_note??(r.status==='in_review'?'Revisar acuerdo individual antes de aprobar.':null),items:r.document_type==='ordinary'?detailItems:[],
    events:r.document_type==='ordinary'?[]:[{id:uid(2000+Number(r.id.slice(-5))),kind:negative?'full_reversal':'late_accrual',source_item:negative?item.id:null,amount:r.driver_amount,service_human_code:item.service_human_code,reason:r.regularization_reason,recorded_at:month+'-16T10:00:00Z',destination:'complementary',complementary_id:r.id,snapshot_sha256:'a'.repeat(64),snapshot:{item},can_reverse:role==='superadmin'&&!negative}],history:[],audit:role==='superadmin'?r.local_history||[]:[],zero_event_count:0,pending_event_count:0}};
  }
  return {error:{code:'LOCAL_READ_ONLY',message:'Vista local de solo lectura: confirmación no ejecutada. Las acciones se prueban por separado en aislamiento.'}};
 }}};
 window.addEventListener('DOMContentLoaded',()=>{
  // The actual portal entry is loaded below; only its access guard is a fixture.
  window.ElaraOperationalData={...window.ElaraOperationalData,checkDriverScope:async()=>role==='conductor'};
  async function show(){document.getElementById('review-finances').hidden=role!=='conductor';document.querySelector('[data-route=liquidaciones]').textContent=role==='conductor'?'Mis liquidaciones':'Liquidaciones';window.ElaraMonthlySettlements.close();const driver=role==='conductor';for(const v of document.querySelectorAll('.view'))v.hidden=v.id!==(driver?'mis-liquidaciones':'liquidaciones');if(driver)await window.ElaraDriver.showDriverSettlements();else await window.ElaraMonthlySettlements.showAdmin();}
  document.getElementById('review-role').onchange=e=>{role=e.target.value.startsWith('driver')?'conductor':e.target.value;owner=e.target.value==='driver-b'?uid(901):uid(900);window.dispatchEvent(new Event('elara:auth-session-updated'));show();};
  document.getElementById('review-scenario').onchange=e=>{if(scenario===e.target.value)return;scenario=e.target.value;resetScenario();showScenarioState();show();};
  document.getElementById('review-overflow').onclick=()=>{const bad=[...document.querySelectorAll('.monthly-root,.monthly-row,.monthly-dialog:not([hidden]),.monthly-section')].filter(e=>e.getBoundingClientRect().width>0&&e.scrollWidth>e.clientWidth+1);document.getElementById('review-measure').textContent=`Ventana ${innerWidth} px · ${bad.length} contenedores con desbordamiento. Comprobación manual auxiliar.`;};
  document.getElementById('review-finances').onclick=()=>window.reviewShowFinances0109();
  document.querySelector('[data-route=liquidaciones]').onclick=()=>show();
  showScenarioState();show();
 });
})();
