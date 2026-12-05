const fs=require('fs'),path=require('path'),vm=require('vm');
const services=[
 {customerName:'Ana López',passengerName:'Ana López'},
 {customerName:'Empresa Viajes del Sur, S.L.',passengerName:'Luis Martín'},
 {customerName:'  Ana López  ',passengerName:'ana lópez'},
 {customerName:'',passengerName:'Pasajera identificada'},
 {customerName:null,passengerName:null},
 {customerName:'EmpresaConNombreComercialMuyLargoSinEspaciosParaComprobarElAjusteEnPantallasEstrechas',passengerName:'Otro pasajero'},
 {customerName:'<img src=x onerror=alert(1)> & cliente',passengerName:'<script>pasajero</script>'},
 {customerName:'Cliente cobrado',passengerName:'Cliente cobrado',finalPrice:{totalAmount:20,currencyCode:'EUR',receivedAmount:20,pendingAmount:0,closeStatus:'resolved',readAt:'2026-12-05T09:00:00Z'}},
 {customerName:'Cliente pendiente',passengerName:'Cliente pendiente',finalPrice:{totalAmount:20,currencyCode:'EUR',receivedAmount:0,pendingAmount:20,closeStatus:'pending',readAt:'2026-12-05T09:00:00Z'}},
 {customerName:'Cliente sin precio',passengerName:'Pasajero distinto',finalPrice:null,estimatedPrice:'Sin importe'},
].map((s,i)=>({id:'local-history-'+i,humanCode:'SRV-LOCAL-'+i,centralServiceId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',type:'Transfer',origin:'Aeropuerto',destination:'Hotel',date:'2026-12-05',time:'10:30',status:'finalizado',displayStatus:'Finalizado',operationalStatus:'completed',isRealDriverService:true,estimatedPrice:'20,00 €',finalPrice:{totalAmount:20,currencyCode:'EUR',receivedAmount:15,pendingAmount:5,closeStatus:'resolved',readAt:'2026-12-05T09:00:00Z'},passengers:2,luggage:1,stops:[],...s}));
function setup(){
 const {parseHTML}=require(path.join(process.env.ELARA_PGLITE_ROOT,'linkedom')),{window,document}=parseHTML(fs.readFileSync('src/index.html','utf8'));
 const context={window,document,console,Intl,setTimeout,clearTimeout};vm.createContext(context);vm.runInContext(fs.readFileSync('src/js/driver.js','utf8'),context);
 vm.runInContext('driverServices='+JSON.stringify(services)+';driverHistoryFilter="all";',context);
 return {context,document,window,render:()=>context.renderDriverHistoryList()};
}
module.exports={services,setup};
