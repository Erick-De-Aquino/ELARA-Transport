'use strict';
// Measurement adapter only. Uses the common installer components and always
// rolls back DDL on a network-none copy. Never publishes or invokes business RPC.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),Module=require('node:module');
const engine=require('../../scripts/publication/engine.cjs'),docker=require('../../scripts/publication/docker.cjs'),catalog=require('../../scripts/publication/catalog.cjs'),core=require('../../scripts/publication/core.cjs'),timing=require('../../scripts/publication/performance.cjs'),concurrency=require('../../scripts/qa/publication-concurrency.cjs');
(async()=>{
 const [manifest,stateFile,out,legacyReads]=process.argv.slice(2),m=JSON.parse(fs.readFileSync(manifest)),state=JSON.parse(fs.readFileSync(stateFile));
 assert.equal(docker.run(['inspect',state.container,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none');assert(!fs.existsSync(out));fs.mkdirSync(out,{recursive:true});
 if(legacyReads){const filename=require.resolve('../../scripts/publication/reads.cjs'),mod=new Module(filename,module);mod.filename=filename;mod.paths=module.paths;mod._compile(fs.readFileSync(legacyReads,'utf8'),filename);require.cache[filename]=mod;}
 const p=timing.create(path.join(out,'performance.json')),c=p.client(new docker.SocketClient(state.container)),cfg=JSON.parse(fs.readFileSync(m.auth.file)),salt=crypto.randomBytes(32).toString('hex');let source,expected,ctx;
 const result={pass:false,mode:legacyReads?'original_reads':'optimized_reads',production_connections:0,production_writes:0,committed:false};
 try{
  p.setStage('reference');await engine.begin(c,m);source=await engine.capture(c,m,salt,cfg);source.salt=salt;await c.query('rollback');
  p.setStage('transaction_preflight');await engine.begin(c,m,false);ctx=await concurrency.begin(c);const before=await engine.capture(c,m,salt,cfg);catalog.compare(source.schema,before.schema);await engine.probes(c,process.cwd(),m,'before');
  p.setStage('ddl');await concurrency.markDdl(c,ctx);await c.query(core.migrationBody(fs.readFileSync(m.migration.file,'utf8')));await concurrency.recordDdlLocks(c,ctx);
  p.setStage('expected_catalog_measurement_only');expected=await catalog.capture(c);
  p.setStage('atomic_preservation');await engine.preserve(c,process.cwd(),m,source,expected);
  p.setStage('post_ddl_probes');await engine.probes(c,process.cwd(),m,'after');
  p.setStage('concurrency_snapshot');const e=await concurrency.capture(c);const own=e.activities.find(a=>a.pid===ctx.pid);result.native_transaction_ms=Date.parse(e.at)-Date.parse(own.xact_start);result.ddl_lock_upper_bound_ms=Date.parse(e.at)-Date.parse(ctx.ddl_started_at);result.blockers=own.blockers;result.pending_locks=e.locks.filter(l=>!l.granted).map(({pid,locktype,mode})=>({pid,locktype,mode}));result.pass=true;
 }catch(e){result.error={code:e.code||e.name,message:e.message?.split('\n')[0]};}
 finally{p.setStage('rollback');const r=await c.query('rollback');assert.equal(r.command,'ROLLBACK');result.rollback_confirmed=true;await engine.begin(c,m);catalog.compare(source.schema,await catalog.capture(c));await c.query('rollback');result.catalog_restored=true;await c.end();p.save();fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));}
 console.log(JSON.stringify({out,...result}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
