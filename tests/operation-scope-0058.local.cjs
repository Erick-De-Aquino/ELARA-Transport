'use strict';
// Literal loopback-only endpoint of a dedicated disposable container, never an env URL.
const path=require('node:path'),{randomUUID}=require('node:crypto');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const config={host:'127.0.0.1',port:54428,user:'postgres',password:'isolated-0058-only',connectionTimeoutMillis:4000};
const name='elara_scope_'+randomUUID().replaceAll('-','');
(async()=>{const control=new Client({...config,database:'postgres'});let db;try{
 await control.connect();await control.query('create database '+name+' template template0');
 db=new Client({...config,database:name});await db.connect();
 await db.query("set statement_timeout='30s';set lock_timeout='3s'");
 db.exec=s=>db.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));
 let stale;
 const result=await require('./operation-scope-0058-harness.cjs').run(db,{beforeSeal:async({a,erick,realCustomer})=>{
  const assert=require('node:assert/strict'),writer=new Client({...config,database:name});await writer.connect();
  try{
   await writer.query('begin');await writer.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:erick.auth,session_id:erick.session})]);
   await writer.query("select * from create_service($1,'transfer','2026-12-07T10:00:00Z','Concurrent',null,'Reservation',null)",[realCustomer.customer_id]);
   await db.query('begin');await db.query("set local lock_timeout='150ms'");
   await assert.rejects(()=>db.query("select elara_private.activate_operation_scope('must wait for writer')"),e=>e.code==='55P03');
   await db.query('rollback');await writer.query('rollback');
   assert.equal(Number(await a.scalar("select count(*) from services where scheduled_start_at='2026-12-07T10:00:00Z'")),0);
   stale=new Client({...config,database:name});await stale.connect();
   await stale.query('begin isolation level repeatable read');
   await stale.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:erick.auth,session_id:erick.session})]);
   assert.equal((await stale.query('select enabled from elara_private.operation_scope_state')).rows[0].enabled,false);
   return 2;
  }finally{await writer.end();}
 },afterSeal:async({realCustomer})=>{
  const assert=require('node:assert/strict');
  try{
   await assert.rejects(()=>stale.query("select * from create_service($1,'transfer','2026-12-08T10:00:00Z','Stale',null,'Reservation',null)",[realCustomer.customer_id]),e=>e.code==='40001');
   await stale.query('rollback');assert.equal((await stale.query('select enabled from elara_private.operation_scope_state')).rows[0].enabled,true);
   return 2;
  }finally{await stale.end();stale=null;}
 }});
 console.log(JSON.stringify({nativeChecks:result.passed,fail:0,endpoint:'loopback:54428'}));
}finally{if(db)await db.end();await control.query('drop database if exists '+name+' with (force)');await control.end();}})().catch(e=>{console.error(JSON.stringify({message:e.message,code:e.code,where:e.where}));process.exitCode=1;});
