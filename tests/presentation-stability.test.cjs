const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {setup}=require('./collaborators-presentation-harness.cjs');
const {settle}=require('./services-presentation-harness.cjs');

test('all route headers are applied before the view onShow, including reload and role changes',()=>{
 const h=setup();h.window.location={hash:'#clientes'};
 for(const file of ['permissions','router'])vm.runInContext(fs.readFileSync('src/js/'+file+'.js','utf8'),h.context);
 let role='superadmin';h.window.ElaraAuth.getActiveContext=()=>role;
 const admin=['dashboard','servicios','clientes','colaboradores','vehiculos','caja','cuentas-por-cobrar','gastos','liquidaciones','reportes','usuarios','configuracion'];
 const driver=['mis-servicios','historial','mis-finanzas','mis-gastos','mis-liquidaciones','mi-perfil'];
 h.context.capture=id=>{
  const [title,summary]=h.op.pageHeader(id);
  assert.equal(h.document.getElementById('page-title').textContent,title);
  assert.equal(h.document.getElementById('page-summary').textContent,summary);
  assert.doesNotMatch(summary,/QA|legacy|0048|mock|MVP/);
 };
 vm.runInContext('for(const [id,route] of Object.entries(routes))route.onShow=()=>capture(id)',h.context);
 for(const nextRole of ['superadmin','conductor','superadmin']){
  role=nextRole;for(const id of role==='conductor'?driver:admin){h.window.location.hash='#'+id;h.window.ElaraRouter.showCurrentRoute();h.window.ElaraRouter.showCurrentRoute();}
 }
});

test('real driver loading never replaces the functional description with a technical header',async()=>{
 let release,started;const ready=new Promise(r=>started=r);let once=true;
 const h=setup({beforeRead:async table=>{if(once&&table==='persons'){once=false;started();await new Promise(r=>release=r);}}});
 const loading=h.show();await ready;
 const summary=h.document.getElementById('page-summary');assert.equal(summary.textContent,h.op.pageHeader('colaboradores')[1]);
 release();await loading;assert.equal(summary.textContent,h.op.pageHeader('colaboradores')[1]);
 assert.doesNotMatch(fs.readFileSync('src/js/catalog-admin.js','utf8'),/Catálogo real · QA\/legacy excluido/);
});

test('driver detail locks only the background and restores it on close and session invalidation',async()=>{
 const h=setup();await h.show();const shell=h.document.querySelector('.app-shell');
 const open=()=>h.panel().querySelector('[data-operational-results]').onclick({target:h.panel().querySelector('[data-operational-driver-id] button')});
 for(let i=0;i<3;i++){
  await open();assert.ok(shell.hasAttribute('inert'));const modal=h.document.getElementById('collaborator-detail-modal');
  assert.equal(modal.hidden,false);assert.equal(modal.querySelector('#collaborator-detail-view').getAttribute('tabindex'),'0');
  modal.onkeydown({key:'Escape',stopPropagation(){}});assert.equal(modal.hidden,true);assert.equal(shell.hasAttribute('inert'),false);
 }
 await open();h.window.ElaraAuth.getCurrentUser=()=>({id:'changed'});h.window.dispatchEvent(new h.window.Event('elara:auth-session-updated'));await settle();
 assert.equal(shell.hasAttribute('inert'),false);assert.equal(h.document.getElementById('collaborator-detail-modal').hidden,true);
});
