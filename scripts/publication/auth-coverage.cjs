'use strict';
const assert=require('node:assert/strict');
const AUTH=['auth.users','auth.sessions','auth.refresh_tokens','auth.audit_log_entries'];
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const volatile={users:['last_sign_in_at','updated_at'],sessions:['updated_at','refreshed_at','refresh_token_counter'],refresh_tokens:['updated_at','revoked']};
// Only opaque, per-run salted integrity fingerprints leave PostgreSQL for other
// columns. Never select credential values, token strings, email or IP addresses.
function queries(salt){assert.match(salt,/^[a-f0-9]{64}$/);const fingerprints=(alias,omit)=>`(select jsonb_object_agg(k,encode(extensions.digest('${salt}'||v::text,'sha256'),'hex') order by k) from jsonb_each(to_jsonb(${alias})-array[${omit.map(x=>"'"+x+"'").join(',')}]::text[]) x(k,v))`;
 return {
 users:`select u.id::text id,u.created_at,u.updated_at,u.last_sign_in_at,${fingerprints('u',volatile.users)} protected_fields from auth.users u order by u.id`,
 sessions:`select s.id::text id,s.user_id::text user_id,s.created_at,s.updated_at,(s.refreshed_at at time zone 'UTC') refreshed_at,s.refresh_token_counter::text refresh_token_counter,${fingerprints('s',volatile.sessions)} protected_fields from auth.sessions s order by s.id`,
 refresh_tokens:`select r.id::text id,r.user_id,r.session_id::text session_id,r.created_at,r.updated_at,r.revoked,${fingerprints('r',volatile.refresh_tokens)} protected_fields,(select p.id::text from auth.refresh_tokens p where p.token=r.parent and p.user_id=r.user_id and p.session_id=r.session_id) parent_id from auth.refresh_tokens r order by r.id`,
 events:`select a.id::text id,a.created_at,a.payload->>'action' action,a.payload->>'actor_id' user_id,coalesce(a.payload->>'session_id',a.payload->'traits'->>'session_id') session_id,${fingerprints('a',[])} protected_fields from auth.audit_log_entries a order by a.created_at,a.id`,
 shape:`select table_name,column_name,data_type,udt_name,is_nullable from information_schema.columns where table_schema='auth' and table_name in('users','sessions','refresh_tokens') order by table_name,ordinal_position`
 };}
