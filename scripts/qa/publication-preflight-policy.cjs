'use strict';
// Local policy only: no connections, writes, table locks or deployment actions.
const assert=require('node:assert/strict'),auth=require('../publication/auth-coverage.cjs'),{canonical,hash}=require('./app-sessions-0093.cjs');
const DYNAMIC=['updated_at','last_seen_at','expires_at'];
// $1 is the effective JWT lifetime from the verified project Auth configuration.
// No guessed default. Execute in the same consistent read-only capture.
const currentAuditSql=`select s.id::text id,
 (u.id is not null and u.auth_user_id=s.auth_user_id) identity_consistent,
 (s.created_at<=s.last_seen_at and s.last_seen_at<=s.updated_at
  and s.updated_at<=transaction_timestamp()
  and s.expires_at>s.created_at) time_consistent,
 ((s.ended_at is null and s.ended_reason is null) or
  (s.ended_at is not null and s.ended_at>=s.created_at
   and s.ended_at<=transaction_timestamp())) revocation_consistent,
 (s.ended_at is not null or s.expires_at<=transaction_timestamp() or
  (a.id is not null and a.user_id=s.auth_user_id and (a.not_after is null or a.not_after>transaction_timestamp()) and u.status='active'
   and public.user_has_active_role(u.id,s.active_context)
   and exists(select 1 from auth.users au where au.id=s.auth_user_id
     and (to_jsonb(au)->>'deleted_at') is null
     and ((to_jsonb(au)->>'banned_until') is null
       or (to_jsonb(au)->>'banned_until')::timestamptz<=transaction_timestamp())))) authorized_when_live,
 ($1::integer>0 and s.expires_at<=s.last_seen_at+make_interval(secs=>$1::integer)) expiry_within_config
 from public.app_sessions s
 left join public.app_users u on u.id=s.app_user_id
 left join auth.sessions a on a.id=s.supabase_session_id order by s.id`;
const timestamp=x=>{assert(typeof x==='string'&&/(Z|[+-]\d\d(?::?\d\d)?)$/.test(x),'TIMESTAMP_WITH_ZONE');const n=Date.parse(x);assert(Number.isFinite(n),'TIMESTAMP');return n;};
function index(rows){const m=new Map(rows.map(r=>[r.id,r]));assert.equal(m.size,rows.length,'DUPLICATE_ID');return m;}
function auditSessions(before,after,current){
 const findings=[],add=(risk,check,id)=>findings.push({risk,check,...(id?{session_hash:hash(id)}:{})});
 const run=(name,fn)=>{try{fn();}catch(e){add('blocker',name);}};
 // This gate requires native observations, captured in the same read-only
 // transaction as after. It never trusts a boolean supplied by an app or JWT.
 run('CURRENT_AUDIT_CONTEXT',()=>{assert.equal(current.at,after.at);assert.equal(current.source,'native_postgresql_read_only');assert.equal(current.contracts_verified,true);assert.equal(current.auth_configuration_verified,true);assert.equal(current.direct_write_acl_verified,true);assert(Array.isArray(current.rows));});
 run('SECURITY_GRAPH',()=>assert.deepEqual(after.security,before.security));
 run('AUTH',()=>{const b=structuredClone(before.auth),old=index(b.sessions);for(const n of after.auth.sessions){const p=old.get(n.id);if(p&&p.protected_fields.ip!==n.protected_fields.ip){p.protected_fields.ip=n.protected_fields.ip;add('operational','IP_METADATA_CHANGED',n.id);}}const result=auth.compare(b,after.auth);for(const r of result.reasons)add('blocker','AUTH_'+r.kind,r.id);});
 let transitions=new Map();
 if(before.activity||after.activity||after.app.rows.some(n=>before.app.rows.some(p=>p.id===n.id&&p.active_context!==n.active_context)))run('SESSION_ACTIVITY',()=>{transitions=require('../publication/session-activity.cjs').reconcile(before,after).changes;});
 run('APP_SESSIONS',()=>{
  const b=index(before.app.rows),n=index(after.app.rows),observed=index(current.rows);
  assert.equal(observed.size,n.size,'AUDIT_COVERAGE');
  for(const row of n.values()){
   const prior=b.get(row.id),o=observed.get(row.id);assert(o,'AUDIT_ROW');
   const columns=before.app.rows[0]?Object.keys(before.app.rows[0]).sort():before.security.app_session_columns;
   assert(Array.isArray(columns),'KNOWN_SESSION_SCHEMA');assert.deepEqual(Object.keys(row).sort(),columns,'UNKNOWN_SESSION_COLUMN');
   // Each check is native, explicit and fail closed for absent/NULL observations.
   for(const name of ['identity_consistent','time_consistent','revocation_consistent','authorized_when_live','expiry_within_config'])if(o[name]!==true)add('blocker','CURRENT_'+name,row.id);
   if(prior){
    assert.deepEqual(Object.keys(row).sort(),Object.keys(prior).sort(),'COLUMN_SET');
    for(const k of Object.keys(row))if(!DYNAMIC.includes(k)&&!['ended_at','ended_reason'].includes(k)&&!(k==='active_context'&&transitions.has(row.id))&&canonical(row[k])!==canonical(prior[k]))add('blocker','APP_INVARIANT_'+k,row.id);
    if(prior.ended_at!==null&&canonical([prior.ended_at,prior.ended_reason])!==canonical([row.ended_at,row.ended_reason]))add('blocker','REVOCATION_CHANGED_OR_REACTIVATED',row.id);
    if(transitions.has(row.id))add('operational','AUTHORIZED_CONTEXT_TRANSITION',row.id);
    for(const k of DYNAMIC)if(timestamp(row[k])<timestamp(prior[k]))add('blocker','ACTIVITY_TIME_REGRESSION_'+k,row.id);
    if(DYNAMIC.some(k=>row[k]!==prior[k]))add('operational','ACTIVITY_METADATA_CHANGED',row.id);
    if(prior.ended_at===null&&row.ended_at!==null)add('operational','SESSION_ENDED',row.id);
   }else add('operational','NEW_SESSION_CURRENT_AUTHORIZATION_VERIFIED',row.id);
  }
  // Application session deletion is not an allowed lifecycle operation here.
  for(const id of b.keys())if(!n.has(id))add('blocker','APP_SESSION_REMOVED',id);
 });
 return {pass:!findings.some(x=>x.risk==='blocker'),findings,scope:'current_security_audit',historical_dynamic_equality_required:false};
}
// Independent gates always run. No dependency may proceed using a failed gate.
async function consolidate(checks){const results=await Promise.allSettled(checks.map(async c=>({id:c.id,...await c.run()})));const gates=results.map((r,i)=>r.status==='fulfilled'?r.value:{id:checks[i].id,pass:false,error_code:r.reason?.code||r.reason?.name||'CHECK_FAILED'});return {pass:gates.every(g=>g.pass===true),gates};}
function prepareCommit(initial,current){assert(initial.pass&&current.pass,'UNRESOLVED_GATES');assert.deepEqual(initial.security,current.security,'SECURITY_CHANGED_BEFORE_COMMIT');assert.equal(current.contracts_verified,true);assert.equal(current.economic_invariants_verified,true);return true;}
module.exports={auditSessions,consolidate,prepareCommit,DYNAMIC,timestamp,currentAuditSql};
