'use strict';
const {test,before,after}=require('node:test'),path=require('node:path');
const h=require('./driver-settlement-isolation-0060-harness.cjs');
const root=process.env.ELARA_PGLITE_ROOT;if(!root)throw Error('Isolated runtime required; no remote fallback');
const {PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
let db,r;before(async()=>{db=new PGlite({extensions:{pgcrypto,btree_gist}});r=await h.setup(db);});after(async()=>db?.close());
for(const [name,run] of Object.entries(h.cases))test('0060: '+name,async()=>{await db.exec('begin');try{await run(db,r);}finally{await db.exec('rollback');}});
