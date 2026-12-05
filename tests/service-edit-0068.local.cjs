// Native PostgreSQL on loopback only; isolated disposable database, no remote credentials.
const fs=require('fs'),path=require('path'),Module=require('module'),assert=require('assert/strict');
const filename=path.resolve('tests/service-pricing-0066.local.cjs');let source=fs.readFileSync(filename,'utf8').replace("require('./service-pricing-0066-harness.cjs')","require('./service-edit-0068-harness.cjs')").replace("database='elara_0066_'","database='elara_0068_'");
const start=source.indexOf(' await a.claims(r.erick);const policy='),end=source.indexOf(' console.log(JSON.stringify({pass:true,native_cases:passed');assert.ok(start>0&&end>start);
source=source.slice(0,start)+`
 const id=await a.pending(),c=await a.editContext(id);
 await race(async x=>x.edit(id,{version:c.version,schedule:'2099-01-05T10:00:00Z'}),async x=>{await x.claims(r.left);return x.accept(id,c);},'42501');passed++;
 const second=await a.pending(),old=await a.editContext(second);
 await race(async x=>{await x.claims(r.left);return x.accept(second,old);},async x=>x.edit(second,{version:old.version,notes:'Concurrent admin change'}),'40001');passed++;
 await a.claims(r.erick);const third=await a.pending(),version=(await a.editContext(third)).version,key=randomUUID(),opts={version,key,notes:'Concurrent identical change'};
 const replay=await race(x=>x.edit(third,opts),x=>x.edit(third,opts));assert.deepEqual(replay.first,replay.outcome.result);passed++;
`+source.slice(end);
const runner=new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(source,filename);
