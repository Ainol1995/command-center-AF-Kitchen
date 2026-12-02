/* V5 durable outbox. Canonical orders stay separate from provisional display.
   Each operation has its own storage key: an interrupted write cannot erase other pending orders. */
function afFastQueueStore(storage,url){
  const prefix='AFK_FAST_ORDER_V5:'+encodeURIComponent(url)+':';
  const copy=x=>JSON.parse(JSON.stringify(x));
  const list=()=>{
    const a=[];
    for(let i=0;i<storage.length;i++){
      const k=storage.key(i);if(!k||!k.startsWith(prefix))continue;
      const v=JSON.parse(storage.getItem(k));if(!v||v.id!==k.slice(prefix.length)||!v.payload)throw Error('Order queue requires review.');
      a.push(v);
    }
    return a.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
  };
  const put=r=>{storage.setItem(prefix+r.id,JSON.stringify(r));return copy(r);};
  return {list,put,remove:id=>storage.removeItem(prefix+id),archive:r=>{storage.setItem('AFK_FAST_ORDER_V5_ARCHIVE:'+encodeURIComponent(url)+':'+r.id,JSON.stringify(r));storage.removeItem(prefix+r.id);}};
}
function afFastOverlay(canonical,queue){
  const by=new Map(canonical.map(o=>[String(o.id),o]));
  for(const r of queue){
    if(r.state==='failed')continue;
    const p=r.payload,id=String(p.order?.id||p.orderId);
    if(p.action==='deleteOrder'){by.delete(id);continue;}
    if(p.action==='markOrderPaid'){const old=by.get(id);if(old)by.set(id,{...old,paidAmount:old.total,paymentStatus:'Paid'});continue;}
    by.set(id,{...p.order});
  }
  return [...by.values()];
}
function afFastApplyDelta(canonical,delta){
  if(!delta||typeof delta.id!=='string'||delta.order!==null&&(!delta.order||String(delta.order.id)!==delta.id))throw Error('Invalid server confirmation.');
  const out=canonical.filter(o=>String(o.id)!==delta.id);
  if(delta.order)out.push(delta.order);
  return out;
}
let afFastRunning=false,afFastOverlayDepth=0,afFastTimer=null;
function afFastStore(){return afFastQueueStore(localStorage,config.scriptUrl||'');}
function afFastList(){return afFastStore().list();}
function afFastPending(id){return afFastList().some(r=>String(r.payload.order?.id||r.payload.orderId)===String(id));}
function afFastRender(fn){
  if(afFastOverlayDepth)return fn();
  const base=orders;
  let queue;try{queue=afFastList();}catch(e){queue=[];}
  try{orders=afFastOverlay(base,queue);afFastOverlayDepth++;return fn();}
  finally{afFastOverlayDepth=0;orders=base;}
}
function afFastCanUse(){return !!(config.scriptUrl&&config.pin&&afkPhysicalStockMode()&&sessionStorage.getItem(SESSION_UNLOCK_KEY)==='1');}
function afFastQueue(payload){
  if(!afFastCanUse())throw Error('Connect and sync the physical inventory first.');
  const orderId=String(payload.order?.id||payload.orderId||'');
  if(!orderId||afFastPending(orderId))throw Error('This order has an outstanding sync request. Review it first.');
  if(localStorage.getItem('AFK_V2_CREATE_PENDING:'+config.scriptUrl))throw Error('An earlier V4 create is uncertain. Resolve it before using the queue.');
  const started=performance.now(),id=afkReconRequestId();
  afFastStore().put({id,createdAt:Date.now(),state:'pending',payload:{...payload,fastOrderVersion:5,requestId:id},attempts:0});
  afPerfRecord('localOrderSave',performance.now()-started);
  return id;
}
function afFastSchedule(delay=0){
  if(afFastTimer!==null)return;
  afFastTimer=setTimeout(()=>{afFastTimer=null;afFastDrain().catch(e=>showToast('Order queue: '+e.message,true));},delay);
}
function afFastRenderQueue(){
  const panel=document.getElementById('af-fast-queue-panel');if(!panel)return;
  panel.replaceChildren();
  let list;try{list=afFastList();}catch(e){panel.hidden=false;panel.textContent='Order queue requires review. Do not clear app data.';return;}
  panel.hidden=!list.length;
  if(!list.length)return;
  const add=(parent,tag,msg,cls)=>{const el=document.createElement(tag);el.textContent=msg;if(cls)el.className=cls;parent.appendChild(el);return el;};
  add(panel,'p','Order Sync Queue · '+list.length+' outstanding','text-xs font-bold');
  add(panel,'p','Pending orders and Home estimates are provisional. Analytics uses confirmed orders. Do not clear app data.','text-[10px] text-stone-600');
  for(const r of list){
    const row=add(panel,'div','','border-t pt-2 space-y-1');
    const p=r.payload,orderId=p.order?.id||p.orderId;
    add(row,'p',(p.order?.customer||orders.find(o=>o.id===orderId)?.customer||orderId)+' · '+p.action,'text-xs font-bold');
    add(row,'p',(r.state==='failed'?'Sync Failed — ':r.state==='uncertain'?'Pending verification — ':'Pending Cloud Sync — ')+(r.message||''),'text-[10px] text-amber-800');
    const btn=add(row,'button','Retry same request','text-xs border rounded-lg px-2 py-1');btn.type='button';btn.onclick=()=>{if(afFastRunning)return;afFastStore().put({...r,state:'pending',message:''});afFastRenderQueue();afFastSchedule();};
    if(r.state==='failed'){
      const review=add(row,'button','Review / keep rejected request','text-xs border rounded-lg px-2 py-1');review.type='button';
      review.onclick=async()=>{if(afFastRunning)return;if(!confirm('Keep a local archived copy of this rejected request and reload cloud orders? Re-enter the change only after reviewing the latest order.'))return;
        afFastStore().archive(r);renderDashboardAll();await syncFromCloud(true,true);};
    }
  }
}
async function afFastDrain(){
  if(afFastRunning||!afFastCanUse()||navigator.onLine===false||document.visibilityState!=='visible'||afPerfWriteBusy||isSyncing||pendingCloudActionCount>0)return;
  const run=async()=>{
    if(afFastRunning)return;
    afFastRunning=true;const url=config.scriptUrl;
    try{
      const store=afFastStore();
      for(const r of store.list()){
        if(config.scriptUrl!==url||!afFastCanUse()||navigator.onLine===false||document.visibilityState!=='visible'||afPerfWriteBusy||isSyncing||pendingCloudActionCount>0)break;
        if(r.state==='failed')continue;
        const current=store.list().find(x=>x.id===r.id);if(!current||current.state==='failed')continue;
        const baseVersion=getCloudSyncMeta().version,baseSnapshot=localStorage.getItem(ORDERS_KEY);
        const req={...current.payload,baseVersion:!syncRefreshNeeded&&baseSnapshot===JSON.stringify(orders)?baseVersion:''};
        // Do not acknowledge an uncertain write until the exact operation is verified.
        store.put({...current,state:'uncertain',attempts:(current.attempts||0)+1,message:'Checking cloud'});
        const res=await pushCloudAction(req);
        if(config.scriptUrl!==url)break;
        if(res?.ok&&res.fastDelta){
          const currentVersion=getCloudSyncMeta().version,persisted=localStorage.getItem(ORDERS_KEY);
          const newer=Number(currentVersion)>Number(res.version);
          const unchanged=baseSnapshot===persisted&&String(currentVersion)===String(baseVersion);
          // Never regress a newer snapshot written by another tab; request a full refresh.
          const canonical=persisted?JSON.parse(persisted):orders;
          const next=newer?canonical:afFastApplyDelta(canonical,res.fastDelta);
          localStorage.setItem(ORDERS_KEY,JSON.stringify(next));orders=next;
          if(!newer&&unchanged&&req.baseVersion&&!res.fastDelta.needsFullSync&&String(res.fastDelta.baseVersion)===String(baseVersion))rememberCloudSync(res.version,res.serverTime);
          else syncRefreshNeeded=true;
          store.remove(r.id);renderDashboardAll();showToast('Order cloud synced.');
        }else{
          const definitive=['CONFLICT','FAST_COMPLETION_SERVER_REQUIRED','FAST_REJECTED'].includes(res?.error);
          store.put({...current,state:definitive?'failed':'uncertain',attempts:(current.attempts||0)+1,message:res?.message||res?.error||'Cloud response not confirmed'});
          renderDashboardAll();
          if(!definitive)break;
        }
      }
    }finally{afFastRunning=false;afFastRenderQueue();if(syncRefreshNeeded)scheduleDeferredCloudSync();}
  };
  // Safari versions without Web Locks still have server-side exact retry IDs and expected row versions.
  if(navigator.locks?.request)await navigator.locks.request('AFK_FAST_ORDER_V5:'+config.scriptUrl,{ifAvailable:true},lock=>lock?run():undefined);
  else await run();
}
function afFastGuardOrder(id){
  if(afFastPending(id)){showToast('This order is pending sync or requires review. Check Order Sync Queue first.',true);return false;}return true;
}
function afFastSubmit(payload){
  try{afFastQueue(payload);closeOrderModal();renderDashboardAll();showToast('Saved on this device — Pending Cloud Sync');afFastSchedule();return true;}
  catch(e){showToast(e.message,true);return false;}
}
