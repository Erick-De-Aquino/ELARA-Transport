'use strict';
// Read-only revalidation. Official gateway evidence is supplied by the trusted
// collector, never by a session/JWT parameter or an application user.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const canonical=x=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const temporal=['updated_at','last_seen_at','expires_at'];
const OFFICIAL_LOG_SHA256='b08aafd78840be70572144d4cbe45fa71b293b70449cf8290ea95e95d4da28ba';
function instant(x){assert(typeof x==='string'&&/(Z|[+-]\d\d(?::?\d\d)?)$/.test(x),'INVALID_TIMESTAMP');const t=Date.parse(x);assert(Number.isFinite(t),'INVALID_TIMESTAMP');return t;}
function microseconds(x){const t=instant(x),fraction=x.match(/\.(\d+)(?:Z|[+-]\d\d(?::?\d\d)?)$/)?.[1]||'';assert(fraction.length<=6,'TIMESTAMP_PRECISION');return BigInt(Math.floor(t/1000))*1000000n+BigInt(fraction.padEnd(6,'0'));}
function loadEvents(file,pin){const b=fs.readFileSync(file);assert.equal(hash(b),pin,'OFFICIAL_LOG_PIN');const e=JSON.parse(b);assert.equal(e.source,'supabase_unified_edge_logs');assert.equal(e.project,'pfdvehcyauoncxeolcjc');return e.events;}
function compare(before,after,{from,to,events=[],validLinks=[]}={}){
 const start=instant(from),end=instant(to);assert(end>=start,'CAPTURE_ORDER');
 assert(Array.isArray(before)&&Array.isArray(after));const index=new Map(before.map(r=>[r.id,r]));assert.equal(index.size,before.length,'DUPLICATE_REFERENCE');assert.equal(after.length,before.length,'SESSION_SET');const seen=new Set();let updates=0,renewals=0;
 for(const n of after){assert(!seen.has(n.id),'DUPLICATE_SESSION');seen.add(n.id);const b=index.get(n.id);assert(b,'SESSION_ID');assert.equal(canonical(Object.keys(n).sort()),canonical(Object.keys(b).sort()),'COLUMN_SET');
  const immutable=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!temporal.includes(k)));
  assert.equal(canonical(immutable(n)),canonical(immutable(b)),'IDENTITY_AUTHORIZATION_REVOCATION_OR_UNKNOWN_FIELD');
  const changed=temporal.filter(k=>n[k]!==b[k]);if(!changed.length)continue;
  assert.equal(n.ended_at,null,'ENDED_SESSION_ACTIVITY');assert(validLinks.includes(n.id),'IDENTITY_ROLE_LINK');updates++;
  for(const k of ['updated_at','last_seen_at'])if(n[k]!==b[k]){const t=microseconds(n[k]);assert(t>=microseconds(from)&&t<=microseconds(to),'ACTIVITY_OUTSIDE_CAPTURE');assert(b[k]===null||t>=microseconds(b[k]),'ACTIVITY_REGRESSION');}
  // Both production RPCs set last_seen_at=now(); the trigger sets updated_at=now().
  assert.equal(microseconds(n.updated_at),microseconds(n.last_seen_at),'UNPAIRED_HEARTBEAT');
  assert(microseconds(n.expires_at)>=microseconds(b.expires_at),'EXPIRY_SHORTENED');
  const matching=events.filter(e=>e.status==='200'&&e.role==='authenticated'&&e.issuer==='https://pfdvehcyauoncxeolcjc.supabase.co/auth/v1'&&e.user_hash===hash(n.auth_user_id)&&e.session_hash===hash(n.supabase_session_id)&&Number.isSafeInteger(Number(e.exp))&&Number.isSafeInteger(Number(e.iat))&&Number(e.iat)>0&&Number(e.exp)>Number(e.iat)&&instant(e.at)>=start&&instant(e.at)<=end&&Math.abs(instant(e.at)-instant(n.last_seen_at))<=2000&&Number(e.iat)*1000<=instant(e.at)&&Number(e.exp)*1000>instant(e.at));
  assert(matching.length>0,'OFFICIAL_AUTHENTICATED_ACTIVITY_REQUIRED');
  assert(matching.some(e=>{const exp=BigInt(e.exp)*1000000n,old=microseconds(b.expires_at);return (old>exp?old:exp)===microseconds(n.expires_at); }),'UNPROVEN_EXPIRY');
  if(n.expires_at!==b.expires_at)renewals++;
 }
 return {pass:true,rows:after.length,updates,renewals,strict_identity_authorization_revocation:true};
}
module.exports={compare,loadEvents,hash,canonical,OFFICIAL_LOG_SHA256};
