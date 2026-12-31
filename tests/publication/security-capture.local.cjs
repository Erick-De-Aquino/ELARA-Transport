'use strict';
// Diagnostic/regression harness only. All capture SQL comes from the common
// publisher, and every connection is restricted to a network-none container.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const docker=require('../../scripts/publication/docker.cjs'),cat=require('../../scripts/publication/catalog.cjs'),security=require('../../scripts/publication/restore-security.cjs'),core=require('../../scripts/publication/core.cjs');
(async()=>{
 const [stateFile,output]=process.argv.slice(2),state=JSON.parse(fs.readFileSync(stateFile));
 assert.equal(docker.run(['inspect',state.container,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none');
 assert(!fs.existsSync(output),'NEW_EVIDENCE_DIRECTORY_REQUIRED');fs.mkdirSync(output,{recursive:true});
 const c=new docker.SocketClient(state.container),observer=new docker.SocketClient(state.container),measurements=[],samples=[];
 let timer,busy=false,pending,queryId=0;const report={pass:false,at:new Date().toISOString(),network:'none',production_connections:0,measurements,samples,limits:{statement_ms:8000,lock_ms:3000,idle_ms:30000}};
 try{
  await c.query("begin isolation level repeatable read read only;set local statement_timeout='8000ms';set local lock_timeout='3000ms';set local idle_in_transaction_session_timeout='30000ms'");
  const pid=(await c.query('select pg_backend_pid() pid')).rows[0].pid;
  const query=async(sql,...args)=>{const id=++queryId,label=sql.includes('has_function_privilege(r.oid')?'effective':sql.includes('has_column_privilege(r.oid')?'columns':sql.includes('explicit_grants')?'inventory':'metadata';
   if(label==='effective'&&!fs.existsSync(path.join(output,'effective.sql'))){
    fs.writeFileSync(path.join(output,'effective.sql'),sql);
    const bytes=await docker.runAsync(['exec','-i',state.container,'psql','-h','/tmp','-X','-U','supabase_admin','-d','postgres','-At','-v','ON_ERROR_STOP=1'],Buffer.from("begin read only;set local statement_timeout='8000ms';explain (format json) "+sql+';rollback;'));
    const text=bytes.toString(),start=text.indexOf('['),end=text.lastIndexOf(']');
    fs.writeFileSync(path.join(output,'effective-plan.json'),JSON.stringify(JSON.parse(text.slice(start,end+1)),null,2));
   }
   const at=performance.now();try{const r=await c.query(sql,...args);measurements.push({id,label,ms:performance.now()-at,pass:true,rows:r.rows.length,sql_sha256:core.sha(sql)});return r;}catch(e){measurements.push({id,label,ms:performance.now()-at,pass:false,code:e.code,sql_sha256:core.sha(sql)});throw e;}
  };
  timer=setInterval(()=>{if(busy)return;busy=true;pending=observer.query('select pid,state,wait_event_type,wait_event,pg_blocking_pids(pid) blockers from pg_stat_activity where pid='+pid).then(r=>samples.push(...r.rows.map(x=>({...x,at:new Date().toISOString()})))).finally(()=>busy=false);},1000);
  const schema=await cat.capture({query});report.catalog_queries=measurements.length;
  const capsule=await security.capture({query},schema);report.pass=true;report.objects=capsule.objects.length;report.effective_rows=capsule.effective.length;report.effective_sha256=core.sha(core.canonical(capsule.effective));report.column_rows=capsule.columns.length;report.object_kinds=Object.fromEntries([...new Set(capsule.objects.map(x=>x.kind))].map(k=>[k,capsule.objects.filter(x=>x.kind===k).length]));report.native_object_privilege_inquiries=capsule.effective.reduce((n,x)=>n+x.permissions.length*2,0);report.roles=schema.roles.length;
 }catch(e){report.error={code:e.code||e.name,message:e.message};}
 finally{clearInterval(timer);if(pending)await pending;await c.query('rollback');await c.end();await observer.end();fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2));}
 console.log(JSON.stringify({pass:report.pass,output,error:report.error,effective:measurements.filter(x=>x.label==='effective')}));
})().catch(e=>{console.error(e);process.exitCode=1;});
