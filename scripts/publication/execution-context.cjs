'use strict';
const assert=require('node:assert/strict'),{qid}=require('./core.cjs');
const query="select current_user::text current_user,session_user::text session_user,current_setting('role') role";
async function capture(c){const rows=(await c.query(query)).rows;assert.equal(rows.length,1,'EXECUTION_CONTEXT_REQUIRED');const x=rows[0];for(const k of ['current_user','session_user','role'])assert(typeof x[k]==='string'&&x[k].length>0&&!x[k].includes('\0'),'EXECUTION_CONTEXT_REQUIRED');return x;}
// Only the freshly created isolated restore connection may impersonate the
// captured installer. No ALTER ROLE/OWNER or ACL normalization is involved.
async function reproduce(c,expected,{isolated=false}={}){
 assert.equal(isolated,true,'ISOLATED_EXECUTION_CONTEXT_REQUIRED');
 require('./restore-security.cjs').requireIsolated(c);
 assert(expected&&Object.keys(expected).sort().join(',')==='current_user,role,session_user','EXECUTION_CONTEXT_REQUIRED');
 for(const value of Object.values(expected))assert(typeof value==='string'&&value.length>0&&!value.includes('\0'),'EXECUTION_CONTEXT_REQUIRED');
 assert.equal((await c.query("select current_setting('transaction_isolation') isolation,pg_current_xact_id_if_assigned()::text xid")).rows[0].xid,null,'CONTEXT_BEFORE_REHEARSAL_REQUIRED');
 await c.query('set session authorization '+qid(expected.session_user));
 await c.query('set role '+(expected.role==='none'?'none':qid(expected.role)));
 const actual=await capture(c);assert.deepEqual(actual,expected,'RESTORE_INSTALLER_CONTEXT_CHANGED');return actual;
}
module.exports={capture,reproduce};
