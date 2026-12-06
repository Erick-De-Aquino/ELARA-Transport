// Native COMMIT tests. Reuses the isolated 0069 runner; no remote connection.
const fs=require('fs'),path=require('path'),Module=require('module');
const file=path.resolve('tests/service-edit-0069.local.cjs');let source=fs.readFileSync(file,'utf8');
const marker=' console.log(JSON.stringify({pass:true,native_cases:passed,';
if(!source.includes(marker))throw Error('Native runner marker changed');
source=source.replace(marker,String.raw`
 await check('overview history collision reproduced; current frontend accepts only the current assignment with COMMIT',async()=>{
  const p=await pending();await tx(r.left,()=>a.accept(p));
  await tx(r.erick,()=>a.call('reassign_service',[p,r.right.driver,r.vehicles[0],'Local other driver reassignment',true]));
  await tx(r.right,()=>a.accept(p));
  await tx(r.erick,()=>a.edit(p,{notes:'Local new conditions require a revision'}));
  await tx(r.erick,()=>a.call('reassign_service',[p,r.right.driver,r.vehicles[0],'Local same driver reassignment',true]));
  const raw=await tx(r.right,()=>a.rows('select * from public.get_driver_service_overview() where service_id=$1',[p]));
  const ended=raw.find(x=>x.assignment_status==='ended'&&x.accepted_at),current=raw.find(x=>!x.ended_at&&x.assignment_status==='pending_acceptance');assert.ok(ended&&current);assert.equal(new Set(raw.map(x=>x.human_code)).size,1);
  const h=require('./driver-history-presentation-harness.cjs').setup(),ctx=h.context,vm=require('vm'),calls=[],toasts=[];
  ctx.ensureDriverCanOperate=()=>true;ctx.renderDriverServices=()=>{};ctx.window.ElaraNotifications={showToast:(...v)=>toasts.push(v)};
  // Demonstrate the exact old resolution for an order the SQL contract permits.
  const oldRows=[ended,current].map(ctx.adaptDriverServiceOverviewRow);vm.runInContext('driverServices='+JSON.stringify(oldRows),ctx);
  assert.equal(ctx.getServiceById(current.human_code).assignmentId,ended.assignment_id);
  await ctx.acceptRealDriverService(ctx.getServiceById(current.human_code));assert.match(toasts.at(-1)[0],/no está vigente/);assert.equal(calls.length,0);
  ctx.window.ElaraOperationalData={isOperationalRecord:()=>true,readServiceItineraries:async()=>new Map(),serviceLocationText:()=>''};
  ctx.window.ElaraSupabase={client:{rpc:async(name,args)=>{calls.push({name,args});try{return {data:await tx(r.right,()=>name==='get_driver_service_overview'?a.rows('select * from public.get_driver_service_overview() where service_id=$1',[p]):a.call(name,Object.values(args||{})))};}catch(e){return {error:{code:e.code,message:e.message,details:e.detail||'',where:e.where||''}};}}}};
  ctx.loadDriverServices=async()=>{const rows=await ctx.fetchDriverServiceOverview();return rows.map(ctx.adaptDriverServiceOverviewRow);};
  const loaded=await ctx.loadDriverServices();assert.equal(loaded.length,1);assert.equal(loaded[0].assignmentId,current.assignment_id);assert.ok(loaded[0].acceptanceVersion);vm.runInContext('driverServices='+JSON.stringify(loaded),ctx);
  const money=await snapshot();await ctx.acceptDriverAssignment(loaded[0].id,loaded[0].assignmentId,loaded[0].acceptanceVersion);
  const writes=calls.filter(x=>x.name==='accept_driver_service_versioned');assert.equal(writes.length,1);assert.equal(writes[0].args.p_assignment_id,current.assignment_id);assert.equal(writes[0].args.p_expected_version,loaded[0].acceptanceVersion);assert.equal(await state(p),'confirmed');assert.equal((await tx(r.right,()=>a.editContext(p))).assignment_status,'accepted');assert.deepEqual(await snapshot(),money);
 });
 await check('legacy procedures fail with original 40001 while revised versioned acceptance commits',async()=>{
  const p=await pending();await tx(r.erick,()=>a.edit(p,{notes:'Require revision ticket'}));const c=await context(p);
  for(const [name,args] of [['accept_driver_service',[p]],['accept_service_assignment',[c.assignment_id]]]){
   let error;try{await tx(r.left,()=>a.call(name,args));}catch(e){error=e;}assert.equal(error?.code,'40001');assert.match(error.message,/Refresh conditions and accept the current version/);assert.match(error.where,/service_accept_revision_guard/);
   console.log(JSON.stringify({isolated_original_error:true,rpc:name,code:error.code,message:error.message,details:error.detail||'',rollback_verified:(await context(p)).assignment_status==='pending_acceptance'}));
  }
  await tx(r.left,()=>a.accept(p,c));assert.equal(await state(p),'confirmed');
 });
 await check('same-assignment obsolete version is refused then explicit fresh acceptance commits',async()=>{
  const p=await pending(),c=await context(p);await tx(r.erick,()=>a.edit(p,{internal:'Internal review changes version only'}));assert.equal((await context(p)).assignment_id,c.assignment_id);await expect(r.left,()=>a.accept(p,c),'40001');await tx(r.left,()=>a.accept(p));assert.equal(await state(p),'confirmed');
 });
 await check('independent concurrent acceptance requests commit once; second rolls back',async()=>{
  const p=await pending(),c=await context(p);await race(async x=>{await x.claims(r.left);return x.accept(p,c);},async x=>{await x.claims(r.left);return x.accept(p,c);},'40001');assert.equal(await state(p),'confirmed');assert.equal(Number(await a.scalar("select count(*) from service_assignments where service_id=$1 and assignment_status='accepted'",[p])),1);
 });
`+marker);
const runner=new Module(file,module);runner.filename=file;runner.paths=module.paths;runner._compile(source,file);
