'use strict';
// Read-only evidence and fail-closed reconciliation of application context events.
// No role ranking: authorization must predate both captures and every event.
const assert=require('node:assert/strict'),{canonical}=require('./core.cjs');
const array=sql=>`(select coalesce(jsonb_agg(t),'[]') from (${sql}) t)`;
function sql(){return `jsonb_build_object('format',1,
 'native_sessions',${array("select id,user_id,created_at,not_after,refreshed_at at time zone 'UTC' refreshed_at from auth.sessions order by id")},
 'grants',${array("select user_id,role_key,status,starts_at,ends_at from public.user_roles order by id")},
 'audit',${array("select id,encode(extensions.digest(to_jsonb(a)::text,'sha256'),'hex') fingerprint,case when action='login_context_change' and entity_schema='public' and entity_table='app_sessions' then to_jsonb(a)-array['client_ip','user_agent']::text[] else null end event from public.audit_logs a order by id")},
 'audit_total',(select jsonb_build_object('n',count(*)::int,'hash',md5(coalesce(string_agg(to_jsonb(a)::text,'' order by to_jsonb(a)::text collate \"C\"),''))) from public.audit_logs a),
 'direct_write_denied',not exists(select 1 from (values('anon'),('authenticated'))r(role) cross join (values('public.app_sessions'),('public.audit_logs'))t(name) where has_table_privilege(r.role,t.name,'INSERT,UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(r.role,t.name,'INSERT,UPDATE')),
 'audit_writer_denied',not exists(select 1 from (values('anon'),('authenticated'))r(role) where has_function_privilege(r.role,'public.write_audit_log(text,text,text,uuid,text,jsonb,jsonb,text,jsonb,uuid,uuid)','EXECUTE')))`;}
