// Real Chromium and the real SDK; all accounts/data/APIs are synthetic and isolated.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..'),assets=process.env.NEXIA_BROWSER_ASSETS||'/workspace/work/nexia-final-check';
const output=process.env.HANDOFF_BROWSER_OUTPUT||path.join(assets,'handoff-results');fs.mkdirSync(output,{recursive:true});
const R=require('../handoff/core.js'),uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [A,B,ADMIN,ONE,TWO,CA,CB,G,N,I,C,D,OLD,NIGHT,OTHER]=[1,2,11,12,13,21,22,31,32,33,34,35,36,37,38].map(uuid);
const today=R.date(),past=(()=>{const d=new Date(today+'T12:00:00+09:00');d.setUTCDate(d.getUTCDate()-1);return R.date(d)})();
const at=today+'T00:00:00Z';
function fixture(){
 const tables={organizations:[{id:A,name:'確認施設A',is_active:true,created_at:at},{id:B,name:'確認施設B',is_active:true,created_at:at}],
 organization_members:[{organization_id:A,user_id:ADMIN,role:'admin',staff_name:'確認管理者',created_at:at},{organization_id:A,user_id:ONE,role:'staff',staff_name:'確認職員',created_at:at},{organization_id:A,user_id:TWO,role:'staff',staff_name:'確認職員',created_at:at},{organization_id:B,user_id:ONE,role:'staff',staff_name:'施設Bの確認職員',created_at:at}],
 clients:[{id:CA,organization_id:A,code:'resident-test-a',room_number:'101',display_name:'確認利用者A',sort_order:1,is_active:true},{id:CB,organization_id:B,code:'resident-test-b',room_number:'201',display_name:'確認利用者B',sort_order:1,is_active:true}],
 handoff_entries:[],handoff_confirmations:[C,G].map(entry_id=>({entry_id,user_id:TWO,confirmed_at:at,revoked_at:null,confirmation_revision:0})),handoff_activity:[],handoff_quick_inputs:[{id:uuid(70),organization_id:A,label:'食事を全量摂取',category:'食事',sort_order:1,created_at:at}]};
 tables.handoff_categories=[A,B].flatMap(organization_id=>['食事','入浴','排泄','服薬','体調','睡眠','受診','予定','コール','物品','家族連絡','その他'].map((name,index)=>({organization_id,category_key:name,name,sort_order:index+100})));
 const make=(id,body,extra={})=>({id,organization_id:A,client_id:CA,service_date:today,shift:'day',body,categories:[],is_important:false,carry_over:false,resolved:false,archived:false,workflow_revision:0,created_by:ADMIN,created_at:at,updated_at:at,scope:'client',due_date:null,due_time:null,...extra});
 tables.handoff_entries=[make(G,'全体への共通連絡',{client_id:null,scope:'general',is_important:true}),make(N,'通常の申し送り',{categories:['食事']}),make(I,'重要：体調の変化に注意',{is_important:true,categories:['食事','睡眠']}),make(C,'日勤から夜勤・翌日にも残す',{service_date:past,carry_over:true,due_date:past,due_time:'18:00:00',categories:['睡眠']}),make(D,'食事について手入力した旧申し送り',{service_date:past,due_date:today,due_time:'00:00:00',categories:null}),make(OLD,'過去の対応完了記録',{resolved:true}),make(NIGHT,'夜勤のみの申し送り',{shift:'night',created_at:today+'T18:00:00+09:00'}),make(uuid(39),'重要だけでは翌日へ残さない',{service_date:past,is_important:true}),make(OTHER,'別施設の申し送り',{organization_id:B,client_id:CB})];
 for(const [i,room]of ['201','202','203','204','205','206','301','302','1010'].entries())tables.clients.push({id:uuid(200+i),organization_id:A,code:'resident-'+room,room_number:room,display_name:i<2?'同名利用者':'確認利用者'+room,sort_order:20-i,is_active:true});
 tables.clients.push({id:uuid(61),organization_id:A,code:'retired-only',room_number:'401',display_name:'退去済みのみの部屋',sort_order:3,is_active:false});
 tables.clients.push({id:uuid(60),organization_id:A,code:'retired-resident',room_number:'101',display_name:'退去済み利用者',sort_order:2,is_active:false});
 tables.handoff_entries.push(make(uuid(49),'退去済みの過去申し送り',{client_id:uuid(60),is_important:true}),make(uuid(50),'201の個別申し送り',{client_id:uuid(200),is_important:true,categories:['食事']}));
 tables.handoff_activity.push({id:uuid(91),organization_id:A,entry_id:OLD,action:'legacy_completed',actor_user_id:null,actor_name:null,occurred_at:null,legacy:true,note:''});
 for(const [index,entry_id]of [C,G].entries())tables.handoff_activity.push({id:uuid(90+index*2),organization_id:A,entry_id,action:'confirmed',actor_user_id:TWO,actor_name:null,occurred_at:at,legacy:true,note:'',confirmation_revision:0});
 return tables;
}
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');let file=path.join(root,decodeURIComponent(u.pathname).replace(/^\/ai-kiroku-app\/?/,''));
 if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 try{
  if(fs.statSync(file).isDirectory())file=path.join(file,'index.html');
  let body=fs.readFileSync(file);
  if(u.searchParams.has('before')&&u.pathname.includes('/handoff/')){
   const manifest=JSON.parse(fs.readFileSync(path.join(assets,'manifest.json'))),name=path.basename(file);
   const old=manifest.find(x=>x.path==='handoff-rooms-before/'+name);assert(old,'Missing frozen handoff asset: '+name);
   body=fs.readFileSync(old.pinned,'utf8');
   if(name==='index.html')body=body.replace(/(\.\/(?:app\.(?:js|css)|core\.js)\?[^"<>]+)/g,'$1&before=1');
  }
  res.writeHead(200,{'content-type':file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':'text/javascript','cache-control':'no-store'}).end(body);
 }catch{res.writeHead(404).end();}
});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS','content-type':'application/json'};
function match(value,filter){const i=filter.indexOf('.'),op=filter.slice(0,i),v=filter.slice(i+1);if(op==='eq')return String(value)===v;if(op==='lt')return String(value)<v;if(op==='gte')return String(value)>=v;if(op==='lte')return String(value)<=v;if(op==='in')return v.slice(1,-1).split(',').includes(String(value));if(op==='is')return v==='null'?value==null:String(value)===v;if(op==='not')return !match(value,v);throw Error('Unhandled filter '+filter);}
async function scenario(browser,viewport,name){
 const tables=fixture(),errors=[],blocked=[],requests=[],contexts=[],results=[];let failRead=false,loseTransitionResponse=false,loseConfirmResponse=false,insertLoseResponse=false,eventSeq=1000;
 const cache=new Map();
 const event=(entry,action,user,request,note='',revision)=>{
  const m=tables.organization_members.find(m=>m.organization_id===entry.organization_id&&m.user_id===user);
  const e={id:uuid(eventSeq++),organization_id:entry.organization_id,entry_id:entry.id,action,actor_user_id:user,actor_name:m.staff_name,occurred_at:new Date().toISOString(),note,request_id:request,workflow_revision:revision};tables.handoff_activity.push(e);return e;
 };
 const create=async(uid,before=false)=>{
  const context=await browser.newContext({viewport,isMobile:viewport.width<600,hasTouch:viewport.width<600,locale:'ja-JP',timezoneId:'Asia/Tokyo',acceptDownloads:true});contexts.push(context);
  const user={id:uid,email:'synthetic-'+uid.slice(-2)+'@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{},created_at:at};
  const exp=Math.floor(Date.parse(R.moveDay(today,2)+'T12:00:00+09:00')/1000),token=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:uid,role:'authenticated',aud:'authenticated',exp})).toString('base64url')+'.synthetic';
  await context.addInitScript(({user,token,exp,A})=>{
   if(localStorage.getItem('syntheticHandoffBootstrapped'))return;localStorage.setItem('syntheticHandoffBootstrapped','1');
   localStorage.setItem('sb-pagamoaxhqszojxrpxyu-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:exp,token_type:'bearer',user}));if(!localStorage.getItem('activeOrganizationId'))localStorage.setItem('activeOrganizationId',A);
  },{user,token,exp,A});
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());if(url.hostname==='127.0.0.1')return route.continue();
   if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('@supabase/supabase-js@'))return route.fulfill({status:200,contentType:'text/javascript',body:fs.readFileSync(path.join(assets,url.pathname.includes('@2.57.4/')?'supabase-2.57.4.js':'supabase-v2.js'))});
   if(url.hostname!=='pagamoaxhqszojxrpxyu.supabase.co'){blocked.push(url.origin+url.pathname);return route.abort();}
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   requests.push({method:req.method(),path:url.pathname,uid});
   const respond=(data,status=200)=>route.fulfill({status,headers,body:JSON.stringify(data)});
   if(url.pathname.endsWith('/user'))return respond(user);
   if(url.pathname.endsWith('/logout'))return route.fulfill({status:204,headers});
   const orgs=tables.organization_members.filter(m=>m.user_id===uid).map(m=>m.organization_id);
   if(req.method()==='GET'&&url.pathname.startsWith('/rest/v1/')){
    const table=url.pathname.split('/').pop();if(table==='handoff_activity'&&failRead){failRead=false;return respond({message:'Synthetic read failure'},503);}
    let list=(tables[table]||[]).filter(r=>table==='handoff_confirmations'?tables.handoff_entries.some(e=>e.id===r.entry_id&&orgs.includes(e.organization_id)):table==='organizations'?orgs.includes(r.id):orgs.includes(r.organization_id));
    list=list.filter(r=>[...url.searchParams].every(([k,v])=>['select','order','offset','limit'].includes(k)||match(r[k],v)));
    const order=url.searchParams.get('order');if(order)list.sort((a,b)=>{for(const p of order.split(',')){const [k,dir]=p.split('.');const c=String(a[k]??'').localeCompare(String(b[k]??''));if(c)return dir==='desc'?-c:c;}return 0;});
    list=list.slice(Number(url.searchParams.get('offset')||0),Number(url.searchParams.get('offset')||0)+Number(url.searchParams.get('limit')||1000));
    return respond(req.headers().accept?.includes('application/vnd.pgrst.object+json')?list[0]||null:list);
   }
   if(url.pathname==='/rest/v1/handoff_categories'&&['POST','PATCH'].includes(req.method())){
    const p=JSON.parse(req.postData()),org=p.organization_id||url.searchParams.get('organization_id').slice(3);
    if(!tables.organization_members.some(m=>m.organization_id===org&&m.user_id===uid&&m.role==='admin'))return respond({code:'42501',message:'forbidden'},403);
    const rows=tables.handoff_categories.filter(row=>row.organization_id===org);
    if(rows.some(row=>row.name===p.name))return respond({code:'23505',message:'duplicate'},409);
    if(req.method()==='POST'){
     const added={...p,category_key:uuid(eventSeq++),sort_order:1000};
     tables.handoff_categories.push(added);
     return respond([added],201);
    }
    const row=rows.find(row=>match(row.category_key,url.searchParams.get('category_key'))&&match(row.name,url.searchParams.get('name')));
    if(!row)return respond([]);
    row.name=p.name;
    return respond([row]);
   }
   if(req.method()==='POST'&&url.pathname==='/rest/v1/handoff_quick_inputs'){
    const p=JSON.parse(req.postData());
    assert.equal(uid,ADMIN);
    assert(tables.handoff_categories.some(row=>row.organization_id===p.organization_id&&row.category_key===p.category));
    tables.handoff_quick_inputs.push({...p,id:uuid(eventSeq++),created_at:at});
    return respond([],201);
   }
   if(req.method()==='POST'&&url.pathname==='/rest/v1/handoff_entries'){
    const p=JSON.parse(req.postData());assert.equal(p.created_by,uid);assert(orgs.includes(p.organization_id));
    if(tables.handoff_entries.some(e=>e.id===p.id))return respond({code:'23505',message:'duplicate'},409);
    const e={...p,workflow_revision:0,archived:false,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};tables.handoff_entries.push(e);
    if(insertLoseResponse){insertLoseResponse=false;return respond({message:'Synthetic lost insert response'},503);}
    return respond([e]);
   }
   if(req.method()==='POST'&&url.pathname.startsWith('/rest/v1/rpc/handoff_')){
    const p=JSON.parse(req.postData());assert(orgs.includes(p.p_org));
    const e=tables.handoff_entries.find(e=>e.id===p.p_entry&&e.organization_id===p.p_org);assert(e);
    const isConfirmation=url.pathname.endsWith('handoff_confirm_current');
    const isContent=url.pathname.endsWith('handoff_change_content');
    const common=['p_org','p_entry','p_expected_revision','p_request_id'];
    assert.deepEqual(Object.keys(p).sort(),[...common,...(isConfirmation?['p_confirmed','p_entry_revision']:['p_action',isContent?'p_text':'p_note']),...(isContent&&p.p_items?['p_items']:[])].sort());
    const cached=cache.get(p.p_request_id);if(cached)return respond({...cached,already_applied:true});
    if(isConfirmation){
     if(e.workflow_revision!==p.p_entry_revision)return respond({message:'confirmation_conflict'},400);
     let c=tables.handoff_confirmations.find(c=>c.entry_id===e.id&&c.user_id===uid);
     if((c?.confirmation_revision||0)!==p.p_expected_revision)return respond({message:'confirmation_conflict'},400);
     const m=tables.organization_members.find(m=>m.organization_id===p.p_org&&m.user_id===uid);
     if(!c){c={entry_id:e.id,user_id:uid,confirmation_revision:0};tables.handoff_confirmations.push(c);}
     c.confirmation_revision++;if(p.p_confirmed){c.confirmed_at=new Date().toISOString();c.revoked_at=null;c.staff_name=m.staff_name;}else c.revoked_at=new Date().toISOString();
     const a=event(e,p.p_confirmed?'confirmed':'confirmation_cancelled',uid,p.p_request_id);a.confirmation_revision=c.confirmation_revision;
     const data={organization_id:p.p_org,entry_id:e.id,user_id:uid,confirmation:c,event_id:a.id};cache.set(p.p_request_id,data);
     if(loseConfirmResponse){loseConfirmResponse=false;return respond({message:'Synthetic lost confirmation response'},503);}return respond(data);
    }
    if(e.workflow_revision!==p.p_expected_revision)return respond({message:'workflow_conflict'},400);
    if(isContent){
     const correction=p.p_action==='corrected';
     if(correction&&e.created_by!==uid&&uid!==ADMIN)return respond({message:'content_edit_forbidden'},403);
     e.workflow_revision++;
     const a=event(e,p.p_action,uid,p.p_request_id,correction?'':p.p_text,e.workflow_revision);
     if(correction){
      a.previous_body=e.body;a.revised_body=e.body=p.p_text;
      a.previous_items=e.categorized_items??null;
      if(p.p_items){
       e.categorized_items=p.p_items.length?p.p_items:null;
       e.categories=[...new Set(p.p_items.map(item=>item.category))];
      }
      a.revised_items=e.categorized_items??null;
     }
     for(const c of tables.handoff_confirmations.filter(c=>c.entry_id===e.id&&!c.revoked_at)){
      c.revoked_at=a.occurred_at;c.confirmation_revision++;
     }
     const data={entry:{...e},event_id:a.id};cache.set(p.p_request_id,data);return respond(data);
    }
    if(['archived','restored'].includes(p.p_action)&&e.created_by!==uid&&uid!==ADMIN)return respond({message:'author_or_admin_required'},403);
    if(p.p_action==='completed')e.resolved=true;if(p.p_action==='reopened')e.resolved=false;if(p.p_action==='carry')e.carry_over=true;if(p.p_action==='archived')e.archived=true;if(p.p_action==='restored')e.archived=false;e.workflow_revision++;
    const a=event(e,p.p_action,uid,p.p_request_id,p.p_note,e.workflow_revision),data={entry:{...e},event_id:a.id};cache.set(p.p_request_id,data);
    if(loseTransitionResponse){loseTransitionResponse=false;return respond({message:'Synthetic lost transition response'},503);}return respond(data);
   }
   blocked.push(req.method()+' '+url.pathname);return respond({message:'Unplanned mutation blocked'},403);
  });
  const page=await context.newPage();await page.clock.setFixedTime(new Date(today+'T20:00:00+09:00'));page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.type()==='confirm'?d.accept():d.dismiss());
  const base=`http://127.0.0.1:${server.address().port}/ai-kiroku-app/`;
  await page.goto(base+'handoff/'+(before?'?before=1':''),{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.getElementById('orgLabel').textContent.includes('一般職員')||document.getElementById('orgLabel').textContent.includes('管理者'));
  await page.waitForFunction(()=>window.__nexiaStaffNameReady===true);
  await page.waitForFunction(()=>typeof loaded!=='undefined'&&loaded===true);
  await page.waitForLoadState('networkidle',{timeout:10000});await page.waitForFunction(()=>window.__nexiaStaffNameReady===true&&!document.getElementById('nexiaStaffNameCheck'));
  return page;
 };
 const openRoom=async(page,room='101')=>{if(await page.locator('#roomsLayoutBtn').getAttribute('aria-pressed')!=='true')await page.locator('#roomsLayoutBtn').click();const row=page.locator('[data-room-key="room:'+room+'"]');if(!await row.evaluate(e=>e.open))await row.locator(':scope>summary').click();return row;};
 const screenshot=async(page,label)=>{assert((await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth))<=1,label+' overflows');if(label.endsWith('-card'))await page.locator('[data-entry-id=\"'+N+'\"]').screenshot({path:path.join(output,name+'-'+label+'.png')});else await page.screenshot({path:path.join(output,name+'-'+label+'.png'),fullPage:false});};
 try{
  const before=await create(ONE,true);const beforeRoomHeight=await before.locator('#clientList').evaluate(e=>e.getBoundingClientRect().height);await before.locator('#clientList').evaluate(e=>e.parentElement.scrollIntoView({block:'start'}));await screenshot(before,'before-rooms');const oldCardHeight=await before.locator('[data-entry-id=\"'+N+'\"]').evaluate(e=>e.getBoundingClientRect().height);await before.locator('[data-entry-id=\"'+N+'\"]').scrollIntoViewIfNeeded();await screenshot(before,'before-card');await before.evaluate(()=>window.scrollTo(0,0));await screenshot(before,'before-list');await before.evaluate(cid=>openEntry(cid),CA);const beforeHeight=await before.locator('#entryOverlay .sheet').evaluate(e=>e.scrollHeight);await screenshot(before,'before-input');await before.context().close();
  console.log(name+': before/after captured');
  const one=await create(ONE),card=id=>one.locator('[data-entry-id="'+id+'"]');
  assert(await card(N).isVisible(),'default list exposes the note without expanding a room');
  assert.deepEqual(await one.locator('.duty-day .duty-resident > h4').allTextContents(),['全体申し送り','101 確認利用者A','201 同名利用者']);
  const resident=one.locator('.duty-day .duty-resident').filter({has:card(N)});
  assert.equal(await resident.locator(':scope > h4').count(),1,'a shared heading for all notes by the resident');
  assert.equal(await resident.locator('.duty-entry').count(),3);
  assert.equal(await resident.locator('.entry-details[open]').count(),0);
  assert(await one.locator('.duty-night').getByText('夜勤のみの申し送り').isVisible());
  const checkCompactNote=async()=>{
   const text=await card(N).locator('.duty-entry-text').boundingBox();
   const details=await card(N).locator('.entry-details>summary').boundingBox();
   assert(details.x>=text.x+text.width&&details.y<text.y+text.height,'Details shares the row with a regular note');
   assert(details.height>=44&&details.width>=44,'Details retains a usable tap area');
  };
  await checkCompactNote();
  if(name==='mobile'){
   await one.setViewportSize({width:320,height:900});
   assert((await one.evaluate(()=>document.documentElement.scrollWidth-innerWidth))<=1,'report list fits a 320px mobile viewport');
   await checkCompactNote();
   await one.setViewportSize(viewport);
  }
  const summary=card(N).locator('.entry-details>summary');
  await summary.press('Enter');
  assert(await card(N).getByRole('button',{name:'補足を追加'}).isVisible());
  await summary.press('Enter');
  await screenshot(one,'duty-list');
  assert.equal(await card(N).locator('[data-list-action=confirm]').count(),0);
  assert.equal(await card(G).locator('[data-list-action=confirm]').count(),0);
  assert(await card(G).getByText('重要',{exact:true}).isVisible());
  assert.equal(await card(N).locator('.duty-entry-actions').count(),0);
  assert.equal(await card(N).getByText('未対応',{exact:true}).count(),0);
  assert.equal(await card(I).locator('[data-list-action=complete]').count(),0);
  assert(await card(C).locator('[data-list-action=complete]').isEnabled());
  assert(await card(D).locator('[data-list-action=complete]').isEnabled(),'an older date-only follow-up can still be completed');
  await one.evaluate(id=>openAction(id,'completed'),N);
  assert(await one.locator('#actionDialog').isHidden());
  assert(await card(I).locator('[data-list-action=confirm]').isEnabled());
  const beforeExcludedConfirmations=requests.length;
  await one.evaluate(ids=>Promise.all(ids.map(id=>toggleConfirm(id,false))),[N,G]);
  assert.equal(requests.length,beforeExcludedConfirmations);
  assert.equal(await one.locator('#countUnread').textContent(),'2');
  await one.locator('#metricUnread').click();
  assert.equal(await card(G).count(),0);
  assert.equal(await card(N).count(),0);
  assert(await card(I).isVisible());
  await one.locator('#fAll').click();
  assert(!(await one.locator('#fAll').isVisible()));
  await one.locator('#metricImportant').click();
  assert(await card(G).isVisible());
  assert.equal(await card(N).count(),0);
  await one.locator('#fAll').click();
  assert(await card(N).isVisible());
  await one.locator('#roomsLayoutBtn').click();
  const rows=one.locator('#clientList>.room-group');assert.deepEqual(await rows.locator(':scope>summary .room-number').allTextContents(),['101','201','202','203','204','205','206','301','302','401','1010']);assert.equal(await one.locator('.room-group[open]').count(),0,'rooms and general messages start closed');
  assert.equal(await one.locator('[data-room-key="room:202"] .room-count').textContent(),'なし');assert.equal(await rows.count(),11);assert.equal(await card(uuid(49)).count(),0,'retired records never mix into current room');assert.equal(await one.locator('#listClient option[value="'+uuid(60)+'"]').count(),0);assert.equal(await rows.filter({hasText:'退去済み利用者'}).count(),0);const vacant=one.locator('[data-room-key="room:401"]');assert((await vacant.locator(':scope>summary').innerText()).includes('入居者登録なし'));assert.equal(await vacant.locator('.room-count').textContent(),'なし');assert.equal(await vacant.locator('[data-entry-id]').count(),0);assert.equal(await vacant.locator('button').count(),0);assert(!(await vacant.innerText()).includes('退去済みのみの部屋'));
  const first=one.locator('[data-room-key="room:101"]'),firstSummary=first.locator(':scope>summary');assert.equal(await first.locator('[data-entry-id]').count(),6,'multiple entries share one room row');assert((await firstSummary.innerText()).includes('未確認'));assert((await firstSummary.innerText()).includes('重要'));assert((await firstSummary.innerText()).includes('継続中'));assert((await firstSummary.innerText()).includes('期限超過'));
  const roomSize=await firstSummary.evaluate(e=>({height:e.getBoundingClientRect().height,name:parseFloat(getComputedStyle(e.querySelector('.room-names')).fontSize),number:parseFloat(getComputedStyle(e.querySelector('.room-number')).fontSize)}));assert(roomSize.height>=44&&roomSize.name>=16&&roomSize.number>=18);
  const afterRoomHeight=await one.locator('#clientList').evaluate(e=>e.getBoundingClientRect().height);assert(afterRoomHeight<beforeRoomHeight,'collapsed room list reduces vertical length');await one.locator('#clientList').evaluate(e=>e.parentElement.scrollIntoView({block:'start'}));await screenshot(one,'after-rooms');if(name==='mobile'){await one.setViewportSize({width:320,height:900});assert((await one.evaluate(()=>document.documentElement.scrollWidth-innerWidth))<=1,'room list fits 320px');await one.setViewportSize(viewport);}
  const beforeExpand=requests.length;await firstSummary.focus();await firstSummary.press('Enter');await card(N).waitFor({state:'visible'});assert.equal(requests.length,beforeExpand,'opening a room makes no API call');await first.evaluate(e=>e.scrollIntoView({block:'start'}));await screenshot(one,'expanded-room');
  const newCardHeight=await card(N).evaluate(e=>e.getBoundingClientRect().height);
  const general=one.locator('[data-room-key="general"]');await general.locator(':scope>summary').click();assert(await card(G).isVisible());
  assert.equal(await card(G).locator('[data-primary-action=confirm]').count(),0);
  await general.locator(':scope>summary').click();
  await one.locator('#viewClientBtn').click();await one.waitForFunction(()=>loaded===true);
  const historyClient=one.locator('#historyClient'),category=one.getByLabel('カテゴリー',{exact:true});
  const visibleHistory=()=>one.locator('#clientTimeline [data-entry-id]').evaluateAll(items=>items.map(e=>e.dataset.entryId).sort());
  await one.evaluate(()=>window.scrollTo(0,0));
  const pickerBox=await category.boundingBox();
  assert(pickerBox&&pickerBox.y+pickerBox.height<=viewport.height,'category is reachable on the initial view');
  assert.equal(await category.inputValue(),'');
  assert(await card(D).isVisible(),'uncategorized entries stay visible with the default filter');
  const readsBeforeCategory=requests.length;
  await category.selectOption('食事');
  assert.deepEqual(await visibleHistory(),[N,I].sort(),'categories come from saved tags, not keywords in the body');
  await category.selectOption('睡眠');
  assert.deepEqual(await visibleHistory(),[I,C].sort(),'a multi-category post belongs to either selected category');
  await screenshot(one,'history-category');
  if(name==='mobile'){
   await one.setViewportSize({width:320,height:900});
   assert((await one.evaluate(()=>document.documentElement.scrollWidth-innerWidth))<=1,'history filters fit a narrow mobile screen');
   await one.setViewportSize(viewport);
  }
  await category.selectOption('入浴');
  assert.deepEqual(await visibleHistory(),[]);
  assert.match(await one.locator('#clientTimeline').innerText(),/該当する申し送りはありません/);
  assert.equal(requests.length,readsBeforeCategory,'changing a category does not fetch or write any records');
  await category.selectOption('食事');
  await historyClient.selectOption(uuid(200));await one.waitForFunction(()=>loaded===true);
  assert.deepEqual(await visibleHistory(),[uuid(50)]);
  await category.selectOption('');
  await historyClient.selectOption(uuid(60));await one.waitForFunction(()=>loaded===true);
  assert((await one.locator('#clientTimeline').innerText()).includes('退去済みの過去申し送り'));
  await historyClient.selectOption(CA);await one.waitForFunction(()=>loaded===true);
  await category.selectOption('入浴');
  await one.locator('#viewDayBtn').click();await one.waitForFunction(()=>loaded===true);
  assert(!(await category.isVisible()));
  assert.equal(await card(uuid(49)).count(),0);await openRoom(one);
  assert(await card(N).isVisible(),'category filtering does not affect the day report');
  console.log(name+': per-resident categories, old entries and combined filters passed');
  await one.locator('#metricImportant').click();assert.deepEqual(await one.locator('#clientList>.room-group .room-number').allTextContents(),['101','201']);await one.locator('#fAll').click();assert.equal(await rows.count(),11);await openRoom(one);
  await one.locator('[data-room-key="room:202"]>summary').click();await one.locator('[data-room-key="room:202"] .room-add button').click();assert.equal(await one.locator('#entryClient').inputValue(),uuid(201),'room add retains exact resident ID');await one.evaluate(()=>hide('entryOverlay'));await one.locator('[data-room-key="room:202"]>summary').click();
  assert.equal(await card(N).locator('.primary-actions, .entry-statuses').count(),0);
  assert.deepEqual(await card(I).locator('.primary-actions button').allTextContents(),['確認しました']);
  assert.deepEqual(await card(C).locator('.primary-actions button').allTextContents(),['対応しました']);
  assert.equal(await card(N).getByText('自分は未確認',{exact:true}).count(),0);
  assert.equal(await card(N).getByRole('button',{name:'次の勤務にも残す',exact:true}).count(),0);
  assert.equal(await card(N).locator('.entry-details').evaluate(e=>e.open),false);
  const mainSize=await card(I).locator('[data-primary-action=confirm]').evaluate(e=>({height:e.getBoundingClientRect().height,font:parseFloat(getComputedStyle(e).fontSize)}));
  assert(mainSize.height>=52&&mainSize.font>=16,'large readable primary buttons');
  const requestCount=requests.length;await card(N).locator('.entry-details>summary').focus();await card(N).locator('.entry-details>summary').press('Enter');await card(N).getByRole('button',{name:'次の勤務にも残す',exact:true}).waitFor();assert.equal(requests.length,requestCount,'opening details does not save or fetch data');
  assert.equal(await card(N).locator('.completion-summary').count(),0);
  await card(N).locator('.entry-details>summary').click();
  await one.evaluate(()=>document.activeElement?.blur());await card(N).scrollIntoViewIfNeeded();await screenshot(one,'after-card');await one.evaluate(()=>window.scrollTo(0,0));
  await screenshot(one,'after-list');assert(!(await one.locator('#viewManageBtn').isVisible()));
  assert.equal(await card(uuid(39)).count(),0,'important alone does not carry to next day');assert(await card(C).isVisible());assert(await card(D).isVisible());assert.equal(await card(OTHER).count(),0);
  assert.equal(await card(OLD).locator('[data-primary-action=complete]').count(),0);
  await card(OLD).locator('.entry-details>summary').click();
  assert((await card(OLD).innerText()).includes('対応者・対応日時は記録されていません'));
  assert.equal(await card(OLD).getByRole('button',{name:'対応を再開する'}).count(),0);
  await card(OLD).locator('.entry-details>summary').click();
  assert.equal(await card(OLD).locator('[data-activity="completed"]').count(),0);
  await one.evaluate(cid=>openEntry(cid),CA);const afterHeight=await one.locator('#entryOverlay .sheet').evaluate(e=>e.scrollHeight);assert(afterHeight>=beforeHeight);assert((await one.locator('#entryDutyPeriod').innerText()).includes('9:30'));
  assert.equal(await one.locator('#entryOverlay .quick-section[open]').count(),0);await screenshot(one,'after-input');await one.evaluate(()=>hide('entryOverlay'));
  await one.locator('#shiftNight').click();assert(await card(C).isVisible());assert(await card(D).isVisible());assert.equal(await card(I).count(),0);await one.locator('#shiftAll').click();
  // An important entry tracks each confirmation, even if the response is lost and retried.
  tables.handoff_entries.find(e=>e.id===N).is_important=true;
  await one.locator('#reloadEntries').click();
  await one.waitForFunction(()=>loaded===true);
  loseConfirmResponse=true;await card(N).getByRole('button',{name:'確認しました',exact:true}).click();await one.waitForFunction(id=>!busyEntries.has(id),N);assert.equal(tables.handoff_activity.filter(a=>a.entry_id===N&&a.action==='confirmed').length,1);
  await card(N).getByRole('button',{name:'確認しました',exact:true}).click();await one.waitForFunction(id=>document.querySelector('[data-entry-id=\"'+id+'\"] [data-primary-action=confirm]')?.disabled,N);assert.equal(await card(N).getByRole('button',{name:'確認を取り消す',exact:true}).count(),0);await one.waitForFunction(id=>{const b=document.querySelector('[data-entry-id="'+id+'"] [data-primary-action=confirm]');return b&&getComputedStyle(b).opacity==='1'},N);assert.equal(tables.handoff_activity.filter(a=>a.entry_id===N&&a.action==='confirmed').length,1);
  const afterConfirmRequests=requests.filter(r=>r.method==='POST').length;await card(N).locator('[data-primary-action=confirm]').evaluate(e=>e.click());assert.equal(requests.filter(r=>r.method==='POST').length,afterConfirmRequests,'confirmed primary button cannot undo or write again');
  const two=await create(TWO);await openRoom(two);await two.locator('[data-entry-id="'+N+'"]').getByRole('button',{name:'確認しました',exact:true}).click();await two.waitForFunction(id=>document.querySelector('[data-entry-id=\"'+id+'\"] [data-primary-action=confirm]')?.disabled,N);
  await one.locator('#reloadEntries').click();await one.waitForFunction(()=>loaded===true);await card(N).locator('.entry-details>summary').click();assert((await card(N).innerText()).includes('確認済み 2名'));
  await card(N).getByRole('button',{name:'確認を取り消す',exact:true}).click();await card(N).getByRole('button',{name:'確認しました',exact:true}).waitFor();assert(tables.handoff_confirmations.find(c=>c.entry_id===N&&c.user_id===TWO).revoked_at===null);assert(tables.handoff_activity.some(a=>a.entry_id===N&&a.action==='confirmation_cancelled'&&a.actor_user_id===ONE));assert(await card(N).locator('.entry-details').evaluate(e=>e.open),'details stay open after the action refresh');
  await one.locator('#viewClientBtn').click();await one.waitForFunction(()=>loaded===true);await category.selectOption('');
  console.log(name+': confirmations passed');
  // Completion is separate from confirmation, with an optional note and idempotent retry.
  await card(C).getByRole('button',{name:'対応しました',exact:true}).click();await one.locator('#actionNote').fill('連絡して対応しました');loseTransitionResponse=true;await one.locator('#actionSave').click();await one.waitForFunction(()=>document.getElementById('actionStatus').textContent.includes('入力は残しています'));
  assert.equal(await one.locator('#actionNote').inputValue(),'連絡して対応しました');assert(await one.locator('#actionNote').evaluate(e=>e.readOnly));await one.locator('#actionSave').click();await one.locator('#actionDialog').waitFor({state:'hidden'});
  assert.equal(tables.handoff_activity.filter(a=>a.entry_id===C&&a.action==='completed').length,1);assert(await card(C).locator('[data-primary-action=complete]').isDisabled());await card(C).locator('.entry-details>summary').click();assert((await card(C).innerText()).includes('連絡して対応しました'));await card(C).screenshot({path:path.join(output,name+'-details-card.png')});assert(!tables.handoff_confirmations.some(c=>c.entry_id===C&&c.user_id===ONE),'completion never marks read automatically');
  await card(C).getByRole('button',{name:'対応を再開する',exact:true}).click();await one.locator('#actionNote').fill('次の勤務でも再確認');await one.locator('#actionSave').click();await one.locator('#actionDialog').waitFor({state:'hidden'});assert.equal(tables.handoff_activity.filter(a=>a.entry_id===C&&['completed','reopened'].includes(a.action)).length,2);
  // An external update while a dialog is open must reject the stale revision.
  await card(I).locator('.entry-details>summary').click();
  await card(I).getByRole('button',{name:'次の勤務にも残す',exact:true}).click();
  await card(I).getByRole('button',{name:'対応しました',exact:true}).click();const conflicting=tables.handoff_entries.find(e=>e.id===I);conflicting.resolved=true;conflicting.workflow_revision++;event(conflicting,'completed',TWO,uuid(eventSeq++),'別端末で完了',conflicting.workflow_revision);
  await one.locator('#actionNote').fill('競合する入力');await one.locator('#actionSave').click();await one.waitForFunction(()=>document.getElementById('actionStatus').textContent.includes('別の職員'));assert(await one.locator('#actionSave').isDisabled());assert.equal(tables.handoff_activity.filter(a=>a.entry_id===I&&a.action==='completed').length,1);await one.locator('#actionDialog').getByRole('button',{name:'キャンセル',exact:true}).click();
  await one.locator('#viewDayBtn').click();await one.waitForFunction(()=>loaded===true);
  console.log(name+': workflow and conflict passed');
  // Collapse tools retain the original quick input, weight and vital functionality.
  await one.getByRole('button',{name:'＋ 申し送り',exact:true}).click();assert.equal(await one.locator('#entryClient').inputValue(),'');await one.locator('#saveBtn').click();assert((await one.locator('#entryStatus').innerText()).includes('利用者または全体'));
  await one.locator('#entryClientButton').click();await one.locator('#clientSearch').fill('101');await one.locator('#clientPickerList button').filter({hasText:'確認利用者A'}).click();
  await one.locator('#entryOverlay summary').filter({hasText:'かんたん入力'}).click();await one.locator('#templates button').first().click();await one.locator('#entryOverlay summary').filter({hasText:'体重'}).click();await one.locator('#weightInput').fill('62.8');await one.getByRole('button',{name:'追加',exact:true}).click();
  await one.locator('#entryOverlay summary').filter({hasText:'バイタル'}).click();await one.locator('#tempInput').fill('36.5');await one.getByRole('button',{name:'＋ バイタルを申し送りに追加'}).click();assert.equal(await one.locator('#entryBody').inputValue(),'');
  const itemEditors=one.locator('#entryItems textarea');
  assert.deepEqual(await itemEditors.evaluateAll(fields=>fields.map(field=>field.value)),['食事を全量摂取','体重 62.8kg','バイタル：体温 36.5℃']);
  await one.locator('#quickCategoryTabs').getByRole('button',{name:'睡眠',exact:true}).click();
  await one.locator('#addCategoryNote').click();
  await one.locator('#entryItems').getByRole('textbox',{name:'睡眠の内容'}).fill('昼寝30分');
  await one.locator('#entryBody').fill('家族へ連絡済み');
  await one.locator('#important').check();await one.locator('#dueOptions summary').click();await one.locator('#dueDate').fill(today);insertLoseResponse=true;await one.locator('#saveBtn').click();await one.waitForFunction(()=>document.getElementById('entryStatus').textContent.includes('入力は残しています'));await one.locator('#saveBtn').click();await one.locator('#entryOverlay').waitFor({state:'hidden'});
  const created=tables.handoff_entries.filter(e=>e.created_by===ONE);assert.equal(created.length,1,'lost insert response does not duplicate entries');assert(created[0].is_important&&created[0].carry_over);assert.equal(created[0].client_id,CA);assert.equal(created[0].duty_date_explicit,true);assert.deepEqual(created[0].categories,['食事','体調','睡眠']);
  assert.deepEqual(created[0].categorized_items,[{category:'食事',text:'食事を全量摂取'},{category:'体調',text:'体重 62.8kg'},{category:'体調',text:'バイタル：体温 36.5℃'},{category:'睡眠',text:'昼寝30分'}]);
  const structuredCard=card(created[0].id);
  await openRoom(one);
  assert.deepEqual(await structuredCard.locator('.note-body .note-category > strong').allTextContents(),['食事','体調','睡眠','自由記入']);
  await structuredCard.getByRole('button',{name:'本文を訂正'}).click();
  assert.equal(await one.locator('#contentText').inputValue(),'家族へ連絡済み');
  await one.locator('#contentItems textarea').first().fill('昼食は半量');
  await one.locator('#contentSave').click();
  await one.locator('#contentDialog').waitFor({state:'hidden'});
  await structuredCard.locator('.note-body .note-category li').getByText('昼食は半量',{exact:true}).waitFor();
  assert(await structuredCard.locator('.note-body').getByText('家族へ連絡済み',{exact:true}).isVisible());
  await structuredCard.locator('.entry-details>summary').click();
  assert((await structuredCard.locator('.correction-history').textContent()).includes('食事を全量摂取'));
  console.log(name+': structured entry, display, correction and audit passed');
  await one.locator('#dateInput').fill(R.date(new Date(today+'T12:00:00+09:00').getTime()+86400000));await one.locator('#dateInput').dispatchEvent('change');await one.waitForFunction(()=>loaded===true);assert(await card(C).isVisible());assert(await card(D).isVisible());assert(await card(created[0].id).isVisible());assert.equal(await card(I).count(),0);
  await one.getByRole('button',{name:'現在の勤務日',exact:true}).click();await one.waitForFunction(()=>loaded===true);
  failRead=true;await one.locator('#reloadEntries').click();await one.waitForFunction(()=>document.getElementById('summary').textContent.includes('読み込めません'));assert.equal(await one.locator('[data-entry-id]').count(),0);await one.locator('#reloadEntries').click();await one.waitForFunction(()=>loaded===true);
  await one.reload();await one.waitForFunction(()=>loaded===true&&window.__nexiaStaffNameReady===true);assert.equal(await one.locator('.room-group[open]').count(),0,'reload starts with rooms collapsed');await openRoom(one);assert.equal(await card(C).locator('.entry-details').evaluate(e=>e.open),false,'details close after reload');await card(C).locator('.entry-details>summary').click();assert((await card(C).innerText()).includes('確認済み 1名'));
  console.log(name+': input, next day and reload passed');
  // Administrators see all staff states and can filter by immutable identity, client and date.
  const admin=await create(ADMIN);await admin.locator('#viewManageBtn').click();await admin.waitForFunction(()=>loaded===true);const managed=id=>admin.locator('[data-entry-id="'+id+'"]');
  await managed(G).locator('.entry-details>summary').click();
  assert.equal(await managed(G).locator('[data-primary-action=confirm], .review-matrix').count(),0);
  assert(await managed(G).locator('.confirmation-history [data-activity=confirmed]').isVisible());
  await admin.locator('#metricUnread').click();
  assert.equal(await managed(G).count(),0);
  await admin.locator('#fAll').click();
  await managed(N).locator('.entry-details>summary').click();assert((await managed(N).locator('[data-reader="'+ONE+'"]').innerText()).includes('未確認'));assert((await managed(N).locator('[data-reader="'+TWO+'"]').innerText()).includes('確認済み'));assert(await managed(N).locator('.confirmation-history').isVisible());assert(await managed(N).locator('.activity-history').isVisible());
  await admin.locator('#reviewStaff').selectOption(TWO);await admin.locator('#reviewClient').selectOption(CA);assert(await managed(N).isVisible());await admin.locator('#metricUnread').click();assert(await managed(N).isVisible());await admin.locator('#fAll').click();await screenshot(admin,'admin-review');
  await admin.locator('#reviewStaff').selectOption('');if(!await managed(N).locator('.entry-details').evaluate(e=>e.open))await managed(N).locator('.entry-details>summary').click();await managed(N).getByRole('button',{name:'一覧から削除する',exact:true}).click();await admin.waitForFunction(id=>!entries.some(e=>e.id===id),N);assert(tables.handoff_entries.find(e=>e.id===N).archived);assert(tables.handoff_activity.some(a=>a.entry_id===N&&a.action==='confirmed'));
  await admin.locator('#includeArchived').check();await admin.waitForFunction(()=>loaded===true);
  assert(await managed(N).getByText('削除済み',{exact:true}).isVisible());
  assert.equal(await managed(N).locator('[data-primary-action=confirm]').count(),0);
  await admin.evaluate(()=>{window.__printed='';window.open=()=>({document:{write:s=>window.__printed=s,close:()=>{}},focus:()=>{},print:()=>{}});printPdf();});
  assert(!(await admin.evaluate(()=>window.__printed)).includes('通常の申し送り'));
  await managed(N).getByRole('button',{name:'復元する',exact:true}).click();
  await admin.waitForFunction(id=>entries.find(e=>e.id===id)?.archived===false,N);
  // Staff can supplement another author's entry; a correction remains attributable.
  await one.locator('#listLayoutBtn').click();
  await one.locator('#reloadEntries').click();await one.waitForFunction(()=>loaded===true);
  if(!await card(N).locator('.entry-details').evaluate(e=>e.open))await card(N).locator('.entry-details>summary').click();
  assert.equal(await card(N).getByRole('button',{name:'本文を訂正'}).count(),0);
  assert.equal(await card(N).getByRole('button',{name:'一覧から削除する'}).count(),0);
  await card(N).getByRole('button',{name:'補足を追加'}).click();
  const changed=tables.handoff_entries.find(e=>e.id===N);
  changed.workflow_revision++;
  event(changed,'reopened',ADMIN,uuid(eventSeq++),'別画面で状態が更新されました',changed.workflow_revision);
  await one.locator('#contentText').fill('翌朝の補足を追記しました');
  await one.locator('#contentSave').click();
  await one.waitForFunction(()=>document.getElementById('contentStatus').textContent.includes('最新の申し送りを開き直してください。'));
  assert.equal(await one.locator('#contentText').inputValue(),'翌朝の補足を追記しました','concurrent changes retain the text for retry');
  await one.locator('#contentDialog').getByRole('button',{name:'キャンセル'}).click();
  await card(N).getByRole('button',{name:'補足を追加'}).click();
  await one.locator('#contentText').fill('翌朝の補足を追記しました');
  await one.locator('#contentSave').click();
  await card(N).locator('.supplement').getByText('翌朝の補足を追記しました').waitFor();
  assert.equal(await card(N).locator('.note-body').innerText(),'通常の申し送り');
  await admin.locator('#reloadEntries').click();await admin.waitForFunction(()=>loaded===true);
  await managed(N).getByRole('button',{name:'本文を訂正'}).click();
  await admin.locator('#contentText').fill('訂正した申し送り');
  await admin.locator('#contentSave').click();
  await admin.waitForFunction(id=>document.querySelector('[data-entry-id="'+id+'"] .note-body')?.textContent==='訂正した申し送り',N);
  if(!await managed(N).locator('.entry-details').evaluate(e=>e.open))await managed(N).locator('.entry-details>summary').click();
  assert((await managed(N).locator('.correction-history').innerText()).includes('通常の申し送り'));
  assert(await managed(N).getByRole('button',{name:'確認しました',exact:true}).isEnabled());
  console.log(name+': corrections, supplements and re-confirmation passed');
  // Existing PDF action still creates the two-page report with current data.
  await admin.evaluate(()=>{window.__printed='';window.open=()=>({document:{write:s=>window.__printed=s,close:()=>{}},focus:()=>{},print:()=>{}});printPdf();});assert((await admin.evaluate(()=>window.__printed)).includes('申し送り'));assert((await admin.evaluate(()=>window.__printed)).includes('確認利用者A'));const pdf=await admin.context().newPage();await pdf.setContent(await admin.evaluate(()=>window.__printed));await pdf.pdf({path:path.join(output,name+'-handoff.pdf'),format:'A4',preferCSSPageSize:true,printBackground:true});await pdf.close();
  assert((await admin.evaluate(()=>window.__printed)).includes('翌朝の補足を追記しました'));
  const nextDate=R.moveDay(today,1),example=tables.handoff_entries.find(e=>e.id===NIGHT);
  const early=uuid(955),nextNight=uuid(956);
  tables.handoff_entries.push(
    {...example,id:early,body:'午前2時の夜勤申し送り',service_date:nextDate,created_at:nextDate+'T02:00:00+09:00'},
    {...example,id:nextNight,body:'次の夜勤の申し送り',service_date:nextDate,created_at:nextDate+'T18:00:00+09:00'}
  );
  await one.clock.setFixedTime(new Date(nextDate+'T02:00:00+09:00'));
  await one.getByRole('button',{name:'現在の勤務日',exact:true}).click();
  await one.waitForFunction(()=>loaded===true);
  assert.equal(await one.locator('#dateInput').inputValue(),today);
  assert(await one.locator('.duty-night').getByText('午前2時の夜勤申し送り').isVisible());
  assert.equal(await card(nextNight).count(),0);
  await one.evaluate(cid=>openEntry(cid),CA);
  assert(await one.locator('#entryNight').evaluate(el=>el.classList.contains('active')));
  assert.equal(await one.evaluate(()=>entryDraftDay),today);
  await one.locator('#entryBody').fill('午前2時に保存した新しい申し送り');
  await one.locator('#important').check();
  await one.locator('#carry').check();
  await one.locator('#saveBtn').click();
  await one.locator('.duty-night').getByText('午前2時に保存した新しい申し送り').waitFor();
  const overnight=tables.handoff_entries.find(e=>e.body==='午前2時に保存した新しい申し送り');
  assert.equal(overnight.service_date,today);
  assert.equal(overnight.duty_date_explicit,true);
  assert.equal(overnight.shift,'night');
  const row=card(overnight.id),check=row.locator('[data-list-action="confirm"]'),work=row.locator('[data-list-action="complete"]');
  const neighbor=card(early);
  assert.equal(await row.locator('.entry-details').evaluate(e=>e.open),false);
  assert.equal(await check.locator('strong').textContent(),'自分の投稿');
  await check.click();await check.getByText('✓ 確認済み',{exact:true}).waitFor();
  assert.equal(await neighbor.locator('[data-list-action="confirm"]').count(),0);
  await check.click();await check.getByText('自分の投稿',{exact:true}).waitFor();
  await work.click();await one.locator('#actionNote').fill('夜勤で対応を確認しました');await one.locator('#actionSave').click();
  await work.getByText('✓ 対応済み',{exact:true}).waitFor();
  assert.equal(await neighbor.locator('[data-list-action="complete"]').count(),0);
  await work.click();await one.locator('#actionNote').fill('再対応が必要');await one.locator('#actionSave').click();
  await work.getByText('未対応',{exact:true}).waitFor();
  assert.equal(await row.locator('.entry-details').evaluate(e=>e.open),false);
  assert.deepEqual(tables.handoff_activity.filter(a=>a.entry_id===overnight.id).map(a=>a.action),['confirmed','confirmation_cancelled','completed','reopened']);
  console.log(name+': report groups entries and edits confirmation and response per note');
  await one.evaluate(day=>changeDate(day),nextDate);
  await one.waitForFunction(()=>loaded===true);
  assert(await card(nextNight).isVisible());
  assert.equal(await card(early).count(),0);
  assert(await card(overnight.id).isVisible(),'reopened follow-up carries into the next duty date');
  console.log(name+': night stays together across midnight');
  await admin.locator('#adminTopBtn').click();
  await admin.locator('#quickCategoryName').fill('外出・帰宅');
  await admin.locator('#saveQuickCategory').click();
  await admin.locator('#quickCategoryStatus').getByText('カテゴリーを追加しました。').waitFor();
  const addedCategory=tables.handoff_categories.find(c=>c.organization_id===A&&c.name==='外出・帰宅');
  assert.equal(await admin.locator('#newQuickCategory').inputValue(),addedCategory.category_key);
  await admin.locator('#newQuickInput').fill('外出から戻られた');
  await admin.locator('#adminCard').getByRole('button',{name:'追加',exact:true}).click();
  await admin.locator('#quickManageList').getByText('外出から戻られた').waitFor();
  await admin.locator('#manageQuickCategory').selectOption('食事');
  await admin.locator('#quickCategoryName').fill('食事・水分');
  await admin.locator('#saveQuickCategory').click();
  await admin.locator('#quickCategoryStatus').getByText('カテゴリー名を変更しました。').waitFor();
  assert.equal(tables.handoff_categories.find(c=>c.organization_id===B&&c.category_key==='食事').name,'食事');
  assert(tables.handoff_entries.find(e=>e.id===N).categories.includes('食事'));
  await admin.locator('#quickCategoryForm').scrollIntoViewIfNeeded();
  await screenshot(admin,'category-settings');
  await one.reload();await one.waitForFunction(()=>loaded===true&&window.__nexiaStaffNameReady===true);
  assert(!(await one.locator('#adminTopBtn').isVisible()));
  await one.locator('#viewClientBtn').click();await one.waitForFunction(()=>loaded===true);
  await one.locator('#historyCategory').selectOption({label:'食事・水分'});
  assert(await card(N).isVisible(),'renaming a category retains history for its old key');
  await one.evaluate(cid=>openEntry(cid),CA);
  await one.locator('#entryOverlay summary').filter({hasText:'かんたん入力'}).click();
  await one.locator('#quickCategoryTabs').getByRole('button',{name:'外出・帰宅',exact:true}).click();
  await one.locator('#templates').getByRole('button',{name:'外出から戻られた'}).click();
  await one.locator('#saveBtn').click();
  await one.locator('#entryOverlay').waitFor({state:'hidden'});
  await one.waitForFunction(()=>loaded===true);
  await one.locator('#historyCategory').selectOption({label:'外出・帰宅'});
  assert(await one.locator('#clientTimeline').getByText('外出から戻られた').isVisible());
  assert(await one.locator('#clientTimeline .note-category > strong').getByText('外出・帰宅',{exact:true}).isVisible());
  const owned=tables.handoff_entries.find(e=>e.body==='外出から戻られた');
  assert.deepEqual(owned.categories,[addedCategory.category_key]);
  console.log(name+': category creation, rename, templates, and stable history passed');
  await card(owned.id).locator('.entry-details>summary').click();
  await card(owned.id).getByRole('button',{name:'一覧から削除する',exact:true}).click();
  await card(owned.id).waitFor({state:'hidden'});
  assert(owned.archived);
  assert(tables.handoff_activity.some(a=>a.entry_id===owned.id&&a.action==='archived'&&a.actor_user_id===ONE));
  await one.reload();
  await one.waitForFunction(()=>loaded===true&&window.__nexiaStaffNameReady===true);
  assert.equal(await card(owned.id).count(),0);
  console.log(name+': author deletion survives reload and other staff cannot delete');
  // Facility switch retains authentication but never displays A data under B.
  await one.clock.setFixedTime(new Date(today+'T20:00:00+09:00'));
  await one.locator('#orgSwitch').selectOption(B);await one.waitForFunction(()=>typeof loaded!=='undefined'&&loaded===true&&organization.id==='00000000-0000-4000-8000-000000000002');assert.equal(await one.locator('[data-entry-id="'+N+'"]').count(),0);await openRoom(one,'201');assert(await one.locator('[data-entry-id="'+OTHER+'"]').isVisible());
  assert.equal(await one.locator('#historyCategory option[value="'+addedCategory.category_key+'"]').count(),0);
  await one.evaluate(cid=>openEntry(cid),CB);await one.locator('#entryBody').fill('ログアウト時に破棄する入力');await one.evaluate(()=>db.auth.signOut());await one.locator('#login').waitFor({state:'visible'});assert(!await one.evaluate(()=>localStorage.getItem('sb-pagamoaxhqszojxrpxyu-auth-token')));
  results.push({viewport:viewport.width,beforeRoomHeight,afterRoomHeight,roomCount:11,roomSummaryHeight:roomSize.height,beforeCardHeight:oldCardHeight,afterCardHeight:newCardHeight,beforeInputHeight:beforeHeight,afterInputHeight:afterHeight,confirmationsAndSelfCancel:true,lostResponseRetries:true,completionAndReopen:true,concurrentUpdateRejected:true,legacyUnknownPreserved:true,dayNightAndNextDay:true,adminReview:true,archiveHistoryRetained:true,facilitySwitch:true});
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);console.log(JSON.stringify({name,results,requests:requests.length,errors,unexpectedRequests:blocked}));fs.writeFileSync(path.join(output,name+'.json'),JSON.stringify({name,results,errors,blocked},null,2));
 }finally{await Promise.all(contexts.map(c=>c.close()));}
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:process.env.NEXIA_CHROMIUM||(fs.existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined)});try{for(const [width,name]of [[1440,'desktop'],[390,'mobile']])await scenario(browser,{width,height:900},name);}finally{await browser.close();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);server.close();process.exitCode=1});
