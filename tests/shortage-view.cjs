'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),s=fs.readFileSync(path.join(root,'stock-reconciliation-preview.js'),'utf8'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const plan=new Function(s+'\nreturn afkReconciliationPlan;')();
let n=0;const ok=(x,label)=>{assert.ok(x,label);n++};const rejects=(fn,label)=>{assert.throws(fn,undefined,label);n++};
for(const [physical,reserved,shortage] of [[1967,4115,2148],[4788,4805,17],[120,150,30],[700,750,50],[68,90,22],[78,200,122]]){
  const a=plan([{id:'i',name:'i',unit:'g',stock:100}],[{id:'o',usage:{i:reserved}}],{i:physical},{o:{status:'unmade'}})[0];
  ok(a.available===0&&a.shortage===shortage&&a.physical===physical&&a.reserved===reserved,'screenshot '+physical);
}
const one=(p,r,status='unmade')=>plan([{id:'i',stock:50}],[{id:'o',usage:{i:r}}],{i:p},{o:{status,remaining:{i:r/2}}})[0];
ok(one(100,20).available===80,'positive');ok(one(100,20,'made').reserved===0,'made');ok(one(100,20,'partial').reserved===10,'partial');ok(one(100,100).shortage===0,'exact');
rejects(()=>one(-1,20),'negative');rejects(()=>one('',20),'blank');rejects(()=>one(10,20,''),'missing review');
ok(s.includes('shortageAcknowledged:prepared.hasShortage'),'explicit shortage acknowledgement');ok(s.includes('result.stockModel!==2'),'old backend reject');
ok(html.includes('reconClientVersion: 2')&&html.includes('&reconClientVersion=2'),'API v2');ok(html.includes('Stock shortage')&&html.includes('Physical <b>')&&html.includes('Reserved <b>'),'four metrics');ok(html.includes('AFK_V2_CREATE_PENDING'),'create retry');
ok(html.includes('Only outstanding reservations will be released'),'cancel confirmation');ok(html.includes('Remaining reserved ingredients will now be deducted'),'completion confirmation');
for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)){if(m[1].trim())new vm.Script(m[1]);}
new vm.Script(s);ok(true,'syntax');
console.log('PASS frontend shortage checks: '+n+' (pure calculations and source checks; not browser end-to-end)');
