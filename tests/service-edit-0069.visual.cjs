// Local Chromium transport fixtures only. PostgreSQL reproduction is a separate native test.
const fs=require('fs'),path=require('path'),Module=require('module'),assert=require('assert/strict');
const filename=path.resolve('tests/services-presentation.visual.cjs');let source=fs.readFileSync(filename,'utf8');
const marker="  await evaluate(`document.querySelector('#service-assignment-modal [type=submit]').focus()`);";
assert.ok(source.includes(marker));
source=source.replace(marker,String.raw`
  await evaluate("window.originalEditRpc=window.ElaraSupabase.client.rpc;window.ElaraSupabase.client.rpc=async(name,args)=>name==='admin_edit_service_versioned'?{error:{code:'23514',message:'Services require an accepted assignment before confirmation.',details:'private detail',hint:'private hint'}}:window.originalEditRpc(name,args);document.querySelector('#service-admin-form').elements.reason.value='Local client requested schedule change';");
  await evaluate("serviceAdminSubmit(document.querySelector('#service-admin-form'),'update','10000000-0000-4000-8000-000000000001',document.getElementById('service-assignment-modal'))");
  const failure=await evaluate("(()=>{const f=document.querySelector('#service-admin-form'),e=f.querySelector('[data-service-admin-result]');e.scrollIntoView({block:'center'});return {text:e.textContent,overflow:f.scrollWidth>f.clientWidth+1,visible:!document.getElementById('service-assignment-modal').hidden,enabled:!f.querySelector('[type=submit]').disabled};})()");
  if(!failure.text.includes('No se han aplicado modificaciones')||/23514|SQLSTATE|Services require|private/.test(failure.text)||failure.overflow||!failure.visible||!failure.enabled)throw Error('Domain error presentation '+JSON.stringify({width,failure}));
  const errorShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,width+'-'+assignmentState+'-domain-error.png'),Buffer.from(errorShot.data,'base64'));
  await evaluate('window.ElaraSupabase.client.rpc=window.originalEditRpc');
`+marker);
const runner=new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(source,filename);
