'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test');
const {harness,submit}=require('./monthly-settlements-read-0096-ui.test.cjs');
const {settle}=require('./settlements-presentation-harness.cjs');
const node=(h,s)=>h.document.querySelector(s);
test('0108 Spanish money groups four digits and preserves exact large amounts',async()=>{
 const h=harness();await h.show();
 for(const [v,want] of [['1093.32','1.093,32 €'],['-1093.32','-1.093,32 €'],['9007199254740993.01','9.007.199.254.740.993,01 €']])assert.equal(h.window.ElaraSettlementAdmin.money(v,'EUR'),want);
});
test('0108 readable period, driver types, significant percentages and module subtitle',async()=>{
 const h=harness('superadmin',(n,a,d)=>{if(n==='list_settlements_unified_0096'){d.rows[0].driver_percentage='35.0000';d.rows[3].driver_percentage='35.1250';return {data:d};}});await h.show();
 const p=node(h,'[data-monthly-period]');p.value='2026-12';node(h,'.monthly-root').onchange({target:p});await settle();
 assert.equal(node(h,'[data-monthly-period-title]'),null);assert.match(node(h,'[data-monthly-period]').textContent,/Diciembre de 2026/);
 const text=node(h,'[data-monthly-results]').textContent;assert(text.includes('35 %'));assert(text.includes('35,125 %'));assert(text.includes('Chofer'));assert(!text.includes('35,0000 %'));
 assert(node(h,'#settlements-summary').textContent.includes('Aprobadas')); assert.match(node(h,'#page-summary').textContent,/liquidaciones/);
 await h.monthly.detail(h.d.rows[0]);assert(!node(h,'[data-monthly-body]').textContent.includes('35,0000 %'));
});
test('0108 atomic approval confirms count and amount then clears selection and refreshes indicators',async()=>{
 let done=false;const h=harness('administrativo',(n,a,d)=>{if(n==='approve_monthly_settlements'){done=true;for(const p of a.p_rows){const r=d.rows.find(r=>r.id===p.id);r.status='approved';r.row_version++;r.actions={view:true};}d.summary.approved+=a.p_rows.length;return {data:{contract:'0093',approved:a.p_rows.map(p=>({id:p.id,version:p.version+1,status:'approved',amount:'35.11'}))}};}});
 await h.show();await h.monthly.selectAll(true);assert(node(h,'[data-monthly-all]').checked);await h.monthly.act('approve',[h.d.rows[0]]);assert.match(node(h,'[data-monthly-form]').textContent,/1 liquidación · 35,11 €/);await submit(h);
 assert(done);assert.equal(h.storage.size,0);assert(node(h,'#monthly-settlement-modal').hidden);assert.match(node(h,'[data-monthly-selection]').textContent,/0 liquidaciones/);assert(h.calls.filter(c=>c.rpc==='list_settlement_workspace_0112').length>=3);
});
test('0108 review resolution needs audited reason for ordinary and complementary',async()=>{
 for(const kind of ['ordinary','complementary']){const h=harness();await h.show();const r=kind==='ordinary'?{...h.d.rows[0],status:'in_review'}:h.d.rows[2];await h.monthly.act('approve',[r]);await submit(h);assert.match(node(h,'[data-monthly-form]').textContent,/motivo es obligatorio/);assert(!h.calls.some(c=>['approve_monthly_settlements','change_monthly_complementary'].includes(c.rpc)));node(h,'[data-monthly-form] textarea').value='Acuerdo y devengos verificados';await submit(h);const c=h.calls.find(c=>['approve_monthly_settlements','change_monthly_complementary'].includes(c.rpc));assert.equal(kind==='ordinary'?c.args.p_rows[0].review_reason:c.args.p_reason,'Acuerdo y devengos verificados');}
});
test('0108 malformed successful approval remains uncertain and double submit sends once',async()=>{
 let release;const h=harness('superadmin',n=>n==='approve_monthly_settlements'?new Promise(r=>release=()=>r({data:{contract:'0093',approved:[]}})):null);await h.show();await h.monthly.act('approve',[h.d.rows[0]]);const first=submit(h);await submit(h);assert.equal(h.calls.filter(c=>c.rpc==='approve_monthly_settlements').length,1);release();await first;assert.equal(h.storage.size,1);assert(!node(h,'#monthly-settlement-modal').hidden);assert.match(node(h,'[data-monthly-form]').textContent,/Respuesta sin confirmar/);
});
test('0108 a changed confirmed amount cannot be reported as approved',async()=>{
 const h=harness('superadmin',(n,a)=>n==='approve_monthly_settlements'?{data:{contract:'0093',approved:[{id:a.p_rows[0].id,version:a.p_rows[0].version+1,status:'approved',amount:'35.12'}]}}:null);await h.show();await h.monthly.act('approve',[h.d.rows[0]]);await submit(h);assert.equal(h.storage.size,1);assert.match(node(h,'[data-monthly-form]').textContent,/Respuesta sin confirmar/);
});
test('0108 unchecked select all wins over an older pending response and never selects a complementary',async()=>{
 let release;const h=harness('superadmin',(n,a,d)=>n==='list_settlements_unified_0096'&&a.p_limit===200?new Promise(r=>release=()=>r({data:{...d,rows:d.rows.map(x=>({...x,actions:{...x.actions,approve_batch:true}}))}})):null);await h.show();const pending=h.monthly.selectAll(true);await h.monthly.selectAll(false);release();await pending;assert.match(node(h,'[data-monthly-selection]').textContent,/0 liquidaciones/);
});
test('0108 an uncertain approval retries the exact request and confirms the stored amount',async()=>{
 let first=true;const h=harness('superadmin',n=>{if(n==='approve_monthly_settlements'&&first){first=false;return {error:{message:'Synthetic connection lost'}};}});await h.show();await h.monthly.act('approve',[h.d.rows[0]]);await submit(h);assert.equal(h.storage.size,1);await submit(h);const calls=h.calls.filter(c=>c.rpc==='approve_monthly_settlements');assert.deepEqual(calls[0].args,calls[1].args);assert.equal(h.storage.size,0);assert(node(h,'#monthly-settlement-modal').hidden);
});
test('0108 complementary response with a different amount is never reported as confirmed',async()=>{
 const h=harness('superadmin',(n,a)=>n==='change_monthly_complementary'?{data:{contract:'0095',complementary:{id:a.p_id,row_version:a.p_version+1,status:'approved',net_amount:'35.12'}}}:null);await h.show();await h.monthly.act('approve',[h.d.rows[1]]);await submit(h);assert.equal(h.storage.size,1);assert(!node(h,'#monthly-settlement-modal').hidden);assert.match(node(h,'[data-monthly-form]').textContent,/Respuesta sin confirmar/);
});
