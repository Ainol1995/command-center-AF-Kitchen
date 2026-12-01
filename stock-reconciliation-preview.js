'use strict';
// Preparation only: local draft and purchase lookup; no inventory writes.
function afkReconciliationPlan(ingredients, active, actual, reviews){
  const number=v=>{if(v===null||v===undefined||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<0)throw Error('Enter a valid nonnegative quantity');return Number(v)};
  const round=v=>Math.round(v*1000000)/1000000;
  const rows=ingredients.map(i=>({id:String(i.id),name:i.name,unit:i.unit,system:i.stock==null||i.stock===''?null:number(i.stock),physical:number(actual[i.id]),reserved:0}));
  const byId=new Map(rows.map(x=>[x.id,x]));if(byId.size!==rows.length)throw Error('Duplicate ingredient IDs');
  if(new Set(active.map(o=>o.id)).size!==active.length)throw Error('Duplicate order IDs');
  for(const o of active){
    const review=reviews[o.id];if(!review||!['made','unmade','partial'].includes(review.status))throw Error('Review every active order: '+o.id);
    if(review.status==='made')continue;
    if(o.warning&&review.status==='unmade')throw Error('Check recipe for '+o.id+' or use Partial and confirm remaining quantities manually.');
    const usage=review.status==='partial'?review.remaining:o.usage;
    if(!usage||typeof usage!=='object')throw Error('Remaining quantities missing: '+o.id);
    let total=0;
    for(const [id,q] of Object.entries(usage)){const v=number(q);if(!byId.has(id))throw Error('Unknown ingredient: '+id);byId.get(id).reserved+=v;total+=v}
    if(!total)throw Error('No remaining usage for '+o.id+'; select Already made if applicable.');
  }
  return rows.map(r=>({...r,reserved:round(r.reserved),available:Math.max(0,round(r.physical-r.reserved)),variance:r.system===null?null:round(r.physical-r.system),shortage:Math.max(0,round(r.reserved-r.physical))}));
}
function afkPendingReceiptCheck(data){
  if(!data||!['purchases','items','receipts'].every(k=>Array.isArray(data[k])))throw Error('Purchase data unavailable');
  const idx=a=>{const m=new Map();for(const x of a){if(!x.id||m.has(String(x.id)))throw Error('Duplicate or invalid purchase reference');m.set(String(x.id),x)}return m};
  const purchases=idx(data.purchases),items=idx(data.items),receipts=idx(data.receipts),received=new Map(),pending=[];
  const allowed=['Ordered','Partially Received','Fully Received','Closed Short','Cancelled'];
  for(const p of purchases.values()){if(!allowed.includes(p.status))throw Error('Unknown purchase status');if(![...items.values()].some(i=>i.purchaseId===p.id))throw Error('Purchase has no items')}
  for(const r of receipts.values()){const i=items.get(String(r.itemId)),q=Number(r.qty);if(!i||i.purchaseId!==r.purchaseId||i.ingredientId!==r.ingredientId||r.qty===''||r.qty==null||!Number.isFinite(q)||q===0)throw Error('Invalid receipt reference');received.set(String(i.id),(received.get(String(i.id))||0)+q)}
  for(const i of items.values()){
    const p=purchases.get(String(i.purchaseId)),ordered=Number(i.qty),got=received.get(String(i.id))||0;
    if(!p||i.qty===''||i.qty==null||!Number.isFinite(ordered)||ordered<=0||got< -1e-6||got>ordered+1e-6)throw Error('Purchase quantity requires review');
    const remaining=Math.max(0,Math.round((ordered-got)*1e6)/1e6);
    if(p.status==='Fully Received'&&remaining>0||p.status==='Cancelled'&&got>1e-6)throw Error('Purchase status requires review');
    if(remaining>0&&!['Closed Short','Cancelled'].includes(p.status))pending.push({purchaseId:p.id,itemId:i.id,name:i.name||i.ingredientId,unit:i.unit,remaining});
  }return pending;
}
function afkReconHandleMeta(meta){
  if(!meta||typeof meta.active!=='boolean')return;
  const key='AFK_RECON_ACTIVE:'+config.scriptUrl;
  if(meta.active)localStorage.setItem(key,'1');else localStorage.removeItem(key);
  if(meta.stockModel===3)localStorage.setItem('AFK_STOCK_MODEL:'+config.scriptUrl,'3');else localStorage.removeItem('AFK_STOCK_MODEL:'+config.scriptUrl);
}
function afkReconIsActive(){return localStorage.getItem('AFK_RECON_ACTIVE:'+config.scriptUrl)==='1';}
function afkPhysicalStockMode(){return afkReconIsActive()&&localStorage.getItem('AFK_STOCK_MODEL:'+config.scriptUrl)==='3';}
function afkReconRequestId(){return 'RECON_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,12);}

function afkOpenReconciliationPreview(){
  const panel=document.getElementById('afk-reconcile-panel');
  if(!panel)return;
  panel.hidden=false;panel.replaceChildren();
  const make=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e};
  const add=(parent,tag,txt,cls)=>{const e=make(tag,txt,cls);parent.appendChild(e);return e};
  const button=(parent,txt,fn)=>{const b=add(parent,'button',txt,'text-xs font-bold rounded-xl border border-stone-300 bg-white px-3 py-2');b.type='button';b.addEventListener('click',fn);return b};
  const header=add(panel,'div',undefined,'flex items-center justify-between gap-2');
  add(header,'h3','Inventory Clean Start · Physical Recount','font-extrabold text-sm');button(header,'Close',()=>{panel.hidden=true;panel.replaceChildren()});
  add(panel,'p','Drafts are saved on this device. Inventory is changed only after the server validates and confirms an application. Sync before counting.','text-xs text-amber-800');
  const serverBox=add(panel,'div',undefined,'border rounded-xl p-2 space-y-2');
  const serverNote=add(serverBox,'p','Backend readiness not checked.','text-xs font-semibold');
  let serverPreviewButton=null;
  const alreadyActive=afkReconIsActive();
  const readHistory=async()=>{
    const result=await pushCloudAction({action:'reconHistory'});
    if(!result?.ok)throw Error(result?.message||result?.error||'History unavailable');
    const list=add(serverBox,'details');list.open=true;add(list,'summary','Reconciliation History / Before-balance backup','text-xs font-bold');
    for(const row of result.history||[]){const line=add(list,'div',undefined,'border-b py-1 text-xs');add(line,'p',String(row.type)+' · '+String(row.at)+' · '+String(row.orderId||row.id));add(line,'pre',JSON.stringify(row.details,null,2),'text-[10px] whitespace-pre-wrap break-words')}
  };
  serverNote.setAttribute('role','status');
  serverNote.setAttribute('aria-live','polite');
  const readinessButton=button(serverBox,'Check backend readiness',async()=>{
    if(readinessButton.disabled)return;
    readinessButton.disabled=true;readinessButton.textContent='Checking…';
    serverNote.textContent='Checking connection to Apps Script…';
    if(serverPreviewButton)serverPreviewButton.disabled=true;
    try{
      if(!config.scriptUrl||!config.pin){serverNote.textContent='Cloud URL or PIN is not configured. Check Setup.';return;}
      if(hasPendingStockChanges()||pendingCloudActionCount>0||isSyncing){serverNote.textContent='Cloud sync is busy or stock changes are pending. Finish sync before checking.';return;}
      const r=await pushCloudAction({action:'reconCapability'});
      if(!r?.ok){
        const code=String(r?.error||'NO_RESPONSE');
        serverNote.textContent=code==='UNKNOWN_ACTION'?'Backend version is old (UNKNOWN_ACTION). Apps Script deployment is required.':code==='NETWORK_ERROR'?'Connection failed or timed out. Check internet and Cloud URL, then retry.':'Backend check failed: '+code+'. '+String(r?.message||'');
        return;
      }
      if(typeof r.active!=='boolean'||typeof r.ready!=='boolean'){serverNote.textContent='Backend returned an incompatible response. Apps Script deployment must be checked.';return;}
      afkReconHandleMeta(r);
      if(r.stockModel!==3){serverNote.textContent='Simple Inventory V3 backend required. Sync after deployment.';return;}
      if(!r.ready){serverNote.textContent='Backend connected, but reconciliation is not enabled. Save Draft remains available.';return;}
      if(r.active!==alreadyActive){serverNote.textContent='Opening balance status changed. Close and reopen after full sync.';return;}
      serverNote.textContent=r.active?'Physical stock already established. Optional recount enabled.':'Backend ready. Initial opening count enabled.';
      if(serverPreviewButton)serverPreviewButton.disabled=false;
    }catch(e){serverNote.textContent='Backend check failed: '+String(e?.message||e);}
    finally{readinessButton.disabled=false;readinessButton.textContent='Check backend readiness';}
  });
  button(serverBox,'View Inventory History',async()=>{try{await readHistory()}catch(e){serverNote.textContent=e.message}});
  if(alreadyActive)add(panel,'p','Your existing physical balance is retained. Only perform a recount if needed. No history will be deleted.','text-xs font-bold');

  if(!getCloudSyncMeta().lastSyncedAt||hasConfigDraft||hasPendingStockChanges()||pendingCloudActionCount>0||isSyncing){add(panel,'p','Please finish cloud sync and publish or revert any recipe draft before opening the preview.','text-xs font-bold text-rose-700');return;}
  const fingerprint=()=>JSON.stringify({orders:orders.map(o=>[o.id,o.status,o.updatedAt,o.items]),ingredients:config.ingredients,recipes:config.recipes,addons:config.addons,flavourRules:config.flavourRulesByTarget,version:getCloudSyncMeta().version});
  const before=fingerprint();
  let pendingRows=null;
  const receiptBox=add(panel,'div',undefined,'border rounded-xl p-2 space-y-1');
  add(receiptBox,'h4','0. Pending Receive Check','text-xs font-bold');
  const receiptNote=add(receiptBox,'div','Not checked yet.','text-xs');
  const check=button(receiptBox,'Check pending receipts',async()=>{
    check.disabled=true;pendingRows=null;receiptNote.textContent='Checking purchase records…';
    try{
      if(fingerprint()!==before||hasPendingStockChanges()||pendingCloudActionCount>0||isSyncing||hasConfigDraft)throw Error('Finish sync and reopen reconciliation first.');
      const response=await pushCloudAction({action:'purchaseList'});
      if(!response?.ok)throw Error('Purchase check failed. Sync and retry.');
      if(fingerprint()!==before){await syncFromCloud(false,true);throw Error('Cloud data changed. Reopen reconciliation.');}
      pendingRows=afkPendingReceiptCheck(response.purchaseData);
      receiptNote.replaceChildren();
      add(receiptNote,'p',pendingRows.length?pendingRows.length+' pending item(s). Receive only goods already physically received.':'No outstanding items reported.','text-xs font-bold');
      for(const row of pendingRows)add(receiptNote,'p',row.name+' · '+row.remaining+' '+row.unit+' · '+row.purchaseId,'text-xs');
      add(receiptNote,'p','This check uses applied receipts returned by the current backend; interrupted receiving is not independently verified.','text-[10px]');
    }catch(e){receiptNote.textContent=e.message}finally{check.disabled=false}
  });
  const snap=JSON.parse(JSON.stringify(config.ingredients));
  const all=JSON.parse(JSON.stringify(orders));
  const active=all.filter(o=>!isOrderCompleted(o)).map(o=>{
    const items=normalizeOrderItems(o);
    const warning=items.some(i=>!Array.isArray(config.recipes[i.sizeId])||!config.recipes[i.sizeId].length||(i.addons||[]).some(a=>{const x=config.addons.find(y=>y.name===a);return !x||!Array.isArray(config.recipes[x.id])||!config.recipes[x.id].length}));
    return {id:String(o.id),date:o.date,customer:o.customer,usage:getOrderIngredientUsageMap(o),warning}
  });
  const old=all.filter(o=>/^ORD-\d{3}$/.test(String(o.id))).length;const timestamp=all.filter(o=>/^ORD-\d{13}-\d+$/.test(String(o.id))).length;
  add(panel,'p',`${all.length} orders · ${old} short IDs · ${timestamp} timestamp IDs · ${all.length-old-timestamp} other · ${active.length} active. Historical deduction evidence: unknown for all ID formats.`,'text-xs font-semibold');
  add(panel,'p','Last cloud sync: '+new Date(getCloudSyncMeta().lastSyncedAt).toLocaleString(),'text-[10px] text-stone-500');
  const audit=add(panel,'details',undefined,'border rounded-xl p-2');
  add(audit,'summary','Order ID audit (all orders)','text-xs font-bold cursor-pointer');
  const auditList=add(audit,'div',undefined,'max-h-64 overflow-auto');
  for(const o of all){const id=String(o.id);add(auditList,'p',`${id} · ${o.date||''} · ${isOrderCompleted(o)?'Completed':'Active'} · ${/^ORD-\d{3}$/.test(id)?'Short ID':/^ORD-\d{13}-\d+$/.test(id)?'Timestamp ID':'Other ID'} · Unknown deduction`,'text-[10px] py-1 border-b')}
  add(panel,'h4','1. Count physical stock','text-xs font-bold');
  const physical=Object.create(null), reviews=Object.create(null);
  const input=(parent,label,initial='')=>{const row=add(parent,'label',undefined,'flex items-center justify-between gap-2 py-1');add(row,'span',label,'text-xs');const x=add(row,'input',undefined,'w-28 border rounded-lg p-2 text-xs bg-white');x.type='number';x.min='0';x.step='any';x.inputMode='decimal';x.placeholder='Count';x.value=initial;return x};
  for(const i of snap){physical[i.id]=input(panel,`${i.name} (${i.unit}) · System: ${i.stock==null||i.stock===''?'Unconfirmed':i.stock}`)}
  add(panel,'h4','2. Review active orders','text-xs font-bold');
  add(panel,'p','Recipe quantities are estimates from the current recipe. For partly made orders, enter only the ingredients still needed. Completed historical orders are not deducted again.','text-[10px] text-stone-600');
  for(const o of active){
    const card=add(panel,'div',undefined,'border rounded-xl p-2 space-y-1');
    add(card,'p',`${o.customer||''} · ${o.id} · ${o.date||''}`,'text-xs font-bold');
    const select=add(card,'select',undefined,'w-full border rounded-lg p-2 bg-white text-xs');
    for(const [v,t] of [['','Select production status'],['unmade','Not made — deduct when completed'],['made','Already made — do not deduct again'],['partial','Partially made / manual remaining']]){const opt=add(select,'option',t);opt.value=v}
    if(o.warning)add(card,'p','Recipe missing or incomplete. Use manual remaining quantities or review recipe.','text-xs text-rose-700');
    const info=add(card,'details');add(info,'summary','Current recipe estimate','text-[10px] cursor-pointer');
    for(const [id,q] of Object.entries(o.usage)){const i=snap.find(x=>String(x.id)===id);add(info,'p',`${i?.name||id}: ${q} ${i?.unit||''}`,'text-[10px]')}
    const manual=add(card,'details');manual.hidden=true;add(manual,'summary','Enter remaining amount per ingredient (zero if none)','text-xs font-bold');
    const remaining=Object.create(null);
    for(const i of snap)remaining[i.id]=input(manual,`${i.name} (${i.unit})`,'0');
    select.addEventListener('change',()=>{manual.hidden=select.value!=='partial';if(!manual.hidden)manual.open=true});
    reviews[o.id]={select,remaining};
  }
  const out=add(panel,'div',undefined,'space-y-2');
  const applyKey='AFK_RECON_V3_APPLY_PENDING:'+config.scriptUrl;
  const legacyApplyKey='AFK_RECON_APPLY_PENDING:'+config.scriptUrl;
  let prepared=null;
  const draftKey='AFK_RECON_DRAFT_V1:'+config.scriptUrl;
  const draftNote=add(panel,'p','','text-xs font-semibold');
  if(localStorage.getItem(legacyApplyKey))add(panel,'p','An earlier V2 application is saved on this device. Do not retry it with V3; verify cloud history first. The saved payload is retained.','text-xs text-rose-700');
  let stale=false;
  const capture=()=>({actual:Object.fromEntries(Object.entries(physical).map(([id,x])=>[id,x.value])),reviews:Object.fromEntries(Object.entries(reviews).map(([id,r])=>[id,{status:r.select.value,remaining:Object.fromEntries(Object.entries(r.remaining).map(([k,x])=>[k,x.value]))}]))});
  try {
    const d=JSON.parse(localStorage.getItem(draftKey)||'null');
    if(d&&d.schema===1){
      for(const [id,v] of Object.entries(d.actual||{}))if(physical[id])physical[id].value=v;
      for(const [id,r] of Object.entries(d.reviews||{}))if(reviews[id]){
        reviews[id].select.value=r.status||'';
        reviews[id].select.dispatchEvent(new Event('change'));
        for(const [k,q] of Object.entries(r.remaining||{}))if(reviews[id].remaining[k])reviews[id].remaining[k].value=q;
      }
      stale=d.fingerprint!==before;
      draftNote.textContent=stale?'Draft restored, but source changed. Recheck all quantities and orders.':'Draft restored from this device.';
    }
  }catch(e){draftNote.textContent='Draft could not be restored.'}
  if(alreadyActive)button(panel,'Load existing production reviews',async()=>{
    if(!window.confirm('Fill only empty order reviews from the existing ledger? Physical counts and saved reviews are unchanged.'))return;
    try{
      const src=await pushCloudAction({action:'cleanSource'});
      if(!src?.ok)throw Error(src?.message||src?.error||'Review unavailable');
      if(fingerprint()!==before||String(src.version)!==String(getCloudSyncMeta().version))throw Error('Sync and reopen first.');
      for(const [id,r] of Object.entries(src.reviews||{}))if(reviews[id]&&!reviews[id].select.value){
        reviews[id].select.value=r.status;reviews[id].select.dispatchEvent(new Event('change'));
        for(const [k,q] of Object.entries(r.remaining||{}))if(reviews[id].remaining[k])reviews[id].remaining[k].value=q;
      }
      draftNote.textContent='Existing production reviews loaded into empty fields. Recheck against actual production.';
    }catch(e){draftNote.textContent=e.message}
  });
  const acknowledge=add(panel,'label',undefined,'flex gap-2 text-xs');
  acknowledge.hidden=!stale;
  const reviewed=add(acknowledge,'input');reviewed.type='checkbox';
  add(acknowledge,'span','I have rechecked counts and order reviews against the latest data.');
  button(panel,'Save Draft',()=>{
    try{
      if(fingerprint()!==before||hasConfigDraft||hasPendingStockChanges()||pendingCloudActionCount>0)throw Error('Data changed. Reopen the preview and recheck.');
      if(stale&&!reviewed.checked)throw Error('Recheck restored draft first.');
      localStorage.setItem(draftKey,JSON.stringify({schema:1,...capture(),fingerprint:before,savedAt:new Date().toISOString()}));
      stale=false;acknowledge.hidden=true;draftNote.textContent='Draft saved on this device.';
    }catch(e){draftNote.textContent=e.message}
  });
  button(panel,'Clear Draft',()=>{if(window.confirm('Clear saved draft and current inputs?')){localStorage.removeItem(draftKey);afkOpenReconciliationPreview()}});

  const message=add(panel,'p','','text-xs font-bold text-rose-700');
  const compute=()=>{
    prepared=null;
    out.replaceChildren();message.textContent='';
    try{
      if(fingerprint()!==before||hasConfigDraft||hasPendingStockChanges()||pendingCloudActionCount>0)throw Error('App data changed. Close and reopen the preview, then recount if needed.');
      if(stale&&!reviewed.checked)throw Error('Recheck restored draft first.');
      const actual=Object.fromEntries(Object.entries(physical).map(([id,x])=>[id,x.value]));
      const values=Object.fromEntries(Object.entries(reviews).map(([id,r])=>[id,{status:r.select.value,remaining:Object.fromEntries(Object.entries(r.remaining).map(([k,x])=>[k,x.value]))}]));
      const result=snap.map(i=>{const v=actual[i.id];if(v==null||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<0)throw Error('Enter physical count for '+i.name);return {name:i.name,unit:i.unit,physical:Number(v),system:i.stock,variance:i.stock==null?null:Math.round((Number(v)-Number(i.stock))*1e6)/1e6};});
      if(Object.values(values).some(r=>!['unmade','made','partial'].includes(r.status)))throw Error('Review every active order.');
      add(out,'h4','3. Proposed physical counts (not saved)','font-bold text-xs');
      for(const r of result){const box=add(out,'div',undefined,'border rounded-lg p-2');add(box,'p',r.name,'font-bold text-xs');add(box,'p',`New current stock: ${r.physical} ${r.unit}`,'text-xs');add(box,'p',`Current system: ${r.system??'Unconfirmed'} · Adjustment: ${r.variance??'Review required'}`,'text-xs');}
      add(out,'p',pendingRows===null?'Pending receipt check not completed.':pendingRows.length?'Pending receipts exist; review them first.':'Outstanding purchase check complete.','text-xs text-amber-800');
      add(out,'p','Local estimate only. Use Server Preview for final validation and application if enabled.','text-xs text-amber-800');
    }catch(e){message.textContent=e.message}
  };
  button(panel,'Calculate proposed balance',compute);
  const serverPreview=button(panel,'Server Preview',async()=>{
    prepared=null;apply.disabled=true;serverPreview.disabled=true;message.textContent='';
    try{
      if(fingerprint()!==before||stale&&!reviewed.checked||hasPendingStockChanges()||hasConfigDraft||isSyncing)throw Error('Recheck draft and sync first.');
      const draft=capture();
      const src=await pushCloudAction({action:alreadyActive?'cleanSource':'reconSource'});
      if(!src?.ok)throw Error(src?.message||src?.error||'Backend not enabled.');
      if(fingerprint()!==before||String(src.version)!==String(getCloudSyncMeta().version)){await syncFromCloud(true,true);throw Error('Cloud data changed; reopen and recheck.')}
      const result=await pushCloudAction({action:alreadyActive?'cleanPreview':'reconPreview',token:src.token,draft});
      if(!result?.ok)throw Error(result?.message||result?.error||'Server preview failed');
      if(fingerprint()!==before||String(result.version)!==String(src.version)||JSON.stringify(capture())!==JSON.stringify(draft))throw Error('Draft or source changed during preview.');
      out.replaceChildren();add(out,'h4','Server-validated balances','font-bold text-xs');
      for(const b of result.balances||[]){add(out,'p',b.name+' · Current '+b.system+' → '+b.physical+' '+b.unit,'text-xs')}
      for(const p of result.pending||[])add(out,'p','Outstanding: '+p.name+' · '+p.remaining+' '+p.unit,'text-xs text-amber-800');
      if(result.stockModel!==3||!result.canApply)throw Error('Server preview not valid for Simple Inventory V3.');
      prepared={token:src.token,draft,pendingAcknowledged:(result.pending||[]).map(x=>x.id),requestId:afkReconRequestId()};
      apply.disabled=false;
    }catch(e){message.textContent=e.message}finally{serverPreview.disabled=false}
  });
  serverPreviewButton=serverPreview;serverPreview.disabled=true;
  const apply=button(panel,'Confirm & Apply Physical Count',async()=>{
    if(!prepared||fingerprint()!==before||JSON.stringify(capture())!==JSON.stringify(prepared.draft)){message.textContent='Run Server Preview again.';apply.disabled=true;return;}
    if(prepared.pendingAcknowledged.length&&!window.confirm('Confirm ALL outstanding purchase quantities have NOT physically arrived. If already received, record Receive Item first and recount.'))return;
    if(!window.confirm('Apply the verified physical count? Prior balances and order history will be retained.'))return;
    const payload={action:alreadyActive?'cleanApply':'reconApply',...prepared,confirm:true};
    try{localStorage.setItem(applyKey,JSON.stringify(payload));apply.disabled=true;const r=await pushCloudAction(payload);
      if(!r?.ok)throw Error(r?.message||r?.error||'Confirmation uncertain. Use Check / Retry previous application.');
      localStorage.setItem('AFK_RECON_LAST_APPLIED:'+config.scriptUrl,JSON.stringify({payload,appliedAt:new Date().toISOString()}));localStorage.removeItem(applyKey);localStorage.removeItem(draftKey);afkReconHandleMeta(r.reconciliation||{active:true});await syncFromCloud(true,true);afkOpenReconciliationPreview();
    }catch(e){message.textContent=e.message}
  });
  apply.disabled=true;
  button(panel,'Check / Retry previous application',async()=>{
    try{const payload=JSON.parse(localStorage.getItem(applyKey)||'null');if(!payload)throw Error('No uncertain application saved on this device.');
      if(!window.confirm('Check or retry the exact same application ID? It cannot be posted twice.'))return;
      const r=await pushCloudAction(payload);if(!r?.ok)throw Error(r?.message||r?.error||'Application not confirmed');
      localStorage.setItem('AFK_RECON_LAST_APPLIED:'+config.scriptUrl,JSON.stringify({payload,appliedAt:new Date().toISOString()}));localStorage.removeItem(applyKey);localStorage.removeItem(draftKey);afkReconHandleMeta(r.reconciliation||{active:true});await syncFromCloud(true,true);afkOpenReconciliationPreview();
    }catch(e){message.textContent=e.message}
  });
}


