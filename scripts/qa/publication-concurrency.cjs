'use strict';
// Reusable deployment observer. Never changes data, locks, sessions or timeouts.
const crypto=require('node:crypto');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const functionFields=['schema','name','args','result','owner','provolatile','prosecdef','proconfig','prosrc'];
const fingerprint=f=>sha(canonical(Object.fromEntries(functionFields.map(k=>[k,f[k]]))));
const normal=s=>s.replace(/\s+/g,' ').trim();
function rpcStatement(schema,name){
  if(![schema,name].every(x=>/^[a-zA-Z_][a-zA-Z_0-9$]*$/.test(x)))throw Error('UNSUPPORTED_IDENTIFIER');
  return `WITH pgrst_source AS (SELECT pgrst_call.pgrst_scalar FROM (SELECT "${schema}"."${name}"() pgrst_scalar) pgrst_call) SELECT null::bigint AS total_result_set, 1 AS page_total, coalesce(json_agg(_postgrest_t.pgrst_scalar)->0, 'null') AS body, nullif(current_setting('response.headers', true), '') AS response_headers, nullif(current_setting('response.status', true), '') AS response_status, '' AS response_inserted FROM (SELECT "${name}".* FROM "pgrst_source" AS "${name}" LIMIT $1 OFFSET $2) _postgrest_t`;
}
function parseRpc(query){
  if(typeof query!=='string')return null;
  const m=query.match(/FROM\s+\(SELECT\s+"([a-zA-Z_][a-zA-Z_0-9$]*)"\."([a-zA-Z_][a-zA-Z_0-9$]*)"\(\)\s+pgrst_scalar\)/);
  return m&&normal(query)===normal(rpcStatement(m[1],m[2]))?{schema:m[1],name:m[2]}:null;
}
const captureSql=`select jsonb_build_object(
 'at',clock_timestamp(),'observer_pid',pg_backend_pid(),'database_oid',(select oid from pg_database where datname=current_database()),
 'query_size',pg_size_bytes(current_setting('track_activity_query_size'))::int,
 'prepared',(select count(*) from pg_prepared_xacts where database=current_database()),
 'activities',coalesce((select jsonb_agg(x) from (select pid,backend_start,xact_start,query_start,state_change,usename,application_name,backend_type,state,wait_event_type,wait_event,backend_xid::text,query_id::text,query,pg_blocking_pids(pid) blockers from pg_stat_activity where datname=current_database() and (pid=pg_backend_pid() or xact_start is not null or state='active') order by pid)x),'[]'),
 'locks',coalesce((select jsonb_agg(x) from (select l.pid,l.locktype,l.database,l.relation,n.nspname schema,c.relname name,l.mode,l.granted,l.waitstart,l.virtualtransaction,l.virtualxid,l.transactionid::text,l.classid,l.objid,l.objsubid from pg_locks l join pg_stat_activity a on a.pid=l.pid left join pg_class c on c.oid=l.relation and l.database=(select oid from pg_database where datname=current_database()) left join pg_namespace n on n.oid=c.relnamespace where a.datname=current_database() order by l.pid,l.locktype,l.relation,l.granted)x),'[]'),
 'functions',coalesce((select jsonb_agg(x) from (select n.nspname schema,p.proname name,pg_get_function_identity_arguments(p.oid) args,pg_get_function_result(p.oid) result,pg_get_userbyid(p.proowner) owner,p.provolatile,p.prosecdef,p.proconfig,p.prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prokind='f' and p.pronargs=0 and n.nspname not in('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' order by 1,2)x),'[]')) evidence`;
