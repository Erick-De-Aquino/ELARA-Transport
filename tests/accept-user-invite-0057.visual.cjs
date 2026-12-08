/* Local Chromium presentation regression. Synthetic identities; no external Auth or email. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
(async()=>{
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'elara-user-invite-visibility-'));
 const bootstrap=`
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const token=btoa('{}')+'.'+btoa(JSON.stringify({sub:id,session_id:sid,exp:Math.floor(Date.now()/1000)+3600}))+'.isolated';
 let session={user:{id},access_token:token},authChanged;
 window.ElaraConfig={supabase:{url:'https://isolated.invalid',anonKey:'isolated-public'}};
 window.ElaraSupabase={client:{supabaseUrl:'https://isolated.invalid',auth:{storageKey:'isolated',
 getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),
 verifyOtp:async()=>location.search.includes('invalid')?{error:{message:'isolated invalid'}}:{data:{session}},
 onAuthStateChange:fn=>(authChanged=fn,{data:{subscription:{unsubscribe(){}}}})}}};
 window.changeIdentity=()=>{session={...session,user:{id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'}};authChanged('SIGNED_IN',session);};
 window.sensitiveCalls=0;window.fetch=async()=>{window.sensitiveCalls++;throw Error('Network forbidden');};`;
 let html=fs.readFileSync('src/accept-user-invite.html','utf8');
 html=html.replace(/<script src="https:[^"]+"><\/script>/g,'').replace('<script src="js/config.js"></script><script src="js/supabase.js"></script>',`<script>${bootstrap}</script>`);
 const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost');if(u.pathname==='/accept-user-invite.html'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}const f=path.resolve('src','.'+u.pathname);if(!f.startsWith(path.resolve('src')+path.sep)||!fs.existsSync(f)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',f.endsWith('.css')?'text/css':'text/javascript');res.end(fs.readFileSync(f));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const chrome=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--disable-gpu','--no-sandbox','--remote-debugging-pipe',`--user-data-dir=${path.join(out,'profile')}`,'--no-first-run','--no-default-browser-check','about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
 let seq=0,sessionId,buffer='';const pending=new Map();
 chrome.stdio[4].on('data',d=>{buffer+=d;let i;while((i=buffer.indexOf('\0'))>=0){const m=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}}});
 const send=(method,params={},root=false)=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>reject(Error('CDP timeout '+method)),15000);pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});chrome.stdio[3].write(JSON.stringify({id,method,params,...(!root&&sessionId?{sessionId}:{})})+'\0');});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,30));}throw Error('Condition timed out');};
 const results=[];
 try{
  const {targetInfos}=await send('Target.getTargets',{},true);({sessionId}=await send('Target.attachToTarget',{targetId:targetInfos.find(t=>t.type==='page').targetId,flatten:true},true));await send('Page.enable');
  for(const width of [390,1440])for(const scenario of ['no-token','invalid','expired','identity-change']){
   await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
   const suffix=scenario==='no-token'?'':scenario==='expired'?'?error=access_denied&error_description=expired':'?type=invite&token_hash='+scenario;
   await send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/accept-user-invite.html${suffix}`});
   await wait(`document.getElementById('user-invite-status')&&!document.getElementById('user-invite-status').textContent.includes('Comprobando')`);
   if(scenario==='identity-change'){
    assert.equal(await evaluate(`getComputedStyle(document.getElementById('user-invite-form')).display==='none'`),false);
    assert.equal(await evaluate(`getComputedStyle(document.getElementById('user-invite-retry')).display`),'none');
    await evaluate('changeIdentity()');
   }
   const state=await evaluate(`(()=>{const form=document.getElementById('user-invite-form'),retry=document.getElementById('user-invite-retry');return {formHidden:form.hidden,formDisplay:getComputedStyle(form).display,retryHidden:retry.hidden,retryDisplay:getComputedStyle(retry).display,retryRects:retry.getClientRects().length,status:document.getElementById('user-invite-status').textContent,calls:sensitiveCalls};})()`);
   assert.equal(state.formHidden,true);assert.equal(state.formDisplay,'none');assert.equal(state.retryHidden,true);assert.equal(state.retryDisplay,'none');assert.equal(state.retryRects,0);assert.equal(state.calls,0);assert.doesNotMatch(state.status,/SQLSTATE|isolated invalid/);
   await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab'});assert.notEqual(await evaluate('document.activeElement.id'),'user-invite-retry');
   fs.writeFileSync(path.join(out,width+'-'+scenario+'.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));results.push({width,scenario,pass:true});
  }
  console.log(JSON.stringify({out,scenarios:results.length,results,remoteAccess:false}));
 }finally{chrome.kill();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
