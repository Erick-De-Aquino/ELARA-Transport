'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const window={};vm.runInNewContext(fs.readFileSync('src/js/service-pricing.js','utf8'),{window,Intl});const credit=window.ElaraCustomerCredit;
test('0110 exact decimal previews preserve price and independent liability',()=>{
 for(const [total,available,use,cash,applied,generated,pending,balance] of [
 ['50.00','0.00',false,'70.00','0.00','20.00','0.00','20.00'],
 ['50.00','100.00',true,'0.00','50.00','0.00','0.00','50.00'],
 ['50.00','20.00',true,'10.00','20.00','0.00','20.00','0.00'],
 ['40.12','20.00',true,'20.13','20.00','0.01','0.00','0.01'],
 ['50.00','100.00',false,'50.00','0.00','0.00','0.00','100.00']]){
  const p=credit.preview(total,{available},use,cash);assert.equal(p.price,total);assert.equal(p.applied,applied);assert.equal(p.generated,generated);assert.equal(p.pending,pending);assert.equal(p.balance,balance);
 }
 assert.equal(credit.preview('40.12',{available:'20.00'},true).cash,'20.12');
 assert.equal(credit.cents('999999999999.99'),99999999999999n);
});
test('0110 rejects invalid cash and never opts into spending automatically',()=>{
 for(const x of ['','-1','0.001','NaN','Infinity','1e2','1.000,00'])assert.throws(()=>credit.cents(x));
 assert.equal(credit.fields({available:'0.00'}),'');assert.match(credit.fields({available:'100.00'}),/name="useCredit"/);assert.doesNotMatch(credit.fields({available:'100.00'}),/checked/);
 const f=credit.financial(credit.preview('50.00',{available:'20.00'},true),{version:'v1'},true,false);assert.equal(f.cash_received,'30.00');assert.equal(f.expected_pending,'50.00');assert.equal(f.expected_credit_version,'v1');assert.equal(f.different,false);
});
const verifier=require('../../scripts/qa/financial-integrity-0067.cjs'),{fixture}=require('../financial-integrity-0067.test.cjs');
function overpayment(){const d=fixture();d.services[0].customer_id='customer';d.service_payments[0].created_by='actor';d.service_payments[0].collection_receipt_id='receipt';d.service_payments[0].cash_received_amount='30.00';d.cash_movements[0].amount='30.00';d.balances[0].amount='30.00';d.customerCreditReceipts=[{id:'receipt',actor_id:'actor',service_id:'service',customer_id:'customer',origin:'real',cash_received:'30.00',cash_applied:'20.00',credit_applied:'0.00',result:{contract:'0110',receipt_id:'receipt',service_id:'service',amount_received:'30.00',credit_applied:'0.00',credit_generated:'10.00'}}];d.customerCreditMovements=[{id:'credit',sequence:'1',receipt_id:'receipt',payment_id:'payment',service_id:'service',customer_id:'customer',origin:'real',actor_id:'actor',kind:'generation',amount:'10.00',balance_after:'10.00',currency_code:'EUR'}];return d;}
test('0110 common verifier reconciles physical cash, service allocation and customer liability',()=>{const r=verifier.verify(overpayment());assert.equal(r.pass,true,JSON.stringify(r.blockers));});
for(const [name,mutate,code] of [
 ['missing liability',d=>{d.customerCreditMovements=[];},'CREDIT_GENERATION_COUNT'],
 ['wrong balance',d=>{d.customerCreditMovements[0].balance_after='11.00';},'CREDIT_BALANCE_CHAIN'],
 ['physical allocation mismatch',d=>{d.cash_movements[0].amount='20.00';},'PAYMENT_MOVEMENT_MISMATCH'],
 ['foreign customer',d=>{d.customerCreditMovements[0].customer_id='other';},'CREDIT_LEDGER_REFERENCE'],
 ['missing receipt',d=>{d.customerCreditReceipts=[];},'CREDIT_PAYMENT_RECEIPT_MISMATCH'],
 ['unfinished receipt',d=>{d.customerCreditReceipts[0].result=null;},'CREDIT_RECEIPT_UNFINISHED']
])test('0110 common verifier rejects '+name,()=>{const d=overpayment();mutate(d);assert(verifier.verify(d).blockers.some(x=>x.code===code));});

test('0110 summary distinguishes physical cash and caps satisfaction at price',()=>{const p=credit.preview('50.00',{available:'20.00'},true,'40.00'),html=credit.summary(p);assert.match(html,/credit-0110-summary/);assert.match(html,/Total satisfecho del servicio<\/dt><dd>50,00/);assert.match(html,/Efectivo recibido<\/dt><dd>40,00/);assert.match(html,/Saldo a favor generado por exceso<\/dt><dd>10,00/);assert.doesNotMatch(html,/cash-close-summary|Aplicado al servicio/);});
test('0110 preview labels distinguish ordinary declaration and recorded receipt',()=>{const p=credit.preview('50.00',{available:'100.00'},true);assert.match(credit.summary(p,'ordinary'),/Efectivo a recibir/);assert.match(credit.summary(p,'declared'),/Efectivo declarado/);assert.match(credit.summary(p),/Efectivo recibido/);});
test('0110 outstanding debt requires a reason; satisfied debt clears any residual reason',()=>{const wallet={available:'20.00',version:'v'},short=credit.preview('50.00',wallet,true,'10.00');for(const reason of [null,'','   '])assert.throws(()=>credit.financial(short,wallet,true,true,reason),/motivo/);assert.equal(credit.financial(short,wallet,true,true,' customer_shortfall ').reason_code,'customer_shortfall');assert.equal(credit.financial(credit.preview('50.00',wallet,true,'40.00'),wallet,true,true,'customer_shortfall').reason_code,null);});

test('0110 collection presentation names debt before and after without changing monetary preview',()=>{const p=credit.preview('20.00',{available:'0.00'},false,'10.00'),before=JSON.stringify(p),html=credit.summary(p,'declared',true);assert.match(html,/Deuda actual antes del cobro/);assert.match(html,/Pendiente tras este cobro/);assert.match(html,/Importe satisfecho por este cobro/);assert.doesNotMatch(html,/Precio definitivo del servicio/);assert.equal(JSON.stringify(p),before);});
