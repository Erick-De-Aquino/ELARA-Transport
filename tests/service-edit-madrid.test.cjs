const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('src/js/services.js','utf8');
const ctx={Intl,Date};vm.createContext(ctx);
vm.runInContext(source.slice(source.indexOf('function serviceAdminMadridParts('),source.indexOf('async function serviceAdminContext(')),ctx);
const instant=(day,time,original)=>ctx.serviceAdminMadridInstant(day,time,original);
test('Madrid winter and summer are independent of device timezone',()=>{
 assert.equal(instant('2026-12-05','23:45'),'2026-12-05T22:45:00.000Z');
 assert.equal(instant('05/12/2026','23:45'),'2026-12-05T22:45:00.000Z');
 assert.equal(instant('2026-07-05','23:45'),'2026-07-05T21:45:00.000Z');
});
test('nonexistent spring and ambiguous autumn wall times block explicitly',()=>{
 assert.throws(()=>instant('2026-03-29','02:30'),/no existe/);
 assert.throws(()=>instant('2026-10-25','02:30'),/se repite/);
 assert.equal(instant('2026-10-25','03:30'),'2026-10-25T02:30:00.000Z');
});
test('untouched ambiguous existing instant and precise timestamp are preserved',()=>{
 for(const original of ['2026-10-25T00:30:12.123Z','2026-10-25T01:30:45.456Z'])assert.equal(instant('2026-10-25','02:30',original),original);
 assert.equal(instant('2026-12-05','23:45','2026-12-05T22:45:12.123Z'),'2026-12-05T22:45:12.123Z');
});
test('invalid calendar dates, seconds and malformed input are rejected',()=>{
 for(const [d,t] of [['2026-02-30','12:00'],['2026-12-05','24:00'],['2026-12-05','12:00:01'],['30/02/2026','12:00'],['','']])assert.throws(()=>instant(d,t));
});
