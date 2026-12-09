const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const {parseHTML}=require(path.join(process.env.ELARA_PGLITE_ROOT,'linkedom'));
function setup(handler){
 const {window,document}=parseHTML('<html><body><main><p id="existing">Existing incident</p><p id="total">Debt: 45</p></main></body></html>');
 let role='superadmin',actor='one';const calls=[];
 window.ElaraAuth={getCurrentUser:()=>({id:actor,appSessionId:'session'}),getActiveContext:()=>role};
 window.ElaraSupabase={client:{rpc:async(name,args)=>{calls.push({name,args});return handler?handler(name,args):{data:{contract:'0077',items:[row]}};}}};
 vm.runInNewContext(fs.readFileSync('src/js/collection-reviews.js','utf8'),{window,document,Intl});
 return {window,document,calls,host:document.querySelector('main'),mount:window.ElaraCollectionReviews.mount,role:v=>role=v,actor:v=>actor=v};
}
const row={id:'case',service_code:'SRV-LOCAL',customer_code:'CUS-LOCAL',driver_code:'DRV-LOCAL',status:'pending_review',declaration:'partial',declared_received:5,accounted_paid:0,reference_amount:null,reference_kind:'unknown',currency_code:'EUR',reason:'<img src=x onerror=alert(1)>',receivable_id:'debt'};
test('review declaration and accounted payments remain distinct without changing debt or incidents',async()=>{const h=setup();await h.mount(h.host);const text=h.host.textContent;assert.match(text,/Recibido declarado: 5,00/);assert.match(text,/Pagos contabilizados: 0,00/);assert.match(text,/No establecido/);assert.equal(h.document.getElementById('total').textContent,'Debt: 45');assert.equal(h.document.getElementById('existing').textContent,'Existing incident');assert(!h.host.querySelector('img'));assert(!h.host.querySelector('button'));});
test('reload replaces the review section without duplicating cases',async()=>{const h=setup();await h.mount(h.host);await h.mount(h.host);assert.equal(h.host.querySelectorAll('[data-collection-reviews]').length,1);assert.equal(h.host.querySelectorAll('article').length,1);});
test('pagination retains all cases using stable server offsets',async()=>{const h=setup((_,a)=>({data:{contract:'0077',items:a.p_offset===0?Array.from({length:100},(_,i)=>({...row,id:String(i)})):[{...row,id:'last'}]}}));await h.mount(h.host);assert.equal(h.host.querySelectorAll('article').length,101);assert.deepEqual(h.calls.map(c=>c.args.p_offset),[0,100]);});
for(const name of ['network','missing','duplicate','wrong-state'])test(name+' never presents an empty successful result',async()=>{const h=setup(()=>{if(name==='network')throw Error('offline');return name==='missing'?{error:{code:'PGRST202'}}:{data:{contract:'0077',items:name==='duplicate'?[row,row]:[{...row,status:'paid'}]}};});await h.mount(h.host);assert.match(h.host.textContent,/no está disponible/);assert.equal(h.host.querySelectorAll('article').length,0);});
test('conductor cannot mount the administrative list or issue its query',async()=>{const h=setup();h.role('conductor');await h.mount(h.host);assert.equal(h.calls.length,0);assert.equal(h.host.querySelectorAll('article').length,0);});
test('late response after identity change cannot reveal prior data',async()=>{let release;const h=setup(()=>new Promise(r=>release=r)),pending=h.mount(h.host);h.actor('two');release({data:{contract:'0077',items:[row]}});await pending;assert.equal(h.host.querySelectorAll('article').length,0);});
test('real CxC entrypoint mounts reviews alongside the unchanged financial summary',async()=>{
 const {setup,settle}=require('./receivables-presentation-harness.cjs');const h=setup({rpc:async()=>({data:{contract:'0077',items:[row]}})});
 vm.runInContext(fs.readFileSync('src/js/collection-reviews.js','utf8'),h.context);await h.show();await settle();await settle();
 assert.equal(h.document.querySelectorAll('#cuentas-por-cobrar [data-collection-reviews] article').length,1);assert(h.document.getElementById('receivables-summary').textContent.includes('Importe pendiente'));assert(!h.document.getElementById('receivables-summary').contains(h.document.querySelector('[data-collection-reviews]')));
});
test('real Dashboard entrypoint preserves incident panel and adds a distinct review alert',async()=>{
 const {setup,settle}=require('./services-presentation-harness.cjs'),h=setup();for(const view of h.document.querySelectorAll('.view'))view.hidden=view.id!=='dashboard';
 for(const name of ['incidents','incident_categories','incident_events','incident_comments','service_status_history'])h.tables[name]=[];
 h.window.ElaraSupabase.client.rpc=async()=>({data:{contract:'0077',items:[row]}});
 for(const name of ['collection-reviews','dashboard'])vm.runInContext(fs.readFileSync('src/js/'+name+'.js','utf8'),h.context);
 await h.context.showOperationalDashboard();await settle();await settle();assert(h.document.getElementById('incidents-list'));assert.equal(h.document.querySelectorAll('#dashboard [data-collection-reviews] article').length,1);assert.equal(h.document.querySelectorAll('[data-operational-incident]').length,0);
});
test('Dashboard and CxC call the same read component, while receivable totals remain separate',()=>{for(const p of ['dashboard','receivables'])assert(fs.readFileSync('src/js/'+p+'.js','utf8').includes('ElaraCollectionReviews?.mount'));assert(!fs.readFileSync('src/js/collection-reviews.js','utf8').includes('collect_receivable'));});

test('visible review refreshes after ten seconds and stops when the view changes',async()=>{const h=setup();const timers=[];h.window.setTimeout=(fn,ms)=>{timers.push({fn,ms});return 1;};h.window.clearTimeout=()=>{};let current=true;await h.mount(h.host,()=>current);assert.equal(timers[0].ms,10000);await timers.shift().fn();await new Promise(r=>setImmediate(r));assert.equal(h.calls.length,2);current=false;await timers.shift().fn();assert.equal(h.calls.length,2);});
test('focus refreshes reviews and identity event removes them',async()=>{const h=setup();await h.mount(h.host);h.window.dispatchEvent(new h.window.Event('focus'));await new Promise(r=>setImmediate(r));assert.equal(h.calls.length,2);h.window.dispatchEvent(new h.window.Event('elara:auth-session-updated'));assert.equal(h.host.querySelectorAll('[data-collection-reviews]').length,0);});
