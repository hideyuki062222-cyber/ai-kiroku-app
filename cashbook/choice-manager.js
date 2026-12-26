(()=>{
 const $=id=>document.getElementById(id);
 const archived=2147483647;
 const can=()=>membership&&organization&&NexiaPermissions.canFull(membership,'cashbook_management',organization);
 const launch=document.createElement('button');
 launch.id='manageChoices';launch.className='btn';launch.textContent='品名・店名を管理';launch.hidden=true;
 $('adminCard').before(launch);
 const dialog=document.createElement('dialog');
 dialog.id='choiceManager';
 dialog.innerHTML=`<style>
 #choiceManager{border:0;border-radius:18px;padding:14px;width:min(94vw,620px);max-height:88dvh;color:#183233}
 #choiceManager::backdrop{background:#10253688}
 #choiceManager header{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
 #choiceManager button{border:1px solid #ccdadd;background:white;border-radius:9px;padding:8px;min-height:40px;font-size:14px;color:#174343;cursor:pointer}
 #choiceManager button:disabled{opacity:.35}
 #choiceManager button[aria-pressed=true]{background:#174343;color:white}
 #choiceManager .cmRow{display:flex;gap:4px;align-items:center;border-bottom:1px solid #e2ebee;padding:6px 0}
 #choiceManager .cmRow b{flex:1;min-width:0;overflow-wrap:anywhere;font-size:14px}
 #choiceManager .grip{touch-action:none;cursor:grab;user-select:none;font-size:22px;padding:8px 5px}
 #choiceManager .cmRow button{padding:6px;flex-shrink:0}
 #choiceManager .cmDrop{background:#dcf4ea}
 #cmList{max-height:51dvh;overflow:auto;overscroll-behavior:contain}
 #cmStatus{font-size:13px;margin:10px 0;overflow-wrap:anywhere}
 </style><header><button id="cmItem">品名</button><button id="cmStore">店名</button><button id="cmAdd">＋追加</button><button id="cmClose" style="margin-left:auto">閉じる</button></header>
 <div id="cmStatus" role="status"></div><div id="cmList"></div>`;
 document.body.append(dialog);
 let kind='item',org,busy=false;
 const list=$('cmList'),status=$('cmStatus');
 const sync=()=>{
  launch.hidden=!can();launch.style.display=can()?'inline-flex':'none';
  $('pickerAddBtn').style.display=can()?'':'none';
  if(dialog.open&&(!can()||organization.id!==org))dialog.close();
 };
 window.addEventListener('nexia-permissions-changed',sync);
 const render=window.renderChoices;
 window.renderChoices=function(){sync();return render()};
 // Only explicit additions may change the shared list. Editing history must never recreate an old label.
 window.rememberChoice=async()=>{};
 const add=window.saveChoiceMaster;
 const open=window.openChoiceAdd;window.openChoiceAdd=(...args)=>{if(can())return open(...args)};
 window.saveChoiceMaster=async()=>{
  if(!can())return;
  const value=$('newChoiceInput').value.trim();
  if(choices.some(x=>x.kind===choiceAddKind&&x.label===value&&x.sort_order===archived)){
   $('choiceStatus').textContent='削除済みです。「品名・店名を管理」から復元してください。';return;
  }
  return add();
 };
 const rows=()=>choices.filter(x=>x.kind===kind&&x.organization_id===org);
 const active=()=>rows().filter(x=>x.sort_order!==archived);
 function check(){if(!can()||organization.id!==org||membership.organization_id!==org)throw Error('事業所と権限を確認してください。')}
 async function read(){
  check();
  const {data,error}=await db.from('cashbook_choices').select('*').eq('organization_id',org).order('sort_order').order('created_at',{ascending:false}).order('id');
  check();if(error)throw error;
  choices=data.sort((a,b)=>a.sort_order-b.sort_order);renderChoices();draw();
 }
 async function run(action,message){
  if(busy)return;
  busy=true;list.inert=true;status.textContent='処理中…';
  try{
   check();await NexiaPermissions.requireEdit(db,membership,organization,session.user.id,'cashbook_management',true);check();
   if(action)await action();
   await read();status.textContent=message||'⠿ をドラッグ、または ↑ ↓ で並び替え。変更は事業所内で共有されます。';
  }catch(e){
   try{await read()}catch{list.replaceChildren()}
   status.textContent=e.code==='23505'?'同じ名前が登録されています。':'処理を完了できませんでした。最新の一覧を確認してください。 '+e.message;
  }finally{busy=false;list.inert=false}
 }
 async function update(x,values){
  check();
  const {data,error}=await db.from('cashbook_choices').update(values).eq('organization_id',org).eq('kind',kind).eq('id',x.id).eq('label',x.label).eq('sort_order',x.sort_order).select('id');
  if(error)throw error;
  if(data?.length!==1||data[0].id!==x.id)throw Error('他の職員による変更または権限の変更があります。');
 }
 function edit(x){
  const value=prompt((kind==='item'?'品名':'店名')+(x?'を変更':'を追加'),x?.label||'')?.trim();
  if(!value||value===x?.label)return;
  if(value.length>120||/[\r\n]/.test(value)){status.textContent='120文字以内の1行で入力してください。';return}
  if(rows().some(r=>r.label===value)){status.textContent='登録済みの名前です。削除済みの候補も確認してください。';return}
  run(async()=>{
   if(x)return update(x,{label:value});
   const {error}=await db.from('cashbook_choices').insert({organization_id:org,kind,label:value,sort_order:0,created_by:session.user.id});
   if(error)throw error;
  },'保存しました。過去の出納帳は変更していません。');
 }
 function move(from,to){
  const items=active();if(from===to||!items[to]||!items[from])return;
  const [x]=items.splice(from,1);items.splice(to,0,x);
  run(async()=>{
   const left=items[to-1]?.sort_order,right=items[to+1]?.sort_order;
   if(left==null||right==null||right-left>1){
    const rank=left==null?right-1024:right==null?left+1024:Math.floor((left+right)/2);
    if(rank<archived&&rank>=-2147483648)return update(x,{sort_order:rank});
   }
   // Split only the tied prefix or suffix, preserving the order of all unmoved rows.
   if(to<items.length/2){
    let rank=right;
    for(let i=to;i>=0;i--){if(i!==to&&items[i].sort_order<rank)break;await update(items[i],{sort_order:rank-=1024})}
   }else{
    let rank=left;
    for(let i=to;i<items.length;i++){if(i!==to&&items[i].sort_order>rank)break;await update(items[i],{sort_order:rank+=1024})}
   }
  },'順番を保存しました。');
 }
 function draw(){
  const scroll=list.scrollTop;list.replaceChildren();
  $('cmItem').setAttribute('aria-pressed',kind==='item');$('cmStore').setAttribute('aria-pressed',kind==='store');
  const items=active();
  function row(x,i,parent){
   const line=document.createElement('div');line.className='cmRow';parent.append(line);
   function button(label,fn,disabled=false){
    const b=document.createElement('button');b.textContent=label;b.disabled=disabled;b.onclick=fn;line.append(b);return b;
   }
   if(i>=0){
    line.dataset.pos=i;
    const grip=document.createElement('span');grip.className='grip';grip.textContent='⠿';line.append(grip);
    let over;
    grip.onpointerdown=e=>{grip.setPointerCapture(e.pointerId);over=line};
    grip.onpointermove=e=>{
     if(!grip.hasPointerCapture(e.pointerId))return;
     const bounds=list.getBoundingClientRect();
     if(e.clientY<bounds.top+25)list.scrollTop-=14;
     if(e.clientY>bounds.bottom-25)list.scrollTop+=14;
     over?.classList.remove('cmDrop');
     over=document.elementFromPoint(e.clientX,e.clientY)?.closest('#cmList [data-pos]');
     over?.classList.add('cmDrop');
    };
    grip.onpointercancel=()=>over?.classList.remove('cmDrop');
    grip.onpointerup=()=>{if(over){over.classList.remove('cmDrop');move(i,Number(over.dataset.pos))}};
   }
   const name=document.createElement('b');name.textContent=x.label;line.append(name);
   if(i<0){button('復元',()=>run(()=>update(x,{sort_order:0}),'復元しました。'));return}
   button('↑',()=>move(i,i-1),i===0);button('↓',()=>move(i,i+1),i===items.length-1);
   button('編集',()=>edit(x));
   button('削除',()=>{if(confirm('「'+x.label+'」を事業所の候補から削除しますか？過去の記録は残ります。'))run(()=>update(x,{sort_order:archived}),'削除済みから復元できます。')}).style.color='#aa2634';
  }
  items.forEach((x,i)=>row(x,i,list));
  const deleted=rows().filter(x=>x.sort_order===archived);
  if(deleted.length){
   const d=document.createElement('details'),s=document.createElement('summary');s.textContent='削除済み（'+deleted.length+'）';d.append(s);list.append(d);
   deleted.forEach(x=>row(x,-1,d));
  }
  if(!list.children.length)list.textContent='候補がありません。';
  list.scrollTop=scroll;
 }
 launch.onclick=()=>{if(!can()||busy)return;org=organization.id;kind='item';list.replaceChildren();dialog.showModal();run()};
 $('cmClose').onclick=()=>{if(!busy)dialog.close()};
 dialog.oncancel=e=>{if(busy)e.preventDefault()};
 $('cmAdd').onclick=()=>{if(!busy)edit()};
 for(const k of ['item','store'])$(k==='item'?'cmItem':'cmStore').onclick=()=>{if(!busy){kind=k;status.textContent='変更は事業所内で共有されます。';draw();list.scrollTop=0}};
})();