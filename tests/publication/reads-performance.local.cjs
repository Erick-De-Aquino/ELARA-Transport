'use strict';
// Non-economic session fixtures exist only in a rolled-back network-none test.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const docker=require('../../scripts/publication/docker.cjs'),engine=require('../../scripts/publication/engine.cjs'),cat=require('../../scripts/publication/catalog.cjs'),reads=require('../../scripts/publication/reads.cjs'),timing=require('../../scripts/publication/performance.cjs');
(async()=>{
 const [manifest,stateFile,original,out]=process.argv.slice(2),m=JSON.parse(fs.readFileSync(manifest)),state=JSON.parse(fs.readFileSync(stateFile));
 assert.equal(docker.run(['inspect',state.container,'--format','{{.HostConfig.NetworkMode}}']).toString().trim(),'none');assert(!fs.existsSync(out));fs.mkdirSync(out,{recursive:true});
 const filename=require.resolve('../../scripts/publication/reads.cjs'),legacy=new Module(filename,module);legacy.filename=filename;legacy.paths=module.paths;legacy._compile(fs.readFileSync(original,'utf8'),filename);
 const p=timing.create(path.join(out,'performance.json')),c=p.client(new docker.SocketClient(state.container)),cfg=JSON.parse(fs.readFileSync(m.auth.file)),result={pass:false,production_connections:0,economic_writes:0,fixture:'local session expiry/context only; existing authorized roles; mandatory rollback'};let before;
 try{
  await engine.begin(c,m,false);before=await cat.snapshot(c,[{schema:'public',name:'app_sessions'},{schema:'auth',name:'sessions'}]);
  await c.query("insert into auth.sessions(id,user_id,refresh_token_hmac_key,refresh_token_counter) select s.supabase_session_id,s.auth_user_id,gen_random_uuid()::text,0 from public.app_sessions s join public.app_users u on u.id=s.app_user_id and u.auth_user_id=s.auth_user_id join auth.users au on au.id=s.auth_user_id where s.active_context='administrativo' and s.ended_at is null and u.status='active' and au.deleted_at is null and public.user_has_active_role(u.id,'administrativo') and not exists(select 1 from auth.sessions a where a.id=s.supabase_session_id) order by s.id limit 1");
  await c.query("update public.app_sessions s set expires_at=clock_timestamp()+interval '30 minutes' from auth.sessions a,public.app_users u where a.id=s.supabase_session_id and a.user_id=s.auth_user_id and u.id=s.app_user_id and u.auth_user_id=s.auth_user_id and s.ended_at is null and u.status='active' and (a.not_after is null or a.not_after>clock_timestamp()) and public.user_has_active_role(u.id,s.active_context)");
  const source=await require('../../scripts/publication/security.cjs').capture(c,crypto.randomBytes(32).toString('hex'),cfg);
  p.setStage('original');let at=performance.now();const previous=await legacy.exports.verify(c,source,{authorizationEvidence:true});result.original_ms=performance.now()-at;
  p.setStage('optimized');at=performance.now();const next=await reads.verify(c,source,{authorizationEvidence:true});result.optimized_ms=performance.now()-at;assert.deepEqual(next,previous,'READ_AUTHORIZATION_RESULT_CHANGED');assert(next.reads.length>0,'NATIVE_POSITIVE_CONTEXT_REQUIRED');result.contexts=next.reads.map(r=>r.context);result.denial=next.denial;
  assert(next.reads.some(r=>r.context==='administrativo'&&r.admin&&!r.superadmin));result.administration_equivalent=true;
  await assert.rejects(reads.withContext(c,{auth_user_id:"'; select 1",supabase_session_id:'x'},async()=>{}),/NATIVE_SESSION_ID_REQUIRED/);result.invalid_context_rejected=true;
  result.pass=true;
 }catch(e){result.error={code:e.code||e.name,message:e.message?.split('\n')[0]};}
 finally{try{const r=await c.query('rollback');assert.equal(r.command,'ROLLBACK');await engine.begin(c,m);assert.deepEqual(await cat.snapshot(c,[{schema:'public',name:'app_sessions'},{schema:'auth',name:'sessions'}]),before);await c.query('rollback');result.session_fixture_rolled_back=true;}catch(e){result.pass=false;result.cleanup_error=e.message.split('\n')[0];}finally{await c.end();p.save();fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));}}

 console.log(JSON.stringify({out,...result}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
