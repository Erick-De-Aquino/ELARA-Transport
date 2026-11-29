const {test,before,after}=require('node:test'),path=require('node:path'),assert=require('node:assert/strict');
const h=require('./driver-cash-auto-0061-harness.cjs');
const root=process.env.ELARA_PGLITE_ROOT;if(!root)throw Error('Isolated runtime required; no remote fallback');
const {PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
let db,r,a,installed;before(async()=>{db=new PGlite({extensions:{pgcrypto,btree_gist}});r=await h.setup(db);a=h.api(db,r);installed=await h.install(db,a);});after(async()=>db?.close());
test('0061 installation changes only two bodies; data, signatures, OIDs, ACLs, RLS and other functions unchanged',()=>assert.ok(installed));
for(const [name,run] of Object.entries(h.cases))test('0061: '+name,async()=>{await db.exec('begin');try{await a.claims(r.erick);await run(db,r,a);}finally{await db.exec('rollback');}});
