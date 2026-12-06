const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {parseHTML}=require(path.join(process.env.ELARA_PGLITE_ROOT,'linkedom'));
const source=fs.readFileSync('src/js/driver.js','utf8'),html=fs.readFileSync('src/index.html','utf8');
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const overview={service_id:id,human_code:'SRV-TEST',service_type:'transfer',operational_status:'in_progress',assignment_status:'accepted',assignment_id:'assignment',scheduled_start_at:'2026-11-07T12:00:00Z',driver_stage:'on_way',origin_address:'Origin',destination_address:'Destination',primary_passenger_name:'Passenger'};
function setup({price={},row={},failure=false,rows,stops=[],expectedIds=[id]}={}){
 const {window,document}=parseHTML(html),calls=[];
 window.ElaraOperationalData={isOperationalRecord:r=>!r.excluded,readServiceItineraries:async ids=>{assert.deepEqual(Array.from(ids),rows?.every(r=>r.excluded)?[]:expectedIds);return new Map([[id,stops.map(address=>({address}))]]);},serviceLocationText:p=>p.address||p.label};
 // Administrative/demo data must never override the real service's price.
 window.ElaraServicesMock={services:[{serviceId:id,financial:{totalPrice:99999}}]};
 window.ElaraServices={calculateServiceFinancialSummary:()=>{throw Error('Real price must not use demo/admin summary');}};
 window.ElaraSupabase={client:{rpc:async(name,args)=>{calls.push({name,args});
  if(name==='get_driver_service_contact')return {data:{assignment_id:args.p_assignment_id,phone:null,source:null}};
  if(name==='get_driver_service_overview')return {data:rows||[{...overview,...row}]};
  if(name==='get_service_edit_context')return {data:{version:'local-version',assignment_id:overview.assignment_id,assignment_status:'pending_acceptance',scheduled_start_at:overview.scheduled_start_at,notes:'Local instructions'}};
  assert.equal(name,'get_service_financial_close_context');assert.deepEqual(JSON.parse(JSON.stringify(args)),{p_service_id:id});
  if(failure)throw Error('read unavailable');
  return {data:{service_id:id,pricing_status:'finalized',total_amount:20,currency_code:'EUR',paid_amount:0,pending_amount:20,
    internal_margin:'PRIVATE_MARGIN',internal_cost:'PRIVATE_COST',settlements:'PRIVATE_SETTLEMENT',last_receipt:{secret:'PRIVATE_RECEIPT'},...price}};
 }}};
 const ctx={window,document,console,Intl,setTimeout,clearTimeout};vm.createContext(ctx);vm.runInContext(source,ctx);
 return {ctx,document,calls,load:async()=>{const rows=await ctx.fetchDriverServiceOverview();return rows.map(ctx.adaptDriverServiceOverviewRow);},render:service=>{ctx.renderActiveService(service);return document.getElementById('driver-active-service');}};
}
const text=node=>node.textContent.replace(/\u00a0|\u202f/g,' ');