/** Server-authoritative, read-only forecast; no stock writes or local deduction. */
function afkRestockDateRange(today,days){
  const d=new Date(today+'T12:00:00');d.setDate(d.getDate()+days-1);
  return {from:today,to:[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
}
function afkOpenRestockPlanner(){
  const panel=document.getElementById('afk-restock-panel');if(!panel)return;
  panel.hidden=false;panel.replaceChildren();
  const add=(p,tag,t,cls)=>{const e=document.createElement(tag);if(t!==undefined)e.textContent=t;if(cls)e.className=cls;p.appendChild(e);return e};
  const btn=(p,t,fn)=>{const e=add(p,'button',t,'border rounded-lg px-3 py-2 text-xs font-bold bg-white');e.type='button';e.addEventListener('click',fn);return e};
  const head=add(panel,'div',undefined,'flex justify-between items-center gap-2');
  add(head,'h3','Restock Planner','text-sm font-extrabold');btn(head,'Close',()=>{panel.hidden=true;panel.replaceChildren()});
  add(panel,'p','Estimate ingredients for unfinished production by delivery date. Current stock is not deducted. Receive items only when they arrive.','text-xs text-stone-600');
  const presets=add(panel,'div',undefined,'flex flex-wrap gap-2');
  const fields=add(panel,'div',undefined,'grid grid-cols-2 gap-2');
  const dateField=(label)=>{const l=add(fields,'label',label,'text-xs font-bold');const i=add(l,'input',undefined,'w-full border rounded-lg p-2 text-xs');i.type='date';return i;};
  const from=dateField('From'),to=dateField('To');
  let serial=0;
  const out=add(panel,'div',undefined,'space-y-2'),note=add(panel,'p','','text-xs font-semibold');
  const clear=()=>{serial++;out.replaceChildren();note.textContent='Refresh estimate for this range.';};
  const setRange=days=>{const x=afkRestockDateRange(getTodayISO(),days);from.value=x.from;to.value=x.to;clear();};
  for(const [name,n] of [['Today',1],['Next 3 Days',3],['Next 7 Days',7],['Next 30 Days',30]])btn(presets,name,()=>setRange(n));
  const earlierLabel=add(panel,'label',undefined,'flex gap-2 items-center text-xs');
  const earlier=add(earlierLabel,'input');earlier.type='checkbox';earlier.checked=true;add(earlierLabel,'span','Include unfinished orders before From date');
  const onlyLabel=add(panel,'label',undefined,'flex gap-2 items-center text-xs');
  const only=add(onlyLabel,'input');only.type='checkbox';only.checked=true;add(onlyLabel,'span','Show only ingredients to buy');
  from.addEventListener('change',clear);to.addEventListener('change',clear);earlier.addEventListener('change',clear);only.addEventListener('change',clear);
  setRange(3);
  const refresh=btn(panel,'Calculate Restock',async()=>{
    const ticket=++serial;refresh.disabled=true;note.textContent='Checking current stock and unfinished orders…';out.replaceChildren();
    try{
      if(!config.scriptUrl||!config.pin||hasPendingStockChanges()||hasConfigDraft||isSyncing||pendingCloudActionCount>0)throw Error('Finish cloud sync and recipe changes first.');
      if(!from.value||!to.value||from.value>to.value)throw Error('Choose a valid date range.');
      const req={action:'restockPlan',from:from.value,to:to.value,includeEarlier:earlier.checked};
      const res=await pushCloudAction(req);
      if(ticket!==serial)return;
      if(!res?.ok)throw Error(res?.message||res?.error||'Planner unavailable');
      note.textContent=res.orderCount+' unfinished order(s) · '+res.earlierCount+' before selected range · '+res.from+' to '+res.to;
      const rows=(res.rows||[]).filter(r=>!only.checked||r.minimumToBuy>0);
      if(!rows.length)add(out,'p','No additional ingredients needed for the selected orders.','text-xs font-bold text-emerald-700');
      for(const r of rows){
        const box=add(out,'div',undefined,'border rounded-xl p-3 space-y-1');
        add(box,'p',r.name,'text-xs font-bold');
        add(box,'p','Current: '+r.stock+' '+r.unit+' · Estimated usage: '+r.usage+' '+r.unit,'text-xs');
        add(box,'p','Minimum to buy: '+r.minimumToBuy+' '+r.unit,'text-xs font-bold '+(r.minimumToBuy>0?'text-rose-700':'text-emerald-700'));
      }
      add(out,'p','Estimate only. Excludes unreceived purchases; add a safety buffer if needed. Refresh after order or stock changes.','text-[10px] text-stone-500');
    }catch(e){if(ticket===serial)note.textContent=e.message}finally{refresh.disabled=false}
  });
}
