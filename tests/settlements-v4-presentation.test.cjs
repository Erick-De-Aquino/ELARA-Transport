'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {setup,fixture,uuid,settle}=require('./settlements-presentation-harness.cjs');
const clone=v=>JSON.parse(JSON.stringify(v));
function v4Fixture(mixed=false){
 const tables=fixture(1),row=tables.get_admin_settlements[0];
 const economic={version:4,gross:110,taxable_base:100,output_vat:10,driver_commission:35,driver_remuneration_vat:0,driver_payable:35,elara_economic_difference:65,gross_retained:75};
 const item={...row.items[0],id:uuid(710),settlement_id:row.settlement_id,item_type:'service_income',gross_amount:'110.00',eligible_amount:'110.00',driver_percentage_snapshot:'35.0000',elara_percentage_snapshot:'65.0000',driver_amount_snapshot:'35.00',elara_amount_snapshot:'75.00',economic_snapshot:{...economic,agreement_id:uuid(800),driver_percentage:'35.0000',output_vat_percentage:'10.0000'}};
 Object.assign(row,{calculation_version:4,driver_type_snapshot:'internal_driver',status:'approved',gross_eligible_amount:mixed?'220.00':'110.00',calculation_base_amount:mixed?'220.00':'110.00',driver_amount:mixed?'73.50':'35.00',elara_amount:mixed?'146.50':'75.00',cash_offset_amount:'0.00',payable_amount:mixed?'73.50':'35.00',pending_amount:mixed?'73.50':'35.00',service_item_count:mixed?2:1,items:[item],economic_snapshot:{...economic,v4_service_count:1}});
 if(mixed)row.items.push({...clone(item),id:uuid(711),service_id:uuid(701),service_human_code:'SRV-000002',driver_amount_snapshot:'38.50',elara_amount_snapshot:'71.50',economic_snapshot:null});
 tables.settlements=[{...clone(row),id:row.settlement_id}];
 return tables;
}
function harness(tables=v4Fixture(),options={}){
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
test('v4 example separates 110 gross, 100 base, 35 commission and 65 ELARA income',async()=>{
 const s=harness();await s.show();await s.detail();const net=fields(section(s,'Desglose económico · solo servicios v4')),main=fields(section(s,'Importes confirmados'));
 assert.equal(net['Base imponible del servicio'],'100,00 EUR');assert.equal(net['Comisión del chófer'],'35,00 EUR');assert.equal(net['Ingresos de ELARA'],'65,00 EUR');assert.equal(net['IVA de la remuneración del conductor'],'0,00 EUR');assert.equal(net['Bruto retenido por ELARA'],'75,00 EUR');assert.equal(main['Base de cálculo heredada · importe bruto'],'110,00 EUR');assert.equal(main['Efectivamente pagado'],'0,00 EUR');assert.match(s.panel().textContent,/Por servicio/);assert.equal(section(s,'Porcentajes de esta liquidación'),undefined);
});
test('v4 mixed period preserves legacy gross calculation and only aggregates v4 economics',async()=>{
 const s=harness(v4Fixture(true));await s.show();await s.detail();assert.equal(fields(section(s,'Importes confirmados'))['Participación del conductor'],'73,50 EUR');assert.equal(fields(section(s,'Desglose económico · solo servicios v4'))['Ingresos de ELARA'],'65,00 EUR');assert.match(section(s,'Servicio incluido · cálculo anterior').textContent,/38,50 EUR/);const headings=s.document.querySelectorAll('#settlement-detail-content h3').length;s.api.close();await s.detail();assert.equal(s.document.querySelectorAll('#settlement-detail-content h3').length,headings);
});
test('v4 rejects incoherent headers and incompatible driver types',()=>{
 for(const change of [r=>r.economic_snapshot=null,r=>r.economic_snapshot.driver_remuneration_vat=1,r=>r.economic_snapshot.elara_economic_difference=75,r=>r.economic_snapshot.driver_payable=36,r=>r.economic_snapshot.v4_service_count=2,r=>r.economic_snapshot.gross='110.001',r=>r.driver_type_snapshot='external_collaborator',r=>r.economic_snapshot.version=3]){
  const t=v4Fixture(),s=harness(t);change(t.settlements[0]);if(t.settlements[0].driver_type_snapshot==='external_collaborator')t.get_admin_settlements[0].driver_type_snapshot='external_collaborator';assert.throws(()=>s.api.enrich(t.get_admin_settlements[0],t.settlements[0]));
 }
});
test('v4 malformed detail snapshots fail closed without actions',async()=>{
 for(const change of [r=>r.items[0].economic_snapshot.driver_percentage=36,r=>r.items[0].economic_snapshot.output_vat_percentage=20,r=>r.items[0].economic_snapshot.agreement_id='invalid',r=>r.items[0].economic_snapshot.version=3,r=>delete r.items[0].economic_snapshot,r=>r.items.push(clone(r.items[0])),r=>r.items[0].elara_amount_snapshot=65,r=>r.items=[]]){
  const t=v4Fixture(),s=harness(t);await s.show();change(t.get_admin_settlements[0]);await s.detail();assert.match(s.document.getElementById('settlement-detail-content').textContent,/No se pudo confirmar el detalle/);assert.equal(s.document.querySelectorAll('#settlement-detail-actions button').length,0);
 }
});
test('v4 custody reservation is not a payment or ELARA income',async()=>{
 const t=v4Fixture();for(const r of [t.get_admin_settlements[0],t.settlements[0]])Object.assign(r,{cash_offset_amount:'35.00',payable_amount:'0.00',pending_amount:'0.00'});const s=harness(t);await s.show();await s.detail();const m=fields(section(s,'Importes confirmados'));assert.equal(m['Compensación de efectivo reservada'],'35,00 EUR');assert.equal(m['Efectivamente pagado'],'0,00 EUR');assert.equal(fields(section(s,'Desglose económico · solo servicios v4'))['Ingresos de ELARA'],'65,00 EUR');assert(s.calls.every(c=>!c.rpc||['get_admin_settlements','get_admin_settlement_detail'].includes(c.rpc)));
});
