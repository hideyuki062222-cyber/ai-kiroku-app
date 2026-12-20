// Only the additional service-setting surface; ordinary assignment editing is unchanged.
(()=>{
 const can=()=>NexiaPermissions.can(membership,'assignment_settings',organization);
 async function prime(){
  if(typeof organization==='undefined'||!organization||typeof membership==='undefined'||!membership||!session?.user){setTimeout(prime,100);return;}
  const orgId=organization.id,userId=session.user.id;await NexiaPermissions.load(sb,membership,organization,userId);
  if(organization.id===orgId&&session?.user.id===userId)renderClientSettings();
 }
 prime();
 const originalLoad=loadAll,originalRender=renderClientSettings;
 loadAll=async function(...args){await NexiaPermissions.load(sb,membership,organization,session.user.id);return originalLoad.apply(this,args);};
 const box=document.getElementById('clientSettings');
 const drafts=new Map();
 let saving=null,scope='';
 const key=()=>organization.id+'/'+session.user.id;
 const active=cid=>slots.filter(s=>s.client_id===cid&&s.is_active);
 const times=cid=>active(cid).map(s=>s.service_time).sort();
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const field=cid=>box.querySelector('[data-times="'+cid+'"]');
 box.addEventListener('input',e=>{
  const input=e.target,cid=input.dataset.times;
  if(!cid||!can()||scope!==key())return;
  if(input.value===input.defaultValue){drafts.delete(cid);return;}
  drafts.set(cid,{value:input.value,expected:drafts.get(cid)?.expected||normalizeTimes(input.defaultValue)});
 });
 renderClientSettings=function(...args){
  if(!can()){drafts.clear();box.textContent='担当時間・サービス設定は管理者または施設編集者が変更できます。';return;}
  if(scope!==key()){scope=key();drafts.clear();}
  const focused=document.activeElement;
  if(box.contains(focused)&&focused.dataset.times&&field(focused.dataset.times)===focused&&
     clients.some(c=>c.id===focused.dataset.times)&&!saving)return;
  originalRender.apply(this,args);
  for(const [cid,draft] of drafts){
   const input=field(cid);
   if(input)input.value=draft.value;
  }
  lock();
 };
 function lock(){
  box.querySelectorAll('[data-save-times]').forEach(b=>b.disabled=!!saving);
  box.querySelectorAll('[data-times]').forEach(i=>i.readOnly=i.dataset.times===saving);
 }
 saveTimes=async function(cid){
  if(saving||!can()||scope!==key())return;
  const input=field(cid),org=organization.id,user=session.user.id;
  if(!input)return;
  const raw=input.value.normalize('NFKC'),ts=normalizeTimes(raw);
  if(!ts||ts.length!==raw.split(/[\/、,\s]+/).filter(Boolean).length)return alert('重複のない時刻を 7:00 / 13:00 / 17:30 の形式で入力してください。');
  const expected=drafts.get(cid)?.expected||normalizeTimes(input.defaultValue);
  const removed=active(cid).filter(s=>!ts.includes(s.service_time));
  const added=ts.filter(t=>!expected.includes(t));
  const conflict='別の端末で時間が変わっています。入力内容を控えて画面を再読み込みしてください。';
  saving=cid;lock();
  let wrote=false;
  try{
   await NexiaPermissions.requireEdit(sb,membership,organization,user,'assignment_settings');
   if(org!==organization.id||user!==session.user.id||!same(times(cid),expected))throw Error(conflict);
   if(same(expected,ts))return alert('保存済みの時間と同じです。');
   if(membership.role==='admin'&&removed.length===1&&added.length===1){
    const old=removed[0],t=added[0];
    const {data,error}=await sb.from('client_service_slots').update({service_time:t,sort_order:orderMinute(t),updated_at:new Date().toISOString()})
      .eq('organization_id',org).eq('client_id',cid).eq('id',old.id).eq('is_active',true).eq('service_time',old.service_time).select('id,service_time');
    if(error)throw error;
    if(data?.length!==1||data[0].id!==old.id||data[0].service_time!==t)throw Error(conflict);
   }else{
    if(removed.length&&!confirm('外す時間：'+removed.map(s=>fmtTime(s.service_time)).join(' / ')+'。'+(added.length?'新しい時間に曜日・サービス内容は移りません。':'')+'既存の担当割当・記録は変更しません。続けますか？'))return;
    const {error}=await sb.rpc('save_facility_service_times',{p_org:org,p_client:cid,p_times:ts,p_expected_times:expected});
    if(error)throw error;
   }
   wrote=true;
   await loadAll();
   if(org!==organization.id||user!==session.user.id||!same(times(cid),ts))throw Error('最新の時間を再読み込みしてください。');
   drafts.delete(cid);
   if(field(cid))field(cid).value=currentTimes(cid).join(' / ');
   alert('サービス時間を保存しました。登録済みの担当割当・AI記録は変更していません。');
  }catch(e){
   alert((wrote?'保存結果を確認できませんでした：':'保存できませんでした：')+(e.code==='23505'?'変更先に既存の時間枠があります。元の時間は保持しています。':e.message==='service_times_conflict'?conflict:e.message));
  }finally{saving=null;lock();}
 };
})();
