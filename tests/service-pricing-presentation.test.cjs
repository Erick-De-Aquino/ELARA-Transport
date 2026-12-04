'use strict';
const test=require('node:test'),assert=require('assert/strict'),fs=require('fs'),vm=require('vm'),crypto=require('crypto');
const {setup:base,uuid,fixtureRows,settle}=require('./services-presentation-harness.cjs');
function setup(handler){
 const h=base({rows:fixtureRows(1)});h.window.location={hash:'#servicios'};let role='superadmin';h.window.ElaraAuth.getActiveContext=()=>role;
 const proto=h.window.HTMLElement.prototype;proto.focus=function(){Object.defineProperty(h.document,'activeElement',{configurable:true,value:this});};proto.reportValidity=()=>true;
 Object.defineProperty(proto,'elements',{configurable:true,get(){return Object.fromEntries([...this.querySelectorAll('[name]')].map(e=>[e.name,e]));}});
 const calls=[],policy={id:uuid(999),rate:'10',history:[{id:uuid(999),rate:'10',effective_from:'2026-01-01',reason:'Local initial'}]},context={service_id:uuid(1),operational_status:'completed',pricing_status:'draft',currency:'EUR',agreed_total:'20',policy,tax_review:{id:uuid(998),tax_point_at:'2026-01-02T10:00:00Z',evidence:'Local supply evidence',reason:'Confirmed local supply',reviewed_at:'2026-01-03T10:00:00Z',reviewed_by:uuid(997)}};
 h.window.ElaraSupabase.client.rpc=async(name,args)=>{calls.push({name,args});if(handler){const result=await handler(name,args);if(result)return result;}if(name==='get_service_pricing_context')return {data:context};if(name==='get_service_tax_configuration')return {data:policy};if(name==='admin_finalize_service_total')return {data:{service_id:args.p_service_id,total:args.p_total}};if(name==='admin_set_service_agreed_price')return {data:{service_id:args.p_service_id,agreed_total:args.p_total}};throw Error('Unexpected RPC');};
 vm.runInContext(fs.readFileSync('src/js/service-pricing.js','utf8'),h.context);
 const form=()=>h.document.querySelector('.service-pricing-modal form');
 return {...h,api:h.window.ElaraServicePricing,calls,policy,context,form,open:()=>h.window.ElaraServicePricing.open(uuid(1)),role:value=>role=value};
}
test('inclusive arithmetic uses decimal integers, handles all small totals and rejects invalid precision',()=>{
 const {api}=setup();assert.deepEqual(JSON.parse(JSON.stringify(api.quote('20','10'))),{total:'20.00',base:'18.18',tax:'1.82',rate:'10.0000'});
 for(const rate of ['0','4','10','21','100','7.1256'])for(let cents=0;cents<3000;cents++){const q=api.quote((cents/100).toFixed(2),rate);assert.equal(api.decimal(q.base)+api.decimal(q.tax),BigInt(cents));}
 for(const value of ['-1','1.001','1e2','Infinity','NaN','1.000,00','9999999999999'])assert.throws(()=>api.total(value));assert.equal(api.total('20,01'),'20.01');
});
test('completed opens total-only form with preview; double submit creates one confirmed request and no cash call',async()=>{
 let release;const h=setup(async name=>{if(name==='admin_finalize_service_total')await new Promise(r=>release=r);});await h.open();const form=h.form();assert.ok(form);assert.ok(form.querySelector('[name=tax_point]'));assert.match(form.textContent,/IVA aplicable al devengo/);assert.match(form.textContent,/18,18/);assert.match(form.textContent,/1,82/);
 const submit=()=>form.onsubmit({preventDefault(){}});submit();submit();await settle();assert.equal(h.calls.filter(c=>c.name==='admin_finalize_service_total').length,1);release();await settle();assert.match(form.querySelector('[role=status]').textContent,/confirmado/);assert.equal(form.querySelector('[type=submit]').disabled,true);assert.ok(h.calls.every(c=>['get_service_pricing_context','admin_finalize_service_total'].includes(c.name)));
 h.click(form.querySelector('[data-price-close]'));assert.equal(h.form(),null);assert.equal(h.document.querySelector('.app-shell').hasAttribute('inert'),false);
});
test('save agreed price remains distinct from finalization and payment; cancel never writes',async()=>{
 const h=setup();await h.open();h.click(h.form().querySelector('[data-price-close]'));assert.equal(h.calls.length,1);await h.open();h.form().querySelector('input').value='21.05';h.click(h.form().querySelector('[data-price-draft]'));await settle();assert.equal(h.calls.at(-1).name,'admin_set_service_agreed_price');assert.equal(h.calls.at(-1).args.p_total,'21.05');assert.equal(h.calls.at(-1).args.p_expected_total,'20');assert.match(h.form().textContent,/sigue en borrador/);
});
test('uncertain response freezes resubmission, preserves amount and never claims success',async()=>{
 const h=setup(name=>{if(name==='admin_finalize_service_total')throw Error('Transport lost');});await h.open();const f=h.form();f.onsubmit({preventDefault(){}});await settle();assert.equal(f.querySelector('input').value,'20');assert.match(f.querySelector('[role=status]').textContent,/Transport lost/);assert.doesNotMatch(f.querySelector('[role=status]').textContent,/confirmado/);f.onsubmit({preventDefault(){}});await settle();assert.equal(h.calls.filter(c=>c.name==='admin_finalize_service_total').length,1);
});
test('VAT conflict requires review; session change discards late confirmation and removes overlay',async()=>{
 let release;const h=setup(async name=>{if(name==='admin_finalize_service_total')await new Promise(r=>release=r);});await h.open();h.form().onsubmit({preventDefault(){}});await settle();h.role('conductor');h.window.dispatchEvent(new h.window.CustomEvent('elara:auth-session-updated'));assert.equal(h.form(),null);release();await settle();assert.equal(h.form(),null);
 const c=setup(name=>name==='admin_finalize_service_total'?{error:{code:'40001',message:'VAT changed'}}:null);await c.open();c.form().onsubmit({preventDefault(){}});await settle();assert.match(c.form().textContent,/vuelve a abrir/);assert.equal(c.form().querySelector('[type=submit]').disabled,true);
});
test('non-admin and forbidden operational states cannot open a pricing editor',async()=>{
 const h=setup();h.role('conductor');await h.open();assert.equal(h.calls.length,0);h.role('superadmin');for(const status of ['cancelled','no_show','not_performed']){h.context.operational_status=status;await assert.rejects(h.open);assert.equal(h.form(),null);}
});
test('settings exposes service VAT history and restricts editing to Superadmin',async()=>{
 const h=setup(),host=h.document.createElement('div');h.document.body.append(host);h.role('administrativo');await h.api.renderSettings(host,()=>true);assert.equal(h.calls.length,0);h.role('superadmin');await h.api.renderSettings(host,()=>true);assert.match(host.textContent,/Historial de IVA/);assert.ok(host.querySelector('[name=effective]'));assert.ok(host.querySelector('[name=reason]'));
});

