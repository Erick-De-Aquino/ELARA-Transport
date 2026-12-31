'use strict';
// Read-only snapshot + pure verifier. No business RPC or mutation is executed.
const crypto=require('node:crypto');
const tables=['cash_accounts','cash_movements','cash_remittances','cash_remittance_items','cash_counts','cash_discrepancies','service_payments','service_payment_allocations','service_financials','driver_cash_source_allocations','settlements','drivers','services'];
// Full-row collection keys, including private relations whose JSON key is an alias.
// Kept with the collector rather than release-specific publication exceptions.
const snapshotSources=Object.freeze({...Object.fromEntries(tables.map(t=>['public.'+t,t])),
 'elara_private.driver_cash_source_usage':'usage',
 'elara_private.customer_collection_receipts_0110':'customerCreditReceipts',
 'elara_private.customer_credit_movements_0110':'customerCreditMovements'});
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const hash=x=>crypto.createHash('sha256').update(canonical(x)).digest('hex');
function cents(value){const m=/^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));if(!m)throw Error('Invalid monetary value');return (m[1]?-1n:1n)*(BigInt(m[2])*100n+BigInt((m[3]||'').padEnd(2,'0')));}
const amount=n=>(n<0n?'-':'')+(n<0n?-n:n)/100n+'.'+String((n<0n?-n:n)%100n).padStart(2,'0');
async function collect(c){
 const data={};for(const table of tables)data[table]=(await c.query('select * from public.'+table+' order by id')).rows;
 data.origins=(await c.query('select table_name,row_id,origin from elara_private.operation_origin order by table_name,row_id')).rows;
 data.usage=(await c.query('select * from elara_private.driver_cash_source_usage order by cash_movement_id')).rows;
 data.balances=(await c.query("select a.id cash_account_id,public.calculate_cash_account_balance(a.id)::text amount from public.cash_accounts a join elara_private.operation_origin o on o.table_name='cash_accounts' and o.row_id=a.id and o.origin='real' order by a.id")).rows;
 data.invalidConstraints=(await c.query("select n.nspname schema,c.conname name from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in('public','elara_private') and not c.convalidated order by 1,2")).rows;
 data.invalidIndexes=(await c.query("select n.nspname schema,c.relname name from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','elara_private') and (not i.indisvalid or not i.indisready) order by 1,2")).rows;
 data.disabledTriggers=(await c.query("select n.nspname schema,c.relname name,t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','elara_private') and t.tgenabled='D' order by 1,2,3")).rows;
 data.customerCreditReceipts=[];data.customerCreditMovements=[];
 if((await c.query("select to_regclass('elara_private.customer_collection_receipts_0110')::text name")).rows[0].name){
  data.customerCreditReceipts=(await c.query('select * from elara_private.customer_collection_receipts_0110 order by id')).rows;
  data.customerCreditMovements=(await c.query('select * from elara_private.customer_credit_movements_0110 order by id')).rows;
 }
 return data;
}
function verify(data){
 const blockers=[],information=[],maps=Object.fromEntries(tables.map(t=>[t,new Map((data[t]||[]).map(r=>[r.id,r]))]));
 const origins=new Map((data.origins||[]).map(o=>[o.table_name+'/'+o.row_id,o.origin]));
 const origin=(t,id)=>origins.get(t+'/'+id),real=(t,r)=>origin(t,r.id)==='real',rows=t=>(data[t]||[]).filter(r=>real(t,r));
 const fail=(code,table,id,details)=>blockers.push({code,table,id,details});
 for(const [key,code]of [['invalidConstraints','UNVALIDATED_CONSTRAINT'],['invalidIndexes','INVALID_INDEX'],['disabledTriggers','DISABLED_TRIGGER']])for(const r of data[key]||[])fail(code,r.schema,r.name,r);
 const eq=(actual,expected,code,t,id)=>{if(actual!==expected)fail(code,t,id,{actual:String(actual),expected:String(expected)});};
 const money=(v,t,id)=>{try{return cents(v);}catch{fail('INVALID_MONEY',t,id);return 0n;}};
 const sum=(records,key='amount')=>records.reduce((n,r)=>n+money(r[key],key,r.id),0n);
 const moves=data.cash_movements||[],allocations=data.driver_cash_source_allocations||[],payAlloc=data.service_payment_allocations||[];
 const creditReceipts=new Map((data.customerCreditReceipts||[]).map(r=>[r.id,r]));
 const creditMovements=data.customerCreditMovements||[];
 for(const p of data.service_payments||[]){
  if(p.collection_receipt_id){const r=creditReceipts.get(p.collection_receipt_id);
   if(!r||p.service_id!==r.service_id||p.created_by!==r.actor_id||p.payment_status!=='completed'||p.currency_code!=='EUR'||origin('service_payments',p.id)!==r.origin)fail('CREDIT_PAYMENT_RECEIPT_MISMATCH','service_payments',p.id);
  }else if(p.cash_received_amount!=null||p.payment_method!=='cash')fail('MISSING_CREDIT_RECEIPT','service_payments',p.id);
 }
 const creditBalances=new Map(),creditSequence=new Set();
 for(const m of [...creditMovements].sort((a,b)=>BigInt(a.sequence)<BigInt(b.sequence)?-1:1)){
  const r=creditReceipts.get(m.receipt_id),p=maps.service_payments.get(m.payment_id),s=maps.services.get(m.service_id),key=m.customer_id+'/'+m.origin,n=money(m.amount,'customer_credit',m.id),before=creditBalances.get(key)||0n;
  if(creditSequence.has(String(m.sequence)))fail('DUPLICATE_CREDIT_SEQUENCE','customer_credit',m.id);creditSequence.add(String(m.sequence));
  if(!r||!p||!s||!['real','qa'].includes(m.origin)||m.origin!==r.origin||origin('services',s.id)!==m.origin||origin('service_payments',p.id)!==m.origin||m.customer_id!==r.customer_id||s.customer_id!==m.customer_id||m.service_id!==r.service_id||p.collection_receipt_id!==r.id||m.actor_id!==r.actor_id||m.currency_code!=='EUR'||n<=0n||!['generation','application'].includes(m.kind))fail('CREDIT_LEDGER_REFERENCE','customer_credit',m.id);
  const expected=before+(m.kind==='generation'?n:-n);eq(money(m.balance_after,'customer_credit',m.id),expected,'CREDIT_BALANCE_CHAIN','customer_credit',m.id);if(expected<0n)fail('NEGATIVE_CREDIT_BALANCE','customer_credit',m.id);creditBalances.set(key,expected);
  if(p&&(m.kind==='application'?(p.payment_method!=='customer_credit'||money(p.amount,'service_payments',p.id)!==n):p.payment_method!=='cash'))fail('CREDIT_LEDGER_PAYMENT_KIND','customer_credit',m.id);
 }
 for(const r of creditReceipts.values()){
  const payments=(data.service_payments||[]).filter(p=>p.collection_receipt_id===r.id),cash=payments.filter(p=>p.payment_method==='cash'),credit=payments.filter(p=>p.payment_method==='customer_credit'),ledger=creditMovements.filter(m=>m.receipt_id===r.id),generated=ledger.filter(m=>m.kind==='generation'),applied=ledger.filter(m=>m.kind==='application'),physical=money(r.cash_received,'credit_receipts',r.id),allocation=money(r.cash_applied,'credit_receipts',r.id),used=money(r.credit_applied,'credit_receipts',r.id);
  if(!r.result||r.result.contract!=='0110'||r.result.receipt_id!==r.id||r.result.service_id!==r.service_id||physical<0n||allocation<0n||allocation>physical||used<0n)fail('CREDIT_RECEIPT_UNFINISHED','credit_receipts',r.id);
  eq(cash.length,physical>0n?1:0,'CREDIT_RECEIPT_CASH_COUNT','credit_receipts',r.id);eq(credit.length,used>0n?1:0,'CREDIT_RECEIPT_APPLICATION_COUNT','credit_receipts',r.id);eq(generated.length,physical>allocation?1:0,'CREDIT_GENERATION_COUNT','credit_receipts',r.id);eq(applied.length,used>0n?1:0,'CREDIT_APPLICATION_COUNT','credit_receipts',r.id);
  eq(sum(cash),allocation,'CREDIT_CASH_ALLOCATION','credit_receipts',r.id);eq(sum(cash,'cash_received_amount'),physical,'CREDIT_PHYSICAL_RECEIPT','credit_receipts',r.id);eq(sum(credit),used,'CREDIT_PAYMENT_ALLOCATION','credit_receipts',r.id);eq(sum(applied),used,'CREDIT_LEDGER_APPLICATION','credit_receipts',r.id);eq(sum(generated),physical-allocation,'CREDIT_LEDGER_GENERATION','credit_receipts',r.id);
  if(r.result){for(const [field,expected]of [['amount_received',physical],['credit_applied',used],['credit_generated',physical-allocation]])eq(money(r.result[field],'credit_receipts',r.id),expected,'CREDIT_RESULT_MISMATCH','credit_receipts',r.id);}
 }
 const ref=(t,row,key,parent)=>{if(!row[key])return;const p=maps[parent]?.get(row[key]);if(!p)fail('MISSING_REFERENCE',t,row.id,{key,parent,reference:row[key]});else if(origin(t,row.id)!==origin(parent,p.id))fail('SCOPE_CROSSING',t,row.id,{key,parent,reference:p.id});};
 const edges={cash_accounts:{driver_id:'drivers'},cash_movements:{cash_account_id:'cash_accounts',service_id:'services',service_payment_id:'service_payments',remittance_id:'cash_remittances',cash_count_id:'cash_counts',original_movement_id:'cash_movements'},cash_remittances:{source_cash_account_id:'cash_accounts',destination_cash_account_id:'cash_accounts',driver_id:'drivers'},cash_remittance_items:{remittance_id:'cash_remittances',cash_movement_id:'cash_movements',service_payment_id:'service_payments',service_id:'services'},cash_counts:{cash_account_id:'cash_accounts'},cash_discrepancies:{cash_account_id:'cash_accounts',cash_count_id:'cash_counts',remittance_id:'cash_remittances'},service_payments:{service_id:'services',service_financial_id:'service_financials'},service_payment_allocations:{payment_id:'service_payments',service_financial_id:'service_financials'},service_financials:{service_id:'services'},driver_cash_source_allocations:{cash_movement_id:'cash_movements',cash_account_id:'cash_accounts',driver_id:'drivers',remittance_id:'cash_remittances',settlement_id:'settlements'},settlements:{driver_id:'drivers'}};
 // Check the whole graph for REAL/QA crossings, including QA children pointing at REAL parents.
 for(const [t,fields]of Object.entries(edges))for(const r of data[t]||[]){if(!['real','qa'].includes(origin(t,r.id)))fail('UNCLASSIFIED_RECORD',t,r.id);for(const [field,parent]of Object.entries(fields))ref(t,r,field,parent);}
 function unique(records,key,code,t){const seen=new Map();for(const r of records){const value=key(r);if(value===null||value===undefined)continue;if(seen.has(value))fail(code,t,r.id,{other:seen.get(value),key:value});else seen.set(value,r.id);}}
 for(const t of tables){unique(data[t]||[],r=>r.id,'DUPLICATE_ID',t);unique(rows(t),r=>r.human_code??null,'DUPLICATE_HUMAN_CODE',t);}
 unique(moves,r=>r.idempotency_key,'DUPLICATE_MOVEMENT_KEY','cash_movements');
 unique(moves.filter(m=>m.movement_category==='service_payment'),m=>m.service_payment_id,'DUPLICATE_PAYMENT_EFFECT','cash_movements');
 unique(moves.filter(m=>m.movement_category==='reversal'),m=>m.original_movement_id,'DUPLICATE_REVERSAL','cash_movements');
 unique(rows('cash_accounts').filter(a=>a.status==='active'&&a.account_type==='driver'),a=>a.driver_id,'DUPLICATE_ACTIVE_DRIVER_ACCOUNT','cash_accounts');
 unique(rows('cash_accounts').filter(a=>a.status==='active'&&a.account_type==='central'),a=>a.currency_code,'DUPLICATE_ACTIVE_CENTRAL_ACCOUNT','cash_accounts');
 const balances=new Map((data.balances||[]).map(b=>[b.cash_account_id,b.amount]));
 const books=new Map();
 for(const a of rows('cash_accounts')){
  if(!['active','suspended','closed'].includes(a.status)||a.account_type==='driver'&&!a.driver_id||a.account_type!=='driver'&&a.driver_id||!/^[A-Z]{3}$/.test(a.currency_code))fail('INVALID_ACCOUNT','cash_accounts',a.id);
  const ledger=moves.filter(m=>m.cash_account_id===a.id),book=money(a.opening_balance,'cash_accounts',a.id)+ledger.reduce((n,m)=>n+(m.movement_type==='inflow'?1n:-1n)*money(m.amount,'cash_movements',m.id),0n);books.set(a.id,book);
  eq(money(balances.get(a.id),'cash_accounts',a.id),book,'BOOK_BALANCE_MISMATCH','cash_accounts',a.id);
  information.push({code:'ACCOUNT_BOOK_BALANCE',id:a.id,type:a.account_type,driver_id:a.driver_id,amount:amount(book),movements:ledger.length,status:a.status});
 }
 for(const m of rows('cash_movements')){
  const a=maps.cash_accounts.get(m.cash_account_id);if(!a)continue;
  if(!['inflow','outflow'].includes(m.movement_type)||money(m.amount,'cash_movements',m.id)<=0n||m.currency_code!==a.currency_code)fail('INVALID_MOVEMENT','cash_movements',m.id);
  if(a.account_type==='driver'&&m.actor_driver_id&&a.driver_id!==m.actor_driver_id)fail('MOVEMENT_WRONG_HOLDER','cash_movements',m.id,{account:a.id,driver:a.driver_id,actor:m.actor_driver_id});
  if(m.movement_category==='service_payment'){
   const p=maps.service_payments.get(m.service_payment_id);
   if(!p||m.movement_type!=='inflow'||p.service_id!==m.service_id||p.payment_method!=='cash'||p.currency_code!==m.currency_code||money(p.collection_receipt_id?p.cash_received_amount:p.amount,'service_payments',p.id)!==money(m.amount,'cash_movements',m.id))fail('PAYMENT_MOVEMENT_MISMATCH','cash_movements',m.id);
   if(m.source_type!=='service_payment'||m.source_id!==m.service_payment_id)fail('PAYMENT_SOURCE_REFERENCE','cash_movements',m.id);
   if(p&&['reversed','cancelled'].includes(p.payment_status)&&!moves.some(r=>r.original_movement_id===m.id&&r.movement_category==='reversal'))fail('MISSING_PAYMENT_REVERSAL','cash_movements',m.id);
  }
  if(m.movement_category==='reversal'){
   const o=maps.cash_movements.get(m.original_movement_id);
   if(!o||o.movement_category==='reversal'||o.cash_account_id!==m.cash_account_id||o.currency_code!==m.currency_code||o.movement_type===m.movement_type||money(o.amount,'cash_movements',o.id)!==money(m.amount,'cash_movements',m.id))fail('INVALID_REVERSAL','cash_movements',m.id);
  }
  if(['remittance_sent','remittance_received'].includes(m.movement_category)&&!m.remittance_id)fail('MISSING_REMITTANCE_REFERENCE','cash_movements',m.id);
 }
 for(const p of rows('service_payments').filter(p=>p.payment_status==='completed')){
  const effects=moves.filter(m=>m.service_payment_id===p.id&&m.movement_category==='service_payment');
  if(p.payment_method==='cash')eq(effects.length,1,'MISSING_OR_DUPLICATED_PAYMENT_MOVEMENT','service_payments',p.id);
  else eq(effects.length,0,'CREDIT_MUST_NOT_CREATE_PHYSICAL_CASH','service_payments',p.id);
  eq(sum(payAlloc.filter(a=>a.payment_id===p.id),'allocated_amount'),money(p.amount,'service_payments',p.id),'PAYMENT_ALLOCATION_MISMATCH','service_payments',p.id);
 }
 for(const f of rows('service_financials')){
  const paid=sum(payAlloc.filter(a=>a.service_financial_id===f.id&&maps.service_payments.get(a.payment_id)?.payment_status==='completed'),'allocated_amount');
  eq(money(f.paid_amount,'service_financials',f.id),paid,'SERVICE_PAID_MISMATCH','service_financials',f.id);
  eq(money(f.pending_amount,'service_financials',f.id),money(f.total_amount,'service_financials',f.id)-paid,'SERVICE_PENDING_MISMATCH','service_financials',f.id);
 }
 for(const r of rows('cash_remittances')){
  const source=maps.cash_accounts.get(r.source_cash_account_id),dest=maps.cash_accounts.get(r.destination_cash_account_id),transfers=moves.filter(m=>m.remittance_id===r.id&&['remittance_sent','remittance_received'].includes(m.movement_category));
  if(!source||!dest||source.account_type!=='driver'||dest.account_type!=='central'||source.id===dest.id||source.driver_id!==r.driver_id||source.currency_code!==r.currency_code||dest.currency_code!==r.currency_code)fail('REMITTANCE_ACCOUNT_MISMATCH','cash_remittances',r.id);
  const reserved=allocations.filter(a=>a.remittance_id===r.id&&a.status==='reserved'),applied=allocations.filter(a=>a.remittance_id===r.id&&a.status==='applied');
  if(r.status==='verified'){
   if(!r.verified_at||!r.verified_by_user_id||r.verified_amount===null)fail('REMITTANCE_VERIFICATION_METADATA','cash_remittances',r.id);
   eq(transfers.length,2,'REMITTANCE_TRANSFER_COUNT','cash_remittances',r.id);
   for(const [category,type,account]of [['remittance_sent','outflow',r.source_cash_account_id],['remittance_received','inflow',r.destination_cash_account_id]]){
    const matches=transfers.filter(m=>m.movement_category===category);eq(matches.length,1,'REMITTANCE_TRANSFER_DUPLICATE_OR_MISSING','cash_remittances',r.id);
    for(const m of matches)if(m.cash_account_id!==account||m.movement_type!==type||m.currency_code!==r.currency_code||m.actor_driver_id!==r.driver_id||m.source_type!=='cash_remittance'||m.source_id!==r.id||money(m.amount,'cash_movements',m.id)!==money(r.verified_amount,'cash_remittances',r.id))fail('REMITTANCE_TRANSFER_MISMATCH','cash_movements',m.id,{remittance:r.id,expected_account:account});
   }
   if(Number(r.source_model_version)===2){eq(sum(applied),money(r.verified_amount,'cash_remittances',r.id),'REMITTANCE_APPLIED_MISMATCH','cash_remittances',r.id);eq(reserved.length,0,'REMITTANCE_RESERVED_AFTER_VERIFICATION','cash_remittances',r.id);}
  }else{
   eq(transfers.length,0,'PREMATURE_REMITTANCE_TRANSFER','cash_remittances',r.id);
   if(Number(r.source_model_version)===2){eq(applied.length,0,'PREMATURE_APPLIED_ALLOCATION','cash_remittances',r.id);if(['submitted','received'].includes(r.status))eq(sum(reserved),money(r.declared_amount,'cash_remittances',r.id),'REMITTANCE_RESERVED_MISMATCH','cash_remittances',r.id);}
   if(r.status==='cancelled')eq(reserved.length,0,'CANCELLED_RESERVED_ALLOCATION','cash_remittances',r.id);
  }
  if(['submitted','received','verified'].includes(r.status)){
   const items=(data.cash_remittance_items||[]).filter(i=>i.remittance_id===r.id);eq(sum(items),money(r.declared_amount,'cash_remittances',r.id),'REMITTANCE_ITEMS_MISMATCH','cash_remittances',r.id);
   if(r.submitted_by_driver_id!==r.driver_id||!r.submitted_at)fail('REMITTANCE_SUBMISSION_METADATA','cash_remittances',r.id);
   for(const i of items){const m=i.cash_movement_id?maps.cash_movements.get(i.cash_movement_id):moves.find(m=>m.service_payment_id===i.service_payment_id&&m.movement_category==='service_payment');if(!m||m.cash_account_id!==r.source_cash_account_id||m.movement_category!=='service_payment'||i.service_payment_id&&i.service_payment_id!==m.service_payment_id||i.service_id&&i.service_id!==m.service_id)fail('REMITTANCE_ITEM_SOURCE_MISMATCH','cash_remittance_items',i.id);}
  }
  information.push({code:'REMITTANCE_STATE',id:r.id,human_code:r.human_code,status:r.status,declared:r.declared_amount,verified:r.verified_amount});
 }
 for(const a of rows('driver_cash_source_allocations')){
  const m=maps.cash_movements.get(a.cash_movement_id),account=maps.cash_accounts.get(a.cash_account_id);
  if(!m||!account||m.cash_account_id!==a.cash_account_id||m.currency_code!==a.currency_code||account.driver_id!==a.driver_id||m.movement_category!=='service_payment'||m.movement_type!=='inflow')fail('ALLOCATION_SOURCE_MISMATCH','driver_cash_source_allocations',a.id);
  if(a.status!=='released'&&moves.some(r=>r.original_movement_id===a.cash_movement_id))fail('ALLOCATED_REVERSED_SOURCE','driver_cash_source_allocations',a.id);
  if(a.remittance_id){const r=maps.cash_remittances.get(a.remittance_id);if(!r||Number(r.source_model_version)!==2||r.driver_id!==a.driver_id||r.source_cash_account_id!==a.cash_account_id||r.currency_code!==a.currency_code)fail('ALLOCATION_REMITTANCE_MISMATCH','driver_cash_source_allocations',a.id);}
  if(a.settlement_id){const s=maps.settlements.get(a.settlement_id);if(!s||s.driver_id!==a.driver_id||s.currency_code!==a.currency_code||['cancelled','rejected'].includes(s.status)&&a.status!=='released')fail('ALLOCATION_SETTLEMENT_MISMATCH','driver_cash_source_allocations',a.id);}
 }
 // Match the exact coverage semantics of 0045: verified remittance outflows already left the book;
 // reserved sources and settlement offsets remain commitments. They are not another cash balance.
 for(const a of rows('cash_accounts').filter(a=>a.account_type==='driver')){
  const committed=sum(allocations.filter(x=>x.cash_account_id===a.id&&(x.status==='reserved'||x.status==='applied'&&(x.allocation_type==='settlement_offset'||!moves.some(m=>m.remittance_id===x.remittance_id&&m.movement_category==='remittance_sent')))))+
   sum(rows('cash_remittances').filter(r=>r.source_cash_account_id===a.id&&Number(r.source_model_version)===1&&['prepared','submitted','received'].includes(r.status)),'declared_amount');
  if(committed>(books.get(a.id)??0n))fail('INSUFFICIENT_BOOK_COVERAGE','cash_accounts',a.id,{committed:amount(committed),book:amount(books.get(a.id)??0n)});
 }
 const usage=new Map((data.usage||[]).map(u=>[u.cash_movement_id,u]));
 for(const m of rows('cash_movements').filter(m=>m.movement_category==='service_payment')){
  const active=allocations.filter(a=>a.cash_movement_id===m.id&&a.status!=='released'),used=sum(active),capacity=money(m.amount,'cash_movements',m.id),u=usage.get(m.id);
  if(used>capacity)fail('SOURCE_OVERALLOCATED','cash_movements',m.id);
  if(active.length&&!u)fail('SOURCE_USAGE_MISSING','cash_movements',m.id);
  if(u){eq(money(u.original_amount,'usage',m.id),capacity,'SOURCE_CAPACITY_MISMATCH','cash_movements',m.id);eq(money(u.allocated_amount,'usage',m.id),used,'SOURCE_USAGE_MISMATCH','cash_movements',m.id);}
  if(maps.cash_accounts.get(m.cash_account_id)?.account_type==='driver'&&capacity>used)information.push({code:'CASH_NOT_ALLOCATED_TO_REMITTANCE',id:m.id,amount:amount(capacity-used)});
 }
 // Physical counts and remittance discrepancies do not automatically rewrite the book.
 for(const t of ['cash_counts','cash_discrepancies'])for(const r of rows(t)){
  const actual=t==='cash_counts'?r.counted_amount:r.actual_amount;
  eq(money(r.difference_amount,t,r.id),money(actual,t,r.id)-money(r.expected_amount,t,r.id),'DISCREPANCY_FORMULA',t,r.id);
  if(money(r.difference_amount,t,r.id)!==0n)information.push({code:'DOCUMENTED_PHYSICAL_DIFFERENCE',table:t,id:r.id,status:r.status,difference:r.difference_amount});
 }
 return {pass:blockers.length===0,blockers,information,counts:Object.fromEntries(tables.map(t=>[t,{all:(data[t]||[]).length,real:rows(t).length}])),snapshot_sha256:hash(data)};
}
function compareSessionHeartbeats(before,after){
 const allowed=new Set(['last_seen_at','updated_at']),blockers=[],updates=[],prior=new Map(before.map(r=>[r.id,r]));
 if(prior.size!==before.length||new Set(after.map(r=>r.id)).size!==after.length||before.length!==after.length)blockers.push({code:'SESSION_SET_CHANGED'});
 for(const a of after){const b=prior.get(a.id);if(!b){blockers.push({code:'SESSION_ADDED',id:a.id});continue;}const fields=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k]);
  for(const field of fields){if(!allowed.has(field)){blockers.push({code:'SESSION_SECURITY_STATE_CHANGED',id:a.id,field});continue;}const next=Date.parse(a[field]),previous=b[field]===null?-Infinity:Date.parse(b[field]);if(!Number.isFinite(next)||Number.isNaN(previous)||next<previous)blockers.push({code:'SESSION_HEARTBEAT_REGRESSED',id:a.id,field});}
  if(fields.length)updates.push({id:a.id,fields});
 }
 return {pass:blockers.length===0,blockers,updates};
}
module.exports={tables,snapshotSources,collect,verify,cents,canonical,hash,compareSessionHeartbeats};
