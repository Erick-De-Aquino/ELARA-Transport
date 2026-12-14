'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {setup,fixture,plan,uuid,settle}=require('./settlements-presentation-harness.cjs');
const copy=v=>JSON.parse(JSON.stringify(v));
function versionPlan(version=3,mixed=false,override=false){
 const p=plan();p.calculation_version=version;p.driver.type=version===3?'external_collaborator':'internal_driver';
 const percentage=version===3?'90.0000':'35.0000';
 const e={version,gross:110,taxable_base:100,output_vat:10,gross_retained:version===3?11:75,agreement_id:uuid(800),output_vat_percentage:'10.0000',agreement_selection_version:2,percentage_source:override?'driver_override':'settlement_rule',rule_id:override?null:uuid(801),override_id:override?uuid(802):null,percentage_effective_date:'2026-11-10',percentage_effective_at:'2026-11-09T23:30:00Z'};
 Object.assign(e,version===3?{collaborator_base:90,input_vat:9,collaborator_payable:99,net_margin:10,input_vat_percentage:'10.0000',collaborator_percentage:percentage,minimum_margin_percentage:'10.0000',minimum_margin_amount:10,input_vat_deductible:true}:{driver_commission:35,driver_remuneration_vat:0,driver_payable:35,elara_economic_difference:65,driver_percentage:percentage});
 p.eligible_services=[{service_id:uuid(700),assignment_id:uuid(701),financial_id:uuid(702),human_code:'SRV-LOCAL',currency_code:'EUR',economic_date:'2026-11-12',service_price:'110.00',driver_amount:version===3?'99.00':'35.00',elara_amount:version===3?'11.00':'75.00',percentage:{driver_percentage:percentage,elara_percentage:version===3?'10.0000':'65.0000',source:e.percentage_source,...(override?{override_id:e.override_id}:{rule_id:e.rule_id})},economic_snapshot:e}];
 p.gross_service_amount='110.00';p.driver_earnings_amount=version===3?'99.00':'35.00';p.elara_amount=version===3?'11.00':'75.00';p.cash_offset_proposed='10.00';p.payable_amount=version===3?'89.00':'25.00';
 if(mixed){p.eligible_services.push({...copy(plan().eligible_services[0]),service_id:uuid(710),economic_snapshot:null});p.gross_service_amount='210.30';p.driver_earnings_amount=version===3?'134.11':'70.11';p.elara_amount=version===3?'76.19':'140.19';p.payable_amount=version===3?'124.11':'60.11';}
 return p;
}
function harness(version=3,opts={}){
 const p=version===2?plan():versionPlan(version,opts.mixed,opts.override),tables=fixture(0);tables.drivers[0].driver_type=p.driver.type||'internal_driver';let versionCalls=0,writeCount=0;const h=setup({tables,rpc:async(name,args)=>{
  if(name==='get_admin_settlements')return {data:[]};
  if(name==='preview_settlement_generation'){if(opts.base)return opts.base(args);const b=copy(p);delete b.calculation_version;for(const s of b.eligible_services)delete s.economic_snapshot;b.blockers=version>2?[version===3?'explicit_v3_generation_required':'explicit_v4_generation_required']:[];return {data:b};}
  if(name==='preview_external_settlement_v3'||name==='preview_internal_settlement_v4'){versionCalls++;if(opts.versioned)return opts.versioned(name,args,versionCalls);return {data:copy(p)};}
  if(name.startsWith('generate')){writeCount++;return opts.write?opts.write(name,args):{data:uuid(999)};}
  throw Error('Unexpected RPC '+name);
 }});const values={driver:uuid(500),from:p.period_start,to:p.period_end,notes:'Local fixture'},attempt=()=>({kind:'generate',id:null,scope:uuid(900)+'/administrativo',state:'rejected'});return {h,p,values,attempt,writes:()=>writeCount,versions:()=>versionCalls};
}

for(const v of [3,4])test('0089 configured general policy without explicit agreement v'+v,async()=>{const s=harness(v);const e=s.p.eligible_services[0].economic_snapshot;Object.assign(e,{agreement_id:null,net_model_version:1,original_calculation_version:2,original_economic_amount:v===4?'38.50':'99.00',economic_adjustment_amount:v===4?'-3.50':'0.00',policy_rule_id:e.rule_id,economic_basis:'final_price_inclusive'});const p=await s.h.api.preview(s.values);assert(s.h.api.planReady(p));assert.match(s.h.api.planHtml(p),/base imponible/i);});
for(const v of [3,4])test('0089 individual exception and malformed policy proof fail closed v'+v,async()=>{const s=harness(v,{override:true});const e=s.p.eligible_services[0].economic_snapshot;Object.assign(e,{agreement_id:null,net_model_version:1,original_calculation_version:2,original_economic_amount:v===4?'38.50':'99.00',economic_adjustment_amount:v===4?'-3.50':'0.00',policy_rule_id:uuid(810),economic_basis:'final_price_inclusive'});assert(s.h.api.planReady(s.p));for(const change of [{original_calculation_version:9},{original_economic_amount:'40.00'},{economic_adjustment_amount:'1.00'},{net_model_version:2},{policy_rule_id:'unknown'},{economic_basis:'cash_received'},{rule_id:uuid(810)},{agreement_id:uuid(800)}]){const p=copy(s.p);Object.assign(p.eligible_services[0].economic_snapshot,change);assert.equal(s.h.api.planReady(p),false);}});
