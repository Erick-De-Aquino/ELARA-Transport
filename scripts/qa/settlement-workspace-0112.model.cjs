/* Offline fixture projection, never part of the public package. */
(function(root){'use strict';
const cents=v=>BigInt(String(v??'0').replace('.',''));
const money=v=>(v<0n?'-':'')+String((v<0n?-v:v)/100n)+'.'+String((v<0n?-v:v)%100n).padStart(2,'0');
function classify(r){
 if(['cancelled','rejected'].includes(r.status))return 'archive';
 if(['approved','paid'].includes(r.status)){
  if(cents(r.pending_amount)===0n&&(cents(r.paid_amount)>0n&&cents(r.paid_amount)>=cents(r.payable_amount)||cents(r.cash_offset_amount)>0n&&cents(r.payable_amount)===0n&&cents(r.cash_offset_amount)>=cents(r.driver_amount)))return 'settled';
  if(cents(r.payable_amount)<=0n)return 'archive';
 }return 'pending';
}
function list(rows,p,role){
 const history=p.p_view==='history',period=p.p_year?`${p.p_year}-${String(p.p_month).padStart(2,'0')}`:null;
 const viewRows=rows.map(r=>({...r,workspace_class:classify(r)})).filter(r=>(!period||r.period_start.startsWith(period))&&(history?r.workspace_class!=='pending':r.workspace_class==='pending'));
 let result=viewRows;
 for(const [key,param] of [['document_type','p_document_type'],['driver_id','p_driver_id'],['status','p_status'],['driver_type_snapshot','p_driver_type'],['payment_status','p_payment_status']])if(p[param])result=result.filter(r=>r[key]===p[param]);
 if(p.p_search)result=result.filter(r=>[r.human_code,r.driver_name,r.ordinary_reference,r.driver_human_code].join(' ').toLocaleLowerCase().includes(p.p_search.trim().toLocaleLowerCase()));
 result=[...result].sort((a,b)=>(history?-1:1)*a.period_start.localeCompare(b.period_start)||String(a.created_at).localeCompare(String(b.created_at))||a.document_type.localeCompare(b.document_type)||a.id.localeCompare(b.id));
 const count=fn=>result.filter(fn).length,sum=(key,selected=result)=>money(selected.reduce((n,r)=>n+cents(r[key]),0n));
 const currencies=[...new Set(result.map(r=>r.currency_code))].sort().map(currency_code=>{const rr=result.filter(r=>r.currency_code===currency_code);return {currency_code,approved_pending:sum('pending_amount',rr.filter(r=>r.status==='approved'&&cents(r.pending_amount)>0n)),approved_amount:sum('approved_amount',rr),paid_amount:sum('paid_amount',rr),cash_offset_amount:sum('cash_offset_amount',rr),pending_amount:sum('pending_amount',rr)};});
 return {contract:'0112',view:p.p_view,period_start:period?period+'-01':null,permissions:{admin:role!=='conductor',superadmin:role==='superadmin'},rows:result.slice(p.p_offset||0,(p.p_offset||0)+(p.p_limit||50)),total_count:result.length,
 summary:{settlement_count:result.length,service_count:result.reduce((n,r)=>n+r.service_count,0),draft:count(r=>r.status==='draft'),in_review:count(r=>r.status==='in_review'),approved:count(r=>r.status==='approved'),legacy_pending:count(r=>['generated','submitted'].includes(r.status)),paid_in_full:count(r=>r.workspace_class==='settled'),archived_other:count(r=>r.workspace_class==='archive'),currencies},
 filter_options:[...new Map(viewRows.map(r=>[r.driver_id,{driver_id:r.driver_id,driver_name:r.driver_name}])).values()],status_options:[...new Set(viewRows.map(r=>r.status))],period_options:[...new Set([...rows.map(r=>r.period_start),'2027-01-01'])].sort().reverse()};
}
const api={classify,list};if(typeof module!=='undefined')module.exports=api;else root.ElaraWorkspaceFixture0112=api;
})(globalThis);
