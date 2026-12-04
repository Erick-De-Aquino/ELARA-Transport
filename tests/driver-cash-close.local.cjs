'use strict';
// Reuse the complete native 0050 suite on the disposable PostgreSQL 17 host.
// This adapter changes only connection discovery, never SQL or assertions.
const fs=require('fs'),path=require('path'),Module=require('module'),assert=require('assert/strict');
const filename=path.resolve('tests/financial-0050.local.cjs');
let source=fs.readFileSync(filename,'utf8');
const begin=source.indexOf('const {Client}='),end=source.indexOf('async function connection(');
assert.ok(begin>0&&end>begin);
source=source.slice(0,begin)+`const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const name='elara_0050_'+randomUUID().replaceAll('-','');
const config={host:'127.0.0.1',port:15436,user:'postgres',password:'isolated-0066-only',connectionTimeoutMillis:5000};
`+source.slice(end);
const h=require('./financial-0050-harness.cjs');
h.cases['cash 20/15/0 preserve definitive total, individual custody and no automatic settlements']=async db=>{
 const a=h.api(db);
 for(const [mode,received,pending]of [['full',20,0],['partial',15,5],['unpaid',0,20]]){
  await db.exec('savepoint cash_case');
  const f=await a.prepared({price:false});await a.claims(f.admin);await a.rpc('finalize_service_pricing',[f.id,20,0]);await a.claims(f.conductor);
  const before=Number(await a.scalar('select count(*) from public.settlements'));
  const r=await a.close(f,mode,received);assert.equal(Number(r.total_amount),20);assert.equal(Number(r.pending_amount),pending);
  assert.equal(Number(await a.scalar('select count(*) from public.cash_movements where cash_account_id=$1',[f.central])),0);
  assert.equal(Number(await a.scalar('select coalesce(sum(amount),0) from public.cash_movements where service_id=$1 and cash_account_id=$2',[f.id,f.driverAccount])),received);
  assert.equal(Number(await a.scalar('select count(*) from public.settlements')),before);
  const summary=await a.rpc('get_driver_cash_finance_summary',[]);assert.equal(Number(summary.cash_collected_amount),received);assert.equal(Number(summary.pending_remittance_amount),received);
  const context=Object.values(await a.rpc('get_service_financial_close_context',[f.id]))[0];assert.equal(Number(context.paid_amount),received);assert.equal(Number(context.pending_amount),pending);
  await db.exec('rollback to cash_case; release cash_case');
 }
};
const runner=new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(source,filename);
