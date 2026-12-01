/* DOM integration tests: execute the real page scripts against a deterministic API double.
   Backend RLS is separately tested in attendance_rls.sql. This is not visual browser QA. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require(process.env.JSDOM_PATH||'jsdom');
const root=path.resolve(__dirname,'..');const org='10000000-0000-4000-8000-000000000001',uid='20000000-0000-4000-8000-000000000001';
const people=[{id:'30000000-0000-4000-8000-000000000001',staff_name:'テスト本人',linked_user_id:uid,is_active:true,office_label:'テスト事業所',employment_type:'正社員',organization_id:org},{id:'30000000-0000-4000-8000-000000000002',staff_name:'テスト職員B',linked_user_id:'20000000-0000-4000-8000-000000000002',is_active:true,office_label:'テスト事業所',employment_type:'パート',organization_id:org}];
async function scenario(admin){
 const records=[];let fail=false,failShifts=false;
 const shiftId='40000000-0000-4000-8000-000000000001',shiftType='shift_'+shiftId;
 const pattern={id:shiftId,organization_id:org,name:'臨時夜勤',start_minute:1120,end_minute:1635,break_minutes:45,is_active:true};
 const shifts=[{...pattern,id:'40000000-0000-4000-8000-000000000002',organization_id:'other-org',name:'別事業所の勤務'}];
 if(!admin)shifts.push({...pattern});
 const clone=x=>structuredClone(x);
 const db={auth:{getUser:async()=>({data:{user:{id:uid}}}),onAuthStateChange:()=>{}},from(table){let filters=[],operation='select',payload,range=null;const query={select(){return this;},eq(k,v){filters.push(x=>x[k]===v);return this;},in(k,v){filters.push(x=>v.includes(x[k]));return this;},order(){return this;},range(a,b){range=[a,b];return this;},insert(x){operation='insert';payload=x;return this;},update(x){operation='update';payload=x;return this;},then(resolve,reject){try{
 if(fail&&['insert','update'].includes(operation))return Promise.resolve({error:{message:'TEST offline'}}).then(resolve,reject);
 if(table==='attendance_shift_patterns'&&failShifts)return Promise.resolve({error:{message:'TEST shifts offline'}}).then(resolve,reject);
 let rows=table==='organization_members'?[{organization_id:org,user_id:uid,role:admin?'admin':'staff'}]:table==='organizations'?[{id:org,name:'テスト事業所',is_active:true}]:table==='organization_staff_directory'?people:table==='attendance_shift_patterns'?shifts:records;
 let found=rows.filter(x=>filters.every(f=>f(x)));
 if(operation==='insert'){
  const x=table==='attendance_shift_patterns'?{...clone(payload),id:shiftId,is_active:true}:{...clone(payload),revision:1};
  rows.push(x);found=[x];
 }
 if(operation==='update'){found.forEach(x=>Object.assign(x,clone(payload),table==='attendance_months'?{revision:x.revision+1}:{}));}
 if(range)found=found.slice(range[0],range[1]+1);return Promise.resolve({data:clone(found),error:null}).then(resolve,reject);
 }catch(e){return Promise.reject(e).then(resolve,reject);}}};return query;}};
 let html=fs.readFileSync(path.join(root,'attendance/index.html'),'utf8').replace(/<script src=[^>]+><\/script>/g,'');
 const errors=[];const dom=new JSDOM(html,{url:'https://test.invalid/ai-kiroku-app/attendance/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){Object.assign(w,{TextEncoder,TextDecoder,Blob,Response,DecompressionStream,structuredClone,supabase:{createClient:()=>db},fetch:async()=>new Response(fs.readFileSync(path.join(root,'attendance/blank-template.xlsx'))),alert:m=>errors.push(m),confirm:()=>true,scrollTo:()=>{},print:()=>{}});w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}});
 const w=dom.window;const inject=code=>{const s=w.document.createElement('script');s.textContent=code;w.document.body.append(s);};
 inject(fs.readFileSync(path.join(root,'attendance/cloud.js'),'utf8'));
 const read=code=>w.eval(code),el=id=>w.document.getElementById(id);
 async function until(fn){for(let i=0;i<300;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timeout: '+el('cloudStatus').textContent+' / '+el('cloudNotice').textContent);}
 await until(()=>read('cloudReady&&!cloudBusy'));
 assert.equal(read('sheets.length'),admin?2:1);assert.equal(el('staff').closest('label').hidden,!admin);assert.equal(el('upload').closest('details').hidden,!admin);
 el('singleMode').click();w.document.querySelector('[data-day="0"]').click();el('editType').value='A';el('editType').dispatchEvent(new w.Event('change'));el('editNote').value='保存テスト';el('editYellowNote').checked=true;el('editForm').dispatchEvent(new w.Event('submit',{cancelable:true,bubbles:true}));
 assert.equal(read('rows[0].s'),540);assert.equal(read('cloudDirty()'),true);
 await read('cloudSave()');assert.equal(records.length,1);assert.equal(records[0].rows[0].h,'保存テスト');assert.equal(read('cloudDirty()'),false);
 await read('cloudLoad()');assert.equal(read('rows[0].h'),'保存テスト');
 if(admin){
  el('nextStaff').click();assert.equal(read('rows[0].s'),null);
  assert.equal(read('cloudDirty()'),false,'staff navigation must not mark data dirty');
  const selected=read('cloudPaths.get(current.path)'),period=read('cloudPeriod()');
  await el('cloudReload').onclick();
  assert.equal(read('cloudPaths.get(current.path)'),selected,'reload must preserve staff');
  assert.equal(read('cloudPeriod()'),period,'reload must preserve month');
  assert.equal(read('cloudDirty()'),false);
  el('prevStaff').click();assert.equal(read('rows[0].h'),'保存テスト');
  assert.equal(read('cloudDirty()'),false);
  el('memo').value='未保存の実変更';el('nextStaff').click();
  assert.equal(read('cloudDirty()'),true,'navigation must preserve real unsaved changes');
  el('prevStaff').click();assert.equal(el('memo').value,'未保存の実変更');
  el('memo').value='';assert.equal(read('cloudDirty()'),false);
 }
 el('memo').value='通信失敗';fail=true;assert.equal(await read('cloudSave()'),false);assert.equal(read('cloudDirty()'),true);assert.match(el('cloudNotice').textContent,/保存できません/);fail=false;
 records[0].revision++;assert.equal(await read('cloudSave()'),false);assert.match(el('cloudNotice').textContent,/別の端末/);
 await read('cloudLoad()');assert.equal(el('memo').value,'');

 assert.equal(el('cloudShiftSettings').hidden,!admin);
 assert.doesNotMatch(el('selectedType').textContent,/別事業所の勤務/);
 el('memo').value='未保存の備考';
 if(admin){
  el('newShiftName').value=pattern.name;
  el('newShiftStart').value='18:40';el('newShiftEnd').value='03:15';el('newShiftBreak').value='45';
  await el('addShift').onclick();
  assert.match(el('cloudShiftStatus').textContent,/終業日/);
  el('newShiftDay').value='1';await el('addShift').onclick();
  assert.deepEqual(shifts[1],pattern);
  assert.equal(records[0].memo,'','pattern save must not save any attendance drafts');
 }else{await el('addShift').onclick();assert.equal(shifts.length,2);}
 assert.equal(el('memo').value,'未保存の備考');
 assert.match(el('selectedType').textContent,/臨時夜勤｜18:40〜翌3:15/);
 const openDay=i=>w.document.querySelector(`[data-day="${i}"]`).click();
 const selectType=type=>{el('editType').value=type;el('editType').dispatchEvent(new w.Event('change'));};
 const submit=()=>el('editForm').dispatchEvent(new w.Event('submit',{cancelable:true,bubbles:true}));
 openDay(1);selectType(shiftType);submit();
 assert.equal(read('rows[1].s'),1120);assert.equal(read('rows[1].e'),1635);assert.equal(read('rows[1].b'),45);
 openDay(2);selectType('custom');assert.equal(el('editStart').value,'');
 el('editStart').value='08:42';el('editEnd').value='13:17';el('editBreak').value='15';submit();
 assert.equal(read('rows[2].s'),522);assert.equal(read('rows[2].e'),797);
 el('batchType').value='custom';el('from').value='3';el('to').value='5';el('batch').click();
 assert.equal(el('editor').open,true);assert.equal(el('editStart').value,'');
 submit();assert.equal(el('editor').open,true);assert.match(el('editError').textContent,/始業/);
 el('editStart').value='14:20';el('editEnd').value='18:45';submit();
 assert.equal(read('rows[2].s'),522,'range leaves the already entered day unchanged');
 assert.equal(read('rows[3].s'),860);assert.equal(read('rows[4].s'),860);
 el('memo').value='';await read('cloudSave()');
 if(admin){
  const before=clone(records);
  w.document.querySelector('[data-retire-shift]').click();await until(()=>!read('cloudBusy'));
  assert.equal(shifts[1].is_active,false);assert.deepEqual(records,before,'retiring never writes attendance');
 }
 await read('cloudLoad()');
 assert.equal(el('selectedType').querySelector(`[value="${shiftType}"]`)===null,admin);
 assert.equal(read('rows[1].t'),shiftType);
 assert.match(w.document.querySelector('[data-day="1"]').textContent,/臨時夜勤/);
 openDay(1);assert.equal(el('editType').value,shiftType);assert.equal(el('editEndDay').value,'1');el('cancelEditor').click();
 failShifts=true;await read('cloudLoad()');assert.equal(read('rows[1].e'),1635);assert.match(el('cloudNotice').textContent,/勤務パターンの読み込み/);
 openDay(1);assert.equal(el('editType').value,shiftType);submit();
 assert.equal(read('rows[1].t'),shiftType,'temporary pattern failure does not change existing shift IDs');
 failShifts=false;
 await el('cloudReload').onclick();
 // Keep real Excel export implementation; capture only the download sink.
 w.__downloads=[];inject('download=function(blob,name){window.__downloads.push({blob,name})};');el('export').click();assert.equal(w.__downloads.length,1);assert.equal(errors.length,0,errors.join('\n'));
 const result=w.__downloads[0];fs.writeFileSync(path.join('/tmp',admin?'attendance-admin-test.xlsx':'attendance-self-test.xlsx'),Buffer.from(await result.blob.arrayBuffer()));
 el('cloudPrint').click();assert.match(el('printSheet').textContent,/テスト本人/);assert.match(el('printSheet').textContent,/臨時夜勤/);assert.doesNotMatch(el('printSheet').textContent,/テスト職員B/);
 if(admin){
  const bytes=await result.blob.arrayBuffer();Object.defineProperty(el('upload'),'files',{configurable:true,value:[{name:'test.xlsx',size:bytes.byteLength,arrayBuffer:async()=>bytes}]});await el('upload').onchange();
  assert.ok(el('importReview'));const maps=[...w.document.querySelectorAll('[data-import]')];assert.equal(maps.length,2);maps.forEach((x,i)=>x.value=people[i].id);el('importConfirmed').checked=true;await el('importCommit').onclick();assert.equal(el('importReview'),null);assert.equal(records.length,2);assert.match(el('cloudNotice').textContent,/移行しました/);assert.ok(w.__downloads.some(x=>x.name.endsWith('.json')));
 }
 // Month switching must not carry the previous month's entries forward.
 const before=read('cloudPeriod()');el('month').value=el('month').value==='1'?'2':'1';await el('month').onchange();await until(()=>read('cloudReady&&!cloudBusy'));assert.notEqual(read('cloudPeriod()'),before);assert.equal(read('rows[0].s'),null);
 dom.window.close();console.log('PASS '+(admin?'admin':'staff')+': save, reload, own sheets, switches, network failure, conflict, export, print DOM');
}
(async()=>{await scenario(false);await scenario(true);})().catch(e=>{console.error(e);process.exitCode=1;});
