'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const core=require('./core.cjs');
function scope(m){const value=m.scope||'mixed';assert(['frontend','backend','mixed'].includes(value),'PUBLICATION_SCOPE_REQUIRED');return value;}
const hasDatabase=m=>scope(m)!=='frontend',hasFrontend=m=>scope(m)!=='backend';
function actions(m){return [...(hasDatabase(m)?['backup','migrate']:[]),'commit','push',...(hasFrontend(m)?['deploy']:[])];}
function packagePolicy(root,m){assert(m.package&&/^[a-f0-9]{64}$/.test(m.package.sha256)&&Number.isInteger(m.package.resources)&&m.package.resources>0,'PACKAGE_PIN');assert(m.package.output.startsWith('dist/'),'DIST_PACKAGE_REQUIRED');core.safePath(root,m.package.output);}
function workflow(root,m){const cfg=JSON.parse(fs.readFileSync(path.join(root,'scripts/pages-package.json'))),text=fs.readFileSync(path.join(root,'.github/workflows/pages.yml'),'utf8');const section=text.split('    paths:')[1]?.split('  workflow_dispatch:')[0];assert(section,'WORKFLOW_LITERAL_PATHS_REQUIRED');const actual=[...section.matchAll(/^\s+- '([^']+)'\s*$/gm)].map(x=>x[1]).sort(),expected=[...cfg.include.map(x=>'src/'+x),'scripts/pages-package.json','scripts/package-pages.cjs'].sort();assert.deepEqual(actual,expected,'WORKFLOW_PACKAGE_DEPENDENCIES_DIVERGED');assert(text.includes('workflow_dispatch:')&&text.includes('confirm_deploy')&&text.includes("refs/heads/main"),'MANUAL_MAIN_CONFIRMATION_REQUIRED');assert.equal(m.deployment.workflow_path,'.github/workflows/pages.yml','WORKFLOW_PATH');return {pass:true,paths:actual.length};}
function frontendPolicy(root,m){
  for(const key of ['migration','backup','auth','limits','checks','requiredFunctions','appendedColumns','newTables'])assert(!Object.hasOwn(m,key),'FRONTEND_DATABASE_SCOPE_FORBIDDEN '+key);
  assert.deepEqual(Object.keys(m.target).sort(),['project'],'FRONTEND_DATABASE_TARGET_FORBIDDEN');
  assert(Array.isArray(m.artifacts)&&m.artifacts.length>0&&Array.isArray(m.dependencies),'EXPLICIT_SCOPE_REQUIRED');
  const allowed=/^(?:src\/|scripts\/publication(?:\.cjs$|\/)|scripts\/qa\/[a-z0-9-]+(?:\.cjs|\.json)$|tests\/|docs\/|AGENTS\.md$)/;
  const included=new Set(JSON.parse(fs.readFileSync(path.join(root,'scripts/pages-package.json'))).include.map(x=>'src/'+x));
  for(const a of m.artifacts){assert(allowed.test(a.file)&&!a.file.endsWith('.sql')&&!/(?:^|\/)(?:supabase|migrations|functions|credentials)(?:\/|\.)/.test(a.file),'FRONTEND_ARTIFACT_OUT_OF_SCOPE '+a.file);if(a.file.startsWith('src/'))assert(included.has(a.file),'UNPACKAGED_FUNCTIONAL_ARTIFACT');core.pin(root,a);}
  for(const d of m.dependencies)core.pin(root,d);
  packagePolicy(root,m);assert(m.baseline&&/^\d{14}$/.test(m.baseline.version),'BACKEND_BASELINE_REQUIRED');
  const compatibility=JSON.parse(fs.readFileSync(core.pin(root,m.compatibility),'utf8'));
  assert(compatibility.pass===true&&compatibility.project===m.target.project&&compatibility.version===m.baseline.version,'BACKEND_COMPATIBILITY_REQUIRED');
  const published=JSON.parse(fs.readFileSync(core.pin(root,compatibility.publication),'utf8'));
  assert(published.conclusion==='PUBLICADO Y VERIFICADO'&&published.migration===m.baseline.version&&published.committed===true&&/^[a-f0-9]{40}$/.test(published.commit),'PUBLISHED_BACKEND_PROOF_REQUIRED');
  assert(Array.isArray(compatibility.backend_sources)&&compatibility.backend_sources.some(p=>p.file.startsWith('supabase/migrations/'+m.baseline.version+'_')&&p.file.endsWith('.sql')),'BACKEND_SOURCE_PINS_REQUIRED');for(const p of compatibility.backend_sources)core.pin(root,p);
  assert(Array.isArray(compatibility.evidence)&&compatibility.evidence.length>0,'COMPATIBILITY_TESTS_REQUIRED');for(const p of compatibility.evidence){const r=JSON.parse(fs.readFileSync(core.pin(root,p),'utf8'));assert(r.pass===true,'FAILED_COMPATIBILITY_EVIDENCE');}
  return {pass:true,version:m.baseline.version,proof:'hash-bound published backend and isolated compatibility evidence',live_database_query:false,published_commit:published.commit};
}
function backendGitUnchanged(root,m,proof,exec=cp.execFileSync){
  const git=args=>exec('git',args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:15000}).trim();
  git(['merge-base','--is-ancestor',proof.published_commit,m.git.base_commit]);
  assert.equal(git(['diff','--name-only',proof.published_commit,m.git.base_commit,'--','supabase']),'','BACKEND_CHANGED_SINCE_PUBLISHED_PROOF');
  const compatibility=JSON.parse(fs.readFileSync(core.pin(root,m.compatibility),'utf8'));for(const p of compatibility.backend_sources){const b=exec('git',['show',m.git.base_commit+':'+p.file],{cwd:root,windowsHide:true});assert.equal(core.sha(b),p.sha256,'COMMITTED_BACKEND_PIN_CHANGED');}
  return {...proof,baseline_commit:m.git.base_commit};
}
module.exports={scope,hasDatabase,hasFrontend,actions,packagePolicy,workflow,frontendPolicy,backendGitUnchanged};
