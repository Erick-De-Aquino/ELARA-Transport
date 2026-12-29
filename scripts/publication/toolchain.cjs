'use strict';
const fs=require('node:fs'),path=require('node:path');const {sha,canonical}=require('./core.cjs');
function digest(root){const files=fs.readdirSync(__dirname).filter(f=>f.endsWith('.cjs')).map(f=>'scripts/publication/'+f).concat(['scripts/publication.cjs','scripts/qa/publication-concurrency.cjs','scripts/qa/publication-preflight-policy.cjs','scripts/qa/app-sessions-0093.cjs','scripts/qa/financial-integrity-0067.cjs','scripts/package-pages.cjs','scripts/pages-package.json','package-lock.json','package.json']);return sha(canonical({node:process.version,platform:process.platform,pg:require('pg/package.json').version,files:files.sort().map(file=>({file,sha256:sha(fs.readFileSync(path.join(root,file)))}))}));}
module.exports={digest};
