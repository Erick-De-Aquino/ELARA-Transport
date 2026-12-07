const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const {setup:base,uuid,fixtureRows,settle}=require('./services-presentation-harness.cjs');
function setup({handler,empty=false,view='servicios'}={}){
 const h=base({rows:fixtureRows(1)}),{window,document,context}=h,calls=[];
 window.location={hash:'#'+view};let user={id:uuid(900),appSessionId:'original'},role='administrativo';
 window.ElaraAuth={getCurrentUser:()=>user,getActiveContext:()=>role};
 for(const v of document.querySelectorAll('.view'))v.hidden=v.id!==view;
 const proto=window.HTMLElement.prototype;
 Object.defineProperty(proto,'elements',{configurable:true,get(){return Object.fromEntries([...this.querySelectorAll('[name]')].map(e=>[e.name,e]));}});
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this.querySelector('option[selected]')?.value||'';},set(v){for(const o of this.querySelectorAll('option'))o.toggleAttribute('selected',o.value===v);}});
 proto.checkValidity=function(){return !this.hasAttribute('required')||Boolean(this.value);};proto.reportValidity=proto.checkValidity;
 proto.focus=function(){Object.defineProperty(this.ownerDocument,'activeElement',{configurable:true,value:this});};
 context.FormData=class{constructor(f){this.rows=[...f.querySelectorAll('[name]')].filter(e=>!e.disabled&&(!['radio','checkbox'].includes(e.type)||e.checked)).map(e=>[e.name,e.value]);}[Symbol.iterator](){return this.rows[Symbol.iterator]();}};
 window.ElaraSupabase.client.rpc=async(name,args)=>{if(['get_initial_service_assignment_options','get_service_assignment_warnings'].includes(name))return {data:[]};calls.push({name,args:JSON.parse(JSON.stringify(args))});if(handler)return handler(name,args,h);assert.equal(name,'admin_create_individual_customer');
 const customer_id=uuid(990),person_id=uuid(991);h.tables.persons.push({id:person_id,first_name:args.p_first_name,last_name:args.p_last_name,status:'active'});h.tables.customers.push({id:customer_id,person_id,customer_type:'individual',status:'new',human_code:'CL-LOCAL'});
 return {data:[{person_id,customer_id,customer_human_code:'CL-LOCAL',status:'new'}]};};
 if(empty)h.tables.customers=[];
 vm.runInContext(fs.readFileSync('src/js/catalog-admin.js','utf8'),context);
 const source=fs.readFileSync('src/js/services.js','utf8');vm.runInContext(source.slice(source.indexOf('async function serviceAdminOpen('),source.indexOf('async function serviceAdminSubmit(')),context);
 let listRefresh=0;window.ElaraCatalogAdmin.attach('customers',async()=>{listRefresh++;throw Error('Must not navigate to Clientes');});
 const wizard=document.getElementById('new-service-modal'),customer=document.getElementById('new-customer-modal');
 const open=async()=>{await window.ElaraServiceAdmin.open('create');const f=wizard.querySelector('form');
 for(const [name,value]of Object.entries({serviceType:'transfer',schedule:'2099-01-01T10:00',originAddress:'Full origin',origin:'Origin name',destinationAddress:'Full destination',destination:'',notes:'Original route',passenger:'Passenger',phone:'+3400'}))f.elements[name].value=value;
 for(let i=0;i<2;i++){h.click(f.querySelector('[data-create-add-stop]'));const row=[...f.querySelectorAll('[data-create-stop]')].at(-1);row.querySelector('[data-stop-address]').value='Stop address '+i;row.querySelector('[data-stop-label]').value=i?'Optional place':'';}
 h.click(f.querySelector('[data-create-toggle="2"]'));return f;};
 const create=async()=>{h.click(wizard.querySelector('[data-create-customer]'));await settle();await settle();};
 const fill=(values={firstName:'Local',lastName:'Customer'})=>{const f=customer.querySelector('form');for(const [k,v]of Object.entries(values))f.elements[k].value=v;return f;};
 const submit=()=>customer.querySelector('form').onsubmit({preventDefault(){}});
 const close=()=>h.click(customer.querySelector('[data-catalog-close]'));
 return {...h,window,calls,wizard,customer,open,create,fill,submit,close,setRole:v=>role=v,setUser:v=>user=v,listRefresh:()=>listRefresh};
}
const draft=f=>JSON.stringify({key:f.dataset.requestKey,fields:[...f.querySelectorAll('[name]')].filter(e=>e.name!=='customerId').map(e=>[e.name,e.value]),stops:[...f.querySelectorAll('[data-create-stop]')].map(e=>[e.querySelector('[data-stop-address]').value,e.querySelector('[data-stop-label]').value])});
test('real button opens the original form; cancel, Escape and backdrop preserve the exact wizard DOM and itinerary',async()=>{
 const h=setup(),f=await h.open(),before=draft(f);f.querySelector('.wizard').scrollTop=123;
 for(const how of ['button','escape','backdrop']){await h.create();assert.equal(h.customer.hidden,false);assert.equal(h.wizard.hasAttribute('inert'),true);assert.ok(h.customer.querySelector('#new-customer-form'));assert.equal(h.customer.style.zIndex,'21');
 if(how==='button')h.close();else if(how==='escape')h.customer.onkeydown({key:'Escape',stopPropagation(){}});else h.click(h.customer);
 assert.equal(h.customer.hidden,true);assert.equal(h.wizard.hidden,false);assert.equal(h.wizard.hasAttribute('inert'),false);assert.equal(h.wizard.querySelector('form'),f);assert.equal(draft(f),before);assert.equal(f.querySelector('.wizard').scrollTop,123);assert.equal(h.document.activeElement,f.querySelector('[data-create-customer]'));}
 assert.equal(h.calls.length,0);assert.equal(h.listRefresh(),0);
});
for(const view of ['servicios','dashboard'])test('confirmed customer UUID is selected in Paso 2 without rebuilding the service: '+view,async()=>{
 const h=setup({view}),f=await h.open(),before=draft(f);await h.create();h.fill();await h.submit();
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].name,'admin_create_individual_customer');assert.equal(h.customer.hidden,true);assert.equal(h.wizard.hidden,false);assert.equal(f.elements.customerId.value,uuid(990));assert.match(f.querySelector('[data-create-customer-selected]').textContent,/Local Customer/);
 assert.ok(f.querySelector('[data-create-step="2"].wizard-step--active'));assert.equal(draft(f),before);assert.equal(h.listRefresh(),0);assert.equal(h.window.location.hash,'#'+view);
});
test('first eligible client enables the previously disabled service submit; uncertainty lock stays protected',async()=>{
 const h=setup({empty:true}),f=await h.open(),submit=f.querySelector('[type=submit]');assert.equal(submit.disabled,true);await h.create();h.fill();await h.submit();assert.equal(submit.disabled,false);
 submit.dataset.keepDisabled='true';submit.disabled=true;await h.create();h.fill();await h.submit();assert.equal(submit.disabled,true);
});
test('validation, QA and server rejection never select a customer or announce creation',async()=>{
 const h=setup({handler:async()=>({error:{code:'23505',message:'PRIVATE_SERVER_DETAIL'}})}),f=await h.open(),before=f.elements.customerId.value;await h.create();await h.submit();assert.equal(h.calls.length,0);
 h.fill({firstName:'Local',lastName:'Test',email:'invalid'});await h.submit();assert.equal(h.calls.length,0);
 h.fill({email:'',notes:'qa_run=isolated'});await h.submit();assert.equal(h.calls.length,0);
 h.fill({notes:''});await h.submit();assert.equal(h.calls.length,1);assert.equal(h.customer.hidden,false);assert.match(h.customer.textContent,/23505/);assert.doesNotMatch(h.customer.textContent,/PRIVATE_SERVER_DETAIL/);assert.equal(f.elements.customerId.value,before);h.close();assert.equal(h.wizard.hidden,false);
});
test('double clicks and simultaneous submits send exactly one request; late success after cancel stays unselected',async()=>{
 let release;const h=setup({handler:async()=>{await new Promise(r=>release=r);return {data:[{person_id:uuid(991),customer_id:uuid(990),customer_human_code:'CL-LOCAL',status:'new'}]};}}),f=await h.open();await h.create();h.fill();const p=h.submit();await settle();await h.submit();h.click(f.querySelector('[data-create-customer]'));assert.equal(h.calls.length,1);h.close();release();await p;assert.notEqual(f.elements.customerId.value,uuid(990));assert.equal(h.wizard.hidden,false);assert.equal(h.customer.hidden,true);
});
test('a confirmed creation with failed refresh retries reads only, then selects the same UUID',async()=>{
 const h=setup(),f=await h.open();await h.create();h.fill();const op=h.window.ElaraOperationalData,load=op.loadIdentity;let n=0;
 h.window.ElaraOperationalData={...op,loadIdentity:async()=>{if(++n===2)throw Error('Read failed');return load();}};
 await h.submit();assert.equal(h.calls.length,1);assert.match(h.customer.textContent,/actualizaci/);assert.equal(h.customer.hidden,false);await h.submit();assert.equal(h.calls.length,1);assert.equal(h.customer.hidden,true);assert.equal(f.elements.customerId.value,uuid(990));
});
test('uncertain response is never replayed on reopen; explicit retry retains UUID and payload',async()=>{
 let first=true;const h=setup({handler:async(name,args,h)=>{if(first){first=false;h.tables.persons.push({id:uuid(991),first_name:args.p_first_name,last_name:args.p_last_name,status:'active'});h.tables.customers.push({id:uuid(990),person_id:uuid(991),customer_type:'individual',status:'new'});throw Error('Lost committed response');}return {data:[{person_id:uuid(991),customer_id:uuid(990),customer_human_code:'CL-LOCAL',status:'new'}]};}}),f=await h.open(),before=draft(f);
 await h.create();h.fill();await h.submit();assert.equal(h.calls.length,1);assert.match(h.customer.textContent,/incierto/);assert.notEqual(f.elements.customerId.value,uuid(990));h.close();await h.create();assert.equal(h.calls.length,1);assert.equal(h.customer.querySelector('[name=firstName]').disabled,true);
 await h.submit();assert.deepEqual(h.calls[0],h.calls[1]);assert.equal(f.elements.customerId.value,uuid(990));assert.equal(draft(f),before);assert.equal(h.tables.customers.filter(c=>c.id===uuid(990)).length,1);
});
test('the same embedded form also preserves the existing company contract and selection by UUID',async()=>{
 const h=setup({handler:async(name,args,h)=>{assert.equal(name,'admin_create_company_customer');h.tables.companies.push({id:uuid(992),legal_name:args.p_legal_name,status:'active'});h.tables.customers.push({id:uuid(990),company_id:uuid(992),customer_type:'company',status:'new'});return {data:[{customer_id:uuid(990),company_id:uuid(992),customer_human_code:'EMP-000001',company_status:'active',customer_status:'new',contact_person_id:null,company_contact_id:null}]};}});
 h.window.ElaraSupabase.client.supabaseUrl='http://127.0.0.1:54421';h.window.ElaraSupabase.getPublicConfig=()=>({url:'http://127.0.0.1:54421'});
 const f=await h.open(),before=draft(f);await h.create();h.customer.querySelector('[data-customer-type=company]').onclick();h.fill({legalName:'Embedded company',taxId:'LOCAL-123'});await h.submit();
 assert.equal(h.customer.hidden,true);assert.equal(f.elements.customerId.value,uuid(990));assert.equal(draft(f),before);assert.equal(h.calls.length,1);
});
for(const change of ['session','role','route'])test('invalid '+change+' never restores a wizard or selects a late customer',async()=>{
 let release;const h=setup({handler:async()=>{await new Promise(r=>release=r);return {data:[{person_id:uuid(991),customer_id:uuid(990),customer_human_code:'CL-LATE',status:'new'}]};}}),f=await h.open();await h.create();h.fill();const p=h.submit();await settle();
 if(change==='session')h.setUser({id:uuid(900),appSessionId:'replacement'});else if(change==='role')h.setRole('conductor');else h.window.location.hash='#clientes';
 h.window.dispatchEvent(new h.window.Event(change==='route'?'hashchange':'elara:auth-session-updated'));release();await p;assert.equal(h.customer.hidden,true);assert.equal(h.wizard.hidden,true);assert.equal(h.wizard.hasAttribute('inert'),false);assert.notEqual(f.elements.customerId.value,uuid(990));
});
test('non administrative user cannot open creation; repeated openings do not duplicate IDs or handlers',async()=>{
 const h=setup(),f=await h.open();h.setRole('conductor');await h.create();assert.equal(h.customer.hidden,true);assert.equal(h.calls.length,0);h.setRole('administrativo');
 for(let i=0;i<5;i++){await h.create();const ids=[...h.document.querySelectorAll('[id]')].map(e=>e.id);assert.equal(new Set(ids).size,ids.length);h.close();}await h.create();h.fill();await h.submit();assert.equal(h.calls.length,1);assert.equal(h.wizard.querySelector('form'),f);
});
test('isolated REAL PostgreSQL creation uses 0048 once, selects its actual UUID and leaves services/finances unchanged',async()=>{
 const path=require('path'),root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));
 const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{
 const backend=require('./driver-cash-auto-0061-harness.cjs'),r=await backend.setup(db),a=backend.api(db,r);await backend.install(db,a);await db.exec('begin');await a.claims(r.erick);
 const protectedTables=['services','service_locations','service_financials','service_payments','cash_accounts','cash_movements','receivables','settlements','auth.users','user_roles','user_driver_links'];
 const snapshot=async()=>Object.fromEntries(await Promise.all(protectedTables.map(async t=>[t,await a.rows(`select to_jsonb(t) row from ${t} t order by to_jsonb(t)::text`)])));const before=await snapshot();let saved;
 const h=setup({handler:async(name,v)=>{assert.equal(name,'admin_create_individual_customer');await db.exec('set local role authenticated');try{const rows=await a.rows('select * from public.admin_create_individual_customer($1,$2,$3,$4,$5,$6,$7)',[v.p_request_id,v.p_first_name,v.p_last_name,v.p_phone,v.p_email,v.p_notes,v.p_internal_notes]);saved=rows[0];return {data:rows};}finally{await db.exec('reset role');}}});
 const op=h.window.ElaraOperationalData;h.window.ElaraOperationalData={...op,loadIdentity:async()=>{for(const t of ['persons','companies','customers'])h.tables[t]=await a.rows(`select * from elara_scoped.${t}`);await op.loadIdentity();}};
 const f=await h.open(),draftBefore=draft(f);await h.create();h.fill({firstName:'Isolated real',lastName:'Customer'});await h.submit();
 assert.equal(h.customer.hidden,true,h.customer.querySelector('[data-catalog-status]')?.textContent+JSON.stringify(h.calls));assert.equal(f.elements.customerId.value,saved.customer_id);assert.equal(draft(f),draftBefore);assert.equal(h.calls.length,1);
 assert.equal(await a.scalar("select origin from elara_private.operation_origin where table_name='customers' and row_id=$1",[saved.customer_id]),'real');assert.deepEqual(await snapshot(),before);
 await db.exec('set local role authenticated');assert.equal(Number(await a.scalar('select count(*) from customers where id=$1',[saved.customer_id])),1);assert.equal(Number(await a.scalar('select count(*) from customers where id=(select customer_id from services where id=$1)',[r.qaService])),0);await db.exec('reset role');await db.exec('rollback');
 }finally{await db.close();}
});
module.exports={setup,draft};
