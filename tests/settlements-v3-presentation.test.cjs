'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {setup,fixture,uuid,settle}=require('./settlements-presentation-harness.cjs');
const clone=v=>JSON.parse(JSON.stringify(v));
function v3Fixture(mixed=false){
 const tables=fixture(1),row=tables.get_admin_settlements[0];
 const economic={version:3,gross:110,taxable_base:100,output_vat:10,collaborator_base:90,input_vat:9,
  collaborator_payable:99,net_margin:10,gross_retained:11};
 const item={...row.items[0],id:uuid(710),settlement_id:row.settlement_id,item_type:'service_income',gross_amount:'110.00',eligible_amount:'110.00',
  driver_percentage_snapshot:'90.0000',elara_percentage_snapshot:'10.0000',driver_amount_snapshot:'99.00',elara_amount_snapshot:'11.00',
  economic_snapshot:{...economic,agreement_id:uuid(800),collaborator_percentage:'90.0000',minimum_margin_percentage:'10.0000',output_vat_percentage:'10.0000',
   input_vat_percentage:'10.0000',input_vat_deductible:true,minimum_margin_amount:'10.00',rounding_base_adjustment:'0.00'}};
 Object.assign(row,{calculation_version:3,driver_type_snapshot:'external_collaborator',frequency_snapshot:'weekly',calculation_method_snapshot:'elara_commission',
  status:'approved',gross_eligible_amount:mixed?'220.00':'110.00',calculation_base_amount:mixed?'220.00':'110.00',driver_percentage:'90.0000',elara_percentage:'10.0000',
  driver_amount:mixed?'198.00':'99.00',elara_amount:mixed?'22.00':'11.00',cash_offset_amount:'0.00',payable_amount:mixed?'198.00':'99.00',
  pending_amount:mixed?'198.00':'99.00',service_item_count:mixed?2:1,items:[item],economic_snapshot:{...economic,v3_service_count:1}});
 if(mixed)row.items.push({...clone(item),id:uuid(711),service_id:uuid(701),service_human_code:'SRV-000002',economic_snapshot:null});
 // List RPC has no items/economics; detail to_jsonb(item) and the existing raw
 // header read expose the nullable fields added by 0084, without new queries.
 tables.settlements=[{...clone(row),id:row.settlement_id}];
 return tables;
}
function harness(tables=v3Fixture(),options={}){
 return setup({tables,...options,rpc:async(name,args)=>{
  if(name==='get_admin_settlements')return {data:tables.get_admin_settlements.slice(args.p_offset,args.p_offset+args.p_limit).map(row=>{
   const {items,economic_snapshot,...list}=row;return {...list,total_count:tables.get_admin_settlements.length};
  })};
  if(name==='get_admin_settlement_detail')return {data:tables.get_admin_settlements.filter(row=>row.settlement_id===args.p_settlement_id)};
  throw Error('Unexpected non-read operation: '+name);
 }});
}
function section(s,title){return [...s.document.querySelectorAll('#settlement-detail-content .settlement-detail-section')].find(e=>e.querySelector('h3').textContent===title);}
function fields(element){return Object.fromEntries([...element.querySelectorAll('.modal__field')].map(e=>[e.querySelector('dt').textContent,e.querySelector('dd').textContent]));}
test('v3: list uses the existing reads, gross payable and per-service label',async()=>{
 const s=harness();await s.show();const row=s.panel().querySelector('.settlements-row');assert(row);
 assert.match(row.textContent,/110,00 EUR/);assert.match(row.textContent,/Bruto heredado/);assert.match(row.textContent,/Por servicio/);assert.match(row.textContent,/99,00 EUR/);
 assert.doesNotMatch(row.textContent,/90.*conductor/);assert.match(s.document.getElementById('settlements-summary').textContent,/99,00 EUR/);
 assert(s.calls.every(c=>!c.rpc||c.rpc==='get_admin_settlements'));
 const legacy=setup({tables:fixture(1)});await legacy.show();
 assert.deepEqual(s.calls.filter(c=>c.table).map(c=>c.table),legacy.calls.filter(c=>c.table).map(c=>c.table));
});
test('v3: 110 client, 100 base, 10 VAT, 90 + 9 collaborator, 10 margin and 11 gross retained remain distinct',async()=>{
 const s=harness();await s.show();await s.detail();const main=fields(section(s,'Importes confirmados')),net=fields(section(s,'Desglose económico · solo servicios v3'));
 assert.equal(fields(section(s,'Liquidación'))['Modelo de cálculo'],'Base imponible · versión 3');
 assert.equal(main['Base de cálculo heredada · importe bruto'],'110,00 EUR');assert.equal(main['Importe bruto retenido por ELARA'],'11,00 EUR');
 assert.equal(net['Base imponible del cliente'],'100,00 EUR');assert.equal(net['IVA repercutido por ELARA'],'10,00 EUR');
 assert.equal(net['Base de la factura del colaborador'],'90,00 EUR');assert.equal(net['IVA del colaborador · deducible en este modelo'],'9,00 EUR');
 assert.equal(net['Total bruto del colaborador'],'99,00 EUR');assert.equal(net['Margen bruto ELARA sin IVA'],'10,00 EUR');
 assert.equal(net['Bruto retenido por ELARA · no es margen neto'],'11,00 EUR');
 const item=fields(section(s,'Servicio incluido · cálculo v3'));assert.equal(item['Porcentaje del colaborador sobre base'],'90,0000 %');
 assert.equal(section(s,'Porcentajes de esta liquidación'),undefined);assert.equal(s.calls.filter(c=>c.rpc==='get_admin_settlement_detail').length,1);
});
test('v3: mixed period shows only v3 economics, legacy items and full gross totals without double counting',async()=>{
 const s=harness(v3Fixture(true));await s.show();await s.detail();
 assert.equal(fields(section(s,'Importes confirmados'))['Total bruto del colaborador'],'198,00 EUR');
 const net=fields(section(s,'Desglose económico · solo servicios v3'));assert.equal(net['Servicios con cálculo v3'],'1');assert.equal(net['Base imponible del cliente'],'100,00 EUR');
 assert.equal(net['Margen bruto ELARA sin IVA'],'10,00 EUR');assert.match(section(s,'Servicio incluido · cálculo anterior').textContent,/SRV-000002/);
 const count=s.document.querySelectorAll('#settlement-detail-content h3').length;
 assert.match(s.document.getElementById('settlement-detail-content').textContent,/Los demás conservan su cálculo anterior/);
 s.api.close();await s.detail();assert.equal(s.document.querySelectorAll('#settlement-detail-content h3').length,count);
 assert.equal([...s.document.querySelectorAll('#settlement-detail-content h3')].filter(e=>e.textContent==='Servicio incluido · cálculo v3').length,1);
 assert.equal(s.document.querySelectorAll('.settlements-row').length,1);
});
test('v3: missing, incoherent or unknown-version snapshots never enable financial presentation',()=>{
 for(const change of [r=>r.calculation_version=4,r=>r.economic_snapshot=null,r=>r.economic_snapshot.net_margin='11.00',
  r=>r.economic_snapshot.collaborator_payable='90.00',r=>r.economic_snapshot.input_vat='9.001',r=>r.economic_snapshot.v3_service_count=2,
  r=>r.driver_type_snapshot='internal_driver']){
  const tables=v3Fixture(),row=tables.get_admin_settlements[0],raw=tables.settlements[0],s=harness(tables);change(raw);
  if(raw.driver_type_snapshot==='internal_driver')row.driver_type_snapshot='internal_driver';
  assert.throws(()=>s.api.enrich(row,raw));
 }
});
test('v3: corrupted, foreign, missing or duplicated detail items fail closed without actions',async()=>{
 for(const change of [r=>r.items[0].economic_snapshot.input_vat='10.00',r=>r.items[0].settlement_id=uuid(999),
  r=>delete r.items[0].economic_snapshot,r=>r.items.push(clone(r.items[0])),r=>r.items=[],r=>r.items[0].economic_snapshot.input_vat_deductible=false,
  r=>r.items[0].economic_snapshot.minimum_margin_amount='10.01']){
  const tables=v3Fixture(),s=harness(tables);await s.show();change(tables.get_admin_settlements[0]);await s.detail();
  assert.match(s.document.getElementById('settlement-detail-content').textContent,/No se pudo confirmar el detalle/);
  assert.equal(s.document.querySelectorAll('#settlement-detail-actions button').length,0);
 }
});
test('v3: full custody reservation remains distinct from actual payment and net margin',async()=>{
 const tables=v3Fixture();for(const r of [tables.get_admin_settlements[0],tables.settlements[0]])Object.assign(r,{cash_offset_amount:'99.00',payable_amount:'0.00',pending_amount:'0.00',payment_status:'paid'});
 const s=harness(tables);await s.show();await s.detail();const main=fields(section(s,'Importes confirmados'));
 assert.equal(main['Compensación de efectivo reservada'],'99,00 EUR');assert.equal(main['Efectivamente pagado'],'0,00 EUR');
 assert.equal(fields(section(s,'Desglose económico · solo servicios v3'))['Margen bruto ELARA sin IVA'],'10,00 EUR');
 assert.equal(s.document.querySelectorAll('#settlements-summary strong')[4].textContent,'0');assert.equal(s.document.querySelector('[data-settlement-admin-action="pay"]'),null);
});
test('v1/v2: legacy labels, enrichment and reads remain unchanged',async()=>{
 for(const version of [1,2]){
  const tables=fixture(1);tables.settlements[0].calculation_version=version;const s=setup({tables});await s.show();await s.detail();
  const main=fields(section(s,'Importes confirmados'));assert.equal(main['Base de cálculo'],'100,30 EUR');assert.equal(main['Importe ELARA'],'65,19 EUR');
  assert.equal(section(s,'Desglose económico · solo servicios v3'),undefined);
  assert.equal(Boolean(section(s,'Porcentajes de esta liquidación')),version===1);
  assert.equal(Object.prototype.hasOwnProperty.call(s.api.enrich(tables.get_admin_settlements[0],tables.settlements[0]),'economic_snapshot'),false);
 }
});
test('v3: unauthorized context and stale detail cannot expose data or enable actions',async()=>{
 const denied=harness(v3Fixture(),{role:'conductor'});await denied.show();assert.equal(denied.calls.length,0);
 const s=harness();await s.show();const native=s.window.ElaraSupabase.client.rpc;let release;const gate=new Promise(r=>release=r);
 s.window.ElaraSupabase.client.rpc=async(name,args)=>{if(name==='get_admin_settlement_detail')await gate;return native(name,args);};
 const pending=s.detail();await settle();s.actor(uuid(901));release();await pending;
 assert.equal(s.document.querySelectorAll('#settlement-detail-actions button').length,0);
});
