'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(require('node:path').resolve(__dirname,'../index.html'),'utf8');
for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))if(m[1].trim())new vm.Script(m[1]);
const ctx=vm.createContext({
 config:{sizes:[{id:'8',price:30},{id:'6',price:20}],addons:[{id:'d',name:'Drizzle',price:2}],ingredients:[{id:'base',packPrice:10,packQty:10},{id:'choc',packPrice:20,packQty:10}],recipes:{'8':[{ingId:'base',qty:10}],'6':[{ingId:'base',qty:6}],d:[{ingId:'base',qty:1}]},flavours:[{name:'A'},{name:'B'},{name:'Plain'}],flavourRulesByTarget:{'8':[{flavourName:'A',ingId:'choc',qty:1},{flavourName:'A',ingId:'base',qty:0.5},{flavourName:'B',ingId:'base',qty:1}],'6':[{flavourName:'A',ingId:'choc',qty:0.5}],d:[]}},
 getFlavourRulesForTarget:id=>ctx.config.flavourRulesByTarget[id]||[],
});
function section(start,end){const a=html.indexOf(start),b=html.indexOf(end,a);assert(a>=0&&b>a);vm.runInContext(html.slice(a,b),ctx);}
section('function normalizeOrderItems(','function getOrderDisplaySummary(');
section('function getUnitCost(','function getOrderIngredientUsageMap(');
section('function getOrderProductRevenue(','function updateDepositAmountVisibility(');
const eq=(a,b)=>assert(Math.abs(a-b)<1e-9, a+' != '+b);
let p=ctx.getRecipePreviewTotals('8',[],[]);eq(p.cost,10);eq(p.profit,20);
p=ctx.getRecipePreviewTotals('8',['A','B'],['Drizzle']);eq(p.base,10);eq(p.flavour,3.5);eq(p.addon,1);eq(p.cost,14.5);eq(p.price,32);eq(p.profit,17.5);
eq(ctx.getRecipePreviewTotals('6',['A'],[]).cost,7);
eq(ctx.getRecipePreviewTotals('8',['Plain'],[]).cost,10);
eq(ctx.getRecipePreviewTotals('d',[],['Drizzle']).cost,1);
const order={total:60,codCharge:5,items:[{sizeId:'8',flavours:['A','B'],addons:['Drizzle'],qty:1,unitPrice:32},{sizeId:'6',flavours:['A'],qty:2,unitPrice:20}]};
const s=ctx.calculateProductMargins([order]);eq(s.get('8').cost,14.5);eq(s.get('6').cost,14);eq(s.get('8').revenue,55*32/72);eq(s.get('6').revenue,55*40/72);eq(s.get('8').revenue+s.get('6').revenue,55);eq(s.get('8').cost+s.get('6').cost,ctx.calculateOrderCost(order));
const zero=ctx.calculateProductMargins([{total:15,items:[{sizeId:'8',qty:1},{sizeId:'6',qty:2}]}]);eq(zero.get('8').revenue,5);eq(zero.get('6').revenue,10);
eq(ctx.calculateProductMargins([]).size,0);
ctx.config.ingredients[0].packPrice=20;eq(ctx.getRecipePreviewTotals('8',[],[]).cost,20);
assert(html.includes('Includes selected flavours &amp; add-ons'));assert(html.includes('renderRecipeCostPreview(); markConfigDraft()'));
console.log('PASS cost preview and product margins: mix, multi-row rules, size isolation, addon, discount/COD allocation, legacy fallback, no orders, price change and script syntax');
