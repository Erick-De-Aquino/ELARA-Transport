const {test}=require('node:test'),assert=require('assert/strict');
const {services,setup}=require('./driver-history-presentation-harness.cjs');
const flat=s=>s.replace(/\u00a0|\u202f/g,' ');
for(const [i,s]of services.entries())test('history preview and detail preserve authorized fields: case '+i,()=>{
 const p=setup();p.render();let card=p.document.querySelector(`[data-service-id="${s.id}"]`);
 assert.equal(card.getAttribute('aria-expanded'),'false');assert.equal(card.getAttribute('tabindex'),'0');
 assert.equal(card.querySelector('.driver-history-card__customer').textContent,'Cliente: '+(String(s.customerName||'').trim()||'Cliente sin identificar'));
 assert.equal(card.querySelector('.driver-history-card__detail'),null);assert.equal(card.querySelector('button'),null);
 for(const value of [s.humanCode,s.type,'Aeropuerto','Hotel','5/12','10:30','Finalizado',s.finalPrice?'20,00':'Precio no disponible'])assert.ok(flat(card.textContent).includes(value),value);
 assert.equal(card.querySelector('.driver-financial-reading'),null);
 assert.doesNotMatch(card.textContent,/Recibido:|Pendiente:|Consultado:|Cobro parcial|Cobro completo|Pendiente de confirmar|Base imponible|IVA/);
 const summary=card.querySelector('.driver-history-card__main').innerHTML;
 p.context.toggleHistoryCard(s.id);card=p.document.querySelector(`[data-service-id="${s.id}"]`);
 assert.equal(card.getAttribute('aria-expanded'),'true');assert.equal(card.querySelector('.driver-history-card__main').innerHTML,summary);
 const detail=card.querySelector('.driver-history-card__detail'),names=[...detail.querySelectorAll('dt')].map(n=>n.textContent);
 assert.equal(card.querySelector('.driver-history-card__main .driver-financial-reading'),null);
 assert.ok(detail.querySelector('.driver-financial-reading'));
 if(s.finalPrice){
  const p=s.finalPrice,money=n=>new Intl.NumberFormat('es-ES',{style:'currency',currency:p.currencyCode}).format(n);
  for(const [label,value]of [['Precio definitivo',p.totalAmount],['Recibido',p.receivedAmount],['Pendiente',p.pendingAmount]])assert.ok(flat(detail.textContent).includes(label+': '+flat(money(value))));
  const state=p.closeStatus==='pending'?'Pendiente de confirmar':p.pendingAmount===0?'Cobro completo':'Cobro parcial';assert.ok(detail.textContent.includes(state));assert.ok(detail.textContent.includes('Consultado:'));
 }else{assert.match(detail.textContent,/Información financiera no disponible/);assert.doesNotMatch(detail.textContent,/Recibido:|Pendiente:/);}
 const different=String(s.passengerName||'').trim()&&String(s.passengerName).trim().toLocaleLowerCase('es-ES')!==String(s.customerName||'').trim().toLocaleLowerCase('es-ES');
 assert.equal(names.includes('Pasajero'),Boolean(different));assert.equal(names.includes('Pasajero / cliente'),false);
 if(different)assert.ok(detail.textContent.includes(String(s.passengerName).trim()));
 assert.ok(detail.querySelector('[data-financial-kind="driver"]'));assert.ok(detail.querySelector('[data-driver-action="history-close"]'));
 assert.equal(card.querySelector('img,script'),null);p.context.collapseHistoryCard(s.id);assert.equal(p.document.querySelector(`[data-service-id="${s.id}"]`).getAttribute('aria-expanded'),'false');
});

test('history keyboard Enter/Space toggles the existing card; buttons keep their own actions',()=>{
 const p=setup();p.render();let prevented=0;const key=(target,key)=>p.context.handleHistoryCardKeydown({target,key,preventDefault(){prevented++;}});
 let card=p.document.querySelector('[data-driver-history-card]');key(card,'ArrowDown');assert.equal(prevented,0);key(card,'Enter');
 card=p.document.querySelector('[data-driver-history-card]');assert.equal(card.getAttribute('aria-expanded'),'true');key(card.querySelector('button'),'Enter');assert.equal(prevented,1);key(card,' ');
 assert.equal(p.document.querySelector('[data-driver-history-card]').getAttribute('aria-expanded'),'false');assert.equal(prevented,2);
});
