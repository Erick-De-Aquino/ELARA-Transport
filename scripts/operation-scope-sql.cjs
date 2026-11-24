'use strict';
// SQL lexer: never rewrite comments, quoted strings, dollar bodies or identifiers.
// Input is a pg_proc.prosrc body / pg_get_viewdef, not a CREATE FUNCTION wrapper.
function tokens(sql) {
 const out=[];let i=0;
 while(i<sql.length){const start=i,c=sql[i];
  if(/\s/.test(c)){while(i<sql.length&&/\s/.test(sql[i]))i++;}
  else if(sql.startsWith('--',i)){i=sql.indexOf('\n',i);if(i<0)i=sql.length;}
  else if(sql.startsWith('/*',i)){let n=1;i+=2;while(i<sql.length&&n){if(sql.startsWith('/*',i)){n++;i+=2;}else if(sql.startsWith('*/',i)){n--;i+=2;}else i++;}if(n)throw Error('Unclosed comment');}
  else if(c==="'"||c==='"'){const q=c;i++;while(i<sql.length){if(sql[i]===q){i++;if(sql[i]===q){i++;continue;}break;}if(sql[i]==='\\'&&q==="'")i++;i++;}}
  else if(c==='$'&&/^\$(?:[a-zA-Z_][\w]*)?\$/.test(sql.slice(i))){const tag=sql.slice(i).match(/^\$(?:[a-zA-Z_][\w]*)?\$/)[0];i=sql.indexOf(tag,i+tag.length);if(i<0)throw Error('Unclosed dollar string');i+=tag.length;}
  else if(/[a-zA-Z_]/.test(c)){while(i<sql.length&&/[\w$]/.test(sql[i]))i++;out.push({start,end:i,word:sql.slice(start,i).toLowerCase()});continue;}
  else{i++;out.push({start,end:i,word:c});continue;}
  // Non-code tokens deliberately omitted, except quoted identifiers fail closed.
  if(c==='"')out.push({start,end:i,word:sql.slice(start,i)});
 }
 return out;
}
function rewrite(sql,names){
 const ts=tokens(sql),edits=[];
 for(let i=0;i<ts.length;i++){
  if(!['from','join'].includes(ts[i].word))continue;
  let j=i+1;if(ts[j]?.word==='only')j++;
  let name=ts[j]?.word,end=ts[j]?.end;
  if(name==='public'&&ts[j+1]?.word==='.') {name=ts[j+2]?.word;end=ts[j+2]?.end;}
  else if(ts[j+1]?.word==='.')continue;
  if(names.has(name)){if(ts[j+3]?.word==='.')throw Error('Unexpected qualified reference');edits.push({start:ts[j].start,end,value:'elara_scoped.'+name});}
 }
 for(const e of edits.reverse())sql=sql.slice(0,e.start)+e.value+sql.slice(e.end);
 return sql;
}
module.exports={tokens,rewrite};
