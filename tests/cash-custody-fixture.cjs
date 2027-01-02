'use strict';
// Test adapter for the JSON read contract, never a production balance fallback.
module.exports=(tables,p={})=>{
 const cents=v=>BigInt(Math.round(Number(v)*100)),decimal=n=>(n<0n?'-':'')+(n<0n?-n:n)/100n+'.'+String((n<0n?-n:n)%100n).padStart(2,'0');
 const original=tables.custody_rows||tables.v_admin_cash_account_overview.map(a=>({account_id:a.cash_account_id,name:a.name,reference:a.cash_account_id,account_type:a.account_type,status:a.status,currency_code:a.currency_code,book_amount:a.theoretical_balance,pending_amount:a.theoretical_balance,offset_amount:'0.00'}));
 const accounts=original.map(a=>({...a,reserved_amount:a.reserved_amount??'0.00',available_amount:a.available_amount??a.pending_amount}));
 const currencies=[...new Set(accounts.map(a=>a.currency_code))].sort().map(currency_code=>({currency_code,reserved_amount:decimal(accounts.filter(a=>a.currency_code===currency_code&&a.account_type!=='central').reduce((n,a)=>n+cents(a.reserved_amount),0n)),available_amount:decimal(accounts.filter(a=>a.currency_code===currency_code&&a.account_type!=='central').reduce((n,a)=>n+cents(a.available_amount),0n)),central_amount:decimal(accounts.filter(a=>a.currency_code===currency_code&&a.account_type==='central').reduce((n,a)=>n+cents(a.book_amount),0n)),custody_amount:decimal(accounts.filter(a=>a.currency_code===currency_code&&a.account_type!=='central').reduce((n,a)=>n+cents(a.pending_amount),0n))}));
 const custody=accounts.filter(a=>a.account_type!=='central'),search=String(p.p_search||'').trim().toLowerCase(),filtered=custody.filter(a=>!search||`${a.name} ${a.reference}`.toLowerCase().includes(search)).sort((a,b)=>a.name.toLowerCase().localeCompare(b.name.toLowerCase())||a.reference.localeCompare(b.reference)||a.account_id.localeCompare(b.account_id));
 return {contract:'0113',limit:p.p_limit,offset:p.p_offset,total_count:filtered.length,custodian_count:custody.length,currencies,rows:filtered.slice(p.p_offset,p.p_offset+p.p_limit)};
};
