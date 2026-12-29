'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture,setup,uuid}=require('../receivables-presentation-harness.cjs');
test('0110 actual CxC detail names customer credit and does not invent a physical cash entry',async()=>{
 const tables=fixture(1);tables.service_payments[0].payment_method='customer_credit';tables.service_payments[0].payment_status='completed';
 const s=setup({tables,rpc:async(name,args)=>{
  if(name==='get_admin_cash_movements')return {data:[]};
  if(name==='get_service_financial_close_context')return {data:{service_id:args.p_service_id,pricing_status:'finalized',operational_status:'completed',total_amount:'100.30',receivable:{id:uuid(1)}}};
  throw Error('Unexpected RPC '+name);
 }});
 await s.show();await s.detail();const text=s.document.getElementById('receivable-detail-content').textContent;
 assert.match(text,/Saldo a favor aplicado/);assert.match(text,/Importe de este pago/);assert.match(text,/no genera entrada de efectivo ni movimiento de Caja/);assert.doesNotMatch(text,/customer_credit|CASH-000001/);
});