async function capture(c){await c.query('select pg_stat_clear_snapshot()');return (await c.query(captureSql)).rows[0].evidence;}
async function begin(c){
  const r=(await c.query(`select jsonb_build_object('pid',pg_backend_pid(),'backend_start',(select backend_start from pg_stat_activity where pid=pg_backend_pid()),'xact_start',(select xact_start from pg_stat_activity where pid=pg_backend_pid()),'database_oid',(select oid from pg_database where datname=current_database()),'max_wait_ms',extract(epoch from current_setting('lock_timeout')::interval)*1000,'max_transaction_ms',extract(epoch from current_setting('idle_in_transaction_session_timeout')::interval)*1000) context`)).rows[0].context;
  if(!r.xact_start||!(Number(r.max_wait_ms)>0)||!(Number(r.max_transaction_ms)>0))throw Error('FINITE_EXISTING_BUDGETS_REQUIRED');
  return {...r,ddl_started_at:null,ddl_relations:[]};
}
async function markDdl(c,ctx){ctx.ddl_started_at=(await c.query('select clock_timestamp()::text at')).rows[0].at;}
async function recordDdlLocks(c,ctx){ctx.ddl_relations=(await c.query(`select database,relation from pg_locks where pid=pg_backend_pid() and granted and locktype='relation' and mode='AccessExclusiveLock' and relation is not null order by database,relation`)).rows;}
function classify(e,ctx,{phase,expectedFunctions=[],catalogVerified=false,postgrestRole='authenticator',maxWaitMs=Number(ctx?.max_wait_ms),maxTransactionMs=Number(ctx?.max_transaction_ms)}={}){
  const issues=[],readers=[];
  const issue=(category,code,pid=null)=>issues.push({category,code,pid});
  const done=()=>({compatible:issues.length===0,action:issues.length?'ROLLBACK':'CONTINUE',category:issues.some(x=>x.category==='RISK')?'RISK':issues.length?'AMBIGUOUS':'COMPATIBLE',issues,readers});
  if(!e||!ctx||!['beforeDDL','afterDDL'].includes(phase)||!Array.isArray(e.activities)||!Array.isArray(e.locks)||!Array.isArray(e.functions)||e.activities.some(a=>!a||!Number.isInteger(a.pid))||e.locks.some(l=>!l)||e.functions.some(f=>!f)){issue('AMBIGUOUS','INCOMPLETE_EVIDENCE');return done();}
  const now=Date.parse(e.at),ddl=Date.parse(ctx.ddl_started_at),self=e.activities.find(a=>a.pid===ctx.pid);
  if(!self||self.backend_start!==ctx.backend_start||self.xact_start!==ctx.xact_start||String(e.database_oid)!==String(ctx.database_oid)||!Number.isFinite(now)||!Number.isFinite(Date.parse(self.xact_start))||Date.parse(self.xact_start)>now){issue('AMBIGUOUS','INSTALLER_IDENTITY_OR_TRANSACTION_CHANGED');return done();}
  if(!(maxWaitMs>0&&maxWaitMs<=Number(ctx.max_wait_ms)&&maxTransactionMs>0&&maxTransactionMs<=Number(ctx.max_transaction_ms))){issue('AMBIGUOUS','BUDGET_MISSING_OR_INCREASED');return done();}
  if(now-Date.parse(self.xact_start)>maxTransactionMs){issue('RISK','TRANSACTION_BUDGET_EXCEEDED',self.pid);}
  if(e.prepared!==0)issue('RISK','PREPARED_TRANSACTION_PRESENT');
  // An observer is excluded only by its actual backend PID, never by its name.
  const others=e.activities.filter(a=>a.pid!==ctx.pid&&a.pid!==e.observer_pid);
  const graph=new Map(e.activities.map(a=>[a.pid,a.blockers]));
  function cycle(pid,path=new Set()){if(path.has(pid))return true;const next=graph.get(pid);return Array.isArray(next)&&next.some(p=>cycle(p,new Set([...path,pid])));}
  if(e.activities.some(a=>cycle(a.pid)))issue('RISK','BLOCKING_CYCLE');
  if(!Array.isArray(self.blockers)||self.blockers.length)issue('RISK','INSTALLER_BLOCKED_EXTERNALLY',self.pid);
  if(phase==='beforeDDL'){for(const a of others)issue('AMBIGUOUS','PREEXISTING_CONCURRENT_TRANSACTION',a.pid);return done();}
  if(!Number.isFinite(ddl)||ddl>now||!catalogVerified||!Array.isArray(expectedFunctions)||!Array.isArray(ctx.ddl_relations)){issue('AMBIGUOUS','DDL_OR_VERIFIED_CATALOG_PROOF_MISSING');return done();}
  for(const a of others){
    const start=issues.length,locks=e.locks.filter(l=>l.pid===a.pid),waits=locks.filter(l=>!l.granted);
    if(!Array.isArray(a.blockers)||a.blockers.length!==1||a.blockers[0]!==ctx.pid){issue('RISK','WAIT_NOT_EXCLUSIVELY_ON_INSTALLER',a.pid);continue;}
    if(a.state!=='active'||a.backend_type!=='client backend'||a.wait_event_type!=='Lock'||a.wait_event!=='relation'||waits.length!==1){issue('AMBIGUOUS','WAIT_STATE_NOT_PROVEN',a.pid);continue;}
    const w=waits[0],wait=now-Date.parse(w.waitstart),age=now-Date.parse(a.xact_start);
    if(!Number.isFinite(wait)||!Number.isFinite(age)||wait<0||age<0){issue('AMBIGUOUS','WAIT_TIMING_MISSING',a.pid);continue;}
    if(wait>maxWaitMs||age>maxTransactionMs){issue('RISK','WAIT_BUDGET_EXCEEDED',a.pid);continue;}
    if(!Number.isFinite(Date.parse(a.query_start))||Date.parse(a.query_start)>now||Date.parse(a.xact_start)<ddl||Date.parse(a.query_start)<ddl){issue('AMBIGUOUS','TRANSACTION_PREDATES_DDL_OR_QUERY_TIME_MISSING',a.pid);continue;}
    if(a.backend_xid!==null){issue('RISK','ASSIGNED_WRITE_TRANSACTION_ID',a.pid);continue;}
    if(w.locktype!=='relation'||w.mode!=='AccessShareLock'){issue('RISK','INCOMPATIBLE_LOCK_REQUEST',a.pid);continue;}
    const target=ctx.ddl_relations.some(l=>String(l.database)===String(w.database)&&String(l.relation)===String(w.relation));
    const held=e.locks.some(l=>l.pid===ctx.pid&&l.granted&&l.locktype==='relation'&&l.mode==='AccessExclusiveLock'&&String(l.database)===String(w.database)&&l.relation===w.relation);
    if(!target||!held){issue('AMBIGUOUS','OBJECT_NOT_OWN_DDL_LOCK',a.pid);continue;}
    const granted=locks.filter(l=>l.granted);
    const allowed=l=>l.locktype==='relation'&&l.mode==='AccessShareLock'||l.locktype==='virtualxid'&&l.mode==='ExclusiveLock'&&l.virtualxid===l.virtualtransaction;
    if(granted.some(l=>!allowed(l))){issue('RISK','ADDITIONAL_WRITE_OR_UNKNOWN_LOCK',a.pid);continue;}
    if(a.usename!==postgrestRole||!/^PostgREST \d+\.\d+(?:\.\d+)?$/.test(a.application_name||'')){issue('AMBIGUOUS','READ_ONLY_SERVICE_NOT_PROVEN',a.pid);continue;}
    if(!Number.isFinite(Number(e.query_size))||Number(e.query_size)<=1||typeof a.query!=='string'||Buffer.byteLength(a.query)>=Number(e.query_size)-1){issue('AMBIGUOUS','QUERY_TRUNCATED_OR_MISSING',a.pid);continue;}
    const rpc=parseRpc(a.query);
    if(!rpc){issue('AMBIGUOUS','READ_ONLY_RPC_SHAPE_NOT_PROVEN',a.pid);continue;}
    const matches=f=>f.schema===rpc.schema&&f.name===rpc.name&&f.args==='';
    const actual=e.functions.filter(matches),expected=expectedFunctions.filter(matches);
    if(actual.length!==1||expected.length!==1||!functionFields.every(k=>Object.hasOwn(actual[0],k)&&Object.hasOwn(expected[0],k))||fingerprint(actual[0])!==fingerprint(expected[0])){issue('AMBIGUOUS','FUNCTION_NOT_IN_VERIFIED_CATALOG',a.pid);continue;}
    if(!['s','i'].includes(actual[0].provolatile)){issue('RISK','VOLATILE_RPC_IS_NOT_READ_ONLY',a.pid);continue;}
    // PostgREST enforces READ ONLY for STABLE/IMMUTABLE RPC, including POST.
    if(issues.length===start)readers.push({pid:a.pid,blocker:ctx.pid,relation:w.relation,database:w.database,mode:w.mode,wait_ms:wait,rpc:rpc.schema+'.'+rpc.name,query_sha256:sha(a.query),function_sha256:fingerprint(actual[0]),read_only_proof:'PostgREST STABLE/IMMUTABLE transaction contract + verified catalog'});
  }
  return done();
}
function redact(e){return {...e,functions:e.functions.map(f=>({schema:f.schema,name:f.name,args:f.args,sha256:fingerprint(f)})),activities:e.activities.map(({query,...a})=>({...a,query_sha256:sha(query||'')}))};}
async function verify(c,ctx,options){
  const e=await capture(c),result=classify(e,ctx,options);
  if(!result.compatible){const error=Error('UNSAFE_OR_UNPROVEN_PUBLICATION_CONCURRENCY');error.code='PUBLICATION_CONCURRENCY';error.evidence={result,snapshot:redact(e)};throw error;}
  return {concurrency:result,snapshot:redact(e)};
}
module.exports={begin,markDdl,recordDdlLocks,capture,captureSql,classify,verify,redact,rpcStatement,parseRpc,fingerprint};
