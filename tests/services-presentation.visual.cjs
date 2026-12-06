const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os'),{spawn}=require('node:child_process');
const {fixtureRows,fixtureTables,readClient,uuid}=require('./services-presentation-harness.cjs');
(async()=>{
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'elara-phase1a-')),tables=fixtureTables(fixtureRows());
 tables.v_admin_service_overview.forEach((r,i)=>{r.scheduled_start_at=new Date(Date.parse(r.scheduled_start_at)-i*60000).toISOString();tables.services[i].scheduled_start_at=r.scheduled_start_at;});
 tables.service_passengers=[{id:uuid(800),service_id:uuid(1),display_name:'Pasajero de prueba',phone:'+34000000000',is_primary:true}];
 tables.service_locations[0].address='Dirección de origen de prueba larga, avenida principal 123';tables.service_locations[1].address='Dirección de destino de prueba larga, calle secundaria 456';
 tables.service_assignments=[{id:uuid(801),service_id:uuid(1),driver_id:uuid(600),vehicle_id:uuid(700),assignment_status:'accepted'}];
 tables.service_financials=[{id:uuid(802),service_id:uuid(1),pricing_status:'finalized',financial_status:'partial',currency_code:'EUR',taxable_base_amount:18.18,tax_rate:10,tax_amount:1.82,total_amount:20,paid_amount:7,pending_amount:13}];
 tables.service_payments=[{id:uuid(803),human_code:'PAY-000001',service_id:uuid(1),amount:7,currency_code:'EUR',payment_status:'completed',payment_method:'cash',registered_at:'2026-11-14T14:39:00Z'}];
 tables.persons=[{id:uuid(810),first_name:'Responsable',last_name:'de prueba'}];tables.drivers[0].person_id=uuid(810);
 tables.driver_vehicle_assignments=[{id:uuid(821),driver_id:uuid(600),vehicle_id:uuid(700),status:'active'}];
 tables.service_status_history=[
 {id:uuid(811),service_id:uuid(1),from_status:'pending',to_status:'confirmed',changed_at:'2026-11-14T13:00:00Z',changed_by_driver_id:uuid(600),metadata:{active_context:'conductor'}},
 {id:uuid(812),service_id:uuid(1),from_status:'confirmed',to_status:'in_progress',changed_at:'2026-11-14T14:00:00Z',changed_by_driver_id:uuid(600),metadata:{driver_stage:'on_way'}},
 {id:uuid(813),service_id:uuid(1),from_status:'in_progress',to_status:'completed',changed_at:'2026-11-14T15:00:00Z',changed_by_driver_id:uuid(600),metadata:{driver_stage:'finished'}}];
 let html=fs.readFileSync('src/index.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link[^>]+(?:https:|manifest)[^>]*>/gi,'');
 const bootstrap=`document.body.className='';document.querySelector('.app-shell').hidden=false;for(const e of document.body.children)if(!e.classList.contains('app-shell')&&e.tagName!=='SCRIPT')e.hidden=true;for(const v of document.querySelectorAll('.view'))v.hidden=v.id!=='servicios';window.ElaraAuth={getCurrentUser:()=>({id:'visual'}),getActiveContext:()=> 'administrativo'};const tables=${JSON.stringify(tables)};window.ElaraSupabase={client:(${readClient.toString()})(tables,[])};window.ElaraFinancialClose={context:async()=>({financial_close:'pending'})};window.ElaraServicesMock={};Object.defineProperty(window.ElaraServicesMock,'services',{get(){throw Error('Mock accessed')}});`;
 html=html.replace('</body>',`<script>${bootstrap}</script><script src="js/operational-data.js"></script><script src="js/catalog-admin.js"></script><script src="js/services.js"></script><script>showOperationalServices().then(()=>window.ready=true)</script></body>`);
 html=html.replace('<script src="js/operational-data.js">',`<script>window.ElaraSupabase.client.rpc=async(name,args)=>{if(name==='get_service_edit_context'){const s=tables.services.find(s=>s.id===args.p_service_id);return {data:{version:'local-version',assignment_id:tables.service_assignments.find(a=>a.service_id===s.id&&!a.ended_at)?.id,assignment_status:tables.service_assignments.find(a=>a.service_id===s.id&&!a.ended_at)?.assignment_status,scheduled_start_at:s.scheduled_start_at,notes:s.notes,internal_notes:s.internal_notes}};}if(name==='get_service_assignment_options')return {data:tables.driver_vehicle_assignments.map(l=>({driver_id:l.driver_id,vehicle_id:l.vehicle_id}))};if(name==='get_vehicle_occupancy')return {data:args.p_vehicle_ids.map(vehicle_id=>({vehicle_id,occupied:false}))};throw Error('Unexpected local RPC '+name);};</script><script src="js/operational-data.js">`);
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname;if(p==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}const f=path.join(process.cwd(),'src',p);if(!f.startsWith(path.join(process.cwd(),'src'))||!fs.existsSync(f)){res.statusCode=404;res.end();return;}res.setHeader('Content-Type',p.endsWith('.css')?'text/css':p.endsWith('.js')?'text/javascript':'image/svg+xml');res.end(fs.readFileSync(f));});await new Promise(r=>server.listen(0,'127.0.0.1',r));

 const chrome=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--disable-gpu','--no-sandbox','--remote-debugging-pipe',`--user-data-dir=${path.join(out,'profile')}`,'--no-first-run','--no-default-browser-check','about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
 let id=0,sessionId;const pending=new Map();let buffer='';chrome.stdio[4].on('data',d=>{buffer+=d.toString();let i;while((i=buffer.indexOf('\0'))>=0){const m=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}}});
 const send=(method,params={},root=false)=>new Promise((resolve,reject)=>{const n=++id;const timer=setTimeout(()=>reject(Error('CDP timeout '+method)),15000);pending.set(n,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});chrome.stdio[3].write(JSON.stringify({id:n,method,params,...(!root&&sessionId?{sessionId}:{})})+'\0');});
 const {targetInfos}=await send('Target.getTargets',{},true);({sessionId}=await send('Target.attachToTarget',{targetId:targetInfos.find(t=>t.type==='page').targetId,flatten:true},true));
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 try{
 await send('Page.enable');const results=[];
 for(const width of [320,390,768,1440])for(const assignmentState of ['unassigned','pending_acceptance','accepted']){
  await send('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:false});
  await send('Emulation.setTimezoneOverride',{timezoneId:'America/New_York'});
  await send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let i=0;i<100;i++){if(await evaluate('Boolean(window.ready)'))break;await new Promise(r=>setTimeout(r,30));}
  const chips=await evaluate(`(()=>{const buttons=[...document.querySelectorAll('[data-service-group]')];buttons[0].focus();return {count:buttons.length,active:buttons.find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.serviceGroup,overflow:buttons.some(b=>{const r=b.getBoundingClientRect();return r.left<0||r.right>innerWidth;}),focused:document.activeElement===buttons[0]};})()`);
  if(chips.count!==4||chips.active!=='pending'||chips.overflow||!chips.focused)throw Error('Chips layout '+JSON.stringify({width,chips}));
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  if(!await evaluate(`document.activeElement.dataset.serviceGroup==='completed'`))throw Error('Chips keyboard focus '+width);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  if(!await evaluate(`document.querySelector('[data-service-group="completed"]').getAttribute('aria-pressed')==='true'`))throw Error('Chips keyboard activation '+width);
  await evaluate(`document.querySelector('[data-service-group="pending"]').click();document.querySelector('.services-state-chips').scrollIntoView({block:'center'})`);
  fs.writeFileSync(path.join(out,width+'-chips.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate(`document.querySelector('[data-service-group="all"]').click()`);
  await evaluate(`tables.services[0].operational_status='confirmed';tables.service_assignments=${assignmentState==='unassigned'?'[]':JSON.stringify([{id:uuid(801),service_id:uuid(1),driver_id:uuid(600),vehicle_id:uuid(700),assignment_status:assignmentState,ended_at:null}])};`);
  await evaluate(`window.ElaraServiceAdmin.open('update','${uuid(1)}')`);
  const edit=await evaluate(`(()=>{const m=document.getElementById('service-assignment-modal'),f=m.querySelector('form'),b=m.querySelector('.modal').getBoundingClientRect();return {bounds:b.left>=0&&b.right<=innerWidth+1&&b.top>=0&&b.bottom<=innerHeight+1,overflow:f.scrollWidth>f.clientWidth+1||document.documentElement.scrollWidth>innerWidth,date:f.elements.serviceDate.value,time:f.elements.serviceTime.value,seconds:!!f.querySelector('[type="datetime-local"]'),save:f.querySelector('[type=submit]').textContent};})()`);
  if(!edit.bounds||edit.overflow||edit.date!=='10/11/2026'||edit.time!=='11:00'||edit.seconds||edit.save!=='Guardar cambios')throw Error('Edit layout '+JSON.stringify({width,edit}));
  await evaluate(`document.querySelector('#service-assignment-modal [type=submit]').focus()`);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  if(!await evaluate(`document.activeElement===document.querySelector('#service-assignment-modal [data-service-admin-close]')`))throw Error('Edit focus trap '+width);
  await evaluate(`document.querySelector('#service-assignment-modal .modal__body').scrollTop=0`);
  const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-edit-'+assignmentState+'.png'),Buffer.from(shot.data,'base64'));
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  if(!await evaluate(`document.getElementById('service-assignment-modal').hidden&&!document.querySelector('.app-shell').inert`))throw Error('Edit close cleanup '+width);
  results.push({editWidth:width,assignmentState,...edit});
 if(assignmentState!=='unassigned')for(const action of ['reassign','unassign']){
  await evaluate(`window.ElaraServiceAdmin.open('${action}','${uuid(1)}')`);
  const layout=await evaluate(`(()=>{const m=document.getElementById('service-assignment-modal'),f=m.querySelector('form'),r=m.querySelector('.modal').getBoundingClientRect();return {bounds:r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1,overflow:f.scrollWidth>f.clientWidth+1,rich:m.hasAttribute('data-assignment-presentation'),reason:!!f.elements.reason,acceptedWarning:m.textContent.includes('ya ha aceptado'),label:f.querySelector('[type=submit]').textContent};})()`);
  if(!layout.bounds||layout.overflow||!layout.rich||!layout.reason||(action==='unassign'&&assignmentState==='accepted'&&!layout.acceptedWarning))throw Error('Management layout '+JSON.stringify({width,action,assignmentState,layout}));
  if(action==='reassign'){
   const auto=await evaluate(`(()=>{const f=document.querySelector('#service-assignment-modal form');f.elements.driverId.value='${uuid(600)}';f.elements.driverId.dispatchEvent(new Event('change'));return f.elements.vehicleId.value;})()`);
   if(auto!==uuid(700))throw Error('Unique vehicle not proposed');
  }
  await evaluate(`document.querySelector('#service-assignment-modal [type=submit]').focus();document.querySelector('#service-assignment-modal .modal__body').scrollTop=0`);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  if(!await evaluate(`document.activeElement===document.querySelector('#service-assignment-modal [data-service-admin-close]')`))throw Error('Management focus '+action);
  const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-'+action+'-'+assignmentState+'.png'),Buffer.from(shot.data,'base64'));
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  if(!await evaluate(`document.getElementById('service-assignment-modal').hidden&&!document.querySelector('.app-shell').inert`))throw Error('Management cleanup');
  results.push({width,action,assignmentState,...layout});
 }

 }
 await send('Emulation.setTimezoneOverride',{timezoneId:'Europe/Madrid'});
 for(const width of [320,390,640,768,1024,1440]){
 await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});for(let i=0;i<100;i++){if(await evaluate('Boolean(window.ready)'))break;await new Promise(r=>setTimeout(r,50));}
 await evaluate(`document.querySelector('[data-service-group="all"]').click()`);
 const toolbar=await evaluate(`(()=>{const t=document.querySelector('.services-search-toolbar'),chips=t.querySelector('.services-state-chips').getBoundingClientRect(),search=t.querySelector('label').getBoundingClientRect();return {selects:document.querySelectorAll('#servicios select').length,notice:document.querySelector('#servicios').textContent.includes('Contratos remotos'),overflow:document.documentElement.scrollWidth>innerWidth,sameLine:search.left>=chips.right,searchWidth:search.width};})()`);
 if(toolbar.selects||toolbar.notice||toolbar.overflow||(width>=1024&&!toolbar.sameLine)||toolbar.searchWidth<150)throw Error('Simplified toolbar '+JSON.stringify({width,toolbar}));
 await evaluate(`document.querySelector('.services-search-toolbar').scrollIntoView({block:'center'})`);
 fs.writeFileSync(path.join(out,width+'-simplified-toolbar.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 const scroll=await evaluate(`(()=>{const h=document.querySelector('#servicios [data-operational-panel] .services-list-header'),view=document.getElementById('servicios'),visible=getComputedStyle(h).display!=='none';view.scrollTop=0;const top=h.getBoundingClientRect().top;view.scrollTop=120;const next=h.getBoundingClientRect().top;return {visible,position:getComputedStyle(h).position,z:getComputedStyle(h).zIndex,delta:top-next,scroll:view.scrollTop};})()`);
 if(scroll.position!=='static'||scroll.z!=='auto'||(scroll.visible&&Math.abs(scroll.delta-scroll.scroll)>1))throw Error('Nonsticky header '+JSON.stringify({width,scroll}));
 fs.writeFileSync(path.join(out,width+'-header-scroll.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 const scrollPositions=[];
 for(const offset of [0,600,1200]){
  const position=await evaluate(`(()=>{const view=document.getElementById('servicios'),h=view.querySelector('[data-operational-panel] .services-list-header');const owner=view.scrollHeight>view.clientHeight+1?view:document.scrollingElement;owner.scrollTop=${offset};return {owner:owner===view?'view':'document',offset:owner.scrollTop,top:h.getBoundingClientRect().top,position:getComputedStyle(h).position,visible:getComputedStyle(h).display!=='none'};})()`);
  if(position.position!=='static'||(width===1440&&offset>0&&position.offset!==offset))throw Error('Scroll owner '+JSON.stringify({width,position}));
  scrollPositions.push(position);
 }
 if(width===1440&&scrollPositions[2].top>=0)throw Error('Header stayed pinned after scrolling past it');
 fs.writeFileSync(path.join(out,width+'-header-deep-scroll.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 if(width===1440)for(const zoom of [1.25,2]){
  await send('Emulation.setDeviceMetricsOverride',{width:Math.round(width/zoom),height:Math.round(900/zoom),deviceScaleFactor:zoom,mobile:false});
  const measured=await evaluate(`(()=>{const h=document.querySelector('#servicios [data-operational-panel] .services-list-header'),view=document.getElementById('servicios');view.scrollTop=350;return {overflow:document.documentElement.scrollWidth>innerWidth||view.scrollWidth>view.clientWidth+1,position:getComputedStyle(h).position,visible:getComputedStyle(h).display!=='none'};})()`);
  if(measured.overflow||measured.position!=='static')throw Error('Zoom '+JSON.stringify({zoom,measured}));
  fs.writeFileSync(path.join(out,'zoom-'+zoom+'.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 }
 await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await evaluate(`document.getElementById('servicios').scrollTop=0`);
 const actions=await evaluate(`(()=>{const create=document.querySelector('.header__actions > [data-service-admin-action="create"]'),history=document.getElementById('services-history-action'),refresh=document.querySelector('[data-operational-retry]'),header=document.querySelector('.header__actions');const r=create.getBoundingClientRect(),h=header.getBoundingClientRect();return {unique:document.querySelectorAll('[data-service-admin-action="create"]').length===1,historyInside:history.parentElement===refresh.parentElement,headerHistory:!!header.querySelector('#services-history-action'),right:Math.abs(r.right-h.right)<2,visible:!create.hidden&&r.width>0,overflow:document.documentElement.scrollWidth>innerWidth,summary:document.getElementById('page-summary').textContent}})()`);
 if(!actions.unique||!actions.historyInside||actions.headerHistory||!actions.right||!actions.visible||actions.overflow||actions.summary!=='Gestiona los servicios operativos de ELARA.')throw Error('Toolbar layout '+JSON.stringify({width,actions}));
 await evaluate(`document.querySelector('[data-service-admin-action="assign"]').click()`);
 for(let i=0;i<100;i++){if(await evaluate(`Boolean(document.querySelector('#service-assignment-modal form'))`))break;await new Promise(r=>setTimeout(r,30));}
 const assignment=await evaluate(`(()=>{const m=document.getElementById('service-assignment-modal'),f=m.querySelector('form'),r=m.querySelector('.modal').getBoundingClientRect();f.elements.driverId.value='${uuid(600)}';f.elements.driverId.dispatchEvent(new Event('change'));const controls=[...m.querySelectorAll('button,input,select,textarea')],first=controls[0],last=controls.at(-1);last.focus();last.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));const tab=document.activeElement===first;first.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));return {title:m.querySelector('h2').textContent,service:m.textContent.includes('SRV-000001'),bounds:r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1,overflow:f.scrollWidth>f.clientWidth+1,driver:f.elements.driverId.options.length,vehicle:f.elements.vehicleId.options.length,tab,shift:document.activeElement===last,inert:document.querySelector('.app-shell').inert,locked:getComputedStyle(document.body).overflow==='hidden',unique:new Set([...document.querySelectorAll('[id]')].map(e=>e.id)).size===document.querySelectorAll('[id]').length};})()`);
 if(assignment.title!=='Asignar servicio'||!assignment.service||!assignment.bounds||assignment.overflow||assignment.driver!==2||assignment.vehicle!==2||!assignment.tab||!assignment.shift||!assignment.inert||!assignment.locked||!assignment.unique)throw Error('Assignment layout '+JSON.stringify({width,assignment}));
 await evaluate(`document.querySelector('#service-assignment-modal [name=driverId]').focus()`);
 await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
 if(!await evaluate(`document.activeElement===document.querySelector('#service-assignment-modal [name=vehicleId]')`))throw Error('Native assignment Tab '+width);
 await evaluate(`document.querySelector('#service-assignment-modal .modal__body').scrollTop=0`);
 const assignmentShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-assignment.png'),Buffer.from(assignmentShot.data,'base64'));
 await send('Emulation.setDeviceMetricsOverride',{width,height:520,deviceScaleFactor:1,mobile:false});
 const assignmentScroll=await evaluate(`(()=>{const m=document.getElementById('service-assignment-modal'),body=m.querySelector('.modal__body'),last=m.querySelector('[type=submit]');body.style.scrollBehavior='auto';last.scrollIntoView({block:'end'});const r=last.getBoundingClientRect(),b=m.querySelector('.modal').getBoundingClientRect();return {scroll:body.scrollTop>0&&body.scrollHeight>body.clientHeight,reachable:r.top>=b.top&&r.bottom<=innerHeight&&b.bottom<=innerHeight,overflow:m.scrollWidth>innerWidth};})()`);
 if(!assignmentScroll.scroll||!assignmentScroll.reachable||assignmentScroll.overflow)throw Error('Assignment scroll '+JSON.stringify({width,assignmentScroll}));
 await evaluate(`document.querySelector('#service-assignment-modal [data-service-admin-close]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
 if(!await evaluate(`document.getElementById('service-assignment-modal').hidden&&!document.querySelector('.app-shell').inert&&getComputedStyle(document.body).overflow!=='hidden'&&document.activeElement.matches('[data-service-admin-action="assign"]')`))throw Error('Assignment Escape cleanup '+width);
 await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
 await evaluate(`document.querySelector('[data-operational-detail]').click()`);
 for(let i=0;i<100;i++){if(await evaluate(`Boolean(operationalServiceDetail?.loaded)`))break;await new Promise(r=>setTimeout(r,30));}
 await evaluate(`document.getElementById('service-detail-reassign').click()`);
 for(let i=0;i<100;i++){if(await evaluate(`Boolean(document.querySelector('#service-assignment-modal form'))`))break;await new Promise(r=>setTimeout(r,30));}
 if(!await evaluate(`!document.getElementById('service-assignment-modal').hidden&&document.getElementById('service-summary-modal').hidden&&document.querySelector('#service-assignment-modal form').textContent.includes('SRV-000001')`))throw Error('Assignment detail entry '+width);
 await evaluate(`document.querySelector('#service-assignment-modal .modal__actions [data-service-admin-close]').click()`);
 await evaluate(`document.querySelector('.header__actions > [data-service-admin-action="create"]').click()`);
 for(let i=0;i<100;i++){if(await evaluate(`Boolean(document.querySelector('#new-service-modal #service-admin-form'))`))break;await new Promise(r=>setTimeout(r,30));}
 if(!await evaluate(`!document.getElementById('new-service-modal').hidden&&!!document.querySelector('#new-service-modal #service-admin-form')`))throw Error('Existing create form did not open');

 const wizard=await evaluate(`(()=>{const modal=document.getElementById('new-service-modal'),form=modal.querySelector('form');
 form.elements.serviceType.value='transfer';form.elements.originAddress.value='Origen completo, avenida principal 123';form.elements.destinationAddress.value='Destino completo, calle final 456';form.elements.schedule.value='2099-01-01T10:00';form.elements.customerId.value='${uuid(500)}';
 const add=form.querySelector('[data-create-add-stop]');add.click();form.querySelector('[data-create-toggle="2"]').click();
 const emptyBlocked=!!form.querySelector('[data-create-step="1"].wizard-step--active');
 for(let i=1;i<20;i++)add.click();[...form.querySelectorAll('[data-create-stop]')].forEach((row,i)=>{row.querySelector('[data-stop-address]').value='Direccion completa de parada '+i+' '+('larga '.repeat(20));});
 const body=[...modal.querySelectorAll('.modal__body,.modal__body--wizard,.wizard-step__content')].find(e=>e.scrollHeight>e.clientHeight+1&&['auto','scroll'].includes(getComputedStyle(e).overflowY))||modal.querySelector('.modal__body');body.style.scrollBehavior='auto';body.scrollTop=body.scrollHeight;
 const r=modal.querySelector('.modal').getBoundingClientRect();const scrollable=body.scrollHeight>body.clientHeight&&body.scrollTop>0;
 let allSteps=true;for(const n of [2,3,4,5,4,3,2,1,5]){form.querySelector('[data-create-toggle="'+n+'"]').click();allSteps&&=!!form.querySelector('[data-create-step="'+n+'"].wizard-step--active');}
 const buttonsFit=[...form.querySelectorAll('.wizard-step--active .wizard-step__actions button')].every(e=>{const r=e.getBoundingClientRect(),p=e.parentElement.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1;});const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return {buttonsFit,emptyBlocked,allSteps,scrollable,scrollMetrics:[body.scrollHeight,body.clientHeight,body.scrollTop,getComputedStyle(body).overflowY],stopCount:form.querySelectorAll('[data-create-summary] li').length,overflow:form.scrollWidth>form.clientWidth+1,bounds:r.top>=0&&r.bottom<=innerHeight+1,unique:new Set(ids).size===ids.length,duplicates:ids.filter((id,i)=>ids.indexOf(id)!==i),invalid:[...form.querySelectorAll('input,select,textarea')].filter(e=>!e.checkValidity()).map(e=>[e.name,e.validationMessage])};})()`);
 if(!wizard.buttonsFit||!wizard.emptyBlocked||!wizard.allSteps||!wizard.scrollable||wizard.stopCount!==20||wizard.overflow||!wizard.bounds||!wizard.unique)throw Error('Itinerary wizard '+JSON.stringify({width,wizard}));
 await evaluate(`document.querySelector('#new-service-modal [data-create-toggle="1"]').click()`);
 const stopShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-wizard-stops.png'),Buffer.from(stopShot.data,'base64'));
 await evaluate(`document.querySelector('#new-service-modal [data-create-toggle="5"]').click()`);
 const wizardShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-wizard.png'),Buffer.from(wizardShot.data,'base64'));

 await evaluate(`(()=>{const f=document.querySelector('#service-admin-form');f.querySelector('[data-create-toggle="2"]').click();window.serviceDraftBefore=JSON.stringify({values:[...new FormData(f)],stops:[...f.querySelectorAll('[data-stop-address]')].map(e=>e.value),key:f.dataset.requestKey});f.querySelector('[data-create-customer]').click();})()`);
 for(let i=0;i<100;i++){if(await evaluate(`!document.getElementById('new-customer-modal').hidden&&!!document.querySelector('#new-customer-modal form')`))break;await new Promise(r=>setTimeout(r,30));}
 const embedded=await evaluate(`(()=>{const m=document.getElementById('new-customer-modal'),body=m.querySelector('form'),r=m.querySelector('.modal').getBoundingClientRect();const controls=[...m.querySelectorAll('button,input,select,textarea')].filter(e=>!e.disabled&&!e.closest('[hidden]')),first=controls[0],last=controls.at(-1);last.focus();last.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));const tab=document.activeElement===first;first.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));const shift=document.activeElement===last;body.scrollTop=body.scrollHeight;return {bounds:r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1,overflow:body.scrollWidth>body.clientWidth+1,tab,shift,inert:document.getElementById('new-service-modal').inert,z:getComputedStyle(m).zIndex,scroll:body.scrollHeight>body.clientHeight?body.scrollTop>0:true};})()`);
 if(!embedded.bounds||embedded.overflow||!embedded.tab||!embedded.shift||!embedded.inert||embedded.z!=='21'||!embedded.scroll)throw Error('Embedded customer layout '+JSON.stringify({width,embedded}));
 const customerShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-customer-create.png'),Buffer.from(customerShot.data,'base64'));
 await evaluate(`document.querySelector('#new-customer-modal button').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
 const returned=await evaluate(`(()=>{const f=document.querySelector('#service-admin-form'),m=document.getElementById('new-service-modal');return document.getElementById('new-customer-modal').hidden&&!m.hidden&&!m.inert&&document.activeElement===f.querySelector('[data-create-customer]')&&!!f.querySelector('[data-create-step="2"].wizard-step--active')&&window.serviceDraftBefore===JSON.stringify({values:[...new FormData(f)],stops:[...f.querySelectorAll('[data-stop-address]')].map(e=>e.value),key:f.dataset.requestKey});})()`);
 if(!returned)throw Error('Embedded customer return lost draft or focus '+width);wizard.customer={...embedded,returned};
 await evaluate(`document.querySelector('#new-service-modal [data-service-admin-close]').click()`);
 const metrics=await evaluate(`(()=>{const p=document.querySelector('[data-operational-panel]'),list=p.querySelector('.services-list-wrapper'),card=p.querySelector('.operation-card'),view=document.getElementById('servicios');const bounds=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,overflowY:getComputedStyle(e).overflowY}};return {viewport:innerWidth,panel:bounds(p),view:bounds(view),list:bounds(list),card:bounds(card),buttons:[...card.querySelectorAll('button')].map(bounds),clientDisplay:getComputedStyle(card.querySelector('.operation-card__client')).display,bodyWidth:document.documentElement.scrollWidth,cardCount:p.querySelectorAll('.operation-card').length}})()`);if(metrics.panel.scrollWidth>metrics.panel.clientWidth+1||metrics.card.scrollWidth>metrics.card.clientWidth+1||metrics.clientDisplay==='none')throw Error('Responsive overflow/hidden client at '+width);results.push({width,toolbar,header:scroll,scrollPositions,assignment:{...assignment,...assignmentScroll},wizard,...metrics});
 const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,width+'.png'),Buffer.from(shot.data,'base64'));
 await evaluate("document.querySelector('.operation-card').scrollIntoView({block:'start'})");
 const cardShot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,width+'-cards.png'),Buffer.from(cardShot.data,'base64'));
 await evaluate("document.querySelector('[data-operational-next]').scrollIntoView({block:'center'})");
 const bottom=await evaluate("(()=>{const e=document.querySelector('[data-operational-next]'),r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,viewport:innerHeight}})()");if(bottom.top<0||bottom.bottom>bottom.viewport)throw Error('Pagination unreachable '+width);results[results.length-1].paginationReachable=true;
 const bottomShot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,width+'-bottom.png'),Buffer.from(bottomShot.data,'base64'));

 await evaluate(`openOperationalServiceDetail('${uuid(1)}')`);
 const detail=await evaluate("(()=>{const m=document.getElementById('service-summary-modal'),body=document.getElementById('service-detail-view'),r=m.querySelector('.modal').getBoundingClientRect(),ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,viewport:innerHeight,width:body.clientWidth,scrollWidth:body.scrollWidth,scrollHeight:body.scrollHeight,clientHeight:body.clientHeight,uuid:m.dataset.serviceId,passenger:document.getElementById('summary-service-passenger').textContent,unique:new Set(ids).size===ids.length}})()");
 if(detail.left<0||detail.right>width+1||detail.top<0||detail.bottom>detail.viewport+1||detail.scrollWidth>detail.width+1||!detail.unique||!detail.passenger.includes('Pasajero'))throw Error('Service detail layout '+JSON.stringify({width,detail}));
 const detailShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-detail.png'),Buffer.from(detailShot.data,'base64'));
 await evaluate("const b=document.getElementById('service-detail-view');b.scrollTop=b.scrollHeight");
 const finance=await evaluate("(()=>{const b=document.getElementById('service-detail-view'),e=document.getElementById('summary-service-payment-history'),r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,viewport:innerHeight,scrollTop:b.scrollTop,total:document.getElementById('summary-service-financial-total').textContent}})()");
 if(finance.bottom>finance.viewport+1||finance.top<0||!finance.total.includes('20,00'))throw Error('Finance unreachable '+JSON.stringify({width,finance}));
 const financeShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-detail-finance.png'),Buffer.from(financeShot.data,'base64'));
 results[results.length-1].detail={...detail,finance};
 await evaluate("document.getElementById('service-operational-history').open=true");
 for(let i=0;i<100;i++){if(await evaluate("document.querySelectorAll('[data-service-history-event]').length===3"))break;await new Promise(r=>setTimeout(r,30));}
 await evaluate("const body=document.getElementById('service-detail-view');body.scrollTop=body.scrollHeight");
 const history=await evaluate("(()=>{const e=document.getElementById('service-operational-history-content'),r=e.getBoundingClientRect(),ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return {top:r.top,bottom:r.bottom,width:e.clientWidth,scroll:e.scrollWidth,viewport:innerHeight,events:e.querySelectorAll('[data-service-history-event]').length,unique:new Set(ids).size===ids.length,bodyWidth:document.getElementById('service-detail-view').clientWidth,bodyScroll:document.getElementById('service-detail-view').scrollWidth}})()");
 if(history.events!==3||!history.unique||history.scroll>history.width+1||history.bodyScroll>history.bodyWidth+1||history.bottom>history.viewport+1)throw Error('Operational history layout '+JSON.stringify({width,history}));
 const historyShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-operational-history.png'),Buffer.from(historyShot.data,'base64'));
 results[results.length-1].detail.history=history;
 await evaluate("document.querySelector('#service-summary-modal [data-modal-close]').click()");
 await evaluate("document.getElementById('services-history-action').click();document.getElementById('services-history-panel').scrollIntoView({block:'start'})");
 const archive=await evaluate("(()=>{const p=document.getElementById('services-history-panel'),cards=[...p.querySelectorAll('[data-historical-service-id]')],r=p.getBoundingClientRect(),ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return {width:p.clientWidth,scroll:p.scrollWidth,left:r.left,right:r.right,visible:!p.hidden,mainHidden:document.querySelector('[data-operational-panel]').hidden,count:cards.length,cardOverflow:cards.some(e=>e.scrollWidth>e.clientWidth+1),unique:new Set(ids).size===ids.length}})()");
 if(!archive.visible||!archive.mainHidden||!archive.count||archive.scroll>archive.width+1||archive.cardOverflow||!archive.unique)throw Error('Archive responsive '+JSON.stringify({width,archive}));
 const archiveShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-closed-history.png'),Buffer.from(archiveShot.data,'base64'));
 await evaluate("document.getElementById('services-history-next').scrollIntoView({block:'center'})");
 const archiveBottom=await evaluate("(()=>{const r=document.getElementById('services-history-next').getBoundingClientRect();return {top:r.top,bottom:r.bottom,viewport:innerHeight}})()");
 if(archiveBottom.top<0||archiveBottom.bottom>archiveBottom.viewport)throw Error('Archive pagination unreachable '+width);
 await evaluate("document.querySelector('[data-history-service-detail]').click()");
 for(let i=0;i<100;i++){if(await evaluate("Boolean(operationalServiceDetail?.loaded)"))break;await new Promise(r=>setTimeout(r,30));}
 const archiveDetail=await evaluate("(()=>{const m=document.getElementById('service-summary-modal');return {visible:!m.hidden,uuid:m.dataset.serviceId,expected:document.querySelector('[data-history-service-detail]').dataset.historyServiceDetail,actionsHidden:['assign','reassign','edit','cancel-service'].every(k=>document.getElementById('service-detail-'+k).hidden)}})()");
 if(!archiveDetail.visible||archiveDetail.uuid!==archiveDetail.expected||!archiveDetail.actionsHidden)throw Error('Archive detail '+JSON.stringify(archiveDetail));
 await evaluate("document.getElementById('service-operational-history').open=true");
 for(let i=0;i<100;i++){if(await evaluate("operationalServiceDetail?.historyStatus==='loaded'"))break;await new Promise(r=>setTimeout(r,30));}
 const archiveDetailShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-closed-detail.png'),Buffer.from(archiveDetailShot.data,'base64'));
 await evaluate("document.querySelector('#service-summary-modal [data-modal-close]').click();document.getElementById('services-history-action').click()");
 if(!await evaluate("document.getElementById('services-history-panel').hidden&&!document.querySelector('[data-operational-panel]').hidden"))throw Error('Archive return failed');
 results[results.length-1].archive={...archive,pagination:archiveBottom,detail:archiveDetail};

 // Synthetic completed execution: closure link wins over a later assignment record.
 await evaluate(`tables.services[0].operational_status='completed';tables.service_assignments=[{id:'${uuid(801)}',service_id:'${uuid(1)}',driver_id:'${uuid(600)}',vehicle_id:'${uuid(700)}',assignment_status:'ended',accepted_at:'2026-11-14T14:00:00Z',ended_at:'2026-11-14T15:00:00Z'},{id:'${uuid(899)}',service_id:'${uuid(1)}',driver_id:'other-driver',vehicle_id:'other-vehicle',assignment_status:'rejected',ended_at:'2026-11-15T10:00:00Z'}];tables.service_closures=[{id:'${uuid(898)}',service_id:'${uuid(1)}',assignment_id:'${uuid(801)}',closure_type:'completed',closed_by_driver_id:'${uuid(600)}',closed_at:'2026-11-14T15:00:00Z'}];window.ElaraOperationalData.clearReadCache?.();`);
 await evaluate(`openOperationalServiceDetail('${uuid(1)}')`);
 const execution=await evaluate("(()=>{const m=document.getElementById('service-summary-modal'),trace=document.getElementById('summary-service-execution-trace');trace.closest('details').open=true;return {driver:document.getElementById('summary-service-collaborator').textContent,vehicle:document.getElementById('summary-service-vehicle').textContent,status:document.getElementById('summary-service-assignment-status').textContent,history:trace.textContent,overflow:m.querySelector('.modal').scrollWidth>m.querySelector('.modal').clientWidth+1};})()");
 if(!execution.driver.includes('Responsable')||!execution.vehicle.includes('1234-BCD')||!execution.status.includes('Finalizada')||!execution.history.includes('Registro anterior')||execution.overflow)throw Error('Historical execution '+JSON.stringify({width,execution}));
 results[results.length-1].execution=execution;
 await evaluate("document.querySelector('#service-summary-modal [data-modal-close]').click()");
 // Render the actual cards with each presentation state, without RPC writes.
 await evaluate(`window.statusRows=['unassigned','pending_acceptance','accepted','rejected','reassignment_required','completed'].map((status,i)=>({...tables.v_admin_service_overview[1],service_id:'local-'+i,human_code:'Estado '+i,operational_status:status==='completed'?'completed':'confirmed',current_assignment_id:status==='unassigned'||status==='completed'?null:'assignment-'+i,driver_id:status==='unassigned'||status==='completed'?null:'driver',assignment_status:status==='unassigned'||status==='completed'?null:status}));document.querySelector('[data-operational-results]').innerHTML=renderOperationalServiceCards(window.statusRows);document.querySelector('[data-operational-results] .operation-card').scrollIntoView({block:'start'});`);
 const presentation=await evaluate(`(()=>{const cards=[...document.querySelectorAll('[data-operational-results] .operation-card')];return {labels:cards.map(c=>c.querySelector('.operation-card__collaborator strong').textContent),overflow:cards.some(c=>c.scrollWidth>c.clientWidth+1),buttons:cards.every(c=>!!c.querySelector('button:not([disabled])'))};})()`);
 if(JSON.stringify(presentation.labels)!==JSON.stringify(['Estado: Por asignar','Estado: Por aceptar','Estado: Confirmado','Estado: Asignación rechazada','Estado: Reasignación requerida','Estado: Completado'])||presentation.overflow||!presentation.buttons)throw Error('Presentation status layout '+JSON.stringify({width,presentation}));
 await evaluate(`document.querySelector('[data-operational-results] .operation-card button').focus()`);await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
 if(!await evaluate(`document.activeElement.matches('.operation-card button')`))throw Error('Card keyboard navigation '+width);
 results[results.length-1].presentation=presentation;
 const statusShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-presentation-states.png'),Buffer.from(statusShot.data,'base64'));

 }
 fs.writeFileSync(path.join(out,'metrics.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({out,results},null,2));
 }finally{chrome.kill();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
