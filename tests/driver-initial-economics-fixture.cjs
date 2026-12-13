'use strict';
function configuration(canOverride=true){return {contract:87,today:'2026-12-13',can_override:canOverride,rules:['internal_driver','external_collaborator'].map((driver_type,i)=>({rule_id:'10000000-0000-4000-8000-00000000880'+i,rule_version:(i?'b':'a').repeat(32),driver_type,currency:'EUR',driver_percentage:i?90:35,calculation_version:i?3:4,effective_from:'2026-12-13',output_vat_percentage:10,input_vat_percentage:i?10:0,minimum_margin_percentage:i?10:0}))};}
function receipt(args,config,person='10000000-0000-4000-8000-000000002002'){
 const p=args.p_profile,c=config.rules.find(r=>r.driver_type===p.p_driver_type);
 return {driver_id:'10000000-0000-4000-8000-000000007777',person_id:p.p_person_id||person,driver_human_code:'DRV-007777',administrative_status:'active',availability_preference:'unavailable',economics:{...c,rule_id:args.p_economics.rule_id,rule_version:args.p_economics.rule_version,agreement_id:'10000000-0000-4000-8000-000000008888',selection_version:2,exception_id:args.p_economics.exception?'10000000-0000-4000-8000-000000008889':null}};
}
module.exports={configuration,receipt};
