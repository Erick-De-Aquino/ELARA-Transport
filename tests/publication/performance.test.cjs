'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const telemetry=require('../../scripts/publication/performance.cjs');
test('telemetry preserves parameters, results and query failure, without recording SQL or values',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'elara-timing-')),file=path.join(dir,'result.json'),p=telemetry.create(file),calls=[],expected={rows:[{secret:'private-value'}]},failure=Error('private-error');
 const c=p.client({query:async(...a)=>{calls.push(a);if(a[0]==='fail')throw failure;return expected;}});
 const params=['private-value'];assert.equal(await telemetry.span('probe',()=>c.query('select private-text',params)),expected);assert.equal(calls[0][1],params);await assert.rejects(c.query('fail'),e=>e===failure);p.save();const text=fs.readFileSync(file,'utf8'),r=JSON.parse(text);assert(!text.includes('private-'));assert.deepEqual(r.queries[0].span,['probe']);assert.equal(r.queries[1].pass,false);
});
test('transaction duration includes client work and savepoint rollback does not end transaction',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'elara-timing-')),file=path.join(dir,'result.json'),p=telemetry.create(file),c=p.client({query:async()=>({rows:[]})});
 await c.query('begin');await c.query('rollback to savepoint test');await new Promise(r=>setTimeout(r,15));await c.query('commit');p.save();const r=JSON.parse(fs.readFileSync(file));assert.equal(r.transactions.length,1);assert(r.transactions[0].ms>=10);assert.equal(r.transactions[0].end_command,'COMMIT');assert.equal(r.transactions[0].query_ids.length,3);
});
test('final native transaction budget rejects expiry and an identity change without increasing limits',async()=>{
 const {assertTransactionBudget}=require('../../scripts/publication/engine.cjs'),ctx={pid:123,xact_start:'2026-12-31T12:00:00Z',ddl_started_at:'2026-12-31T12:00:01Z'},m={limits:{transaction_ms:30000}};
 const row={pid:123,xact_start:ctx.xact_start,at:'2026-12-31T12:00:20Z',elapsed_ms:20000},c={query:async()=>({rows:[row]})};assert.equal((await assertTransactionBudget(c,m,ctx)).limit_ms,30000);row.elapsed_ms=30000;await assert.rejects(assertTransactionBudget(c,m,ctx),/TRANSACTION_BUDGET_EXCEEDED/);row.elapsed_ms=1;row.pid=124;await assert.rejects(assertTransactionBudget(c,m,ctx),/INSTALLER_TRANSACTION_CHANGED/);
});
test('normalized catalog provenance is immutable and never bypasses external validation',async()=>{
 const cat=require('../../scripts/publication/catalog.cjs'),engine=require('../../scripts/publication/engine.cjs'),c={query:async sql=>({rows:sql.startsWith('select')?[{rows:[]}]:[]})};
 const a=await engine.captureCatalog(c),b=await engine.captureCatalog(c);assert(engine.compareCatalog(a,b));assert(Object.isFrozen(a)&&Object.isFrozen(a.functions));assert.throws(()=>a.functions.push({name:'injected'}));const altered=structuredClone(b);altered.roles.push({rolname:'intruder',rolsuper:true});assert.throws(()=>engine.compareCatalog(a,altered),/CATALOG_CHANGED/);const incomplete=structuredClone(b);delete incomplete.roles;assert.throws(()=>engine.compareCatalog(a,incomplete),/CATALOG_SECTIONS/);assert(cat.compare(a,b));
});
