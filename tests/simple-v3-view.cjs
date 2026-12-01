'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),s=fs.readFileSync(path.join(root,'stock-reconciliation-preview.js'),'utf8'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const pure=new Function(s+'\nreturn {afkRestockDateRange};')();
async function run(){
let n=0;const ok=(a,m)=>{assert.ok(a,m);n++};
for(const [date,days,to] of [['2026-12-01',1,'2026-12-01'],['2026-12-30',3,'2027-01-01'],['2028-02-28',3,'2028-03-01'],['2026-12-01',7,'2026-12-07'],['2026-12-01',30,'2026-12-30']])ok(pure.afkRestockDateRange(date,days).to===to,'date range '+date);
ok(s.includes('AFK_RECON_DRAFT_V1:')&&s.includes('d.schema===1'),'same draft key/schema');
ok(s.includes('AFK_RECON_LAST_APPLIED:')&&s.includes('AFK_RECON_V3_APPLY_PENDING:'),'safe retry and archive');
ok(s.includes("alreadyActive?'cleanSource':'reconSource'")&&s.includes("alreadyActive?'cleanApply':'reconApply'"),'clean start and initial baseline routes');
ok(s.includes('String(src.version)!==String(getCloudSyncMeta().version)'),'stale cloud check');
ok(s.includes('if(reviews[id]&&!reviews[id].select.value)'),'fill only empty reviews');
ok(s.includes('legacyApplyKey')&&s.includes('Do not retry it with V3'),'old apply kept but blocked');
ok(!html.includes('Physical <b>')&&!html.includes('Reserved <b>')&&!html.includes('Stock shortage'),'simple cards');
ok(html.includes('function afAvailableStock(i){return Number(i.stock||0);}'),'physical alerts');
ok(html.includes('Current stock unchanged.')&&html.includes('deducted once'),'transaction labels');
ok(html.includes('Latest 3 Purchases'),'previous purchase UI preserved');
ok([...html.matchAll(/fetch\(`[^`]+pin=[^`]+`/g)].every(m=>m[0].includes('reconClientVersion=3')),'all authenticated GET version3');
ok(html.includes('reconClientVersion: 3')&&html.includes("'restockPlan','cleanSource','cleanPreview'"),'post protocol and readonly actions');
ok(html.includes('afkReconHandleMeta(json.reconciliation);'),'metadata sync');ok(html.includes('Legacy stock changes need manual review'),'old queued changes blocked');
class Node{constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';this.value='';this.checked=false;}appendChild(x){this.children.push(x);return x}replaceChildren(){this.children=[]}addEventListener(k,fn){this.handlers[k]=fn}}
const panel=new Node('section'),calls=[];
const api=new Function('document','getTodayISO','config','hasPendingStockChanges','hasConfigDraft','isSyncing','pendingCloudActionCount','pushCloudAction',s+'\nreturn afkOpenRestockPlanner;')({getElementById:()=>panel,createElement:t=>new Node(t)},()=> '2026-12-01',{scriptUrl:'TEST',pin:'test'},()=>false,false,false,0,async req=>{calls.push(req);return {ok:true,from:req.from,to:req.to,orderCount:2,earlierCount:1,rows:[{name:'Butter',stock:100,usage:180,minimumToBuy:80,unit:'g'},{name:'Flour',stock:200,usage:100,minimumToBuy:0,unit:'g'}]}});
api();const all=node=>[node,...node.children.flatMap(all)];const nodes=all(panel),btn=t=>nodes.find(x=>x.tag==='button'&&x.textContent===t),dates=nodes.filter(x=>x.tag==='input'&&x.type==='date');
ok(dates[0].value==='2026-12-01'&&dates[1].value==='2026-12-03','default 3 days');
await btn('Calculate Restock').handlers.click();
ok(calls.length===1&&calls[0].action==='restockPlan'&&calls[0].includeEarlier===true,'read-only planner call');
ok(all(panel).some(x=>x.textContent==='Minimum to buy: 80 g'),'buy amount visible');
ok(!all(panel).some(x=>x.textContent==='Flour'),'hide covered');
const checks=nodes.filter(x=>x.tag==='input'&&x.type==='checkbox');checks[1].checked=false;checks[1].handlers.change();await btn('Calculate Restock').handlers.click();
ok(all(panel).some(x=>x.textContent==='Flour'),'show all ingredients');btn('Next 7 Days').handlers.click();ok(dates[1].value==='2026-12-07','preset update');
dates[0].value='2026-12-10';dates[0].handlers.change();const before=calls.length;await btn('Calculate Restock').handlers.click();ok(calls.length===before&&all(panel).some(x=>x.textContent==='Choose a valid date range.'),'invalid range no request');
for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))if(m[1].trim())new vm.Script(m[1]);new vm.Script(s);ok(true,'syntax');
console.log('PASS Simple V3 frontend checks: '+n+' (pure/source/DOM mock; no browser or LIVE network)');
}
run().catch(e=>{console.error(e);process.exitCode=1});
