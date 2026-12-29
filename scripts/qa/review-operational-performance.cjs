'use strict';
const {server}=require('../../tests/operational-performance/browser.cjs');
(async()=>{const x=await server(),url=x.url+'/after/';console.log('Revisión local: '+url+' · Ctrl+C para cerrar. Desliza, añade paradas con el editor y utiliza los controles de latencia/pérdida de respuesta.');if(process.argv.includes('--open'))require('child_process').spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'});})().catch(e=>{console.error(e.message);process.exitCode=1;});
