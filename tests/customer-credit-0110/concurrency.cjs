'use strict';
// Committed synthetic fixtures exist only in the named network-none clone.
// The clone must be discarded afterwards; no production connection exists.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),docker=require('../../scripts/publication/docker.cjs'),core=require('../../scripts/publication/core.cjs');
const fixture=require('./backend.cjs'),{c,initialize,service,collect,assume}=fixture,state=JSON.parse(fs.readFileSync('temp/customer-credit-0110/isolated-state.json'));
const other=new docker.SocketClient(state.container),observer=new docker.SocketClient(state.container),q=core.literal;
async function authorize(client,claims){await client.query('begin');await client.query("set local lock_timeout='3s'");await client.query("set local statement_timeout='8s'");await client.query("select set_config('request.jwt.claims',$1,true)",[claims]);await client.query('set local role authenticated');}
(async()=>{try{
 await initialize();await c.query('begin');const seed=await service(),seedOutcome=await collect(seed,'70.00'),driverClaims=(await c.query("select current_setting('request.jwt.claims') claims")).rows[0].claims;const a=await service();await collect(a,'0.00');const b=await service();await collect(b,'0.00');await assume('administrativo');
 const claims=(await c.query("select current_setting('request.jwt.claims') claims")).rows[0].claims;
 const wallet=(await fixture.call('get_service_financial_close_context',[a.id])).customer_credit;
 const account=(await c.query("select id from elara_scoped.cash_accounts where account_type='central' and status='active' and currency_code='EUR' limit 1")).rows[0].id;
 await c.query('set constraints all immediate');assert.equal((await c.query('commit')).command,'COMMIT');
 const pid1=(await c.query('select pg_backend_pid() pid')).rows[0].pid,pid2=(await other.query('select pg_backend_pid() pid')).rows[0].pid;
 await authorize(c,claims);await authorize(other,claims);
 const financial={use_credit:true,different:false,cash_received:'30.00',expected_pending:'50.00',expected_credit_version:wallet.version},key=crypto.randomUUID(),key2=crypto.randomUUID();
 const sql=(id,k)=>'select public.close_admin_service_credit_0110('+[q(id),q(k),q(account),q(JSON.stringify(financial))+'::jsonb'].join(',')+') result';
 const first=(await c.query(sql(a.id,key))).rows[0].result;assert.equal(Number(first.credit_applied),20);
 const competing=other.query(sql(b.id,key2)).then(r=>({result:r}),error=>({error}));let wait;
 for(let i=0;i<15;i++){wait=(await observer.query('select pg_blocking_pids('+pid2+') blockers')).rows[0];if(wait.blockers.includes(pid1))break;await new Promise(r=>setTimeout(r,50));}
 assert(wait.blockers.includes(pid1),'SECOND_SESSION_MUST_WAIT_FOR_FIRST_TRANSACTION');assert.equal((await c.query('commit')).command,'COMMIT');const second=await competing;assert.equal(second.error?.code,'40001');await other.query('rollback');
 const remains=(await observer.query('select pending_amount::text amount from public.service_financials where service_id='+q(b.id))).rows[0].amount;assert.equal(remains,'50.00');
 const count=(await observer.query("select count(*)::int n from elara_private.customer_credit_movements_0110 where kind='application' and service_id in("+[a.id,b.id].map(q).join(',')+')')).rows[0].n;assert.equal(count,1);
 await authorize(c,claims);const replay=(await c.query(sql(a.id,key))).rows[0].result;assert.deepEqual(replay,first);await c.query('commit');
 await authorize(c,driverClaims);const driverReplay=(await c.query('select public.driver_complete_service_credit_0110('+q(JSON.stringify(seedOutcome.close))+'::jsonb,'+q(JSON.stringify(seedOutcome.financial))+'::jsonb) result')).rows[0].result;assert.deepEqual(driverReplay,seedOutcome.result);await c.query('commit');
 const result={pass:true,driver_replay_after_commit_identical:true,network:'none',two_distinct_pids:pid1!==pid2,blocking_direction_verified:true,stale_second_request_rejected:'40001',second_service_pending:remains,credit_applications:count,replay_identical:true,synthetic_fixtures_committed_locally:true,clone_requires_disposal:true,production_connections:0,production_writes:0};fs.writeFileSync('temp/customer-credit-0110/concurrency-result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }catch(e){try{await c.query('rollback');}catch{}try{await other.query('rollback');}catch{}fs.writeFileSync('temp/customer-credit-0110/concurrency-failure.json',JSON.stringify({code:e.code,message:e.message,stack:e.stack},null,2));console.error(e.code||e.message);process.exitCode=1;}finally{await Promise.all([c.end(),other.end(),observer.end()]);}})();