test('visible operation takes precedence over obsolete assignments without changing persisted states',()=>{
 const p=setup();
 for(const [operation,status,label]of [['completed','finalizado','Completado'],['cancelled','cancelado','Cancelado'],['no_show','no_show','No presentado'],['not_performed','no_realizado','No realizado']]){
  for(const assignment_status of [null,'pending_acceptance','rejected','accepted']){
   const row={operational_status:operation,assignment_status},before=JSON.stringify(row);
   assert.equal(p.ctx.getDriverStatusFromServiceOverview(row),status);
   assert.equal(p.ctx.getDriverDisplayStatusFromServiceOverview(row,status),label);
   assert.equal(JSON.stringify(row),before);
  }
 }
 assert.equal(p.ctx.getDriverDisplayStatusFromServiceOverview({operational_status:'confirmed',assignment_status:'pending_acceptance'},'asignado'),'Por aceptar');
 assert.equal(p.ctx.getDriverDisplayStatusFromServiceOverview({operational_status:'confirmed',assignment_status:'accepted'},'aceptado'),'Confirmado');
});
test('real overview preserves authorized final price; active render reserves one planned-price block',async()=>{
 const p=setup(),[service]=await p.load(),node=p.render(service);
 assert.deepEqual(JSON.parse(JSON.stringify(service.finalPrice)),{totalAmount:20,currencyCode:'EUR'});
 assert.equal(service.estimatedPrice.replace(/\u00a0/g,' '),'20,00 \u20ac');
 assert.equal(node.querySelector('.driver-active-stats'),null);assert.match(text(node.querySelector('[aria-label="Precio previsto"]')),/Precio previsto no disponible/);
 assert.deepEqual(p.calls.map(c=>c.name),['get_driver_service_overview','get_service_financial_close_context','get_driver_service_contact']);
});
test('draft amount is never presented as finalized price',async()=>{
 const p=setup({price:{pricing_status:'draft',total_amount:20}}),[service]=await p.load();assert.equal(service.finalPrice,null);
 assert.match(text(p.render(service)),/Precio previsto no disponible/);assert.doesNotMatch(text(p.render(service)),/Precio definitivo/);
});
test('zero and foreign-currency finalized prices remain in the model without replacing the planned-price block',async()=>{
 for(const [amount,currency]of [[0,'EUR'],[20,'USD']]){const p=setup({price:{total_amount:amount,currency_code:currency}}),[service]=await p.load();
  assert.equal(service.finalPrice.totalAmount,amount);assert.equal(service.finalPrice.currencyCode,currency);
  const expected=new Intl.NumberFormat('es-ES',{style:'currency',currency}).format(amount).replace(/\u00a0|\u202f/g,' ');
  assert.ok(!text(p.render(service)).includes(expected));assert.match(text(p.render(service)),/Precio previsto no disponible/);}
});
test('price is display-only and context fields outside total/currency are discarded',async()=>{
 const p=setup(),[service]=await p.load(),node=p.render(service),stats=node.querySelector('[aria-label="Precio previsto"]');
 assert.equal(stats.querySelector('input,select,textarea,button,[contenteditable]'),null);
 assert.doesNotMatch(node.innerHTML,/PRIVATE_|finalize_service_pricing|data-financial-kind="pricing"/);
 assert.doesNotMatch(JSON.stringify(service),/PRIVATE_|internal_margin|internal_cost|settlements|last_receipt|paid_amount|pending_amount/);
 assert.equal(p.calls.every(c=>['get_driver_service_overview','get_driver_service_contact','get_service_financial_close_context'].includes(c.name)),true);
});
test('failed, malformed, foreign or missing final-price responses never invent an amount or hide the service',async()=>{
 for(const options of [{failure:true},{price:{service_id:'foreign'}},{price:{total_amount:null}},{price:{total_amount:''}},{price:{total_amount:-1}},{price:{currency_code:null}},{price:{pricing_status:null}}]){
  const p=setup(options),[service]=await p.load();assert.equal(service.finalPrice,null);assert.match(text(p.render(service)),/Precio previsto no disponible/);
 }
});
test('only operational accepted assignments request financial context; QA rows stay excluded',async()=>{
 for(const row of [{assignment_status:'pending_acceptance'},{assignment_status:'ended',operational_status:'cancelled'}]){
  const p=setup({row}),[service]=await p.load();assert.equal(service.finalPrice,null);assert.equal(p.calls.filter(c=>c.name==='get_service_financial_close_context').length,0);
  assert.equal(p.calls.length,row.assignment_status==='pending_acceptance'?3:1);
  if(row.assignment_status==='pending_acceptance'){assert.equal(service.acceptanceVersion,'local-version');assert.equal(service.notes,'Local instructions');}
 }
 const ended=setup({row:{ended_at:'2026-11-07T10:00:00Z'},expectedIds:[]});assert.equal((await ended.load()).length,0);assert.deepEqual(ended.calls.map(c=>c.name),['get_driver_service_overview']);
 const p=setup({rows:[{...overview,excluded:true}]});assert.equal((await p.load()).length,0);assert.equal(p.calls.length,1);
});

test('driver renders complete persisted itinerary in order and keeps a stop equal to the destination',async()=>{
 const p=setup({row:{origin_label:'Origin',origin_address:'Origin',destination_label:'Destination',destination_address:'Destination'},stops:['First full address','Destination']}),[service]=await p.load();
 assert.equal(service.origin,'Origin');assert.equal(service.destination,'Destination');
 const {window,document}=require(path.join(process.env.ELARA_PGLITE_ROOT,'linkedom')).parseHTML(p.ctx.renderDetailItinerary(service));
 assert.deepEqual([...document.querySelectorAll('li')].map(e=>e.textContent),['First full address','Destination']);
 assert.equal(document.querySelectorAll('.driver-detail-route__point').length,3);
});

test('completed history uses authorized aggregate for 20 unpaid, partial and paid; never stores private context',async()=>{
 for(const [paid,pending,close]of [[0,20,'pending'],[15,5,'resolved'],[20,0,'resolved'],[0,20,'resolved']]){
  const p=setup({row:{operational_status:'completed',assignment_status:'ended',ended_at:'2026-11-07T13:00:00Z'},price:{paid_amount:paid,pending_amount:pending,financial_close:close}}),[s]=await p.load();
  const preview=p.ctx.renderHistoryServiceCard(s);assert.doesNotMatch(preview,/Recibido:|Pendiente:|Consultado:/);
  const card=p.ctx.renderHistoryExpandedDetail(s).replace(/\u00a0|\u202f/g,' ');assert.match(card,/Precio definitivo: 20,00/);assert.match(card,new RegExp('Recibido: '+paid+',00'));assert.match(card,new RegExp('Pendiente: '+pending+',00'));assert.match(card,/Consultado:/);assert.doesNotMatch(card,/Sin importe|PRIVATE_/);assert.doesNotMatch(JSON.stringify(s),/PRIVATE_/);
 }
});

test('completed history read failure or malformed aggregate never shows invented or cached finance',async()=>{
 for(const opts of [{failure:true},{price:{pending_amount:null}},{price:{pending_amount:5}},{price:{financial_close:'unknown'}}]){
  const p=setup({...opts,row:{operational_status:'completed',assignment_status:'ended'}}),[s]=await p.load();const card=p.ctx.renderHistoryExpandedDetail(s);assert.match(card,/Información financiera no disponible/);assert.doesNotMatch(card,/Recibido:|Pendiente:/);
 }
 assert.match(source,/showDriverRealHistory[\s\S]*?loadDriverServices\(\{ force: true \}\)/);
});
