'use strict';
const fs=require('fs'),assert=require('assert/strict'),{SocketClient,run}=require('../scripts/publication/docker.cjs');
(async()=>{
 const name=process.argv[2];assert.equal(run(['inspect',name,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none');
 const c=new SocketClient(name);c.child.stderr.on('data',b=>process.stderr.write(b));const checks=[],observations=[];const check=(name,b)=>{assert(b,name);checks.push({name,pass:true});};
 try{
  let fixture=fs.readFileSync('tests/manual-monthly-0107.fixture.sql','utf8').replace("execute format('alter table %s enable trigger user',t)","set constraints all immediate;execute format('alter table %s enable trigger user',t);set constraints all deferred");
  await c.query(fixture);await c.query(fs.readFileSync('tests/settlement-cash-payment-0109.fixture.sql','utf8'));
  await c.query(fs.readFileSync('supabase/migrations/20270101225245_cash_reports_read_0113.sql','utf8').replace(/^begin;\s*/,'').replace(/commit;\s*$/,''));
  const probe=(await c.query(fs.readFileSync('docs/cash-reports-0113-correction-evidence/live-read-contract.sql','utf8'))).rows[0];
  check('manifest read probe is read-only and restores native claims',Object.entries(probe).filter(([k])=>k!=='economic_period_separate_from_payment').every(([,v])=>v===true));
  // Exact required case, using a local business outflow before the scenario.
  await c.query("select public.create_cash_movement((select id from elara_scoped.cash_accounts where account_type='central' and status='active'),'outflow',55,'Offline initial central zero',null,'0113-local-central-zero')");
  const context=role=>c.query('select pg_temp.context($1)',[role]);
  const flush=()=>c.query('set constraints all immediate;set constraints all deferred');
  const read=async(label,search='',offset=0)=>{await context('superadmin');const r=(await c.query('select public.get_cash_custody_overview_0113($1,5,$2) j',[search,offset])).rows[0].j;observations.push({label,rows:r.rows,currencies:r.currencies});return r;};
  const values=r=>r.currencies.find(x=>x.currency_code==='EUR');
  const expect=(label,r,custody,reserved,available,central)=>{const a=values(r);check(label,Number(a.custody_amount)===custody&&Number(a.reserved_amount)===reserved&&Number(a.available_amount)===available&&Number(a.central_amount)===central);};
  const submit=async()=>{await context('conductor');const r=(await c.query("select remittance_id::text id,status,declared_amount::text amount from public.create_driver_cash_remittance('Offline 0113 reservations')")).rows[0];await flush();await context('superadmin');return r;};
  const cancel=async id=>{await context('superadmin');await c.query("update public.cash_remittances set status='cancelled',cancelled_at=now(),cancelled_by=(select id from fixture where k='actor'),cancellation_reason='Offline cancellation lifecycle check',updated_by=(select id from fixture where k='actor') where id=$1::uuid",[id]);await flush();};
  const receive=async id=>{await context('superadmin');await c.query('select * from public.receive_cash_remittance($1::uuid)',[id]);await flush();};
  const verify=async(id,amount)=>{await context('superadmin');const r=await c.query('select status,verified_amount::text amount from public.verify_cash_remittance($1::uuid,$2::numeric)',[id,String(amount)]);await flush();return r.rows[0];};
  await c.query('savepoint initial');
  expect('initial exact economic cash',await read('initial'),1100,0,1100,0);
  const beforeMoves=(await c.query('select count(*)::int n from public.cash_movements')).rows[0].n;
  const first=await submit();check('required rendition is 520',Number(first.amount)===520);
  expect('submitted preserves custody and total 1100',await read('submitted'),1100,520,580,0);
  const individual=(await read('individual search','Erick')).rows[0];check('individual custody and reservation are separate',Number(individual.pending_amount)===520&&Number(individual.reserved_amount)===520&&Number(individual.available_amount)===0);
  await receive(first.id);expect('received preserves custody and total 1100',await read('received'),1100,520,580,0);
  check('submit and receive create no economic cash movements',(await c.query('select count(*)::int n from public.cash_movements')).rows[0].n===beforeMoves);
  const unfiltered=values(await read('unfiltered')),filtered=values(await read('unmatched search','no-such-custodian'));
  check('global totals independent of search and empty pages',JSON.stringify(unfiltered)===JSON.stringify(filtered)&&JSON.stringify(unfiltered)===JSON.stringify(values(await read('empty page','',5))));
  await verify(first.id,520);expect('verified full transfer conserves 1100',await read('verified'),580,0,580,520);
  check('verification creates exactly one balanced transfer pair',(await c.query('select count(*)::int n from public.cash_movements')).rows[0].n===beforeMoves+2);
  await c.query('savepoint replay');let refused=false;try{await verify(first.id,520);}catch(e){refused=e.code==='23514';}await c.query('rollback to savepoint replay;release savepoint replay');
  check('verification replay rejected without duplicate transfer',refused&&(await c.query('select count(*)::int n from public.cash_movements')).rows[0].n===beforeMoves+2);
  await c.query('rollback to savepoint initial');
  const partial=await submit();await receive(partial.id);await verify(partial.id,300);expect('verification difference transfers actual 300 only',await read('partial difference'),800,0,800,300);
  check('difference recorded without fictitious missing cash',(await c.query("select difference_amount::text amount from public.cash_discrepancies where remittance_id=$1::uuid",[partial.id])).rows.some(x=>Number(x.amount)===-220));
  await c.query('rollback to savepoint initial');
  const excess=await submit();await receive(excess.id);const deferred=await verify(excess.id,600);check('insufficient identified sources defer excess verification',deferred.status==='received');expect('deferred difference preserves cash and reservations',await read('excess deferred'),1100,520,580,0);
  await c.query('rollback to savepoint initial');
  const cancelled=await submit();await cancel(cancelled.id);expect('cancellation releases reservations without cash movement',await read('cancelled'),1100,0,1100,0);
  await c.query('rollback to savepoint initial');
  const pending=await submit();
  // A second authorized driver is bound only inside this rollback fixture.
  const originalClaims=(await c.query("select current_setting('request.jwt.claims') claims")).rows[0].claims;
  await c.query("do $$declare u record;sid uuid:=gen_random_uuid();begin perform set_config('request.jwt.claims','{}',true);select a.id,a.auth_user_id into u from public.app_users a join public.user_driver_links l on l.user_id=a.id and l.status='active' join public.drivers d on d.id=l.driver_id where d.human_code='DRV-0013';insert into auth.sessions(id,user_id,created_at,updated_at,aal) values(sid,u.auth_user_id,now(),now(),'aal1');insert into auth.refresh_tokens(id,user_id,token,revoked,session_id) values(-113002,u.auth_user_id,'offline-0113-second-driver-not-a-credential',false,sid);insert into public.app_sessions(auth_user_id,app_user_id,supabase_session_id,active_context,expires_at,last_seen_at) values(u.auth_user_id,u.id,sid,'conductor',now()+interval '1 hour',now());perform set_config('request.jwt.claims',jsonb_build_object('sub',u.auth_user_id,'session_id',sid,'role','authenticated')::text,true);end$$");
  const second=(await c.query("select remittance_id::text id,declared_amount::text amount from public.create_driver_cash_remittance('Offline simultaneous pending')")).rows[0];await flush();
  await c.query("select set_config('request.jwt.claims',$1,true)",[originalClaims]);await context('superadmin');check('second independent pending rendition is 580',Number(second.amount)===580);
  expect('two pending renditions conserve cash and reserve it once',await read('simultaneous pending'),1100,1100,0,0);
  await context('conductor');await c.query('savepoint reuse');let denied=false;try{await submit();}catch(e){denied=e.code==='23514';}await c.query('rollback to savepoint reuse;release savepoint reuse');check('same reserved sources cannot be rendered twice',denied);
  await cancel(pending.id);expect('cancelling one pending rendition frees only its sources',await read('one cancelled'),1100,580,520,0);
  await c.query('rollback to savepoint initial');
  // Existing 0109 business fixture verifies a non-physical settlement offset.
  await context('superadmin');await c.query("create temp table offset_case(j jsonb);insert into offset_case select pg_temp.document('internal_driver','ordinary',2)");
  const before=values(await read('before offset'));
  await c.query("create temp table offset_context(j jsonb);insert into offset_context select public.get_settlement_payment_context_0109((j->>'id')::uuid,j->>'kind') from offset_case");
  const payment="select public.pay_settlement_cash_0109((j->>'id')::uuid,j->>'document_type',j->>'version',true,0,'01130000-0000-4000-8000-000000000001',true) from offset_context";
  await c.query(payment);await flush();
  const after=values(await read('after offset')),amount=Number((await c.query("select j->>'amount' amount from offset_case")).rows[0].amount);
  check('applied compensation reduces economic custody without central cash transfer',Math.round((Number(before.custody_amount)-Number(after.custody_amount))*100)===Math.round(amount*100)&&before.central_amount===after.central_amount);
  const paymentCount=(await c.query('select count(*)::int n from public.settlement_payments')).rows[0].n;
  await c.query(payment);await flush();check('identical compensation key has one payment',(await c.query('select count(*)::int n from public.settlement_payments')).rows[0].n===paymentCount);
  await c.query('rollback');check('reader DDL rolled back',(await c.query("select to_regprocedure('public.get_cash_custody_overview_0113(text,integer,integer)') is null missing")).rows[0].missing);
  const out={pass:true,checks,observations,network:'none',production_connections:0,production_writes:0,rolled_back:true,cancellation_test:'Existing database lifecycle triggers, no new cancellation RPC'};
  fs.mkdirSync('docs/cash-reports-0113-correction-evidence',{recursive:true});fs.writeFileSync('docs/cash-reports-0113-correction-evidence/reservations-native.json',JSON.stringify(out,null,2));console.log(JSON.stringify({pass:true,checks:checks.length}));
 }finally{try{await c.query('rollback');}catch{}await c.end();}
})().catch(e=>{console.error(e.message,e.code);process.exitCode=1;});