test('missing fiscal review or policy blocks finalization while preserving optional draft',async()=>{
 const h=setup();h.context.tax_review=null;h.context.policy=null;await h.open();let f=h.form();assert.equal(f.querySelector('[type=submit]').disabled,true);assert.match(f.textContent,/Falta revisión explícita/);f.onsubmit({preventDefault(){}});await settle();assert.ok(!h.calls.some(c=>c.name==='admin_finalize_service_total'));
 h.click(f.querySelector('[data-price-draft]'));await settle();assert.equal(h.calls.at(-1).name,'admin_set_service_agreed_price');assert.equal(h.calls.at(-1).args.p_total,'20.00');
});

test('explicit review requires evidence and no-advance confirmation, refreshes authoritative policy and keeps amount',async()=>{
 const h=setup((name,args)=>name==='admin_review_service_tax_point'?{data:{id:uuid(996)}}:null);h.context.tax_review=null;h.context.policy=null;await h.open();const f=h.form(),save=f.querySelector('[data-tax-save]');h.click(save);await settle();assert.ok(!h.calls.some(c=>c.name==='admin_review_service_tax_point'));
 f.elements.tax_point.value='2025-11-30T12:30';f.elements.tax_reason.value='Verified actual supply date';f.elements.tax_evidence.value='Local transport document reference';f.elements.ordinary.checked=true;
 h.context.tax_review={id:uuid(996),tax_point_at:new Date(f.elements.tax_point.value).toISOString(),reason:f.elements.tax_reason.value,evidence:f.elements.tax_evidence.value};h.context.policy=h.policy;
 h.click(save);await settle();await settle();assert.equal(h.calls.filter(c=>c.name==='admin_review_service_tax_point').length,1);const call=h.calls.find(c=>c.name==='admin_review_service_tax_point');assert.equal(call.args.p_ordinary_no_advance,true);assert.equal(call.args.p_tax_point_at,h.context.tax_review.tax_point_at);assert.equal(f.querySelector('[name=total]').value,'20');assert.equal(f.querySelector('[type=submit]').disabled,false);
 f.onsubmit({preventDefault(){}});await settle();assert.equal(h.calls.at(-1).args.p_review_id,uuid(996));
});

test('administrative context sees evidence but cannot register or change a tax review',async()=>{
 const h=setup();h.role('administrativo');await h.open();assert.equal(h.form().querySelector('[data-tax-save]'),null);assert.match(h.form().textContent,/Prestación efectiva revisada/);
});
test('late pricing-context response cannot cover a newer detail or invalidated navigation',async()=>{
 let release,current=true;const h=setup(async name=>{if(name==='get_service_pricing_context')await new Promise(r=>release=r);});
 const opening=h.api.open(uuid(1),null,{isCurrent:()=>current});await settle();current=false;release();await opening;assert.equal(h.form(),null);
});
test('confirmed pricing returns to the real detail with focus on its enabled close control',async()=>{
 const h=setup();h.tables.services[0].operational_status='completed';h.tables.service_financials=[{id:uuid(800),service_id:uuid(1),pricing_status:'draft',currency_code:'EUR'}];
 await h.show();await h.window.ElaraServices.openOperationalDetail(uuid(1));h.click(h.document.getElementById('service-detail-financial-edit'));await settle();await settle();assert.ok(h.form());
 h.form().onsubmit({preventDefault(){}});await settle();h.click(h.form().querySelector('[data-price-close]'));
 const modal=h.document.getElementById('service-summary-modal');assert.equal(modal.hidden,false);assert.equal(h.document.getElementById('service-detail-financial-edit').disabled,true);assert.equal(h.document.activeElement?.hasAttribute('data-modal-close'),true);
});