const instant=x=>{if(typeof x!=='string')return NaN;return Date.parse(x);};
function compare(before,after){
 const reasons=[],accepted=[],reject=(table,id,kind,fields=[])=>reasons.push({table,id,kind,fields});
 if(!before||!after||before.format!==1||after.format!==1||before.salt_id!==after.salt_id)return {pass:false,reasons:[{kind:'baseline_or_salt_mismatch'}],accepted};
 if(stable(before.shape)!==stable(after.shape))reject('auth',null,'schema_changed');
 const cutoff=instant(before.captured_at),end=instant(after.captured_at);if(!Number.isFinite(cutoff)||!Number.isFinite(end)||end<cutoff)reject('auth',null,'invalid_capture_window');
 const allowed={
  'auth.users':['id','created_at','updated_at','last_sign_in_at','protected_fields'],
  'auth.sessions':['id','user_id','created_at','updated_at','refreshed_at','refresh_token_counter','protected_fields'],
  'auth.refresh_tokens':['id','user_id','session_id','created_at','updated_at','revoked','parent_id','protected_fields'],
  'auth.audit_log_entries':['id','created_at','action','user_id','session_id','protected_fields']
 };
 const map=(rows,table)=>{const m=new Map();if(!Array.isArray(rows)){reject(table,null,'missing_rows');return m;}for(const r of rows){if(!r?.id||m.has(r.id)){reject(table,r?.id,'invalid_or_duplicate_id');continue;}if(stable(Object.keys(r).sort())!==stable(allowed[table].slice().sort())||!r.protected_fields||Object.keys(r.protected_fields).length===0||Object.values(r.protected_fields).some(v=>typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v)))reject(table,r.id,'invalid_metadata_shape');m.set(r.id,r);}return m;};
 const bu=map(before.users,'auth.users'),au=map(after.users,'auth.users'),bs=map(before.sessions,'auth.sessions'),as=map(after.sessions,'auth.sessions'),bt=map(before.refresh_tokens,'auth.refresh_tokens'),at=map(after.refresh_tokens,'auth.refresh_tokens');
 const advanced=(old,now)=>old===null&&now===null||Number.isFinite(instant(now))&&(old===null||Number.isFinite(instant(old))&&instant(now)>=instant(old));
 const windowed=x=>Number.isFinite(instant(x))&&instant(x)>=cutoff&&instant(x)<=end;
 const protectedEqual=(a,b,table)=>{if(!a.protected_fields||!b.protected_fields){reject(table,a.id,'missing_protected_fields');return false;}const fields=[...new Set([...Object.keys(a.protected_fields),...Object.keys(b.protected_fields)])].filter(k=>a.protected_fields[k]!==b.protected_fields[k]);if(fields.length)reject(table,a.id,'protected_field_changed',fields);return !fields.length;};
 const fresh=[...at.values()].filter(t=>!bt.has(t.id));
 for(const [id,u]of bu){const n=au.get(id);if(!n){reject('auth.users',id,'identity_removed');continue;}protectedEqual(u,n,'auth.users');}
 for(const id of au.keys())if(!bu.has(id))reject('auth.users',id,'identity_added');
 const events=Array.isArray(after.events)?after.events:[];
 const be=map(before.events,'auth.audit_log_entries'),ae=map(after.events,'auth.audit_log_entries');
 for(const [id,e]of be){if(!ae.has(id)||stable(e)!==stable(ae.get(id)))reject('auth.audit_log_entries',id,'audit_history_changed');}
 for(const [id,e]of ae)if(!be.has(id)&&(!['login','logout','token_refreshed','token_revoked'].includes(e.action)||!bu.has(e.user_id)||!windowed(e.created_at)))reject('auth.audit_log_entries',id,'unexplained_audit_append');
 const login=s=>{const candidates=events.filter(e=>e.action==='login'&&e.user_id===s.user_id&&windowed(e.created_at)&&(e.session_id===s.id||!e.session_id&&Math.abs(instant(e.created_at)-instant(s.created_at))<=5000));return candidates.length===1&&[...as.values()].filter(x=>!bs.has(x.id)&&x.user_id===s.user_id&&(candidates[0].session_id===x.id||!candidates[0].session_id&&Math.abs(instant(candidates[0].created_at)-instant(x.created_at))<=5000)).length===1;};
 const logout=s=>events.some(e=>e.action==='logout'&&e.user_id===s.user_id&&e.session_id===s.id&&windowed(e.created_at));
 const anchored=(t,seen=new Set())=>{if(!t||seen.has(t.id))return false;if(bt.has(t.id))return true;seen.add(t.id);const s=as.get(t.session_id);if(!s)return false;if(!bs.has(s.id)&&t.parent_id===null)return login(s);const p=at.get(t.parent_id);return !!p&&p.revoked===true&&p.user_id===t.user_id&&p.session_id===t.session_id&&instant(p.created_at)<=instant(t.created_at)&&anchored(p,seen);};
 const rotation=s=>fresh.some(t=>t.session_id===s.id&&t.user_id===s.user_id&&windowed(t.created_at)&&anchored(t));
 for(const [id,s]of bs){const n=as.get(id);if(!n){if(logout(s)&&[...at.values()].filter(t=>t.session_id===id).every(t=>t.revoked===true))accepted.push({table:'auth.sessions',id,kind:'audited_logout'});else reject('auth.sessions',id,'unexplained_session_removal');continue;}protectedEqual(s,n,'auth.sessions');if(stable(s)===stable(n))continue;
  let counter=false;try{const delta=s.refresh_token_counter!==null&&n.refresh_token_counter!==null?BigInt(n.refresh_token_counter)-BigInt(s.refresh_token_counter):null;counter=s.refresh_token_counter===null&&n.refresh_token_counter===null||delta!==null&&delta>=0n&&delta<=BigInt(fresh.filter(t=>t.session_id===id).length);}catch{}
  if(s.user_id!==n.user_id||!advanced(s.updated_at,n.updated_at)||!windowed(n.updated_at)||!advanced(s.refreshed_at,n.refreshed_at)||!windowed(n.refreshed_at)||!counter||!rotation(n))reject('auth.sessions',id,'unexplained_session_update');else accepted.push({table:'auth.sessions',id,kind:'refresh_metadata'});
 }
 for(const [id,s]of as)if(!bs.has(id)){if(!bu.has(s.user_id)||!windowed(s.created_at)||!advanced(s.created_at,s.updated_at)||!windowed(s.updated_at)||s.refreshed_at!==null&&!windowed(s.refreshed_at)||!login(s)||!fresh.some(t=>t.session_id===id&&t.user_id===s.user_id&&t.parent_id===null&&windowed(t.created_at)))reject('auth.sessions',id,'unexplained_new_session');else accepted.push({table:'auth.sessions',id,kind:'audited_login'});}
 for(const [id,t]of bt){const n=at.get(id);if(!n){const closed=bs.get(t.session_id);if(closed&&!as.has(closed.id)&&closed.user_id===t.user_id&&logout(closed))accepted.push({table:'auth.refresh_tokens',id,kind:'audited_logout_token_cleanup'});else reject('auth.refresh_tokens',id,'unexplained_token_removal');continue;}protectedEqual(t,n,'auth.refresh_tokens');if(stable(t)===stable(n))continue;
  if(t.user_id!==n.user_id||t.session_id!==n.session_id||t.parent_id!==n.parent_id||!advanced(t.updated_at,n.updated_at)||!windowed(n.updated_at)||t.revoked===true&&n.revoked!==true||typeof n.revoked!=='boolean'||!(fresh.some(x=>x.parent_id===id&&x.session_id===n.session_id&&x.user_id===n.user_id&&windowed(x.created_at))||!as.has(n.session_id)&&bs.has(n.session_id)&&logout(bs.get(n.session_id))))reject('auth.refresh_tokens',id,'unexplained_token_update');else accepted.push({table:'auth.refresh_tokens',id,kind:'rotation_revocation'});
 }
 for(const t of fresh){const s=as.get(t.session_id);if(!bu.has(t.user_id)||!s||s.user_id!==t.user_id||!windowed(t.created_at)||!advanced(t.created_at,t.updated_at)||!windowed(t.updated_at)||typeof t.revoked!=='boolean')reject('auth.refresh_tokens',t.id,'unbound_new_token');else if(!anchored(t))reject('auth.refresh_tokens',t.id,'invalid_rotation_parent');else accepted.push({table:'auth.refresh_tokens',id:t.id,kind:bs.has(s.id)?'refresh_rotation':'login_token'});}
 for(const [id,u]of bu){const n=au.get(id);if(!n||stable(u)===stable(n))continue;if(!advanced(u.last_sign_in_at,n.last_sign_in_at)||u.last_sign_in_at!==n.last_sign_in_at&&!windowed(n.last_sign_in_at)||!advanced(u.updated_at,n.updated_at)||!windowed(n.updated_at)||!([ ...as.values()].some(s=>s.user_id===id&&rotation(s))||[...as.values()].some(s=>s.user_id===id&&!bs.has(s.id)&&login(s))))reject('auth.users',id,'unexplained_access_update');else accepted.push({table:'auth.users',id,kind:'access_timestamps'});}
 return {pass:reasons.length===0,reasons,accepted,counts:{before:{users:bu.size,sessions:bs.size,refresh_tokens:bt.size},after:{users:au.size,sessions:as.size,refresh_tokens:at.size}}};
}
function checkCoverage(current,evidence,authBefore,authAfter){const classification=compare(authBefore,authAfter);const strict=Object.keys(current).filter(t=>t!=='public.app_sessions'&&!AUTH.includes(t)&&stable(current[t])!==stable(evidence.before[t]));assert.deepEqual(strict,[],'STRICT_BACKUP_COVERAGE_MISMATCH '+strict.join(','));assert(classification.pass,'AUTH_COVERAGE_BLOCKED '+classification.reasons.map(x=>x.table+':'+x.kind+':'+x.fields?.join(',')).join(';'));return classification;}
module.exports={queries,compare,checkCoverage,AUTH};
