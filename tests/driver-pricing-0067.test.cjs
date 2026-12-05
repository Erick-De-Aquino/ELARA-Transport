const {test}=require('node:test'),assert=require('assert/strict'),fs=require('fs'),vm=require('vm'),crypto=require('crypto'),path=require('path');
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function setup(handler){
 const calls=[],storage=new Map(),c={service_id:id,pricing_status:'draft',operational_status:'in_progress',planned_total:20,original_planned_total:20,currency_code:'EUR'};let role='conductor',actor='local';
 const {document}=require(path.join(process.env.ELARA_PGLITE_ROOT,'linkedom')).parseHTML(fs.readFileSync('src/index.html','utf8')),window={crypto};
 window.sessionStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)};window.ElaraAuth={getCurrentUser:()=>({id:actor}),getActiveContext:()=>role};window.ElaraDriver={refreshFinancialClose:async()=>{}};
 window.ElaraSupabase={client:{rpc:async(name,args)=>{calls.push({name,args:JSON.parse(JSON.stringify(args))});const override=await handler?.(name,args,c);if(override)return override;if(name==='get_service_price_lifecycle')return {data:{...c}};if(name==='advance_driver_service_progress'){c.operational_status='completed';return {data:{ok:true}};}if(name==='driver_finalize_service_price'){c.pricing_status='finalized';c.final_total=args.p_changed?Number(args.p_total):Number(args.p_expected_planned);return {data:{...c}};}throw Error('Unexpected RPC '+name);}}};
 const context={window,document,console,Intl,setTimeout,clearTimeout};vm.createContext(context);vm.runInContext(fs.readFileSync('src/js/service-pricing.js','utf8'),context);
 return {api:window.ElaraDriverPricing,window,document,calls,storage,c,context,role:r=>role=r,actor:a=>actor=a};
}
const evidence={point:'2026-01-02T10:00:00Z',evidence:'Local signed actual transport record',ordinary:true,expected:20};
test('0067 frontend: unchanged uses quote without re-entry; changed total requires motive, no cash/admin RPC',async()=>{
 for(const values of [{...evidence,changed:false},{...evidence,changed:true,total:'25,00',reason:'Additional actual stop requested'}]){
  const s=setup();const result=await s.api.execute(id,values);assert.equal(Number(result.final_total),values.changed?25:20);assert.deepEqual(s.calls.map(c=>c.name),['get_service_price_lifecycle','advance_driver_service_progress','driver_finalize_service_price']);assert.equal(s.calls.at(-1).args.p_total,values.changed?'25.00':null);assert.equal(s.calls.some(c=>/admin_|cash|payment/.test(c.name)),false);
 }
});
test('0067 frontend: late/lost price response freezes exact payload and key, never finishes twice',async()=>{
 let fail=true;const s=setup(name=>{if(name==='driver_finalize_service_price'&&fail){fail=false;throw Error('lost');}});await assert.rejects(s.api.execute(id,{...evidence,changed:true,total:'25',reason:'Actual extra stop agreed'}));await s.api.execute(id,{...evidence,changed:true,total:'999',reason:'Changed retry ignored'});const writes=s.calls.filter(c=>c.name==='driver_finalize_service_price');assert.deepEqual(writes[0],writes[1]);assert.equal(s.calls.filter(c=>c.name==='advance_driver_service_progress').length,1);
});
test('0067 frontend: invalid evidence, special treatment, no quote, precision and missing motive prevent mutations',async()=>{
 for(const values of [{...evidence,ordinary:false},{...evidence,point:''},{...evidence,evidence:''},{...evidence,expected:null},{...evidence,changed:true,total:'25'},{...evidence,changed:true,total:'1.001',reason:'Changed actual local service'}]){const s=setup();await assert.rejects(s.api.execute(id,values));assert.equal(s.calls.some(c=>c.name!=='get_service_price_lifecycle'),false);}
});
test('0067 frontend: operation lost response recovers actual status, guard blocks double click and session drift',async()=>{
 const s=setup((name,args,c)=>{if(name==='advance_driver_service_progress'){c.operational_status='completed';throw Error('lost');}});await s.api.execute(id,evidence);assert.equal(s.calls.filter(c=>c.name==='driver_finalize_service_price').length,1);
 let release;const gate=new Promise(r=>release=r),x=setup(async name=>{if(name==='get_service_price_lifecycle')await gate;});const pending=x.api.execute(id,evidence);await assert.rejects(x.api.execute(id,evidence),/curso/);x.actor('other');release();await assert.rejects(pending,/cambi/);assert.equal(x.calls.length,1);
});
test('0067 frontend: finalized history is read-only and blocked fiscal cases never mutate',async()=>{
 const s=setup();s.c.pricing_status='finalized';s.c.final_total=20;await s.api.execute(id,evidence);assert.equal(s.calls.length,1);const blocked=setup();blocked.c.blocked_reason='Advance requires fiscal review';await assert.rejects(blocked.api.execute(id,evidence),/Advance/);assert.equal(blocked.calls.length,1);
});
test('0067 driver overview displays planned price to pending assignments without inventing definitive amount',async()=>{
 const s=setup();s.window.ElaraOperationalData={isOperationalRecord:()=>true,readServiceItineraries:async()=>new Map(),serviceLocationText:x=>x};s.window.ElaraSupabase.client.rpc=async(name)=>{if(name==='get_driver_service_overview')return {data:[{service_id:id,human_code:'LOCAL',assignment_status:'pending_acceptance',operational_status:'pending',scheduled_start_at:'2026-01-02T10:00:00Z'}]};assert.equal(name,'get_service_price_lifecycle');return {data:{...s.c}};};vm.runInContext(fs.readFileSync('src/js/driver.js','utf8'),s.context);const [row]=await s.context.fetchDriverServiceOverview(),service=s.context.adaptDriverServiceOverviewRow(row);assert.equal(service.finalPrice,null);assert.equal(service.plannedPrice.totalAmount,20);assert.match(service.estimatedPrice,/previsto/);const info=s.context.getDriverServiceCollectionInfo(service);assert.equal(info.statLabel,'Precio previsto');assert.equal(info.visible,false);
});
test('0067 admin detail separates original estimate, final price, variation and driver without editing them',async()=>{
 const {setup:adminSetup,uuid,fixtureRows}=require('./services-presentation-harness.cjs'),rows=fixtureRows(1),service=uuid(1),h=adminSetup({rows});
 h.window.ElaraDriverPricing={context:async requested=>({service_id:requested,original_planned_total:20,planned_total:20,final_total:25,difference:5,change_reason:'Additional stop requested',confirmed_by_driver:uuid(600),confirmed_at:'2026-01-03T11:00:00Z',tax_point_at:'2026-01-02T10:00:00Z'})};
 h.tables.service_financials.push({id:uuid(810),service_id:service,pricing_status:'finalized',currency_code:'EUR',total_amount:25,paid_amount:15,pending_amount:10,taxable_base_amount:22.73,tax_rate:10,tax_amount:2.27});
 await h.show();await h.context.openOperationalServiceDetail(service);
 const text=key=>h.document.getElementById('summary-service-price-'+key).textContent;
 assert.match(text('original'),/20,00/);assert.match(text('difference'),/5,00/);assert.match(text('reason'),/Additional stop/);assert.equal(text('driver'),uuid(600));assert.match(text('confirmed'),/Devengo/);
 for(const key of ['original','planned','difference','reason','driver','confirmed'])assert.equal(h.document.getElementById('summary-service-price-'+key).querySelector('input,button,select'),null);
 assert.match(h.document.getElementById('summary-service-financial-total').textContent,/25,00/);assert.equal(h.calls.some(c=>c.table==='cash_movements'),false);
});
test('0067 planned price stays visible in pending, accepted, active and completed states independently of final price, tax or payment',async()=>{
 const s=setup();vm.runInContext(fs.readFileSync('src/js/driver.js','utf8'),s.context);
 for(const [assignment,operational,finalized,blocked]of [['pending_acceptance','pending',false,false],['accepted','confirmed',false,false],['accepted','in_progress',false,true],['ended','completed',true,false],['ended','completed',false,true]]){
  Object.assign(s.c,{operational_status:operational,pricing_status:finalized?'finalized':'draft',planned_total:20,blocked_reason:blocked?'Fiscal evidence required':null});
  const plannedPrice=await s.context.fetchDriverServicePlannedPrice({service_id:id,assignment_status:assignment});
  const service={isRealDriverService:true,plannedPrice,finalPrice:finalized?{totalAmount:25,currencyCode:'EUR'}:null};
  const html=s.context.renderDriverCollectionBlock(service);assert.match(html,/Precio previsto: 20,00/);assert.match(html,/IVA incluido/);assert.doesNotMatch(html,/25,00|Fiscal evidence/);
 }
 assert.ok(s.calls.every(c=>c.name==='get_service_price_lifecycle'));
 s.c.planned_total=null;const absent=await s.context.fetchDriverServicePlannedPrice({service_id:id});assert.equal(absent.notEstablished,true);assert.match(s.context.renderDriverPlannedPrice({isRealDriverService:true,plannedPrice:absent}),/Precio previsto no establecido/);
 assert.match(s.context.renderDriverPlannedPrice({isRealDriverService:true,plannedPrice:null}),/consulta pendiente/);
});
module.exports={setup,id,evidence};
