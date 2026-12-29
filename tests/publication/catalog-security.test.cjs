'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const cat=require('../../scripts/publication/catalog.cjs'),docker=require('../../scripts/publication/docker.cjs');
test('catalog sequence fallback uses native sequence ACL and retains explicit grants',()=>{
 assert(cat.queries.relations.includes(`case when c.relkind='S' then 's'::"char" else 'r'::"char" end`));
 assert(cat.queries.relations.includes('coalesce(c.relacl,acldefault('));
});
test('native catalog security diagnoses defaults, explicit ACL, inheritance, owners and restoration drift',async()=>{
 const image='public.ecr.aws/supabase/postgres:17.6.1.165',x=await docker.create(image),c=x.client();let y,d;
 const evidence=path.resolve('temp/publication-catalog-security-'+Date.now()+'.json');
 const objects=[{kind:'relation',schema:'public',name:'sample_seq'},{kind:'relation',schema:'public',name:'sample_table'},{kind:'schema',schema:'extensions',name:'extensions'},{kind:'function',schema:'extensions',name:'uuid_generate_v4',args:''}];
 const capture=async client=>{await client.query('begin read only');try{return {catalog:await cat.capture(client),detail:await cat.securityDetails(client,objects)};}finally{await client.query('rollback');}};
 try{
  await c.query("create role source_owner superuser;create role reader;create role inherited_reader;grant reader to inherited_reader;create sequence public.sample_seq;create table public.sample_table(id int);create schema extensions;set role source_owner;create extension \"uuid-ossp\" with schema extensions;reset role");
  await assert.rejects(cat.securityDetails(c,objects),/READ_ONLY_DIAGNOSTIC_REQUIRED/);
  const before=await capture(c),seq=before.catalog.relations.find(r=>r.name==='sample_seq');
  assert.deepEqual(seq.grants.map(g=>g.privilege).sort(),['SELECT','UPDATE','USAGE']);assert(before.detail.objects[0].acl_is_null);
  await c.query('grant usage on sequence public.sample_seq to reader;grant select on public.sample_table to reader');const granted=await capture(c);
  assert.throws(()=>cat.compare(before.catalog,granted.catalog),/CATALOG_CHANGED/);
  const effective=(report,name,role,privilege)=>report.detail.objects.find(o=>o.name===name).effective.find(e=>e.role===role&&e.privilege===privilege).allowed;
  assert(effective(granted,'sample_seq','reader','USAGE'));assert(effective(granted,'sample_seq','inherited_reader','USAGE'));assert(!effective(before,'sample_seq','reader','USAGE'));
  const tableRead=granted.detail.objects.find(o=>o.name==='sample_table').effective.find(e=>e.role==='reader'&&e.privilege==='SELECT');assert(tableRead.allowed);assert.equal(tableRead.grantable,false);
  await c.query('revoke usage on sequence public.sample_seq from reader');const revoked=await capture(c);assert(!effective(revoked,'sample_seq','reader','USAGE'));assert.throws(()=>cat.compare(granted.catalog,revoked.catalog));
  await c.query('alter sequence public.sample_seq owner to source_owner');const ownerChanged=await capture(c);assert.throws(()=>cat.compare(revoked.catalog,ownerChanged.catalog),/CATALOG_CHANGED/);assert.equal(ownerChanged.detail.objects[0].owner,'source_owner');
  // Standard pg_dump intentionally recreates extension members under the
  // restoring role; this must remain visible and fail strict comparison.
  const dump=docker.run(['exec',x.name,'pg_dump','-h','/tmp','-U','supabase_admin','-Fc','postgres']);
  try{y=await docker.create(image);d=y.client();await d.query('create role source_owner superuser;create role reader;create role inherited_reader;grant reader to inherited_reader');await d.end();d=null;docker.run(['exec','-i',y.name,'pg_restore','-h','/tmp','-U','supabase_admin','--single-transaction','--exit-on-error','-d','postgres'],dump);d=y.client();const restored=await capture(d),original=ownerChanged.detail.objects.find(o=>o.kind==='function'),clone=restored.detail.objects.find(o=>o.kind==='function');assert.equal(original.extension.name,'uuid-ossp');assert.equal(clone.extension.name,'uuid-ossp');assert.equal(original.owner,'source_owner');assert.equal(clone.owner,'supabase_admin');assert.throws(()=>cat.compare(ownerChanged.catalog,restored.catalog),/CATALOG_CHANGED/);
   fs.writeFileSync(evidence,JSON.stringify({pass:true,checks:[{name:'native sequence fallback',pass:true},{name:'explicit grant changes blocked',pass:true},{name:'effective inherited privileges retained',pass:true},{name:'revoke changes blocked',pass:true},{name:'owner changes blocked',pass:true},{name:'extension restore ownership drift detected, never normalized',pass:true},{name:'diagnostic requires READ ONLY',pass:true}],network:'none',production_connections:0,production_writes:0,original,clone},null,2));
  }finally{dump.fill(0);}
 }finally{if(d)await d.end();if(y)docker.remove(y.name);await c.end();docker.remove(x.name);}
 console.log(JSON.stringify({pass:true,evidence}));
});
