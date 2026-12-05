'use strict';
// Actual Chromium presentation and keyboard; synthetic existing overview fields, no RPC client.
const fs=require('fs'),path=require('path'),http=require('http'),os=require('os'),assert=require('assert/strict'),{spawn}=require('child_process');
const {services}=require('./driver-history-presentation-harness.cjs');
(async()=>{
const out=fs.mkdtempSync(path.join(os.tmpdir(),'elara-driver-history-visual-'));
let html=fs.readFileSync('src/index.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link[^>]+(?:https:|manifest)[^>]*>/gi,'');
const fixture=JSON.stringify(services).replace(/</g,'\\u003c');
html=html.replace('</body>',`<script>document.body.className="";document.body.innerHTML='<main style="max-width:900px;margin:auto;padding:16px"><div id="driver-history-list"></div></main>';</script><script src="js/driver.js"></script><script>driverServices=${fixture};driverHistoryFilter="all";document.addEventListener("keydown",handleHistoryCardKeydown);renderDriverHistoryList();window.ready=true;</script></body>`);
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname;if(p==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}const f=path.join(process.cwd(),'src',p);if(!f.startsWith(path.join(process.cwd(),'src'))||!fs.existsSync(f)){res.statusCode=404;res.end();return;}res.setHeader('Content-Type',p.endsWith('.css')?'text/css':p.endsWith('.js')?'text/javascript':'image/svg+xml');res.end(fs.readFileSync(f));});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const chrome=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--disable-gpu','--no-sandbox','--remote-debugging-pipe',`--user-data-dir=${path.join(out,'profile')}`,'--no-first-run','--no-default-browser-check','about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
 let id=0,sessionId,buffer='';const pending=new Map();chrome.stdio[4].on('data',d=>{buffer+=d.toString();let i;while((i=buffer.indexOf('\0'))>=0){const m=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}}});
 const send=(method,params={},root=false)=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>reject(Error('CDP timeout '+method)),15000);pending.set(n,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});chrome.stdio[3].write(JSON.stringify({id:n,method,params,...(!root&&sessionId?{sessionId}:{})})+'\0');});
 const {targetInfos}=await send('Target.getTargets',{},true);({sessionId}=await send('Target.attachToTarget',{targetId:targetInfos.find(t=>t.type==='page').targetId,flatten:true},true));
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 try{
 await send('Page.enable');const results=[];
 for(const width of [320,390,768,1440]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false});await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
  for(let i=0;i<100;i++){if(await evaluate('Boolean(window.ready)'))break;await new Promise(r=>setTimeout(r,25));}
  const state=await evaluate(`(()=>{const cards=[...document.querySelectorAll('[data-driver-history-card]')];return {cards:cards.length,overflow:document.documentElement.scrollWidth>innerWidth,visible:cards.every(c=>{const n=c.querySelector('.driver-history-card__customer'),r=n.getBoundingClientRect();return n.textContent.trim()&&r.height>0&&r.left>=0&&r.right<=innerWidth;}),collapsed:cards.every(c=>c.getAttribute('aria-expanded')==='false'&&!c.querySelector('.driver-history-card__detail')),safe:!document.querySelector('#driver-history-list img,#driver-history-list script')};})()`);
  assert.equal(state.cards,services.length);assert.ok(state.visible&&state.collapsed&&state.safe&&!state.overflow,JSON.stringify({width,state}));
  await evaluate(`document.querySelector('[data-driver-history-card]').focus()`);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.ok(await evaluate(`(()=>{const c=document.querySelector('[data-driver-history-card]');return c.getAttribute('aria-expanded')==='true'&&!!c.querySelector('[data-financial-kind]')&&![...c.querySelectorAll('dt')].some(n=>n.textContent==='Pasajero');})()`));
  await evaluate(`document.querySelector('[data-driver-history-card]').focus()`);await send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
  assert.ok(await evaluate(`document.querySelector('[data-driver-history-card]').getAttribute('aria-expanded')==='false'`));
  await evaluate(`document.querySelector('[data-driver-history-card]').focus()`);await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});assert.ok(await evaluate(`document.activeElement.dataset.serviceId==='local-history-1'`));
  await evaluate(`toggleHistoryCard('local-history-1')`);assert.ok(await evaluate(`(()=>{const d=document.querySelector('[data-service-id="local-history-1"] .driver-history-card__detail');return d.textContent.includes('Luis Mart')&&!d.textContent.includes('Empresa Viajes');})()`));
  const overflow=await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,elements:[...document.querySelectorAll('main *')].filter(n=>n.getBoundingClientRect().right>innerWidth).map(n=>({tag:n.tagName,cls:n.className,width:n.getBoundingClientRect().width}))})`);assert.ok(overflow.scroll<=width,JSON.stringify(overflow));await evaluate('window.scrollTo(0,0)');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'.png'),Buffer.from(shot.data,'base64'));results.push({width,...state,keyboard:true,expanded:true});
 }
 console.log(JSON.stringify({pass:true,out,results},null,2));
 }finally{chrome.kill();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
