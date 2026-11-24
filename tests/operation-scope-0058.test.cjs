'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {rewrite}=require('../scripts/operation-scope-sql.cjs');
test('0058 SQL lexer preserves literals, comments, identifiers, aliases and DML targets',()=>{
 const src="select services.id from public.services services join customers c on true; -- from services\n select 'from services', $$from services$$; update public.services set notes='is distinct from services';";
 const out=rewrite(src,new Set(['services','customers']));
 assert.ok(out.includes('from elara_scoped.services services join elara_scoped.customers c'));
 assert.ok(out.includes("'from services', $$from services$$"));assert.ok(out.includes('-- from services'));assert.ok(out.includes('update public.services'));
});
test('0058 isolated PostgreSQL transition, RLS, inheritance, balances and years',async()=>{
 const root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite'));
 const {pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
 const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{
  const r=await require('./operation-scope-0058-harness.cjs').run(db);assert.ok(r.passed>=25);
  const customer=await r.a.scalar('select customer_id from services where id=$1',[r.service]);
  const balance=await r.a.scalar('select calculate_cash_account_balance($1)',[r.realCash]);
  const future=await r.a.rpc('create_service',[customer,'transfer','2027-01-05T09:00:00Z','Future origin',null,'Future destination',null]);
  assert.ok(future.service_id);
  assert.equal(await r.a.scalar("select origin from elara_private.operation_origin where table_name='services' and row_id=$1",[future.service_id]),'real');
  assert.equal(await r.a.scalar('select calculate_cash_account_balance($1)',[r.realCash]),balance);
  console.log('0058 isolated checks:',r.passed,'; future-year scheduling and unchanged cash: PASS');
 }finally{await db.close();}
});
