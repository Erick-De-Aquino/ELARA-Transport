// Native independent PostgreSQL backends; reuse the hard-coded loopback 0066 runner.
const fs=require('fs'),path=require('path'),Module=require('module'),assert=require('assert/strict');
const filename=path.resolve('tests/service-pricing-0066.local.cjs');let source=fs.readFileSync(filename,'utf8').replace("require('./service-pricing-0066-harness.cjs')","require('./driver-pricing-0067-harness.cjs')").replace("database='elara_0066_'","database='elara_0067_'");
const marker=' console.log(JSON.stringify({pass:true,native_cases:passed';assert.ok(source.includes(marker));
source=source.replace(marker,` await a.claims(r.erick);const unchanged=await a.service(),point=await a.scalar('select clock_timestamp()::text'),driverKey=randomUUID();
 await race(async x=>{await x.claims(r.left);return x.confirm(unchanged,{point,key:driverKey});},async x=>{await x.claims(r.left);return x.confirm(unchanged,{point,key:driverKey});});passed++;
 const changed=await a.service(),supply=await a.scalar('select clock_timestamp()::text');await race(async x=>{await x.claims(r.left);return x.confirm(changed,{point:supply});},async x=>{await x.claims(r.left);return x.confirm(changed,{point:supply});},'23514');passed++;
`+marker);
const runner=new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(source,filename);
