'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const vault=require('../../scripts/publication/async-vault.cjs');
test('DPAPI async save keeps coordinator timers alive and verifies exact restore and tamper rejection',{skip:process.platform!=='win32'},async()=>{
 const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'elara-vault-')),'sealed.dpapi'),bytes=Buffer.alloc(1024*1024,73);let ticks=0;const timer=setInterval(()=>ticks++,10);
 try{const record=await vault.save(file,bytes);assert(ticks>1,'HEARTBEAT_STARVED');const restored=await vault.open(record);assert.deepEqual(restored,bytes);restored.fill(0);const encrypted=fs.readFileSync(file);assert(!encrypted.equals(bytes));encrypted[12]^=1;fs.writeFileSync(file,encrypted);await assert.rejects(vault.open(record));assert(bytes.every(x=>x===73));}finally{clearInterval(timer);bytes.fill(0);}
});
