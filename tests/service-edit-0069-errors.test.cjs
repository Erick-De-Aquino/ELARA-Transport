const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),{createRequire}=require('module'),path=require('path');
const source=fs.readFileSync('src/js/services.js','utf8'),ctx={};vm.createContext(ctx);
vm.runInContext(source.slice(source.indexOf('function serviceAdminErrorMessage('),source.indexOf('async function serviceAdminSubmit(')),ctx);
for(const code of ['23514','40001','40P01','22023','42501','28000','23503','23505','XX000','PGRST202'])test('domain error '+code+' never exposes SQLSTATE, PostgreSQL text, hints or details',()=>{
 const text=ctx.serviceAdminErrorMessage({code,message:'Services require an accepted assignment before confirmation. SQLSTATE internal table secret',details:'private detail',hint:'private hint'});
 assert.doesNotMatch(text,/23514|40001|PostgreSQL|SQLSTATE|secret|private|Services require|XX000|PGRST/);
 if(code==='23514')assert.match(text,/estado de la asignación necesita actualizarse/);
});
test('known rollback, confirmed save and uncertain response are distinguished truthfully',()=>{
 assert.match(ctx.serviceAdminErrorMessage({code:'23514',message:'Service cannot be edited.'}),/No se han aplicado modificaciones/);
 const uncertain=ctx.serviceAdminErrorMessage({remoteCommitted:true,message:'SQLSTATE secret'});assert.match(uncertain,/No se puede confirmar/);assert.doesNotMatch(uncertain,/No se han aplicado|secret/);
 const committed=ctx.serviceAdminErrorMessage({message:'private query'},{committed:true});assert.match(committed,/se ha guardado/);assert.doesNotMatch(committed,/No se han aplicado|private/);
 assert.equal(ctx.serviceAdminErrorMessage(Error('Completa el motivo.')),'Completa el motivo.');
 assert.doesNotMatch(ctx.serviceAdminErrorMessage(Error('SQLSTATE secret'),{loading:true}),/SQLSTATE|secret/);
});
// Reuse the real modal's existing local fixture setup without registering its tests.
const fixtureSource=fs.readFileSync('tests/service-assignment-presentation.test.cjs','utf8');
const setup=Function('require',fixtureSource.slice(0,fixtureSource.indexOf('\ntest('))+'\nreturn setup;')(createRequire(path.resolve('tests/service-assignment-presentation.test.cjs')));
const {uuid}=require('./services-presentation-harness.cjs');
test('actual edit form presents deferred 23514 as a rolled-back domain error, with no automatic retry',async()=>{
 const h=setup(()=>({error:{code:'23514',message:'Services require an accepted assignment before confirmation.',details:'private detail',hint:'private hint'}}));
 await h.window.ElaraServiceAdmin.open('update',uuid(1));const f=h.modal.querySelector('form');f.elements.serviceTime.value='10:00';
 await h.context.serviceAdminSubmit(f,'update',uuid(1),h.modal);assert.equal(h.writes.length,1);
 const text=f.querySelector('[data-service-admin-result]').textContent;assert.match(text,/No se han aplicado modificaciones/);assert.doesNotMatch(text,/23514|Services require|private/);assert.equal(h.modal.hidden,false);
});
test('actual uncertain response is not a rollback; Enter/direct submit cannot resend it',async()=>{
 const h=setup(()=>{throw Error('SQLSTATE secret transport');});await h.window.ElaraServiceAdmin.open('update',uuid(1));const f=h.modal.querySelector('form');
 await h.context.serviceAdminSubmit(f,'update',uuid(1),h.modal);assert.equal(h.writes.length,1);assert.match(f.querySelector('[data-service-admin-result]').textContent,/No se puede confirmar/);assert.equal(f.querySelector('[type=submit]').disabled,true);
 await h.context.serviceAdminSubmit(f,'update',uuid(1),h.modal);assert.equal(h.writes.length,1);
});
