const {test,before,after,beforeEach,afterEach}=require('node:test'),assert=require('assert/strict'),path=require('path');
const root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
const h=require('./shared-vehicle-0063-harness.cjs');let db,r,a;
before(async()=>{db=new PGlite({extensions:{pgcrypto,btree_gist}});r=await h.setup(db);a=h.api(db,r);});after(async()=>db?.close());
beforeEach(async()=>{await db.exec('begin');await a.claims(r.erick);});afterEach(async()=>{await db.exec('rollback');});
for(const [name,run]of Object.entries(h.cases))test(name,()=>run(db,r,a));
test('all financial function definitions and existing public signatures/ACL stay unchanged',async()=>{
 const after=await a.definitions(),allowed=new Set(['admin_assign_driver_vehicle','admin_close_driver_vehicle_assignment','assign_service','reassign_service','accept_driver_service','accept_service_assignment','reject_service_assignment','start_driver_service','advance_driver_service_progress','advance_service_progress','complete_service','cancel_service','has_available_internal_driver']);
 for(const f of r.beforeDefinitions){const g=after.find(x=>x.oid===f.oid);assert.ok(g);if(allowed.has(f.name)){const strip=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['prosrc','definition'].includes(k)));assert.deepEqual(strip(g),strip(f));}else assert.deepEqual(g,f);}
});
