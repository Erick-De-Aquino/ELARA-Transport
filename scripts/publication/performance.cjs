'use strict';
// Telemetry only: no SQL text, parameters, identities, or query results.
const {AsyncLocalStorage}=require('node:async_hooks');
const crypto=require('node:crypto'),fs=require('node:fs');
const context=new AsyncLocalStorage();
async function span(name,fn){const previous=context.getStore()||{names:[]},names=[...previous.names,name],at=performance.now();try{return await context.run({...previous,names},fn);}finally{previous.collect?.({span:names,ms:performance.now()-at});}}
function create(file){
 const started=performance.now(),queries=[],transactions=[],spans=[];let stage='initial',sequence=0;
 function client(c,label='source'){
  let transaction=null;
  return new Proxy(c,{get(target,key){if(key!=='query')return Reflect.get(target,key);return async(sql,...args)=>{
   const at=performance.now(),id=++sequence,command=sql.trim().split(/\s/)[0].toUpperCase();
   const row={id,connection:label,stage,span:[...(context.getStore()?.names||[])],command,sql_sha256:crypto.createHash('sha256').update(sql).digest('hex'),at:new Date().toISOString(),start_ms:at-started};
   if(command==='BEGIN')transaction={connection:label,start_ms:row.start_ms,query_ids:[]};
   if(transaction)transaction.query_ids.push(id);
   try{const r=await target.query(sql,...args);row.pass=true;return r;}catch(e){row.pass=false;row.code=e.code||e.name;throw e;}
   finally{row.ms=performance.now()-at;queries.push(row);if(row.pass&&transaction&&['COMMIT','ROLLBACK'].includes(command)&&!/^rollback\s+to\b/i.test(sql.trim())){transaction.end_ms=performance.now()-started;transaction.ms=transaction.end_ms-transaction.start_ms;transaction.end_command=command;transactions.push(transaction);transaction=null;}}
  };}});
 }
 function save(){const total_ms=performance.now()-started;fs.writeFileSync(file,JSON.stringify({format:1,total_ms,queries,transactions,spans,interpretation:'Query wall time includes server execution, transport, serialization and client decoding; it is not server execution or lock duration. Nested spans overlap; do not sum them. No SQL or values recorded.'},null,2));}
 return {client,save,setStage(value){stage=value;},span:(name,fn)=>context.run({names:[],collect:r=>spans.push({stage,...r})},()=>span(name,fn))};
}
module.exports={span,create};
