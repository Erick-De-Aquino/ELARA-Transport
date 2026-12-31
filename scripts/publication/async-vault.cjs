'use strict';
// Run the existing, verified DPAPI implementation off the coordinator thread.
// This preserves the exported-snapshot heartbeat during encryption/verification.
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const assert=require('node:assert/strict');
if(!isMainThread){
 let bytes;
 try{const vault=require('./vault.cjs');assert(['save','open'].includes(workerData.method));
  if(workerData.method==='save'){bytes=Buffer.from(workerData.bytes);parentPort.postMessage({pass:true,value:vault.save(workerData.file,bytes)});}
  else{bytes=vault.open(workerData.record);parentPort.postMessage({pass:true,bytes});}
 }catch(e){parentPort.postMessage({pass:false,code:e.code||e.name});}
 finally{bytes?.fill(0);if(workerData.bytes)workerData.bytes.fill(0);}
}else{
 function call(data){return new Promise((resolve,reject)=>{const w=new Worker(__filename,{workerData:data});let settled=false;w.once('message',r=>{settled=true;r.pass?resolve(r.bytes?Buffer.from(r.bytes):r.value):reject(Object.assign(Error('ASYNC_VAULT_FAILED'),{code:r.code}));});w.once('error',()=>{settled=true;reject(Error('ASYNC_VAULT_WORKER_FAILED'));});w.once('exit',code=>{if(!settled)reject(Error('ASYNC_VAULT_WORKER_EXIT_'+code));});});}
 module.exports={save:(file,bytes)=>call({method:'save',file,bytes}),open:record=>call({method:'open',record})};
}
