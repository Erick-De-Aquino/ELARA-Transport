'use strict';
// Actual Chromium, local HTML/RPC fixture only; no external writes.
const fs=require('fs'),path=require('path'),http=require('http'),os=require('os'),assert=require('assert/strict'),{spawn}=require('child_process');
(async()=>{
const out=fs.mkdtempSync(path.join(os.tmpdir(),'elara-collection-review-0078-'));
let html=fs.readFileSync('src/index.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link[^>]+(?:https:|manifest)[^>]*>/gi,'');
let boot="window.ctx={contract:'0078',case_id:'case',service_id:'service',service_code:'SRV-LOCAL',customer_code:'CL-LOCAL',driver_code:'DRV-LOCAL',version:'v1',status:'pending_review',declaration:'unpaid',declared_received:0,pricing_status:'finalized',total:20,paid:0,pending:20,currency:'EUR',can_confirm_debt:true,can_link_payments:false,can_no_debt:false};window.calls=[];window.saved=null;window.lose=false;window.ElaraAuth={getCurrentUser:()=>({id:'local',appSessionId:'local-session'}),getActiveContext:()=> 'superadmin'};window.ElaraSupabase={client:{rpc:async(name,args)=>{calls.push({name,args});if(name==='get_collection_review_resolution_context')return {data:ctx};if(name==='get_collection_review_resolution_history')return {data:{contract:'0078',resolutions:saved?[{reason:'Local verified evidence'}]:[]}};if(name==='get_collection_review_resolution_receipt')return {data:{status:saved?'confirmed':'not_found',result:saved}};if(name==='resolve_collection_review_case'){saved={contract:'0078',case_id:'case',resolution_id:'resolution',status:'resolved'};ctx.status='resolved';ctx.resolution=saved;if(lose){lose=false;throw Error('Local response lost');}return {data:saved};}throw Error('Unexpected RPC');}}};document.body.innerHTML='<main class=\"app-main\"><button id=\"open\">Revisar expediente</button></main>';window.ready=true;";
html=html.replace('</body>','<script>'+boot+'</script><script src="js/collection-reviews.js"></script><script>document.getElementById("open").onclick=()=>ElaraCollectionReviews.open("case",document.getElementById("open"));</script></body>');
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname;if(p==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}const f=path.join(process.cwd(),'src',p);if(!f.startsWith(path.join(process.cwd(),'src'))||!fs.existsSync(f)){res.statusCode=404;res.end();return;}res.setHeader('Content-Type',p.endsWith('.css')?'text/css':p.endsWith('.js')?'text/javascript':'image/svg+xml');res.end(fs.readFileSync(f));});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const chrome=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--disable-gpu','--no-sandbox','--remote-debugging-pipe',`--user-data-dir=${path.join(out,'profile')}`,'--no-first-run','--no-default-browser-check','about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
 let id=0,sessionId,buffer='';const pending=new Map();chrome.stdio[4].on('data',d=>{buffer+=d.toString();let i;while((i=buffer.indexOf('\0'))>=0){const m=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}}});
 const send=(method,params={},root=false)=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>reject(Error('CDP timeout '+method)),15000);pending.set(n,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});chrome.stdio[3].write(JSON.stringify({id:n,method,params,...(!root&&sessionId?{sessionId}:{})})+'\0');});
 const {targetInfos}=await send('Target.getTargets',{},true);({sessionId}=await send('Target.attachToTarget',{targetId:targetInfos.find(t=>t.type==='page').targetId,flatten:true},true));
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 try{await send('Page.enable');const results=[];
 const ready=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,25));}throw Error('Local UI did not settle: '+expression);};

 const click=async selector=>{const p=await evaluate('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});};
 for(const width of [390,1440]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});await ready('Boolean(window.ready)');

  await click('#open');await ready('!!document.querySelector("[data-review-form]")');
  await evaluate('document.querySelector("[name=reason]").value="Local verified administrative evidence"');
  await click('[data-review-form] [type=submit]');assert.equal(await evaluate('calls.filter(x=>x.name==="resolve_collection_review_case").length'),0);
  await click('[name=confirm]');assert(await evaluate('document.querySelector("[name=confirm]").checked'));
  await click('[name=confirm]');assert.equal(await evaluate('document.querySelector("[name=confirm]").checked'),false);
  await click('[data-review-close]');await click('#open');await ready('!!document.querySelector("[data-review-form]")');assert.equal(await evaluate('document.querySelector("[name=confirm]").checked'),false);
  await evaluate('document.querySelector("[name=reason]").value="Local verified administrative evidence";window.lose=true');
  await click('[name=confirm]');assert(await evaluate('document.querySelector("[name=confirm]").checked'));
  assert(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));
  fs.writeFileSync(path.join(out,width+'-resolution.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click('[data-review-form] [type=submit]');await ready('document.querySelector("[data-review-status]").textContent.includes("pendiente de comprobar")');
  // Reopen an unresolved-looking context with the original persisted request:
  await click('[data-review-close]');await evaluate('ctx.status="pending_review"');await click('#open');await ready('!!document.querySelector("[data-review-reconcile]")&&!document.querySelector("[data-review-reconcile]").hidden');await click('[data-review-reconcile]');await ready('document.querySelector("[data-review-body]").textContent.includes("confirmada")');assert.equal(await evaluate('calls.filter(x=>x.name==="resolve_collection_review_case").length'),1);
  await click('[data-review-close]');await evaluate('ctx.status="resolved"');await click('#open');await ready('document.querySelector("[data-review-body]").textContent.includes("Expediente resuelto")');assert.equal(await evaluate('!!document.querySelector("[data-review-form]")'),false);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});assert.equal(await evaluate('!!document.querySelector("[role=dialog]")'),false);assert(await evaluate('document.activeElement===document.getElementById("open")'));
  results.push({width,keyboard_escape_focus:true,confirmation_required:true,toggle:true,reopen:true,uncertain_receipt:true,no_duplicate:true,readonly_history:true,overflow:false});

 }
 console.log(JSON.stringify({pass:true,out,results}));
 }finally{chrome.kill();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
