const fs=require('fs'),assert=require('assert/strict'),{randomUUID}=require('crypto'),old=require('./driver-pricing-0067-harness.cjs');
const migration='supabase/migrations/20261205151548_0068_service_edit_acceptance.sql';
async function setup(db){const r=await old.setup(db),a=old.api(db,r),defs=await a.definitions(),finance=await a.noPayments();await db.exec(fs.readFileSync(migration,'utf8'));const after=await a.definitions();for(const d of defs)assert.deepEqual(after.find(x=>x.oid===d.oid),d);assert.deepEqual(await a.noPayments(),finance);return r;}
function api(db,r){const a=old.api(db,r);return {...a,
 editContext:id=>a.call('get_service_edit_context',[id]),
 async edit(id,{version,key=randomUUID(),schedule=null,notes=null,internal=null,reason='Local changed service conditions'}={}){return a.call('admin_edit_service_versioned',[key,id,version||(await a.call('get_service_edit_context',[id])).version,schedule,notes,internal,reason]);},
 async accept(id,context){const c=context||await a.call('get_service_edit_context',[id]);return a.call('accept_driver_service_versioned',[id,c.assignment_id,c.version]);},
 async pending(){await a.claims(r.erick);const s=await a.create('45',randomUUID(),false);await a.call('assign_service',[s.service_id,r.left.driver,r.vehicles[0]]);return s.service_id;}
};}
const cases={
 '0068 unassigned schedule and internal notes; quote/finance unchanged':async(db,r,a)=>{await a.claims(r.erick);const s=await a.create('45',randomUUID(),false),before=await a.noPayments();await a.edit(s.service_id,{schedule:'2099-01-04T22:45:00Z',internal:'Local internal note'});assert.equal(Number((await a.lifecycle(s.service_id)).planned_total),45);assert.deepEqual(await a.noPayments(),before);},
 '0068 pending change preserves history, renews acceptance and blocks old screen and legacy accept':async(db,r,a)=>{const id=await a.pending(),before=await a.editContext(id);await a.edit(id,{schedule:'2099-01-04T22:45:00Z'});const after=await a.editContext(id);assert.notEqual(before.assignment_id,after.assignment_id);assert.notEqual(before.version,after.version);await a.claims(r.left);await a.rejects(()=>a.accept(id,before),'42501');await a.rejects(()=>a.call('accept_driver_service',[id]),'40001');await a.accept(id,after);assert.equal((await a.editContext(id)).assignment_status,'accepted');assert.equal(Number(await a.scalar('select count(*) from service_assignments where service_id=$1',[id])),2);},
 '0068 accepted schedule change requires reason and new acceptance; operational state stays confirmed':async(db,r,a)=>{const id=await a.pending();await a.claims(r.left);await a.accept(id);await a.claims(r.erick);await a.rejects(()=>a.edit(id,{schedule:'2099-01-04T22:45:00Z',reason:''}),'22023');const result=await a.edit(id,{schedule:'2099-01-04T22:45:00Z'});assert.equal(result.renewed,true);assert.equal((await a.editContext(id)).assignment_status,'pending_acceptance');assert.equal(await a.scalar('select operational_status from services where id=$1',[id]),'confirmed');assert.equal(Number(await a.scalar("select count(*) from audit_logs where entity_id=$1 and metadata->>'operation'='service_conditions_edited'",[id])),1);},
 '0068 accepted internal note is minor, leaves assignment accepted and schedule precise':async(db,r,a)=>{const id=await a.pending();await a.claims(r.left);await a.accept(id);await a.claims(r.erick);const before=await a.editContext(id);const result=await a.edit(id,{internal:'Internal only',reason:null});const after=await a.editContext(id);assert.equal(result.renewed,false);assert.equal(after.assignment_id,before.assignment_id);assert.equal(after.assignment_status,'accepted');assert.equal(after.scheduled_start_at,before.scheduled_start_at);},
 '0068 request replay is exact; changed payload and stale editor cannot overwrite':async(db,r,a)=>{const id=await a.pending(),c=await a.editContext(id),opts={version:c.version,key:randomUUID(),notes:'Updated passenger instructions'};const result=await a.edit(id,opts);assert.deepEqual(await a.edit(id,opts),result);await a.rejects(()=>a.edit(id,{...opts,notes:'Different'}),'23505');await a.rejects(()=>a.edit(id,{version:c.version,internal:'Stale overwrite'}),'40001');},
 '0068 initiated and completed services protected; foreign driver and QA cannot use new RPC':async(db,r,a)=>{const s=await a.service('20',false);await a.call('start_driver_service',[s.id]);await a.claims(r.erick);await a.rejects(()=>a.edit(s.id,{notes:'Change after start'}),'23514');await a.claims(r.left);await a.finish(s);await a.claims(r.erick);await a.rejects(()=>a.edit(s.id,{notes:'Change after completion'}),'23514');const id=await a.pending();await a.claims(r.right);await a.rejects(()=>a.editContext(id),'42501');const qa=await a.scalar("select row_id from elara_private.operation_origin where table_name='services' and origin='qa' limit 1");await a.claims(r.erick);await a.rejects(()=>a.edit(qa,{version:'test'}),'23503');},
 '0068 rollback when audit fails restores service and previous assignment':async(db,r,a)=>{const id=await a.pending(),before=await a.editContext(id);await db.exec("create function public.local_0068_audit_failure() returns trigger language plpgsql as $$begin if new.metadata->>'operation'='service_conditions_edited' then raise exception 'Local audit failure';end if;return new;end$$;create trigger local_0068_audit_failure before insert on audit_logs for each row execute function public.local_0068_audit_failure()");await a.rejects(()=>a.edit(id,{notes:'Change to roll back'}),'P0001');assert.deepEqual(await a.editContext(id),before);},
 '0068 legacy accepted external notes cannot silently retain acceptance; grants are restricted':async(db,r,a)=>{const id=await a.pending();await a.claims(r.left);await a.accept(id);await a.claims(r.erick);await a.rejects(()=>a.call('update_service',[id,null,'Changed silently',null]),'23514');for(const t of ['service_edit_revisions','service_edit_receipts','service_accept_tickets'])assert.equal(await a.scalar("select has_table_privilege('authenticated',$1,'SELECT,INSERT,UPDATE,DELETE')",['elara_private.'+t]),false);assert.equal(await a.scalar("select has_function_privilege('anon','public.get_service_edit_context(uuid)','EXECUTE')"),false);}
};
cases['0068 rejection and reassignment preserve ended history and force the new driver to accept']=async(db,r,a)=>{
 const id=await a.pending();await a.claims(r.left);const c=await a.editContext(id);
 await a.call('reject_service_assignment',[c.assignment_id,'Local rejection reason']);
 await a.claims(r.erick);await a.call('reassign_service',[id,r.right.driver,r.vehicles[0],'Local reassignment reason',true]);
 await a.claims(r.left);await a.rejects(()=>a.editContext(id),'42501');await a.claims(r.right);await a.accept(id);
 assert.equal((await a.editContext(id)).assignment_status,'accepted');
};
cases['0068 authenticated admin and own driver use the new RPCs with no direct private-table privilege']=async(db,r,a)=>{
 const id=await a.pending();await db.exec('set local role authenticated');
 try{await a.edit(id,{notes:'Authorized service instructions'});}finally{await db.exec('reset role');}
 await a.claims(r.left);await db.exec('set local role authenticated');
 try{await a.accept(id);}finally{await db.exec('reset role');}
 assert.equal((await a.editContext(id)).assignment_status,'accepted');
};
cases['0068 renewed assignment retains exclusive vehicle occupation at start']=async(db,r,a)=>{
 const first=await a.service('20',false),second=await a.service('20',false,r.right);
 await a.claims(r.erick);await a.edit(second.id,{notes:'Review updated transfer instructions'});
 await a.claims(r.right);await a.accept(second.id);await a.claims(r.left);await a.call('start_driver_service',[first.id]);
 await a.claims(r.right);await a.rejects(()=>a.call('start_driver_service',[second.id]),'23514');
 assert.equal(Number(await a.scalar('select count(*) from elara_private.vehicle_service_occupancies where released_at is null')),1);
};
module.exports={setup,api,cases:{...old.cases,...cases},migration};
