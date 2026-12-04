'use strict';
const {test,before,after,beforeEach,afterEach}=require('node:test'),path=require('path'),fs=require('fs'),assert=require('assert/strict');
const root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs')),h=require('./vehicle-document-0065-harness.cjs');let db,r,a;
before(async()=>{db=new PGlite({extensions:{pgcrypto,btree_gist}});r=await h.setup(db);a=h.api(db,r);});after(async()=>db?.close());beforeEach(async()=>{await db.exec('begin');await a.claims(r.erick);});afterEach(async()=>db.exec('rollback'));
for(const [name,run]of Object.entries(h.cases))test(name,()=>run(db,r,a));
