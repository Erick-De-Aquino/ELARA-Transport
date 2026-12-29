'use strict';
const assert=require('node:assert/strict'),auth=require('./auth-coverage.cjs'),policy=require('../qa/publication-preflight-policy.cjs');const {sha,qid}=require('./core.cjs');
const graphNames=['public.app_users','public.roles','public.user_roles','public.permissions','public.role_permissions','public.user_driver_links','auth.identities'];
async function capture(c,salt,cfg){assert(cfg.pass&&Number.isInteger(cfg.jwt_expiry_seconds)&&cfg.jwt_expiry_seconds>0,'VERIFIED_AUTH_CONFIGURATION_REQUIRED');const q=auth.queries(salt),array=sql=>`(select coalesce(jsonb_agg(t),'[]') from (${sql})t)`;
const security=graphNames.map(t=>{const [s,n]=t.split('.');return `select '${t}' name,count(*)::int n,md5(coalesce(string_agg(to_jsonb(x)::text,'' order by to_jsonb(x)::text collate "C"),'')) hash from ${qid(s)}.${qid(n)} x`;}).join(' union all ');
const sql=`select jsonb_build_object('at',statement_timestamp()::text,'auth',jsonb_build_object('format',1,'salt_id','${sha(salt)}','captured_at',statement_timestamp()::text,${Object.entries(q).map(([k,v])=>`'${k}',${array(v)}`).join(',')}),'app',jsonb_build_object('rows',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from public.app_sessions x)),'observations',${array(policy.currentAuditSql.replaceAll('transaction_timestamp()','statement_timestamp()'))},'security',(select jsonb_object_agg(t.name,jsonb_build_object('n',t.n,'hash',t.hash)) from (${security})t)) snapshot`;
const snapshot=(await c.query(sql,[cfg.jwt_expiry_seconds])).rows[0].snapshot;
snapshot.security.app_session_columns=(await c.query("select column_name from information_schema.columns where table_schema='public' and table_name='app_sessions' order by column_name")).rows.map(r=>r.column_name);
return snapshot;
}
function verify(before,after){const r=policy.auditSessions(before,after,{at:after.at,source:'native_postgresql_read_only',contracts_verified:true,auth_configuration_verified:true,direct_write_acl_verified:true,rows:after.observations});assert(r.pass,'AUTH_SECURITY_CHANGED');return r;}
const dynamic=new Set(['auth.users','auth.sessions','auth.refresh_tokens','auth.audit_log_entries','public.app_sessions']);
function records(before,after,elara){assert.deepEqual(Object.keys(before).sort(),Object.keys(after).sort(),'TABLE_INVENTORY_CHANGED');for(const name of Object.keys(before))if(!elara||!dynamic.has(name))assert.deepEqual(after[name],before[name],'STABLE_RECORDS_CHANGED '+name);}
module.exports={capture,verify,records,dynamic};
