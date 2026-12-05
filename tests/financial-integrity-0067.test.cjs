'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),v=require('../scripts/qa/financial-integrity-0067.cjs');
function fixture(status=null){
 const d=Object.fromEntries(v.tables.map(t=>[t,[]]));
 d.drivers=[{id:'driver'}];d.services=[{id:'service'}];
 d.cash_accounts=[{id:'driver-account',account_type:'driver',driver_id:'driver',status:'active',currency_code:'EUR',opening_balance:0},{id:'central',account_type:'central',driver_id:null,status:'active',currency_code:'EUR',opening_balance:0}];
 d.service_financials=[{id:'financial',service_id:'service',total_amount:20,paid_amount:20,pending_amount:0}];
 d.service_payments=[{id:'payment',service_id:'service',service_financial_id:'financial',amount:20,currency_code:'EUR',payment_method:'cash',payment_status:'completed'}];
 d.service_payment_allocations=[{id:'payment-allocation',payment_id:'payment',service_financial_id:'financial',allocated_amount:20}];
 d.cash_movements=[{id:'collection',cash_account_id:'driver-account',actor_driver_id:'driver',service_id:'service',service_payment_id:'payment',movement_type:'inflow',movement_category:'service_payment',amount:20,currency_code:'EUR',source_type:'service_payment',source_id:'payment',idempotency_key:'cash:payment'}];
 d.usage=[];
 if(status){
  d.cash_remittances=[{id:'remittance',human_code:'REM-LOCAL',status,source_model_version:2,source_cash_account_id:'driver-account',destination_cash_account_id:'central',driver_id:'driver',submitted_by_driver_id:'driver',submitted_at:'2026-01-01',declared_amount:20,verified_amount:status==='verified'?20:null,verified_at:status==='verified'?'2026-01-02':null,verified_by_user_id:status==='verified'?'admin':null,currency_code:'EUR'}];
  d.cash_remittance_items=[{id:'item',remittance_id:'remittance',cash_movement_id:'collection',service_payment_id:'payment',service_id:'service',amount:20}];
  d.driver_cash_source_allocations=[{id:'allocation',cash_movement_id:'collection',cash_account_id:'driver-account',driver_id:'driver',currency_code:'EUR',allocation_type:'remittance',remittance_id:'remittance',status:status==='verified'?'applied':'reserved',amount:20}];
  d.usage=[{cash_movement_id:'collection',original_amount:20,allocated_amount:20}];
  if(status==='verified')d.cash_movements.push(...[['sent','outflow','driver-account','remittance_sent'],['received','inflow','central','remittance_received']].map(([id,movement_type,cash_account_id,movement_category])=>({id,cash_account_id,movement_type,movement_category,amount:20,currency_code:'EUR',remittance_id:'remittance',actor_driver_id:'driver',source_type:'cash_remittance',source_id:'remittance',idempotency_key:id})));
 }
 d.balances=[{cash_account_id:'driver-account',amount:status==='verified'?0:20},{cash_account_id:'central',amount:status==='verified'?20:0}];
 d.origins=v.tables.flatMap(t=>d[t].map(r=>({table_name:t,row_id:r.id,origin:'real'})));return d;
}
const expect=(d,code)=>{const r=v.verify(d);assert.equal(r.pass,false);assert.ok(r.blockers.some(b=>b.code===code),JSON.stringify(r.blockers));};
test('0067 verifier allows legitimate nonzero cash and cash not remitted',()=>{const r=v.verify(fixture());assert.equal(r.pass,true,JSON.stringify(r.blockers));assert.ok(r.information.some(i=>i.code==='ACCOUNT_BOOK_BALANCE'&&i.amount==='20.00'));});
test('0067 verifier allows submitted remittance without premature transfers',()=>assert.equal(v.verify(fixture('submitted')).pass,true));
test('0067 verifier allows received remittance without premature transfers',()=>assert.equal(v.verify(fixture('received')).pass,true));
test('0067 verifier accepts verified remittance with exact paired transfer and applied sources',()=>assert.equal(v.verify(fixture('verified')).pass,true));
test('0067 verifier detects duplicate payment effects',()=>{const d=fixture();d.cash_movements.push({...d.cash_movements[0],id:'duplicate',idempotency_key:'another'});d.origins.push({table_name:'cash_movements',row_id:'duplicate',origin:'real'});expect(d,'DUPLICATE_PAYMENT_EFFECT');});
test('0067 verifier detects missing verified remittance movement',()=>{const d=fixture('verified');d.cash_movements=d.cash_movements.filter(m=>m.id!=='received');expect(d,'REMITTANCE_TRANSFER_COUNT');});
test('0067 verifier detects movement on wrong account and holder',()=>{const d=fixture('verified');d.cash_movements.find(m=>m.id==='sent').cash_account_id='central';expect(d,'REMITTANCE_TRANSFER_MISMATCH');});
test('0067 verifier detects a real book mismatch',()=>{const d=fixture();d.balances[0].amount=19;expect(d,'BOOK_BALANCE_MISMATCH');});
test('0067 verifier detects REAL/QA crossing',()=>{const d=fixture();d.origins.find(o=>o.table_name==='cash_accounts'&&o.row_id==='driver-account').origin='qa';expect(d,'SCOPE_CROSSING');});
test('0067 verifier distinguishes physical count differences from book corruption',()=>{const d=fixture();d.cash_counts.push({id:'count',cash_account_id:'driver-account',expected_amount:20,counted_amount:19,difference_amount:-1,status:'counted'});d.origins.push({table_name:'cash_counts',row_id:'count',origin:'real'});const r=v.verify(d);assert.equal(r.pass,true,JSON.stringify(r.blockers));assert.ok(r.information.some(i=>i.code==='DOCUMENTED_PHYSICAL_DIFFERENCE'));d.cash_counts[0].difference_amount=0;expect(d,'DISCREPANCY_FORMULA');});
test('0067 verifier rejects source overconsumption and invalid usage mirror',()=>{const d=fixture('verified');d.driver_cash_source_allocations[0].amount=21;expect(d,'SOURCE_OVERALLOCATED');expect(d,'SOURCE_USAGE_MISMATCH');});
test('0067 verifier detects incorrect payment, pending and foreign source references',()=>{const d=fixture();d.service_financials[0].pending_amount=1;expect(d,'SERVICE_PENDING_MISMATCH');d.cash_movements[0].source_id='wrong';expect(d,'PAYMENT_SOURCE_REFERENCE');});
module.exports={fixture};
test('0067 verifier allows only monotonic app-session heartbeat fields',()=>{const before=[{id:'session',active_context:'conductor',expires_at:'2026-02-01',last_seen_at:'2026-01-01',updated_at:'2026-01-01'}],after=[{...before[0],last_seen_at:'2026-01-02',updated_at:'2026-01-02'}];assert.equal(v.compareSessionHeartbeats(before,after).pass,true);});
test('0067 verifier blocks session identity, context, expiry and row-set changes',()=>{const b=[{id:'session',active_context:'conductor',expires_at:'2026-02-01',last_seen_at:'2026-01-01'}];for(const patch of [{active_context:'superadmin'},{expires_at:'2027-01-01'},{id:'other'}])assert.equal(v.compareSessionHeartbeats(b,[{...b[0],...patch}]).pass,false);assert.equal(v.compareSessionHeartbeats(b,[]).pass,false);});
test('0067 verifier rejects backwards, invalid and removed session timestamps',()=>{const b=[{id:'session',last_seen_at:'2026-01-02'}];for(const last_seen_at of ['2026-01-01','invalid',null])assert.equal(v.compareSessionHeartbeats(b,[{id:'session',last_seen_at}]).pass,false);});
