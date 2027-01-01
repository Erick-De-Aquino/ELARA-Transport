'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),activity=require('../../scripts/publication/session-activity.cjs');
function fixture(){
 const start='2026-12-29T20:12:00Z',end='2026-12-29T20:18:00Z',eventAt='2026-12-29T20:14:36Z';
 const row={id:'app',app_user_id:'u',auth_user_id:'auth',supabase_session_id:'native',active_context:'conductor',created_at:'2026-12-26T12:00:00Z',ended_at:null,ended_reason:null,expires_at:'2026-12-29T21:00:00Z'};
 const b={at:start,security:{roles:'fixed',identities:'fixed',scope:'real'},app:{rows:[row]},auth:{sessions:[{id:'native',user_id:'auth',created_at:row.created_at,refreshed_at:'2026-12-29T20:14:15Z'}]},observations:[{id:'app',identity_consistent:true,time_consistent:true,revocation_consistent:true,authorized_when_live:true,expiry_within_config:true}],activity:{format:1,direct_write_denied:true,audit_writer_denied:true,grants:['conductor','superadmin'].map(role_key=>({user_id:'u',role_key,status:'active',starts_at:'2026-11-01T00:00:00Z',ends_at:null})),native_sessions:[{id:'native',user_id:'auth',not_after:null}],audit:[{id:'history',fingerprint:'unchanged',event:null}],audit_total:{n:1,hash:'old'}}};
 const a=structuredClone(b);a.at=end;a.app.rows[0].active_context='superadmin';
 const event={id:'event',occurred_at:eventAt,created_at:eventAt,event_source:'database_trigger',action:'login_context_change',entity_schema:'public',entity_table:'app_sessions',entity_id:'app',transaction_id:1,actor_auth_user_id:'auth',actor_app_user_id:'u',auth_session_id:'native',active_context:'superadmin',old_data:{active_context:'conductor'},new_data:{active_context:'superadmin'},changed_fields:['active_context'],metadata:{operation:'update'}};
 a.activity.audit.push({id:event.id,fingerprint:'new',event});a.activity.audit_total={n:2,hash:'new'};return {b,a,event};
}
const run=f=>activity.reconcile(f.b,f.a);
test('preauthorized context transition with native audit lineage passes',()=>{const r=run(fixture());assert(r.pass);assert.equal(r.changes.get('app').events,1);});
test('expired prior app JWT with independently audited native renewal passes',()=>{const f=fixture();f.b.app.rows[0].expires_at='2026-12-29T20:09:00Z';assert(run(f).pass);});
test('no change preserves all history and needs no transition event',()=>{const f=fixture();f.a=structuredClone(f.b);f.a.at='2026-12-29T20:18:00Z';assert(run(f).pass);});
test('multiple authorized transitions retain the full chain, including round trips',()=>{const f=fixture(),e=structuredClone(f.event);e.id='second';e.occurred_at=e.created_at='2026-12-29T20:15:00Z';e.old_data.active_context='superadmin';e.new_data.active_context=e.active_context='conductor';f.a.activity.audit.push({id:e.id,fingerprint:'second',event:e});f.a.app.rows[0].active_context='conductor';assert.equal(run(f).changes.get('app').events,2);});
test('later Auth refresh does not erase the earlier independently verified rotation chain',()=>{const f=fixture();f.b.app.rows[0].expires_at=f.b.at;f.a.auth.sessions[0].refreshed_at=f.a.at;f.a.auth.refresh_tokens=[{session_id:'native',user_id:'auth',created_at:'2026-12-29T20:14:15Z'}];assert(run(f).pass);});
test('new app session requires native lineage and a preexisting role',()=>{const f=fixture();f.b.app.rows=[];const n=f.a.app.rows[0];n.created_at=f.event.occurred_at;f.event.metadata.operation='insert';f.event.old_data=null;f.event.new_data={active_context:n.active_context,app_user_id:n.app_user_id,auth_user_id:n.auth_user_id};assert(run(f).pass);f.event.new_data.auth_user_id='other';assert.throws(()=>run(f));});
function integrated(){const f=fixture(),digest='a'.repeat(64);for(const x of [f.b,f.a]){const n=x.app.rows[0];Object.assign(n,{updated_at:f.b.at,last_seen_at:f.b.at});x.auth={format:1,salt_id:digest,captured_at:x.at,shape:[],users:[{id:'auth',created_at:n.created_at,updated_at:f.b.at,last_sign_in_at:f.b.at,protected_fields:{credential:digest}}],sessions:[{id:'native',user_id:'auth',created_at:n.created_at,updated_at:f.b.at,refreshed_at:f.b.at,refresh_token_counter:null,protected_fields:{not_after:digest}}],refresh_tokens:[],events:[]};}return f;}
test('integrated security gate and audit coverage accept only the verified transition',()=>{const f=integrated(),security=require('../../scripts/publication/security.cjs');assert(security.verify(f.b,f.a).pass);security.records({'public.audit_logs':f.b.activity.audit_total},{'public.audit_logs':f.a.activity.audit_total},true,f.b,f.a);f.a.activity.audit[0].fingerprint='changed';assert.throws(()=>security.verify(f.b,f.a));assert.throws(()=>security.records({'public.audit_logs':f.b.activity.audit_total},{'public.audit_logs':f.a.activity.audit_total},true,f.b,f.a));});
test('integrated gate rejects protected Auth changes despite valid context audit',()=>{const f=integrated();f.a.auth.sessions[0].protected_fields.not_after='b'.repeat(64);assert.throws(()=>require('../../scripts/publication/security.cjs').verify(f.b,f.a));});
test('audit fingerprint changes without corresponding native evidence stay blocked',()=>{const f=integrated();assert.throws(()=>require('../../scripts/publication/security.cjs').records({'public.audit_logs':{n:0,hash:'other'}},{'public.audit_logs':f.a.activity.audit_total},true,f.b,f.a));});
test('READ COMMITTED capture binds audit aggregate to the same statement as its full row proof',async()=>{
 const cat=require('../../scripts/publication/catalog.cjs'),security=require('../../scripts/publication/security.cjs'),financial=require('../../scripts/qa/financial-integrity-0067.cjs'),engine=require('../../scripts/publication/engine.cjs'),f=integrated(),saved=[];
 const stub=(o,k,fn)=>{const original=o[k];saved.push(()=>o[k]=original);o[k]=fn;};
 try{
  stub(cat,'capture',async()=>({columns:[]}));stub(cat,'inventory',async()=>[]);
  stub(cat,'snapshot',async()=>({'public.audit_logs':f.b.activity.audit_total}));stub(cat,'rows',async()=>[]);
  stub(security,'capture',async()=>f.a);stub(financial,'collect',async()=>({}));stub(financial,'verify',()=>({pass:true}));
  const identity={current_user:'installer',session_user:'installer',role:'none'};
  const result=await engine.capture({query:async sql=>({rows:[sql.includes('current_user')?identity:{at:f.a.at}]})},{profile:'elara'},'salt',{});
  assert.deepEqual(result.execution_context,identity);
  assert.deepEqual(result.data['public.audit_logs'],f.a.activity.audit_total);
  security.records({'public.audit_logs':f.b.activity.audit_total},result.data,true,f.b,result.auth);
  result.auth.activity.audit[0].fingerprint='tampered';assert.throws(()=>security.records({'public.audit_logs':f.b.activity.audit_total},result.data,true,f.b,result.auth));
 }finally{for(const restore of saved.reverse())restore();}
});
for(const [name,mutate] of Object.entries({
 missing_proof:f=>delete f.a.activity,
 writable_session:f=>f.a.activity.direct_write_denied=false,
 callable_audit_writer:f=>f.a.activity.audit_writer_denied=false,
 role_elevation:f=>f.a.security.roles='elevated',
 scope_change:f=>f.a.security.scope='qa',
 identity_graph_change:f=>f.a.security.identities='different',
 role_assignment_change:f=>f.a.activity.grants.push({...f.a.activity.grants[0],role_key:'owner'}),
 destination_only:f=>{f.a.activity.grants.shift();f.b.activity.grants.shift();},
 future_grant:f=>{f.b.activity.grants[1].starts_at=f.a.activity.grants[1].starts_at='2026-12-29T20:13:00Z';},
 expired_grant:f=>{f.b.activity.grants[1].ends_at=f.a.activity.grants[1].ends_at='2026-12-29T20:14:00Z';},
 wrong_actor:f=>f.event.actor_auth_user_id='other',
 wrong_session:f=>f.event.auth_session_id='other',
 changed_identity:f=>f.a.app.rows[0].app_user_id='other',
 source_revoked:f=>f.b.app.rows[0].ended_at=f.b.at,
 target_revoked:f=>f.a.app.rows[0].ended_at=f.a.at,
 target_expired:f=>f.a.app.rows[0].expires_at='2026-12-29T20:16:00Z',
 missing_native_session:f=>f.a.auth.sessions=[],
 expired_native_session:f=>f.a.activity.native_sessions[0].not_after=f.b.at,
 invalid_native_authorization:f=>f.a.observations[0].authorized_when_live=false,
 expired_without_renewal:f=>{f.b.app.rows[0].expires_at=f.b.at;f.a.auth.sessions[0].refreshed_at=null;},
 future_renewal:f=>{f.b.app.rows[0].expires_at=f.b.at;f.a.auth.sessions[0].refreshed_at=f.a.at;},
 old_audit_modified:f=>f.a.activity.audit[0].fingerprint='tampered',
 old_audit_removed:f=>f.a.activity.audit.shift(),
 unknown_audit_append:f=>f.a.activity.audit.push({id:'unknown',fingerprint:'x',event:null}),
 missing_event:f=>f.a.activity.audit.pop(),
 wrong_old_context:f=>f.event.old_data.active_context='administrativo',
 extra_changed_field:f=>f.event.changed_fields.push('operation_scope'),
 event_before_capture:f=>f.event.occurred_at=f.event.created_at='2026-12-29T20:11:00Z',
 fake_origin:f=>f.event.event_source='administration',
 ambiguous_order:f=>{const e=structuredClone(f.event);e.id='duplicate';f.a.activity.audit.push({id:e.id,fingerprint:'x',event:e});},
 final_context_mismatch:f=>f.a.app.rows[0].active_context='administrativo'
}))test('blocks '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>run(f));});
test('evidence query never writes or locks and checks native effective ACL',()=>{assert.match(activity.sql(),/has_any_column_privilege/);assert.match(activity.sql(),/has_function_privilege/);assert.doesNotMatch(activity.sql(),/\b(update|delete|insert|lock)\s+(public|table)\b/i);});
module.exports={fixture};
