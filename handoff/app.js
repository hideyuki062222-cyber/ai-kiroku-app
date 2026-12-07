// NEXIA handoff: existing templates/vitals retained from 91b47bf, workflow audited by RPCs.
const SUPABASE_URL="https://pagamoaxhqszojxrpxyu.supabase.co";
const SUPABASE_KEY="sb_publishable_GQFRQYCo2oACYAh9lj9ZyA_JqfIPJGT";
const db=supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
let quickInputs=[];
let session=null,membership=null,memberships=[],organization=null,organizations=[],clients=[],allClients=[],staffMap={},entries=[],confirmations=new Set();
let selectedDate=HandoffRules.dutyDay(),shiftFilter="all",filterMode="all",entryShift="day",entryItems=[],selectedClientId=null;
let viewMode="day",dayLayout="list",followDutyDay=true,historyClientId=null,historyDays=7,historyEntries=[],selectedQuickCategory="";

const DEFAULT_QUICK_CATEGORIES=["食事","入浴","排泄","服薬","体調","睡眠","受診","予定","コール","物品","家族連絡","その他"];
let quickCategories=DEFAULT_QUICK_CATEGORIES.map(key=>({category_key:key,name:key}));
let categoryEditName='',categoriesLoaded=false,categorySaving=false;

function localDate(d=new Date()){return HandoffRules.date(d)}

function esc(v=""){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}

function fmtDate(v){const d=new Date(v+"T12:00:00");return d.toLocaleDateString("ja-JP",{month:"numeric",day:"numeric",weekday:"short"})}

