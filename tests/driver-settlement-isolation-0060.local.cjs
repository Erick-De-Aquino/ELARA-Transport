'use strict';
// Dedicated loopback disposable database. Never reads credentials or production URLs.
const path=require('node:path'),{randomUUID}=require('node:crypto');
const {Client}=require(path.resolve('temp/operation-scope-runtime/node_modules/pg'));
const h=require('./driver-settlement-isolation-0060-harness.cjs');
const config={host:'127.0.0.1',port:54429,user:'postgres',password:'isolated-0059-only',connectionTimeoutMillis:4000};
const database='elara_0060_'+randomUUID().replaceAll('-','');
async function connect(database){const c=new Client({...config,database});await c.connect();await c.query("set statement_timeout='60s';set lock_timeout='8s'");c.exec=s=>c.query(s.replace('create role anon; create role authenticated; create role service_role bypassrls;',''));return c;}
(async()=>{const control=await connect('postgres');let db;try{
 await control.query('create database '+database+' template template0');db=await connect(database);const r=await h.setup(db);let passed=0;
 for(const [name,run] of Object.entries(h.cases)){await db.query('begin');try{await run(db,r);passed++;console.log('PASS '+name);}finally{await db.query('rollback');}}
 console.log(JSON.stringify({pass:true,native_scenarios:passed,production_connections:0}));
}finally{if(db)await db.end();await control.query('drop database '+database+' with(force)');await control.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
