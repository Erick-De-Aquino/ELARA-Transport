'use strict';
// Read-only catalog verification, shared by the controlled installer and isolated tests.
const assert=require('node:assert/strict');
const identity=i=>`${i.schemaname}.${i.tablename}.${i.indexname}`;
const inventory=async c=>(await c.query("select schemaname,tablename,indexname,indexdef from pg_indexes where schemaname in('public','elara_private') order by 1,2,3")).rows;
const removed=new Set(['public.driver_vehicle_assignments.driver_vehicle_assignments_one_active_per_driver_idx','public.driver_vehicle_assignments.driver_vehicle_assignments_one_active_per_vehicle_idx']);
const additions=[
 ['public','driver_vehicle_assignments','driver_vehicle_assignments_one_active_pair_idx',"CREATE UNIQUE INDEX driver_vehicle_assignments_one_active_pair_idx ON public.driver_vehicle_assignments USING btree (driver_id, vehicle_id) WHERE (status = 'active'::text)"],
 ['elara_private','vehicle_service_occupancies','vehicle_service_occupancies_pkey','CREATE UNIQUE INDEX vehicle_service_occupancies_pkey ON elara_private.vehicle_service_occupancies USING btree (id)'],
 ['elara_private','vehicle_service_occupancies','vehicle_occupancy_one_active_vehicle','CREATE UNIQUE INDEX vehicle_occupancy_one_active_vehicle ON elara_private.vehicle_service_occupancies USING btree (operation_scope, vehicle_id) WHERE (released_at IS NULL)'],
 ['elara_private','vehicle_service_occupancies','vehicle_occupancy_one_active_service','CREATE UNIQUE INDEX vehicle_occupancy_one_active_service ON elara_private.vehicle_service_occupancies USING btree (service_id) WHERE (released_at IS NULL)']
].map(([schemaname,tablename,indexname,indexdef])=>({schemaname,tablename,indexname,indexdef}));
async function verifyIndexes(c,before){
 const after=await inventory(c),added=new Set(additions.map(identity));
 assert.deepEqual(after.filter(i=>!added.has(identity(i))),before.filter(i=>!removed.has(identity(i))),'UNRELATED_INDEX_CHANGED');
 assert.ok(!after.some(i=>removed.has(identity(i))),'OLD_LINK_INDEX_REMAINS');
 assert.equal(after.filter(i=>added.has(identity(i))).length,4,'INDEX_SET');
 for(const expected of additions)assert.deepEqual(after.find(i=>identity(i)===identity(expected)),expected,'INDEX_DEFINITION_'+expected.indexname);
 const names=additions.map(i=>`${i.schemaname}.${i.indexname}`);
 const rows=(await c.query("select n.nspname schema,t.relname table_name,x.relname index_name,i.indisprimary,i.indisunique,i.indisvalid,i.indisready,i.indimmediate,i.indnatts,i.indnkeyatts,pg_get_indexdef(i.indexrelid) definition,p.conname,p.contype,p.convalidated,p.condeferrable,p.condeferred,pg_get_constraintdef(p.oid) constraint_definition from pg_index i join pg_class x on x.oid=i.indexrelid join pg_class t on t.oid=i.indrelid join pg_namespace n on n.oid=t.relnamespace left join pg_constraint p on p.conindid=i.indexrelid and p.contype='p' where i.indexrelid=any($1::regclass[]) order by 1,2,3",[names])).rows;
 assert.equal(rows.length,4,'INDEX_CATALOG_COUNT');
 assert.ok(rows.every(i=>i.indisunique&&i.indisvalid&&i.indisready&&i.indimmediate),'INVALID_UNIQUENESS');
 const pk=rows.find(i=>i.index_name==='vehicle_service_occupancies_pkey');
 assert.ok(pk&&pk.schema==='elara_private'&&pk.table_name==='vehicle_service_occupancies'&&pk.indisprimary&&pk.indnatts===1&&pk.indnkeyatts===1&&pk.conname==='vehicle_service_occupancies_pkey'&&pk.contype==='p'&&pk.convalidated&&!pk.condeferrable&&!pk.condeferred&&pk.constraint_definition==='PRIMARY KEY (id)','OCCUPANCY_PRIMARY_KEY_MISMATCH');
 assert.ok(rows.filter(i=>i!==pk).every(i=>!i.indisprimary&&i.contype===null),'UNEXPECTED_PRIMARY_KEY');
 return rows;
}
module.exports={inventory,verifyIndexes};