function fmtTime(v){return new Date(v).toLocaleTimeString("ja-JP",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Tokyo"})}

const clientLabel=NexiaClientDisplay.label;

function entryStaff(e){return e.source_label||staffName(e.created_by)}

function show(id){document.getElementById(id).classList.remove("hidden")} function hide(id){document.getElementById(id).classList.add("hidden")}


async function loadQuickInputs(){
 const org=membership.organization_id;
 const [items,catalog]=await Promise.all([
  db.from('handoff_quick_inputs').select('id,label,category,sort_order').eq('organization_id',org).order('sort_order').order('created_at'),
  db.from('handoff_categories').select('category_key,name').eq('organization_id',org).order('sort_order').order('name').order('category_key')
 ]);
 if(!membership||membership.organization_id!==org)return;
 if(items.error)console.error(items.error);
 quickInputs=items.data||[];
 categoriesLoaded=!catalog.error&&!!catalog.data?.length;
 if(categoriesLoaded)quickCategories=catalog.data;
 renderCategorySettings();
 renderCats();
 renderQuickManage();
}

function fillCategorySelect(id,firstLabel){
 const select=$(id),selected=select.value;
 const options=quickCategories.map(({name,category_key})=>new Option(name,category_key));
 if(firstLabel)options.unshift(new Option(firstLabel,''));
 select.replaceChildren(...options);
 if(options.some(option=>option.value===selected))select.value=selected;
}

function renderCategorySettings(){
 fillCategorySelect('historyCategory','すべてのカテゴリー');
 fillCategorySelect('newQuickCategory');
 fillCategorySelect('manageQuickCategory','新しいカテゴリー');
 $('quickCategoryFields').disabled=!categoriesLoaded||categorySaving;
 $('quickCategoryUnavailable').hidden=categoriesLoaded;
}

function chooseQuickCategory(){
 const key=$('manageQuickCategory').value;
 categoryEditName=quickCategories.find(row=>row.category_key===key)?.name||'';
 $('quickCategoryName').value=categoryEditName;
 $('saveQuickCategory').textContent=key?'名称を保存':'カテゴリーを追加';
 $('quickCategoryStatus').textContent='';
}

async function saveQuickCategory(event){
 event.preventDefault();
 if(!categoriesLoaded||categorySaving||!organization||!membership)return;
 const id=$('manageQuickCategory').value,name=$('quickCategoryName').value.trim(),previousName=categoryEditName;
 const org=organization.id,status=$('quickCategoryStatus');
 if(!name||[...name].length>40){status.textContent='カテゴリー名を1〜40文字で入力してください。';return;}
 if(id&&name===previousName){status.textContent='変更する名前を入力してください。';return;}
 categorySaving=true;$('quickCategoryFields').disabled=true;status.textContent='保存中…';
 try{
  await NexiaPermissions.requireEdit(db,membership,organization,session.user.id,'handoff_settings');
  const table=db.from('handoff_categories');
  const query=id?table.update({name}).eq('organization_id',org).eq('category_key',id).eq('name',previousName):
   table.insert({organization_id:org,name});
  const [saved]=requireData(await query.select('organization_id,category_key,name'));
  if(!saved||saved.organization_id!==org||saved.name!==name||(id&&saved.category_key!==id)){
   await loadQuickInputs();
   chooseQuickCategory();
   throw Error('別の職員が変更しました。最新の名称を確認してください。');
  }
  await loadQuickInputs();
  if(!categoriesLoaded){status.textContent='保存しました。一覧の更新には画面の再読み込みが必要です。';return;}
  $('manageQuickCategory').value=saved.category_key;
  $('newQuickCategory').value=saved.category_key;
  chooseQuickCategory();
  status.textContent=id?'カテゴリー名を変更しました。':'カテゴリーを追加しました。';
 }catch(error){
  status.textContent=error.code==='23505'?'同じ名前のカテゴリーがあります。':error.message;
 }finally{
  categorySaving=false;$('quickCategoryFields').disabled=!categoriesLoaded;
 }
}

function entryClientText(value){
 if(value==="__general__") return "📌 全体申し送り・備考";
 const c=clients.find(x=>x.id===value);
 return c ? clientLabel(c) : "利用者を選ぶ";
}

function updateEntryClientButton(){
 const sel=document.getElementById("entryClient"),txt=document.getElementById("entryClientButtonText");
 if(sel&&txt) txt.textContent=entryClientText(sel.value);
}

function openClientPicker(){
 const search=document.getElementById("clientSearch");
 if(search) search.value="";
 renderClientPicker();
 show("clientPickerOverlay");
 setTimeout(()=>{if(search)search.focus()},150);
}

function closeClientPicker(){hide("clientPickerOverlay")}

function renderClientPicker(){
 const q=(document.getElementById("clientSearch")?.value||"").trim().toLowerCase();
 const current=document.getElementById("entryClient")?.value||"";
 let items=[{id:"__general__",label:"📌 全体申し送り・備考",general:true},...clients.map(c=>({id:c.id,label:clientLabel(c),general:false}))];
 if(q) items=items.filter(x=>x.label.toLowerCase().includes(q));
 document.getElementById("clientPickerList").innerHTML=items.map(x=>'<button type="button" class="client-picker-item '+(x.general?"general ":"")+(x.id===current?"selected":"")+'" onclick="selectEntryClient(\''+x.id+'\')">'+esc(x.label)+'</button>').join("") || '<div class="empty">該当する利用者がいません</div>';
}

function selectEntryClient(value){
 document.getElementById("entryClient").value=value;
 updateEntryClientButton();
 closeClientPicker();
}

function renderCats(){
 const el=$('templates'),tabs=$('quickCategoryTabs');
 if(!el||!tabs)return;
 const categoriesWithItems=quickCategories.filter(row=>quickInputs.some(item=>(item.category||'その他')===row.category_key));
 const groups=[{category_key:'',name:'すべて'},...quickCategories];
 if(!groups.some(row=>row.category_key===selectedQuickCategory))selectedQuickCategory='';
 $('addCategoryNote').hidden=!selectedQuickCategory;
 tabs.innerHTML=groups.map(({category_key,name})=>{
  const selected=selectedQuickCategory===category_key;
  return `<button type="button" class="quick-cat-tab ${selected?'active':''}" data-quick-category="${esc(category_key)}" aria-pressed="${selected}">${esc(name)}</button>`;
 }).join('');
 if(!quickInputs.length){el.textContent='かんたん入力が登録されていません。';return;}
 const visible=selectedQuickCategory?categoriesWithItems.filter(row=>row.category_key===selectedQuickCategory):categoriesWithItems;
 el.innerHTML=visible.map(({category_key,name})=>{
  const heading=selectedQuickCategory?'':'<div class="quick-group-title">'+esc(name)+'</div>';
  const buttons=quickInputs.map((item,i)=>(item.category||'その他')===category_key?`<button class="cat" type="button" onclick="addTemplate(${i})">${esc(item.label)}</button>`:'').join('');
  return heading+'<div class="quick-buttons">'+buttons+'</div>';
 }).join('')||'<span class="small">このカテゴリーには項目がありません。</span>';
}

function categoryName(key){
 return quickCategories.find(item=>item.category_key===key)?.name||'カテゴリー';
}

function groupedItems(items){
 const groups=new Map();
 for(const [index,item] of items.entries()){
  if(!groups.has(item.category))groups.set(item.category,[]);
  groups.get(item.category).push({text:item.text,index});
 }
 return groups;
}

function renderItemEditor(container,items){
 container.hidden=!items.length;
 container.innerHTML=[...groupedItems(items)].map(([key,rows])=>`<fieldset class="item-group"><legend>${esc(categoryName(key))}</legend>
  ${rows.map(({index,text})=>`<div class="item-field"><textarea rows="1" maxlength="500" data-item-index="${index}" aria-label="${esc(categoryName(key))}の内容">${esc(text)}</textarea><button type="button" data-remove-item="${index}" aria-label="${esc(categoryName(key))}の項目を外す">外す</button></div>`).join('')}</fieldset>`).join('');
}

function bindItemEditor(container,getItems,onChange){
 container.addEventListener('input',event=>{
  if(event.target.matches('[data-item-index]')){
   getItems()[Number(event.target.dataset.itemIndex)].text=event.target.value;
   onChange();
  }
 });
 container.addEventListener('click',event=>{
  const button=event.target.closest('[data-remove-item]');
  if(!button)return;
  const items=getItems();
  items.splice(Number(button.dataset.removeItem),1);
  renderItemEditor(container,items);
  onChange();
 });
}

function appendCategoryItem(category,text){
 if(entrySaving)return;
 const item={category,text};
 const result=Rules.composeNote($('entryBody').value,[...entryItems,item]);
 if([...result.body].length>500){$('entryStatus').textContent='申し送り内容は合計500文字までです。';return false;}
 entryItems.push(item);renderItemEditor($('entryItems'),entryItems);
 $('entryStatus').textContent='';
 $('quickItemStatus').textContent=categoryName(category)+'に追加しました。';
 bodyCount();
 return true;
}

function addTemplate(i){
 const item=quickInputs[i];
 if(item)appendCategoryItem(item.category||'その他',item.label);
}

function addWeight(){
 const field=$('weightInput');
 if(field.value===''){$('entryStatus').textContent='体重の数字を入力してください。';return;}
 if(appendCategoryItem('体調','体重 '+field.value+'kg'))field.value='';
}

function addVitals(){
 const t=$('tempInput').value,spo2=$('spo2Input').value,sys=$('bpSysInput').value,dia=$('bpDiaInput').value,p=$('pulseInput').value;
 const parts=[];
 if(sys||dia)parts.push('血圧 '+(sys||'-')+'/'+(dia||'-'));
 if(p)parts.push('脈拍 '+p);
 if(spo2)parts.push('SpO₂ '+spo2+'%');
 if(t)parts.push('体温 '+t+'℃');
 if(!parts.length){$('entryStatus').textContent='バイタルの数字を1つ以上入力してください。';return;}
 if(appendCategoryItem('体調','バイタル：'+parts.join('、'))){
  for(const id of ['tempInput','spo2Input','bpSysInput','bpDiaInput','pulseInput'])$(id).value='';
 }
}

function bodyCount(){
 $('bodyCounter').textContent=[...Rules.composeNote($('entryBody').value,entryItems).body].length+'/500';
}

function setEntryShift(v){entryShift=v;document.getElementById("entryDay").classList.toggle("active",v==="day");document.getElementById("entryNight").classList.toggle("active",v==="night")}

function renderQuickManage(){
 const el=document.getElementById("quickManageList"); if(!el)return;
 if(!quickInputs.length){el.innerHTML='<span class="small">登録なし</span>';return}
 let html="";
 for(const {category_key,name} of quickCategories){
   const items=quickInputs.filter(x=>(x.category||"その他")===category_key);
   if(!items.length)continue;
   html+='<div style="width:100%;font-size:12px;font-weight:900;color:#667489;margin-top:7px">'+esc(name)+'</div>';
   html+=items.map(x=>'<span class="quick-manage-item">'+esc(x.label)+'<button type="button" class="mini" onclick="editQuickInput(\''+x.id+'\')">編集</button><button class="quick-delete" title="削除" onclick="deleteQuickInput(\''+x.id+'\')">×</button></span>').join("");
 }
 el.innerHTML=html;
}

async function addQuickInput(){
 try{await NexiaPermissions.requireEdit(db,membership,organization,session.user.id,'handoff_settings');}catch(e){document.getElementById('quickManageStatus').textContent=e.message;return;}
 const input=document.getElementById("newQuickInput"),label=input.value.trim(),category=document.getElementById("newQuickCategory").value||"その他",status=document.getElementById("quickManageStatus");
 if(!label){status.textContent="追加する言葉を入力してください。";return}
 status.textContent="追加中…";
 const maxOrder=quickInputs.reduce((m,x)=>Math.max(m,Number(x.sort_order)||0),0);
 const {error}=await db.from("handoff_quick_inputs").insert({
   organization_id:membership.organization_id,label,category,sort_order:maxOrder+10
 });
 if(error){status.textContent=error.code==="23505"?"同じかんたん入力がすでにあります。":"追加できませんでした: "+error.message;return}
 input.value="";status.textContent="追加しました。";await loadQuickInputs();
}

async function editQuickInput(id){
 try{await NexiaPermissions.requireEdit(db,membership,organization,session.user.id,'handoff_settings');}catch(e){$('quickManageStatus').textContent=e.message;return;}
 const item=quickInputs.find(q=>q.id===id);if(!item)return;
 $('quickEditDialog')?.remove();const dialog=document.createElement('dialog');dialog.id='quickEditDialog';
 dialog.innerHTML='<form><h2>かんたん入力を編集</h2><label>項目名<input name="label" maxlength="80" required></label><label>カテゴリー<select name="category"></select></label><p role="status"></p><button type="button">閉じる</button><button class="btn primary" type="submit">変更を保存</button></form>';
 const form=dialog.querySelector('form');form.elements.label.value=item.label;form.elements.category.innerHTML=$('newQuickCategory').innerHTML;form.elements.category.value=item.category;form.querySelector('[type=button]').onclick=()=>dialog.close();
 form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('[type=submit]');button.disabled=true;
  try{await NexiaPermissions.requireEdit(db,membership,organization,session.user.id,'handoff_settings');const {data,error}=await db.from('handoff_quick_inputs').update({label:form.elements.label.value.trim(),category:form.elements.category.value}).eq('id',item.id).eq('organization_id',organization.id).eq('label',item.label).eq('category',item.category).select('id');if(error)throw error;if(data?.length!==1)throw Error('別の職員が変更しました。最新の項目を確認してください。');await loadQuickInputs();dialog.close();}
  catch(error){form.querySelector('[role=status]').textContent=error.message;}finally{button.disabled=false;}
 };document.body.append(dialog);dialog.showModal();
}
async function deleteQuickInput(id){
 try{await NexiaPermissions.requireEdit(db,membership,organization,session.user.id,'handoff_settings');}catch(e){document.getElementById('quickManageStatus').textContent=e.message;return;}
 const item=quickInputs.find(x=>x.id===id); const label=item?.label||"この項目";
 if(!confirm("「"+label+"」を削除しますか？"))return;
 const status=document.getElementById("quickManageStatus");status.textContent="削除中…";
 const {error}=await db.from("handoff_quick_inputs").delete().eq("id",id).eq("organization_id",membership.organization_id);
 if(error){status.textContent="削除できませんでした: "+error.message;return}
 status.textContent="削除しました。";await loadQuickInputs();
}




async function login(){const email=document.getElementById("email").value.trim(),password=document.getElementById("password").value;document.getElementById("authmsg").textContent="ログイン中…";const {data,error}=await db.auth.signInWithPassword({email,password});if(error){document.getElementById("authmsg").textContent=error.message;return}session=data.session;hide("auth");await loadMembership()}

async function signup(){const email=document.getElementById("email").value.trim(),password=document.getElementById("password").value;if(!email||password.length<12){document.getElementById("authmsg").textContent="メールアドレスと12文字以上のパスワードを入力してください。";return}const {data,error}=await db.auth.signUp({email,password});if(error){document.getElementById("authmsg").textContent=error.message;return}session=data.session;if(session){hide("auth");await loadMembership()}else document.getElementById("authmsg").textContent="登録しました。ログインしてください。"}

async function joinOrg(){const code=document.getElementById("joinCode").value.trim();const {data,error}=await db.rpc("join_organization",{p_join_code:code});document.getElementById("setupmsg").textContent=error?"参加できませんでした: "+error.message:"参加しました。";if(!error){localStorage.setItem("activeOrganizationId",data);await loadMembership()}}

async function logout(){clearHandoffData();await db.auth.signOut();location.replace('../home/');}


// New workflow uses server-authenticated identities and append-only activity.
const Rules=HandoffRules,$=id=>document.getElementById(id);
let staffMembers=[],receiptRows=[],activityRows=[],loadVersion=0,loaded=false;
let actionDraft=null,contentDraft=null,entryDraftId=null,entryDraftDay=null,entrySaving=false,lastEntryPayload=null,lastSavedEntry=null;
const pendingRequests=new Map(),busyEntries=new Set(),expandedEntries=new Set(),expandedRooms=new Set();
const actionLabels={confirmed:'確認',confirmation_cancelled:'確認取消',completed:'対応完了',reopened:'対応再開',carry:'継続表示を開始',archived:'一覧から削除',restored:'復元',legacy_completed:'既存の対応完了（旧データ）',corrected:'本文を訂正',supplemented:'補足を追加'};
const canManage=()=>NexiaPermissions.canFull(membership,'handoff_settings',organization);
const apiErrors={invalid_categorized_items:'カテゴリー別の入力内容を確認してください。',structured_correction_required:'画面を再読み込みしてからカテゴリー別の内容を訂正してください。',workflow_conflict:'別の職員が対応状態を変更しました。最新の状態を確認して、もう一度操作してください。',confirmation_conflict:'別画面で確認状態が変わりました。最新の状態を確認してください。',organization_membership_required:'この事業所を利用する権限を確認できません。',organization_inactive:'この事業所は利用停止中です。',entry_archived:'この申し送りは削除済みです。',author_or_admin_required:'削除・復元には、投稿者本人または申し送りの管理権限が必要です。',not_authenticated:'ログイン状態を確認してください。',content_edit_forbidden:'本文は投稿者または管理者が訂正できます。',body_unchanged:'訂正内容を入力してください。',request_conflict:'保存結果を確認できません。最新の状態を確認してください。'};
function errorText(error){return apiErrors[error?.message]||('通信・保存に失敗しました：'+(error?.message||'再試行してください。'));}
function staffName(uid){return staffMap[uid]||('氏名を確認できない職員（'+String(uid||'').slice(0,8)+'）');}
function timestamp(value){return value?new Date(value).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'日時不明';}
function displayStaff(uid,snapshot){const name=snapshot||staffName(uid);return name+(staffMembers.filter(m=>m.staff_name===name).length>1?'［'+String(uid).slice(-8)+'］':'');}
function actorLabel(event){return event.actor_user_id?displayStaff(event.actor_user_id,event.actor_name):'対応者不明';}
function receiptFor(id,uid=session?.user.id){return receiptRows.find(c=>c.entry_id===id&&c.user_id===uid);}
function isUnread(e){return Rules.unread(e,session.user.id,receiptRows);}
function lookupEntry(id){return entries.find(e=>e.id===id);}
function requireData(result){if(result.error)throw result.error;return result.data||[];}
async function allRows(makeQuery){let out=[];for(let page=0;;page++){const rows=requireData(await makeQuery().range(page*500,page*500+499));out.push(...rows);if(rows.length<500)return out;}}
async function relatedRows(table,ids,org){const result=[];for(let i=0;i<ids.length;i+=80){const group=ids.slice(i,i+80);result.push(...await allRows(()=>{let q=db.from(table).select('*').in('entry_id',group);if(table==='handoff_activity')q=q.eq('organization_id',org).order('occurred_at').order('id');else q=q.order('entry_id').order('user_id');return q;}));}return result;}
async function init(){
 try{const {data,error}=await db.auth.getSession();if(error)throw error;session=data.session;if(!session){show('auth');return}hide('auth');await loadMembership();}
 catch(error){$('orgLabel').textContent='読み込めませんでした。再読み込みしてください。';$('summary').textContent=errorText(error);}
}
async function loadMembership(){
 const ms=requireData(await db.from('organization_members').select('organization_id,role,staff_name,created_at').eq('user_id',session.user.id).order('created_at'));
 memberships=ms;if(!ms.length){show('setup');return;}
 const os=requireData(await db.from('organizations').select('id,name,is_active,created_at').in('id',ms.map(m=>m.organization_id)).order('created_at'));
 organizations=os.filter(o=>o.is_active);if(!organizations.length){location.href='../manage/';return;}
 const saved=localStorage.getItem('activeOrganizationId');organization=organizations.find(o=>o.id===saved)||organizations[0];membership=ms.find(m=>m.organization_id===organization.id);
 localStorage.setItem('activeOrganizationId',organization.id);hide('setup');
 $('orgSwitch').innerHTML=organizations.map(o=>`<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('');$('orgSwitch').value=organization.id;
 await NexiaPermissions.load(db,membership,organization,session.user.id);
 $('orgLabel').textContent=(membership.staff_name||'職員')+' / '+NexiaPermissions.label(membership);
 $('viewManageBtn').classList.toggle('hidden',!canManage());$('adminTopBtn').classList.toggle('hidden',!NexiaPermissions.can(membership,'handoff_settings',organization));hide('adminCard');
 $('dateInput').value=selectedDate;$('reviewFrom').value=selectedDate;$('reviewTo').value=selectedDate;
 await Promise.all([loadClients(),loadStaff(),loadQuickInputs()]);await loadEntries();
}
function hasDraft(){return !$('entryOverlay').classList.contains('hidden')&&($('entryBody').value.trim()||entryItems.length>0)||!!actionDraft||!!contentDraft;}
function switchOrganization(id){if(!organizations.some(o=>o.id===id))return;if(hasDraft()&&!confirm('入力中の内容を破棄して事業所を切り替えますか？')){$('orgSwitch').value=organization.id;return}localStorage.setItem('activeOrganizationId',id);location.reload();}
async function loadClients(){
 allClients=requireData(await db.from('clients').select('id,code,room_number,display_name,sort_order,is_active').eq('organization_id',organization.id).order('sort_order').order('id'));
 clients=allClients.filter(c=>c.is_active);
 const options=list=>list.map(c=>`<option value="${esc(c.id)}">${esc(clientLabel(c))}${c.is_active?'':'（退去済み）'}</option>`).join('');
 $('entryClient').innerHTML='<option value="">利用者または全体を選択</option><option value="__general__">全体申し送り・備考</option>'+options(clients);
 $('historyClient').innerHTML=options(allClients);historyClientId=allClients[0]?.id||null;
 $('listClient').innerHTML='<option value="">全部屋</option>'+options(HandoffRooms.group(clients,[]).flatMap(room=>room.clients));
 $('reviewClient').innerHTML='<option value="">全体・全利用者</option><option value="__general__">全体申し送り</option>'+options(allClients);updateEntryClientButton();
}
async function loadStaff(){
 staffMembers=requireData(await db.from('organization_members').select('user_id,staff_name,role').eq('organization_id',organization.id).order('user_id'));
 staffMap=Object.fromEntries(staffMembers.map(m=>[m.user_id,m.staff_name||'氏名未登録']));
 $('reviewStaff').innerHTML='<option value="">全職員</option>'+staffMembers.map(m=>`<option value="${esc(m.user_id)}">${esc(displayStaff(m.user_id))}</option>`).join('');
}
function rangeForView(){
 if(viewMode==='manage')return {from:$('reviewFrom').value,to:$('reviewTo').value};
 if(viewMode==='client')return {from:Rules.moveDay(selectedDate,1-historyDays),to:selectedDate};
 return {from:selectedDate,to:selectedDate};
}
async function loadEntries({keepList=false}={}){
 if(!membership)return;const version=++loadVersion,org=organization.id,{from,to}=rangeForView();
 $('dutyPeriod').textContent=viewMode==='manage'?'':dutyPeriod(selectedDate);
 loaded=false;
 if(!keepList){
  for(const id of ['dutyList','generalList','clientList','clientTimeline'])$(id).replaceChildren();
  for(const key of ['Unread','Important','Carry','Overdue'])$('count'+key).textContent='—';
 }
 $('summary').textContent='最新の申し送りと確認履歴を読み込み中…';$('reloadEntries').disabled=true;
 if(!from||!to||from>to){$('summary').textContent='開始日と終了日を確認してください。';$('reloadEntries').disabled=false;return;}
 try{
  const base=()=>db.from('handoff_entries').select('*').eq('organization_id',org);
  const includeArchived=viewMode==='manage'&&$('includeArchived').checked;
  const [range,carry,due]=await Promise.all([
   allRows(()=>{let q=base().gte('service_date',from).lte('service_date',Rules.moveDay(to,1)).order('service_date').order('id');return includeArchived?q:q.eq('archived',false);}),
   allRows(()=>base().lt('service_date',from).eq('carry_over',true).eq('resolved',false).eq('archived',false).order('service_date').order('id')),
   allRows(()=>base().lt('service_date',from).not('due_date','is',null).eq('resolved',false).eq('archived',false).order('service_date').order('id'))
  ]);
  const records=[...new Map([...range,...carry,...due].map(e=>[e.id,e])).values()].filter(e=>{
    const day=Rules.entryDay(e);
    return day>=from&&day<=to||day<from&&Rules.carry(e);
   });
  const ids=records.map(e=>e.id),[receipts,activities]=await Promise.all([relatedRows('handoff_confirmations',ids,org),relatedRows('handoff_activity',ids,org)]);
  if(version!==loadVersion||organization.id!==org)return;
  const idSet=new Set(ids);if(receipts.some(c=>!idSet.has(c.entry_id))||activities.some(a=>a.organization_id!==org||!idSet.has(a.entry_id)))throw Error('取得した情報の事業所・申し送りIDを確認できません。');
  entries=records;receiptRows=receipts;activityRows=activities;historyEntries=records;confirmations=new Set(receipts.filter(c=>c.user_id===session.user.id&&Rules.active(c)).map(c=>c.entry_id));
  loaded=true;render();
 }catch(error){if(version!==loadVersion)return;entries=[];receiptRows=[];activityRows=[];for(const id of ['dutyList','generalList','clientList','clientTimeline'])$(id).replaceChildren();$('summary').textContent='履歴を読み込めませんでした。'+errorText(error);}
 finally{if(version===loadVersion)$('reloadEntries').disabled=false;}
}
function visibleEntries(ignoreFilter=false){
 let list=entries.filter(e=>Rules.inShift(e,shiftFilter));
 if(viewMode==='client'){
  const category=$('historyCategory').value;
  list=list.filter(e=>e.client_id===historyClientId&&(!category||Array.isArray(e.categories)&&e.categories.includes(category)));
 }
 if(viewMode==='day'){const activeIds=new Set(clients.map(c=>c.id)),selected=$('listClient').value;list=list.filter(e=>e.scope==='general'||activeIds.has(e.client_id)&&(!selected||e.client_id===selected));}
 if(viewMode==='manage'){
  const uid=$('reviewStaff').value,cid=$('reviewClient').value;
  if(uid)list=list.filter(e=>e.created_by===uid||receiptRows.some(c=>c.entry_id===e.id&&c.user_id===uid)||activityRows.some(a=>a.entry_id===e.id&&a.actor_user_id===uid));
  if(cid)list=list.filter(e=>cid==='__general__'?e.scope==='general':e.client_id===cid);
 }
 if(!ignoreFilter){
  if(filterMode==='unread')list=list.filter(e=>viewMode==='manage'?Rules.awaiting(e,staffMembers,receiptRows).length>0:isUnread(e));
  if(filterMode==='important')list=list.filter(e=>e.is_important);
  if(filterMode==='carry')list=list.filter(Rules.carry);
  if(filterMode==='overdue')list=list.filter(e=>Rules.overdue(e));
 }
 return Rules.prioritize(list,session.user.id,receiptRows);
}
function dueBadge(e){return !e.due_date?'':`<span class="badge ${Rules.overdue(e)?'due-over':'amber'}">対応 ${esc(e.due_date)} ${esc(e.due_time?String(e.due_time).slice(0,5):'')}${Rules.overdue(e)?'・期限超過':''}</span>`;}
function receiptHtml(e){
 const active=receiptRows.filter(c=>c.entry_id===e.id&&Rules.active(c));
 const needsConfirmation=Rules.needsConfirmation(e);
 if(!needsConfirmation&&!active.length)return '';
 let html=`<section class="receipt-section"><h4>確認状況</h4><div class="receipt-summary">確認済み ${active.length}名${active.length?'：'+active.map(c=>esc(displayStaff(c.user_id,c.staff_name))+'（'+esc(timestamp(c.confirmed_at))+'）').join('、'):''}</div></section>`;
 if(canManage()&&needsConfirmation)html+=`<section class="review-matrix"><h4>全職員の確認状況</h4><p class="small">現在所属するログイン職員。確認・取消の操作は本人だけが行えます。</p><ul>${staffMembers.map(m=>{
  const c=receiptFor(e.id,m.user_id),confirmed=Rules.active(c);return `<li data-reader="${esc(m.user_id)}"><span>${esc(displayStaff(m.user_id))}</span><span>${confirmed?'確認済み '+esc(timestamp(c.confirmed_at)):m.user_id===e.created_by?'投稿者':'未確認'}</span></li>`;
 }).join('')}</ul></section>`;
 return html;
}
function activityList(list){
 return list.length?'<ol>'+list.map(a=>`<li data-activity="${esc(a.action)}"><strong>${esc(actionLabels[a.action]||a.action)}</strong> · ${esc(actorLabel(a))}<time>${esc(timestamp(a.occurred_at))}${a.legacy&&a.action==='confirmed'?'（既存の確認記録）':''}</time>${a.note?'<p>'+esc(a.note)+'</p>':''}${a.action==='corrected'?'<div class="correction-history"><div><b>訂正前</b> '+categorizedBody(a.previous_body,a.previous_items)+'</div><div><b>訂正後</b> '+categorizedBody(a.revised_body,a.revised_items)+'</div></div>':''}</li>`).join('')+'</ol>':'<p class="small">記録はありません。</p>';
}
function eventHtml(e){
 const list=activityRows.filter(a=>a.entry_id===e.id).sort((a,b)=>Number(!!b.occurred_at)-Number(!!a.occurred_at)||String(b.occurred_at).localeCompare(String(a.occurred_at))||String(b.id).localeCompare(String(a.id)));
 const confirmations=list.filter(a=>['confirmed','confirmation_cancelled'].includes(a.action)),operations=list.filter(a=>!['confirmed','confirmation_cancelled'].includes(a.action));
 const completion=Rules.lastCompletion(e.id,activityRows);
 const status=e.resolved?(completion?`対応完了：${esc(actorLabel(completion))} · ${esc(timestamp(completion.occurred_at))}${completion.note?' · '+esc(completion.note):''}`:'対応完了（旧データ：対応者・対応日時は記録されていません）'):Rules.carry(e)?'未完了':'';
 const confirmationHistory=Rules.needsConfirmation(e)||confirmations.length?`<section class="confirmation-history"><h4>確認履歴（${confirmations.length}件）</h4>${activityList(confirmations)}</section>`:'';
 return `${status?`<p class="completion-summary">${status}</p>`:''}${confirmationHistory}<section class="activity-history"><h4>操作履歴（${operations.length}件）</h4>${activityList(operations)}${!list.length?'<p class="small">過去の対応者・対応日時は推測して補っていません。</p>':''}</section>`;
}
function categorizedBody(body,items){
 const note=Rules.readNote(body,items);
 if(!note.items.length)return esc(body);
 const groups=[...groupedItems(note.items)].map(([key,rows])=>`<div class="note-category"><strong>${esc(categoryName(key))}</strong><ul>${rows.map(row=>`<li>${esc(row.text)}</li>`).join('')}</ul></div>`).join('');
 return groups+(note.manual?`<div class="note-category"><strong>自由記入</strong><div>${esc(note.manual)}</div></div>`:'');
}

function supplements(e){
 return activityRows.filter(a=>a.entry_id===e.id&&a.action==='supplemented').sort((a,b)=>Number(a.workflow_revision)-Number(b.workflow_revision));
}
function supplementHtml(e){
 const notes=supplements(e);
 return !notes.length?'':'<div class="entry-supplements">'+notes.map(a=>`<div class="supplement"><div><strong>補足</strong> <span>${esc(actorLabel(a))} · ${esc(timestamp(a.occurred_at))}</span></div><p>${esc(a.note)}</p></div>`).join('')+'</div>';
}
const canCorrect=e=>e.created_by===session.user.id||membership.role==='admin';
const canDelete=e=>e.created_by===session.user.id||canManage();
function dutyActions(e,mine,busy){
 const needsConfirmation=Rules.needsConfirmation(e),hasResponse=!e.archived&&Rules.hasFollowUp(e);
 if(!needsConfirmation&&!hasResponse)return '';
 const confirmStatus=mine?'✓ 確認済み':e.created_by===session.user.id?'自分の投稿':'未確認';
 const workStatus=e.resolved?'✓ 対応済み':'未対応';
 const disabled=busy?'disabled':'';
 return `<div class="duty-entry-actions no-print" aria-label="主な操作">
   ${needsConfirmation?`<button type="button" class="duty-action ${mine?'done':''}" data-list-action="confirm" onclick="toggleConfirm('${e.id}',${mine})" ${disabled}>
    <strong>${confirmStatus}</strong><span>${mine?'取り消す':'確認する'}</span>
   </button>`:''}
   ${hasResponse?`<button type="button" class="duty-action ${e.resolved?'done':''}" data-list-action="complete" onclick="openAction('${e.id}','${e.resolved?'reopened':'completed'}')" ${disabled}>
    <strong>${workStatus}</strong><span>${e.resolved?'再開する':'対応する'}</span>
   </button>`:''}
 </div>`;
}
function entryCard(e,compact=false){
 const client=allClients.find(c=>c.id===e.client_id),own=receiptFor(e.id),mine=Rules.active(own),busy=busyEntries.has(e.id),needsConfirmation=Rules.needsConfirmation(e);
 const hasResponse=!e.archived&&Rules.hasFollowUp(e);
 const primary=needsConfirmation||hasResponse?`<div class="note-actions primary-actions no-print" aria-label="主な操作">
  ${needsConfirmation?`<button class="mini ${mine?'done':''}" data-primary-action="confirm" ${mine?'disabled aria-label="確認済み"':`onclick="toggleConfirm('${e.id}',false)" ${busy?'disabled':''}`}>${mine?'✓ 確認済み':'確認しました'}</button>`:''}
  ${hasResponse?`<button class="mini ${e.resolved?'done':'primary'}" data-primary-action="complete" ${e.resolved?'disabled aria-label="対応済み"':`onclick="openAction('${e.id}','completed')" ${busy?'disabled':''}`}>${e.resolved?'✓ 対応済み':'対応しました'}</button>`:''}
 </div>`:'';
 const contentActions=e.archived?'':`<button class="mini" onclick="openContent('${e.id}','supplemented')" ${busy?'disabled':''}>補足を追加</button>${canCorrect(e)?`<button class="mini" onclick="openContent('${e.id}','corrected')" ${busy?'disabled':''}>本文を訂正</button>`:''}`;
 const corrected=activityRows.some(a=>a.entry_id===e.id&&a.action==='corrected');
 const secondary=e.archived?(canDelete(e)?`<button class="mini" onclick="transition('${e.id}','restored')" ${busy?'disabled':''}>復元する</button>`:''):`${!compact&&needsConfirmation&&mine?`<button class="mini" onclick="toggleConfirm('${e.id}',true)" ${busy?'disabled':''}>確認を取り消す</button>`:''}${!compact&&hasResponse&&e.resolved?`<button class="mini" onclick="openAction('${e.id}','reopened')" ${busy?'disabled':''}>対応を再開する</button>`:''}${!e.resolved&&!Rules.carry(e)?`<button class="mini" onclick="transition('${e.id}','carry')" ${busy?'disabled':''}>次の勤務にも残す</button>`:''}${canDelete(e)?`<button class="mini archive-button" onclick="deleteEntry('${e.id}')" ${busy?'disabled':''}>一覧から削除する</button>`:''}`;
 const badges=`<div class="client-meta">${e.is_important?'<span class="badge red">重要</span>':''}${Rules.carry(e)?'<span class="badge amber">継続中</span>':''}${e.archived?'<span class="badge">削除済み</span>':''}${dueBadge(e)}${corrected?'<span class="badge">訂正あり</span>':''}</div>`;
 const body=`<div class="note-body">${categorizedBody(e.body,e.categorized_items)}</div>${supplementHtml(e)}`;
 const attribution=`${esc(staffName(e.created_by))} · ${esc(timestamp(e.created_at))}${e.source_label?' · 出典 '+esc(e.source_label):''}`;
 const detailsActions=compact?contentActions+secondary:secondary;
 const details=`<details class="entry-details" data-entry-details="${esc(e.id)}" ${expandedEntries.has(e.id)?'open':''}><summary>${compact?'詳細':'詳細を見る'}</summary><div class="entry-details-content">${detailsActions?`<div class="note-actions secondary-actions no-print">${detailsActions}</div>`:''}${receiptHtml(e)}${eventHtml(e)}</div></details>`;
 const tone=`${e.is_important?'important-note ':''}${isUnread(e)?'unread-note ':''}${Rules.carry(e)?'carry ':''}${e.shift==='night'?'night':''}`;
 if(compact){
  const actions=dutyActions(e,mine,busy);
  return `<article class="duty-entry ${actions?'has-actions ':''}${tone}" data-entry-id="${esc(e.id)}">
   <div class="duty-entry-text">${badges}${body}<p class="duty-attribution">${attribution}</p></div>
   ${actions}${details}
  </article>`;
 }
 const statuses=needsConfirmation||hasResponse?`<div class="entry-statuses" aria-label="申し送りの状態">
  ${needsConfirmation?`<span class="state-chip ${mine?'complete':'pending'}">${mine?'✓ 自分は確認済み':e.created_by===session.user.id?'自分の投稿':'自分は未確認'}</span>`:''}
  ${hasResponse?`<span class="state-chip ${e.resolved?'complete':'pending'}">${e.resolved?'✓ 対応済み':'未対応'}</span>`:''}
 </div>`:'';
 return `<article class="note handoff-note ${tone}" data-entry-id="${esc(e.id)}"><div class="note-head"><strong>${e.scope==='general'?'全体申し送り':esc(client?clientLabel(client):'退去済み・名称不明の利用者')}</strong><span>${e.shift==='night'?'夜勤':'日勤'} · ${esc(Rules.entryDay(e))}</span></div>${badges}${statuses}${body}<p class="small">投稿：${attribution}</p>${primary}${contentActions?`<div class="note-actions content-actions no-print">${contentActions}</div>`:''}${details}</article>`;
}
function roomFlags(list){
 const counts={unread:list.filter(isUnread).length,important:list.filter(e=>e.is_important).length,carry:list.filter(Rules.carry).length,overdue:list.filter(e=>Rules.overdue(e)).length};
 return {counts,html:[['unread','未確認'],['important','重要'],['carry','継続中'],['overdue','期限超過']].filter(([key])=>counts[key]).map(([key,label])=>`<span class="room-flag ${key}">${label} ${counts[key]}</span>`).join('')};
}
function roomHtml(room,general=false){
 const {counts,html}=roomFlags(room.entries),names=general?'全体申し送り・備考':room.clients.map(c=>c.display_name||'氏名未設定').join('・')||'入居者登録なし';
 return `<details class="room-group ${general?'general-group ':''}${counts.unread?'has-unread ':''}${counts.important?'has-important ':''}${counts.carry?'has-carry ':''}" data-room-key="${esc(room.key)}" ${expandedRooms.has(room.key)?'open':''}><summary><strong class="room-number">${general?'全体':esc(room.room||'未設定')}</strong><span class="room-names">${esc(names)}</span><span class="room-count">${room.entries.length?room.entries.length+'件':'なし'}</span>${html?`<span class="room-flags">${html}</span>`:''}</summary><div class="room-content">${room.entries.map(e=>entryCard(e)).join('')||'<p class="empty">'+(general||room.clients.length?'この日・勤務区分の申し送りはありません。':'入居中の利用者登録がありません。過去の記録は「利用者ごと」で確認できます。')+'</p>'}<div class="room-add no-print">${general?`<button class="btn" onclick="openEntry('__general__')">＋ 全体申し送り</button>`:room.clients.map(c=>`<button class="btn" onclick="openEntry('${c.id}')">＋ ${esc(c.display_name||'利用者')}の申し送り</button>`).join('')}</div></div></details>`;
}
function dutyPeriod(day){
 return fmtDate(day)+' 9:30 〜 '+fmtDate(Rules.moveDay(day,1))+' 9:30';
}
function dutyResident(client,entries){
 const title=client?clientLabel(client):'全体申し送り';
 const ordered=[...entries].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||a.id.localeCompare(b.id));
 return `<section class="duty-resident"><h4>${esc(title)}</h4>${ordered.map(e=>entryCard(e,true)).join('')}</section>`;
}
function dutyResidents(entries){
 const general=entries.filter(e=>e.scope==='general');
 const sections=general.length?[dutyResident(null,general)]:[];
 for(const room of HandoffRooms.group(clients,entries)){
  if(!room.entries.length)continue;
  for(const client of room.clients){
   const records=room.entries.filter(e=>e.client_id===client.id);
   if(records.length)sections.push(dutyResident(client,records));
  }
 }
 return sections.join('');
}
function renderDutyList(list){
 const groups={day:[],night:[],carry:[]};
 for(const entry of list)groups[Rules.entryDay(entry)<selectedDate?'carry':entry.shift==='night'?'night':'day'].push(entry);
 $('dutyList').innerHTML=[['day','日勤','9:30〜17:30'],['night','夜勤','17:30〜翌9:30'],['carry','前の勤務日から継続中','']]
   .filter(([key])=>groups[key].length).map(([key,label,hours])=>`<section class="duty-group duty-${key}"><h3>${label}${hours?` <span>${hours}</span>`:''}</h3>${dutyResidents(groups[key])}</section>`).join('')||'<p class="empty">該当する申し送りはありません。</p>';
}
function setDayLayout(layout){
 dayLayout=layout;
 const rooms=layout==='rooms';
 for(const [id,active] of [['listLayoutBtn',!rooms],['roomsLayoutBtn',rooms]]){
  $(id).setAttribute('aria-pressed',String(active));
  $(id).classList.toggle('active',active);
 }
 render();
}
function renderRooms(list){
 const selected=$('listClient').value,targets=selected?clients.filter(c=>c.id===selected):allClients;
 let rooms=HandoffRooms.group(targets,list);if(filterMode!=='all')rooms=rooms.filter(room=>room.entries.length);
 $('clientList').innerHTML=rooms.map(room=>roomHtml(room)).join('')||'<p class="empty">'+(filterMode!=='all'||selected?'絞り込み条件に該当する部屋はありません。':'表示できる部屋が登録されていません。')+'</p>';
}
document.addEventListener('toggle',event=>{
 const detail=event.target;if(!detail.isConnected)return;
 if(detail.matches?.('details.entry-details')){const id=detail.dataset.entryDetails;if(detail.open)expandedEntries.add(id);else expandedEntries.delete(id);}
 if(detail.matches?.('details.room-group')){const key=detail.dataset.roomKey;if(detail.open)expandedRooms.add(key);else expandedRooms.delete(key);}
},true);

function render(){
 const compact=viewMode==='client'||viewMode==='day'&&dayLayout==='list';
 document.querySelector('.wrap').classList.toggle('report-view',compact);
 if(!loaded)return;
 const base=visibleEntries(true),list=visibleEntries(),counts={Unread:base.filter(e=>viewMode==='manage'?Rules.awaiting(e,staffMembers,receiptRows).length>0:isUnread(e)).length,Important:base.filter(e=>e.is_important).length,Carry:base.filter(Rules.carry).length,Overdue:base.filter(e=>Rules.overdue(e)).length};
 for(const [key,count]of Object.entries(counts))$('count'+key).textContent=count;
 $('unreadLabel').textContent=viewMode==='manage'?'重要・未確認者あり':'重要・未確認';
 for(const key of ['All','Unread','Important','Carry'])$('f'+key).classList.toggle('active',filterMode===key.toLowerCase());
 for(const key of ['Unread','Important','Carry','Overdue'])$('metric'+key).classList.toggle('active',filterMode===key.toLowerCase());
 for(const key of ['All','Day','Night'])$('shift'+key).classList.toggle('active',shiftFilter===key.toLowerCase());
 $('summary').textContent=(viewMode==='manage'?'指定期間と継続中':viewMode==='client'?'利用者別の経過':fmtDate(selectedDate))+' · 表示 '+list.length+'件 / 対象 '+base.length+'件';
 if(viewMode==='day'){
  const rooms=dayLayout==='rooms';
  $('byRoom').classList.toggle('hidden',!rooms);
  $('dutyList').classList.toggle('hidden',rooms);
  if(rooms){
   $('dutyList').replaceChildren();
   document.querySelector('.generalbox').classList.toggle('hidden',filterMode!=='all'&&!list.some(e=>e.scope==='general'));
   $('generalList').innerHTML=roomHtml({key:'general',entries:list.filter(e=>e.scope==='general')},true);
   renderRooms(list);
  }else{
   $('generalList').replaceChildren();
   $('clientList').replaceChildren();
   renderDutyList(list);
  }
 }else $('clientTimeline').innerHTML=list.map(e=>entryCard(e)).join('')||'<p class="empty">該当する申し送りはありません。</p>';
}
function setViewMode(mode){
 if(mode==='manage'&&!canManage())return;
 viewMode=mode;for(const [id,value]of [['viewDayBtn','day'],['viewClientBtn','client'],['viewManageBtn','manage']])$(id).classList.toggle('active',mode===value);
 $('dayModeArea').classList.toggle('hidden',mode!=='day');$('clientModeArea').classList.toggle('hidden',mode==='day');$('manageFilters').classList.toggle('hidden',mode!=='manage');
 document.querySelector('.datebar').hidden=mode==='manage';document.querySelector('.client-history-head').hidden=mode==='manage';document.querySelector('.range-switch').hidden=mode==='manage';
 loadEntries();
}
function setHistoryRange(days){historyDays=days;for(const n of [3,7,14])$('range'+n).classList.toggle('active',n===days);loadEntries();}
function changeHistoryClient(id){historyClientId=id;loadEntries();}
function setShift(value){shiftFilter=value;render();}
function setFilter(value){filterMode=value;render();}
function setDutyDate(value){
 selectedDate=value;$('dateInput').value=value;
}
function changeDate(value){if(!value)return;followDutyDay=value===Rules.dutyDay();setDutyDate(value);loadEntries();}
function goToday(){followDutyDay=true;setDutyDate(Rules.dutyDay());loadEntries();}
function moveDate(n){changeDate(Rules.moveDay(selectedDate,n));}
function followDutyRollover(reload=true){
 if(!membership||viewMode==='manage'||!followDutyDay||document.hidden||hasDraft()||entrySaving||busyEntries.size)return false;
 const current=Rules.dutyDay();
 if(current===selectedDate)return false;
 setDutyDate(current);if(reload)loadEntries();
}
setInterval(followDutyRollover,60000);
function openDetail(cid){
 historyClientId=cid;$('historyClient').value=cid;$('historyCategory').value='';setViewMode('client');
}
function closeDetail(){hide('detailOverlay');}
function openEntryForSelected(){closeDetail();openEntry(selectedClientId);}
function loadHistory(){setHistoryRange(30);}
function openEntry(cid=null){
 if(entrySaving)return;
 followDutyRollover();
 entryDraftDay=selectedDate;
 $('entryDutyPeriod').textContent=dutyPeriod(entryDraftDay);
 entryDraftId=crypto.randomUUID();lastEntryPayload=null;entryItems=[];renderItemEditor($('entryItems'),entryItems);
 entryShift=shiftFilter==='all'?(entryDraftDay===Rules.dutyDay()?Rules.dutyShift():'day'):shiftFilter;
 for(const id of ['entryBody','dueDate','dueTime','weightInput','tempInput','spo2Input','bpSysInput','bpDiaInput','pulseInput'])$(id).value='';
 $('important').checked=false;$('carry').checked=false;$('entryStatus').textContent='';$('quickItemStatus').textContent='';
 $('entryClient').value=cid||''; // Never reuse the last selected client for the floating button.
 $('entryOverlay').querySelectorAll('details').forEach(d=>d.open=false);setEntryShift(entryShift);renderCats();bodyCount();updateEntryClientButton();show('entryOverlay');$('entryOverlay').querySelector('.sheet').scrollTop=0;
}
function closeEntry(){if(entrySaving)return;if(($('entryBody').value.trim()||entryItems.length)&&!confirm('入力中の申し送りを破棄しますか？'))return;hide('entryOverlay');}
async function saveEntry(){
 if(entrySaving||!membership)return;
 const {body,items,categories}=Rules.composeNote($('entryBody').value,entryItems);
 const target=$('entryClient').value,dueDate=$('dueDate').value||null,dueTime=$('dueTime').value||null;
 if(!target||!body||[...body].length>500){$('entryStatus').textContent='利用者または全体を選択し、内容を1〜500文字で入力してください。';return;}
 if(target!=='__general__'&&!clients.some(c=>c.id===target)){ $('entryStatus').textContent='利用者を選び直してください。';return;}
 if(dueTime&&!dueDate){$('entryStatus').textContent='対応時刻を入れる場合は対応日も入力してください。';return;}
 const payload={id:entryDraftId||crypto.randomUUID(),organization_id:organization.id,scope:target==='__general__'?'general':'client',client_id:target==='__general__'?null:target,service_date:entryDraftDay,duty_date_explicit:true,shift:entryShift,body,categories,categorized_items:items.length?items:null,is_important:$('important').checked,carry_over:$('carry').checked||!!dueDate,resolved:false,due_date:dueDate,due_time:dueTime,created_by:session.user.id};
 // If a response was lost, the same draft ID prevents a duplicate entry. Changed input gets a new ID.
 if(lastEntryPayload&&JSON.stringify({...payload,id:''})!==JSON.stringify({...lastEntryPayload,id:''}))payload.id=entryDraftId=crypto.randomUUID();
 lastEntryPayload=payload;entrySaving=true;$('saveBtn').disabled=true;$('entryStatus').textContent='保存中…';
 try{
  let result=await db.from('handoff_entries').insert(payload).select('id,organization_id,created_by,body,scope,client_id,service_date,duty_date_explicit,shift,categories,categorized_items,is_important,carry_over,due_date,due_time');
  if(result.error?.code==='23505'){
   result=await db.from('handoff_entries').select('*').eq('id',payload.id).eq('organization_id',payload.organization_id);
   const row=requireData(result)[0];
   if(!row||row.created_by!==payload.created_by||Object.keys(payload).some(k=>!['id','created_by','organization_id','due_time'].includes(k)&&!(k==='categorized_items'?sameCategoryItems(row[k],payload[k]):JSON.stringify(row[k])===JSON.stringify(payload[k])))||(row.due_time||'').slice(0,5)!==(payload.due_time||'').slice(0,5))throw Error('同じ保存IDの内容を確認できません。再読み込みしてください。');
  }
  const rows=requireData(result);if(rows.length!==1||rows[0].id!==payload.id||rows[0].organization_id!==payload.organization_id||rows[0].created_by!==payload.created_by||!sameCategoryItems(rows[0].categorized_items,payload.categorized_items))throw Error('保存された申し送りを確認できません。');
  hide('entryOverlay');await loadEntries();
 }catch(error){$('entryStatus').textContent=errorText(error)+' 入力は残しています。';}
 finally{entrySaving=false;$('saveBtn').disabled=false;}
}
function sameCategoryItems(left,right){
 return (left?.length||0)===(right?.length||0)&&(!left?.length||left.every((item,index)=>item.category===right[index].category&&item.text===right[index].text));
}

function openContent(id,action){
 const entry=lookupEntry(id);
 if(!loaded||!entry||entry.archived||busyEntries.has(id)||action==='corrected'&&!canCorrect(entry))return;
 const correcting=action==='corrected';
 const note=correcting?Rules.readNote(entry.body,entry.categorized_items):{manual:'',items:[]};
 contentDraft={id,action,org:organization.id,revision:entry.workflow_revision,requestId:crypto.randomUUID(),items:structuredClone(note.items),categorized:note.items.length>0};
 renderItemEditor($('contentItems'),contentDraft.items);
 $('contentItems').disabled=false;
 $('contentTitle').textContent=correcting?'本文を訂正':'補足を追加';
 $('contentTarget').textContent=dutyPeriod(Rules.entryDay(entry));
 $('contentDescription').textContent=correcting?'訂正前の本文は履歴に残ります。':entry.body;
 const field=$('contentText');
 field.maxLength=correcting?500:300;
 field.value=note.manual;
 field.required=!contentDraft.categorized;
 field.readOnly=false;
 $('contentLabel').textContent=correcting?(contentDraft.categorized?'自由記入':'訂正後の本文（500文字まで）'):'補足の内容（300文字まで）';
 $('contentStatus').textContent='';
 $('contentSave').disabled=false;
 $('contentDialog').showModal();
 field.focus();
}
function closeContent(){
 if(contentDraft&&busyEntries.has(contentDraft.id))return;
 contentDraft=null;
 $('contentDialog').close();
}
$('contentDialog').addEventListener('cancel',event=>{
 if(contentDraft&&busyEntries.has(contentDraft.id))event.preventDefault();
 else contentDraft=null;
});
$('contentForm').onsubmit=async event=>{
 event.preventDefault();
 const draft=contentDraft,entry=lookupEntry(draft?.id);
 if(!draft||!entry||busyEntries.has(entry.id)||organization.id!==draft.org)return;
 const field=$('contentText'),status=$('contentStatus');
 const {body:text,items}=Rules.composeNote(field.value,draft.items);
 if(!text||[...text].length>field.maxLength||draft.action==='corrected'&&text===entry.body&&sameCategoryItems(items,entry.categorized_items)){
  status.textContent=draft.action==='corrected'?'訂正する内容を入力してください。':'補足の内容を入力してください。';return;
 }
 const submit=$('contentSave');
 submit.disabled=true;field.readOnly=true;$('contentItems').disabled=true;busyEntries.add(entry.id);status.textContent='保存中…';
 const request={p_org:draft.org,p_entry:draft.id,p_action:draft.action,p_expected_revision:draft.revision,p_request_id:draft.requestId,p_text:text};
 if(draft.categorized)request.p_items=items;
 try{
  const {data,error}=await db.rpc('handoff_change_content',request);
  if(error)throw error;
  if(data?.entry?.id!==entry.id||data.entry.organization_id!==draft.org||!data.event_id)throw Error('保存先を確認できません。');
  if(contentDraft!==draft)return;
  contentDraft=null;$('contentDialog').close();
  await loadEntries({keepList:true});
  savedFeedback(draft.action==='corrected'?'訂正を保存しました。':'補足を保存しました。',data.entry);
 }catch(error){
  if(contentDraft!==draft)return;
  const stale=['workflow_conflict','entry_not_found','entry_archived','content_edit_forbidden'].includes(error.message);
  status.textContent=errorText(error)+(stale?' 最新の申し送りを開き直してください。入力内容はコピーできます。':' 同じ内容で再試行できます。');
  if(stale)await loadEntries();else submit.disabled=false;
 }finally{busyEntries.delete(entry.id);render();}
};
async function toggleConfirm(id,isOn){
 const entry=lookupEntry(id);if(!loaded||!entry||!Rules.needsConfirmation(entry)||busyEntries.has(id))return;
 const own=receiptFor(id),key='confirm:'+id+':'+!isOn;
 const request=pendingRequests.get(key)||{p_org:organization.id,p_entry:id,p_confirmed:!isOn,p_expected_revision:own?.confirmation_revision||0,p_entry_revision:entry.workflow_revision,p_request_id:crypto.randomUUID()};pendingRequests.set(key,request);
 busyEntries.add(id);render();
 try{
  const {data,error}=await db.rpc('handoff_confirm_current',request);if(error)throw error;
  if(data?.organization_id!==organization.id||data?.entry_id!==id||data?.user_id!==session.user.id)throw Error('確認の保存先を確認できません。');
  pendingRequests.delete(key);await loadEntries({keepList:true});
 }catch(error){if(error.message==='confirmation_conflict'){pendingRequests.delete(key);await loadEntries({keepList:true});}alert(errorText(error));}
 finally{busyEntries.delete(id);render();}
}
function openAction(id,action){
 const e=lookupEntry(id);if(!loaded||!e||e.archived||!Rules.hasFollowUp(e)||busyEntries.has(id))return;
 actionDraft={id,action,revision:e.workflow_revision,requestId:crypto.randomUUID(),org:organization.id};
 $('actionNote').readOnly=false;
 $('actionTitle').textContent=action==='completed'?'対応完了にする':'対応を再開する';$('actionDescription').textContent=e.body;$('actionNote').value='';$('actionStatus').textContent='';$('actionSave').disabled=false;
 $('actionDialog').showModal();$('actionNote').focus();
}
function closeAction(){if(actionDraft&&busyEntries.has(actionDraft.id))return;actionDraft=null;$('actionDialog').close();}
$('actionDialog').addEventListener('cancel',event=>{if(actionDraft&&busyEntries.has(actionDraft.id))event.preventDefault();else actionDraft=null;});
$('actionForm').onsubmit=async event=>{
 event.preventDefault();if(!actionDraft)return;const draft=actionDraft;
 $('actionSave').disabled=true;$('actionStatus').textContent='保存中…';
 draft.note??=$('actionNote').value.trim();$('actionNote').readOnly=true;
 const ok=await transition(draft.id,draft.action,draft.note,draft);
 if(ok){actionDraft=null;$('actionDialog').close();}
 else if(actionDraft&&!actionDraft.stale)$('actionSave').disabled=false;
};
async function transition(id,action,note='',draft=null){
 const e=lookupEntry(id);if(!loaded||!e||busyEntries.has(id))return false;
 const key='state:'+id+':'+action;
 const request=draft?{p_org:draft.org,p_entry:id,p_action:action,p_expected_revision:draft.revision,p_request_id:draft.requestId,p_note:note.trim()}:(pendingRequests.get(key)||{p_org:organization.id,p_entry:id,p_action:action,p_expected_revision:e.workflow_revision,p_request_id:crypto.randomUUID(),p_note:note.trim()});
 if([...request.p_note].length>300){$('actionStatus').textContent='対応内容は300文字までです。';return false;}
 pendingRequests.set(key,request);busyEntries.add(id);render();
 try{
  const {data,error}=await db.rpc('handoff_transition',request);if(error)throw error;
  if(data?.entry?.id!==id||data.entry.organization_id!==organization.id||!Number.isSafeInteger(data.entry.workflow_revision))throw Error('対応の保存先を確認できません。');
  pendingRequests.delete(key);await loadEntries({keepList:true});
  const message=action==='archived'?'申し送りを一覧から削除しました。':action==='restored'?'申し送りを復元しました。':actionLabels[action]+'を保存しました。';
  savedFeedback(message,data.entry);return true;
 }catch(error){
  if(['workflow_conflict','entry_archived','entry_not_found'].includes(error.message)){pendingRequests.delete(key);if(draft)draft.stale=true;await loadEntries();}
  if(draft)$('actionStatus').textContent=errorText(error)+(draft.stale?' 一度閉じて最新の状態から開き直してください。':' 入力は残しています。');else alert(errorText(error));
  return false;
 }finally{busyEntries.delete(id);render();}
}
function savedFeedback(message,entry){lastSavedEntry=entry;const box=$('operationStatus');box.replaceChildren(document.createTextNode(message));if(entry&&!entry.archived){const button=document.createElement('button');button.className='btn';button.textContent='この申し送りの履歴';button.onclick=()=>{if(lastSavedEntry?.organization_id!==organization.id)return;setDutyDate(Rules.entryDay(lastSavedEntry));followDutyDay=selectedDate===Rules.dutyDay();filterMode='all';shiftFilter='all';if(lastSavedEntry.client_id)openDetail(lastSavedEntry.client_id);else setViewMode('day');};box.append(button);}box.hidden=false;}
function deleteEntry(id){
 const entry=lookupEntry(id);
 if(!loaded||!entry||entry.archived||!canDelete(entry)||busyEntries.has(id))return;
 if(confirm('この申し送りを一覧から削除しますか？ 管理者の確認画面から復元できます。'))transition(id,'archived');
}
function openAdminSettings(){if(!NexiaPermissions.can(membership,'handoff_settings',organization))return;show('adminCard');$('adminCard').scrollIntoView({behavior:'smooth',block:'start'});}
function clearHandoffData(){++loadVersion;entries=[];receiptRows=[];activityRows=[];actionDraft=null;contentDraft=null;lastEntryPayload=null;lastSavedEntry=null;$('operationStatus').hidden=true;entrySaving=false;pendingRequests.clear();busyEntries.clear();expandedEntries.clear();expandedRooms.clear();for(const id of ['entryBody','actionNote'])$(id).value='';hide('entryOverlay');$('actionDialog').close();$('contentDialog').close();$('contentText').value='';entryItems=[];$('entryItems').replaceChildren();$('contentItems').replaceChildren();for(const id of ['dutyList','clientList','generalList','clientTimeline'])$(id).replaceChildren();}
function refresh(){followDutyRollover(false);if(membership&&!document.hidden&&!hasDraft()&&!busyEntries.size){NexiaPermissions.load(db,membership,organization,session.user.id).then(()=>{ $('viewManageBtn').classList.toggle('hidden',!canManage());if(viewMode==='manage'&&!canManage())setViewMode('day');$('adminTopBtn').classList.toggle('hidden',!NexiaPermissions.can(membership,'handoff_settings',organization));if(!NexiaPermissions.can(membership,'handoff_settings',organization))hide('adminCard');return Promise.all([loadStaff(),loadQuickInputs()]);}).then(()=>loadEntries()).catch(error=>{$('summary').textContent=errorText(error);});}}
window.addEventListener('pageshow',e=>{if(e.persisted)refresh();});
document.addEventListener('visibilitychange',refresh);
window.addEventListener('beforeunload',e=>{if(hasDraft()||entrySaving||busyEntries.size){e.preventDefault();e.returnValue='';}});
db.auth.onAuthStateChange((event,s)=>{if(event==='SIGNED_OUT'){clearHandoffData();session=null;location.replace('../home/');}});
$('quickCategoryTabs').addEventListener('click',event=>{
 const tab=event.target.closest('[data-quick-category]');
 if(tab){selectedQuickCategory=tab.dataset.quickCategory;renderCats();}
});
$('addCategoryNote').addEventListener('click',()=>{
 if(!selectedQuickCategory||!appendCategoryItem(selectedQuickCategory,''))return;
 $('entryItems').querySelector(`[data-item-index="${entryItems.length-1}"]`)?.focus();
});
$('quickCategoryForm').addEventListener('submit',saveQuickCategory);
$('manageQuickCategory').addEventListener('change',chooseQuickCategory);
bindItemEditor($('entryItems'),()=>entryItems,bodyCount);
bindItemEditor($('contentItems'),()=>contentDraft.items,()=>{});
init();

function printPdf(){
 const w=window.open("","_blank"); if(!w){alert("ポップアップを許可してください。");return}
 const printable=entries.filter(entry=>!entry.archived);
 function entryHtml(e){
   const due=e.due_date?' <b>【対応 '+esc(e.due_date)+(e.due_time?' '+String(e.due_time).slice(0,5):'')+'】</b>':'';
   return '<div class="'+(e.shift==="night"?"night":"day")+'"><b>'+(e.shift==="night"?"夜勤":"日勤")+'</b> '+fmtTime(e.created_at)+' '+esc(entryStaff(e))+'　'+categorizedBody(e.body,e.categorized_items).replace(/\n/g,'<br>')+supplements(e).map(a=>'<br>補足 '+esc(timestamp(a.occurred_at))+' '+esc(actorLabel(a))+'：'+esc(a.note).replace(/\n/g,'<br>')).join('')+(e.is_important?' <b>【重要】</b>':'')+due+(Rules.carry(e)?' <b>【継続】</b>':'')+'</div>';
 }
 function pageRows(list){
   return list.map(c=>{
     const es=printable.filter(e=>e.scope!=="general"&&e.client_id===c.id);
     return '<tr><th>'+esc(clientLabel(c))+'</th><td>'+es.map(entryHtml).join("")+'</td></tr>';
   }).join("");
 }
 const printClients=allClients.filter(c=>c.is_active||printable.some(e=>e.client_id===c.id));
 const p1=printClients.filter(c=>["101","201","202","203","204","205","206","301","302"].includes(HandoffRooms.roomLabel(c)));
 const p2=printClients.filter(c=>!["101","201","202","203","204","205","206","301","302"].includes(HandoffRooms.roomLabel(c)));
 const general=printable.filter(e=>e.scope==="general").map(entryHtml).join("")||"";
 const css='@page{size:A4 portrait;margin:7mm}body{font-family:-apple-system,BlinkMacSystemFont,"Noto Sans JP",sans-serif;font-size:9.5pt;margin:0}h1{font-size:15pt;text-align:center;margin:0 0 5px}.page{min-height:270mm;page-break-after:always}.page:last-child{page-break-after:auto}.meta{font-size:8.5pt;color:#555;margin-bottom:5px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #555;padding:5px;vertical-align:top;min-height:20mm}th{width:23%;text-align:center}.night{color:#c32645;margin:2px 0}.day{color:#111;margin:2px 0}.remarks{border:1px solid #555;padding:6px;min-height:20mm;margin-top:-1px}.remarks b{display:block;margin-bottom:4px}.note-category ul{margin:0 0 2px;padding-left:1.35em}.note-category strong{display:block}';
 const page=(rows,n,remarks)=>'<section class="page"><h1>申し送り　'+esc(viewMode==='manage'?rangeForView().from+' 〜 '+rangeForView().to:dutyPeriod(selectedDate))+'</h1><div class="meta">'+esc(organization?.name||"")+'　'+n+'ページ目</div><table>'+rows+'</table><div class="remarks"><b>（備考・全体申し送り）</b>'+remarks+'</div></section>';
 w.document.write('<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>申し送り '+selectedDate+'</title><style>'+css+'</style></head><body>'+page(pageRows(p1),'1 / 2','')+page(pageRows(p2),'2 / 2',general)+'</body></html>');
 w.document.close();setTimeout(()=>{w.focus();w.print()},250);
}
