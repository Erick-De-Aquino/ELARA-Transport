'use strict';
// Diagnostic adapter for the common Runtime.restore only; no alternate restore.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Runtime}=require('../../scripts/publication/runtime.cjs'),docker=require('../../scripts/publication/docker.cjs'),vault=require('../../scripts/publication/async-vault.cjs');
(async()=>{
 const [manifest,stateFile,attempt,out]=process.argv.slice(2),state=JSON.parse(fs.readFileSync(stateFile)),m=JSON.parse(fs.readFileSync(manifest));
 assert.equal(docker.run(['inspect',state.container,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none');assert(!fs.existsSync(out));fs.mkdirSync(out,{recursive:true});
 const backup=JSON.parse(fs.readFileSync(path.join(attempt,'result.json'))).backup;assert(backup);let clone;const result={pass:false,production_connections:0,production_writes:0};const at=performance.now();
 try{clone=await new Runtime(process.cwd(),m,{container:state.container}).restore(backup);result.equivalence=clone.security_equivalence;result.pass=true;}
 catch(e){result.error={code:e.code||e.name,message:e.message};if(e.dockerEvidence)await vault.save(path.join(out,'docker-error.json.dpapi'),Buffer.from(JSON.stringify(e.dockerEvidence)));}
 finally{if(clone)clone.remove();result.ms=performance.now()-at;fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));}
 console.log(JSON.stringify({pass:result.pass,ms:result.ms,error:result.error,out}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