const time=x=>{const n=Date.parse(x);assert(Number.isFinite(n),'ACTIVITY_TIMESTAMP_REQUIRED');return n;};
const index=rows=>{assert(Array.isArray(rows),'ACTIVITY_ROWS_REQUIRED');const m=new Map(rows.map(r=>[r.id,r]));assert.equal(m.size,rows.length,'ACTIVITY_DUPLICATE_ID');return m;};
function reconcile(before,after){
 const b=before.activity,a=after.activity;assert(b?.format===1&&a?.format===1,'SESSION_ACTIVITY_EVIDENCE_REQUIRED');
 assert(b.direct_write_denied&&a.direct_write_denied&&b.audit_writer_denied&&a.audit_writer_denied,'SESSION_ACTIVITY_UNTRUSTED_WRITER');
 assert.deepEqual(before.security,after.security,'SESSION_ACTIVITY_SECURITY_GRAPH_CHANGED');
 assert.deepEqual(b.grants,a.grants,'SESSION_ACTIVITY_ROLE_ASSIGNMENTS_CHANGED');
 const start=time(before.at),end=time(after.at);assert(end>=start,'SESSION_ACTIVITY_CAPTURE_ORDER');
 const old=index(b.audit),now=index(a.audit),prior=index(before.app.rows),current=index(after.app.rows);
 for(const [id,row]of old)assert.deepEqual(now.get(id),row,'SESSION_ACTIVITY_AUDIT_HISTORY_CHANGED');
 const events=[...now.values()].filter(r=>!old.has(r.id)).map(r=>{assert(r.event,'SESSION_ACTIVITY_UNKNOWN_AUDIT_APPEND');return r.event;});
 const changes=new Map(),chains=new Map();
 const granted=(user,role,at)=>b.grants.some(g=>g.user_id===user&&g.role_key===role&&g.status==='active'&&time(g.starts_at)<=start&&time(g.starts_at)<=at&&(g.ends_at===null||time(g.ends_at)>at&&time(g.ends_at)>end));
 events.sort((x,y)=>time(x.occurred_at)-time(y.occurred_at)||x.id.localeCompare(y.id));
 for(const e of events){
  const n=current.get(e.entity_id),p=prior.get(e.entity_id),at=time(e.occurred_at);
  assert(n&&at>=start&&at<=end&&time(e.created_at)===at,'SESSION_ACTIVITY_EVENT_WINDOW');
  assert(e.event_source==='database_trigger'&&e.action==='login_context_change'&&e.entity_schema==='public'&&e.entity_table==='app_sessions'&&e.transaction_id!==null,'SESSION_ACTIVITY_EVENT_ORIGIN');
  assert(e.actor_auth_user_id===n.auth_user_id&&e.actor_app_user_id===n.app_user_id&&e.auth_session_id===n.supabase_session_id,'SESSION_ACTIVITY_EVENT_IDENTITY');
  // authorized_when_live deliberately skips inactive historical sessions.
  // A transition must instead retain positive, current native authorization;
  // expired history cannot serve as proof of a user's current permissions.
  assert(n.ended_at===null&&n.ended_reason===null&&time(n.expires_at)>end,'SESSION_ACTIVITY_REVOKED_OR_EXPIRED');
  const obs=after.observations.find(r=>r.id===n.id);assert(obs&&['identity_consistent','time_consistent','revocation_consistent','authorized_when_live','expiry_within_config'].every(k=>obs[k]===true),'SESSION_ACTIVITY_NATIVE_VALIDITY');
  const native=after.auth.sessions.find(s=>s.id===n.supabase_session_id&&s.user_id===n.auth_user_id);assert(native,'SESSION_ACTIVITY_AUTH_SESSION_REQUIRED');
  const validity=a.native_sessions.find(s=>s.id===native.id&&s.user_id===native.user_id);assert(validity&&(validity.not_after===null||time(validity.not_after)>at),'SESSION_ACTIVITY_NATIVE_REVOCATION_OR_TIMEBOX');
  assert(time(native.created_at)<=at,'SESSION_ACTIVITY_AUTH_SESSION_FUTURE');
  const role=e.new_data?.active_context;assert(typeof role==='string'&&granted(n.app_user_id,role,at),'SESSION_ACTIVITY_DESTINATION_NOT_PREAUTHORIZED');
  assert(e.active_context===role,'SESSION_ACTIVITY_ACTOR_CONTEXT');
  if(p){
   assert(p.ended_at===null&&p.ended_reason===null,'SESSION_ACTIVITY_REVOKED_SOURCE');
   for(const k of ['auth_user_id','app_user_id','supabase_session_id'])assert.equal(p[k],n[k],'SESSION_ACTIVITY_IDENTITY_CHANGED');
   assert(before.auth.sessions.some(s=>s.id===native.id&&s.user_id===native.user_id),'SESSION_ACTIVITY_AUTH_IDENTITY_CHANGED');
   const chain=chains.get(n.id)||{context:p.active_context,at:start};
   assert(at>chain.at,'SESSION_ACTIVITY_AMBIGUOUS_ORDER');
   assert(e.metadata?.operation==='update'&&canonical(e.changed_fields)===canonical(['active_context'])&&canonical(e.old_data)===canonical({active_context:chain.context})&&canonical(e.new_data)===canonical({active_context:role}),'SESSION_ACTIVITY_CONTEXT_CHAIN');
   assert(granted(n.app_user_id,chain.context,at),'SESSION_ACTIVITY_SOURCE_NOT_PREAUTHORIZED');
   // A previous app JWT may expire while Auth renews it. Native rotation is
   // independently verified by auth-coverage, and the unchanged RPC requires
   // a live app session. Never infer permission from a destination role alone.
   const renewed=(native.refreshed_at&&time(native.refreshed_at)<=at&&time(native.refreshed_at)>=start)||(after.auth.refresh_tokens||[]).some(t=>t.session_id===native.id&&t.user_id===native.user_id&&time(t.created_at)>=start&&time(t.created_at)<=at);
   assert(time(p.expires_at)>at||renewed,'SESSION_ACTIVITY_UNPROVEN_RENEWAL');
  }else{
   assert(!chains.has(n.id)&&e.metadata?.operation==='insert'&&e.old_data===null&&e.new_data?.app_user_id===n.app_user_id&&e.new_data?.auth_user_id===n.auth_user_id&&time(n.created_at)===at,'SESSION_ACTIVITY_NEW_SESSION_LINEAGE');
  }
  chains.set(n.id,{context:role,at});changes.set(n.id,{from:p?.active_context??null,to:role,events:(changes.get(n.id)?.events||0)+1});
 }
 for(const [id,n]of current){const p=prior.get(id),chain=chains.get(id);if(!p||p.active_context!==n.active_context||chain)assert(chain&&chain.context===n.active_context,'SESSION_ACTIVITY_MISSING_OR_INCOMPLETE_EVENT');}
 return {pass:true,changes,audit_before:b.audit_total,audit_after:a.audit_total,events:events.length};
}
module.exports={sql,reconcile};
