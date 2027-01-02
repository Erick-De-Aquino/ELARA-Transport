'use strict';
// Diagnostic adapter for the common Runtime.restore only; no alternate restore.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Runtime}=require('../../scripts/publication/runtime.cjs'),docker=require('../../scripts/publication/docker.cjs'),vault=require('../../scripts/publication/async-vault.cjs');
// Test-only observation of the unchanged common restore. Never print stdin,
// command arguments, or stderr: retain a failed Docker result encrypted below.
const cp=require('node:child_process'),spawnSync=cp.spawnSync;let failedDocker;
cp.spawnSync=function(binary,args,options){const r=spawnSync.call(this,binary,args,options);if(/(?:^|[\\/])docker(?:\.exe)?$/i.test(binary)&&r.status!==0)failedDocker={operation:args?.[0],status:r.status,signal:r.signal,code:r.error?.code,stderr:r.stderr?.toString()};return r;};
(async()=>{
 const [manifest,stateFile,attempt,out]=process.argv.slice(2),state=JSON.parse(fs.readFileSync(stateFile)),m=JSON.parse(fs.readFileSync(manifest));
 assert.equal(docker.run(['inspect',state.container,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none');assert(!fs.existsSync(out));fs.mkdirSync(out,{recursive:true});
 const backup=JSON.parse(fs.readFileSync(path.join(attempt,'result.json'))).backup;assert(backup);let clone;const result={pass:false,production_connections:0,production_writes:0};const at=performance.now();
 try{let reference;if(state.reference){const bytes=require('../../scripts/publication/vault.cjs').protect(fs.readFileSync(state.reference),true);try{reference=JSON.parse(bytes);}finally{bytes.fill(0);}}clone=await new Runtime(process.cwd(),m,{container:state.container}).restore(backup,reference);result.reference_supplied=!!reference;result.equivalence=clone.security_equivalence;if(state.rehearse){assert(reference,'FULL_REFERENCE_REQUIRED');const c=clone.client();try{const sql=fs.readFileSync(m.migration.file,'utf8');await require('../../scripts/publication/engine.cjs').rehearse(c,process.cwd(),m,reference,require('../../scripts/publication/core.cjs').migrationBody(sql),sql);result.rehearsal_verified=true;}finally{await c.end();}}result.pass=true;}
 catch(e){result.error={code:e.code||e.name,message:e.message};if(e.dockerEvidence||failedDocker)await vault.save(path.join(out,'docker-error.json.dpapi'),Buffer.from(JSON.stringify(e.dockerEvidence||failedDocker)));}
 finally{if(clone)clone.remove();result.ms=performance.now()-at;fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));}
 console.log(JSON.stringify({pass:result.pass,ms:result.ms,error:result.error,out}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
