'use strict';
// Reproduce only against the versioned 0065 disposable fixture. Never connects remotely.
const fs=require('fs');
const migration='supabase/migrations/20261204154059_0066_service_total_pricing.sql';
async function generate(db){
 const get=async name=>(await db.query('select pg_get_functiondef($1::regprocedure) definition,md5(prosrc) digest from pg_proc where oid=$1::regprocedure',[name])).rows[0];
 const recalc=await get('public.recalculate_service_financial(uuid)'),prepare=await get('public.prepare_service_financial()');
 const trigger=(await db.query("select pg_get_triggerdef(oid) definition from pg_trigger where tgrelid='public.service_financials'::regclass and tgname='prepare_service_financials'")).rows[0].definition;
 const triggerUpdate=trigger.replace(' ON public.service_financials ', ', agreed_total_amount, price_input_mode, inclusive_total_amount, tax_policy_id, tax_review_id, tax_point_at ON public.service_financials ');
 if(triggerUpdate===trigger||!trigger.includes('UPDATE OF'))throw Error('Missing pinned financial trigger');
 let calculation=recalc.definition.replace('  v_tax := round(v_taxable * v_financial.tax_rate / 100, 2);',`  if v_financial.price_input_mode='inclusive' then
    if v_taxable<>round(v_financial.inclusive_total_amount/(1+v_financial.tax_rate/100),2) then
      raise exception 'Inclusive price components do not match agreed total.' using errcode='23514';
    end if;
    v_tax := v_financial.inclusive_total_amount-v_taxable;
  else
    v_tax := round(v_taxable * v_financial.tax_rate / 100, 2);
  end if;`);
 if(calculation===recalc.definition)throw Error('Missing pinned calculation');
 let guard=prepare.definition.replace("  if tg_op = 'UPDATE' then",`  if tg_op='INSERT' and (new.price_input_mode<>'exclusive' or new.agreed_total_amount is not null or new.tax_policy_id is not null or new.tax_point_at is not null or new.tax_review_id is not null) then
    raise exception 'Use administrative pricing contracts.' using errcode='42501';
  end if;
  if tg_op='UPDATE' and (new.price_input_mode is distinct from old.price_input_mode or
    new.inclusive_total_amount is distinct from old.inclusive_total_amount or new.tax_policy_id is distinct from old.tax_policy_id or
    new.agreed_total_amount is distinct from old.agreed_total_amount or new.tax_review_id is distinct from old.tax_review_id or new.tax_point_at is distinct from old.tax_point_at) then
    if current_setting('elara.total_pricing',true) is distinct from new.id::text then
      raise exception 'Use administrative pricing contracts.' using errcode='42501';
    end if;
    if old.pricing_status<>'draft' then raise exception 'Finalized price is immutable.' using errcode='23514'; end if;
  end if;
  if tg_op='UPDATE' and old.price_input_mode='inclusive' and
    (new.tax_rate is distinct from old.tax_rate or new.currency_code is distinct from old.currency_code) then
    raise exception 'Inclusive VAT snapshot is immutable.' using errcode='23514';
  end if;
  if tg_op = 'UPDATE' then`);
 const view=(await db.query("select pg_get_viewdef('public.v_integrity_service_financials'::regclass,true) definition")).rows[0].definition;
 // Preserve every existing integrity branch; only the expected tax expression changes.
 const expression=/round\((round\([\s\S]*?financial\.tax_rate[^\n]*?100[^\n]*?), 2\) AS expected_tax_amount/i;
 const match=view.match(expression);if(!match)throw Error('Missing expected tax view expression');
 const inclusiveTax="CASE WHEN financial.price_input_mode='inclusive' THEN financial.inclusive_total_amount-round(financial.inclusive_total_amount/(1+financial.tax_rate/100),2) ELSE "+match[0].replace(/ AS expected_tax_amount$/i,'')+' END';
 // Both tax and expected total repeat the same expression. Replace simultaneously.
 const oldTax=match[0].replace(/ AS expected_tax_amount$/i,'');
 const integrity=view.split(oldTax).join('('+inclusiveTax+')');
 const header=`-- 0066 LOCAL: inclusive service totals, versioned REAL VAT, optional agreed draft.
begin;
set local lock_timeout='8s';
set local statement_timeout='60s';
lock table public.service_financials in share row exclusive mode;
do $pin$ begin
 if not elara_private.operation_scope_enabled() then raise exception 'REAL scope must be enabled'; end if;
 if md5((select prosrc from pg_proc where oid='public.recalculate_service_financial(uuid)'::regprocedure))<>'${recalc.digest}' or
    md5((select prosrc from pg_proc where oid='public.prepare_service_financial()'::regprocedure))<>'${prepare.digest}' then raise exception '0066 dependency drift'; end if;
 if (select md5(pg_get_triggerdef(oid)) from pg_trigger where tgrelid='public.service_financials'::regclass and tgname='prepare_service_financials') is distinct from '${require('crypto').createHash('md5').update(trigger).digest('hex')}' then raise exception '0066 trigger dependency drift';end if;
end $pin$;
`;
 return header+fs.readFileSync('scripts/sql/service-pricing-0066.sql','utf8')+'\n'+guard+';\ndrop trigger prepare_service_financials on public.service_financials;\n'+triggerUpdate+';\n'+calculation+';\ncreate or replace view public.v_integrity_service_financials as\n'+integrity+'\ncommit;\n';
}
if(require.main===module)(async()=>{const path=require('path'),root=process.env.ELARA_PGLITE_ROOT,{PGlite}=require(path.join(root,'@electric-sql/pglite')),{pgcrypto}=require(path.join(root,'@electric-sql/pglite/dist/contrib/pgcrypto.cjs')),{btree_gist}=require(path.join(root,'@electric-sql/pglite/dist/contrib/btree_gist.cjs'));const db=new PGlite({extensions:{pgcrypto,btree_gist}});try{await require('../tests/vehicle-document-0065-harness.cjs').setup(db);fs.writeFileSync(migration,await generate(db));console.log(migration);}finally{await db.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={generate,migration};
