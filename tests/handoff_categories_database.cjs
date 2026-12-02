const assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require(process.env.PGLITE_PATH||'@electric-sql/pglite');
const {setup,ids,uuid}=require('./scoped_fixture.cjs');

(async()=>{
 const db=new PGlite(),{A,B,ADMIN,LEGACY,STAFF,OTHER,CA,HANDOFF}=ids;
 const query=async(sql,params=[])=>(await db.query(sql,params)).rows;
 const as=async(uid='',role)=>{
  await db.exec('reset role'+(role?';set role '+role:''));
  await query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
 };
 const categories=org=>query('select category_key,name from public.handoff_categories where organization_id=$1 order by category_key',[org]);
 const add=(org,name)=>query('insert into public.handoff_categories(organization_id,name) values($1,$2) returning category_key,name',[org,name]);
 const rename=(org,key,name)=>query('update public.handoff_categories set name=$3 where organization_id=$1 and category_key=$2 returning category_key,name',[org,key,name]);
 const template=(org,label,key)=>query('insert into public.handoff_quick_inputs(organization_id,label,category) values($1,$2,$3) returning id,category',[org,label,key]);
 try{
  await setup(db);
  await as(ADMIN);
  const quick=await template(A,'既存の項目','外泊');
  await query("update public.handoff_entries set categories=ARRAY['食事','訪問'] where id=$1",[HANDOFF]);
  const entriesBefore=await query('select * from public.handoff_entries');
  const quickBefore=await query('select * from public.handoff_quick_inputs');
  await db.exec(fs.readFileSync('supabase/migrations/20261202010323_handoff_quick_categories.sql','utf8'));
  assert.deepEqual(await query('select * from public.handoff_entries'),entriesBefore);
  assert.deepEqual(await query('select * from public.handoff_quick_inputs'),quickBefore);
  assert.equal((await categories(A)).length,14);
  assert.equal((await categories(B)).length,12);
  const fresh=uuid(901);
  await query('insert into public.organizations(id,name,join_code,created_by) values($1,$2,$1::uuid::text,$3)',[fresh,'新規事業所',ADMIN]);
  assert.equal((await categories(fresh)).length,12);

  await as(ADMIN,'authenticated');
  assert.deepEqual(await rename(A,'食事','食事・水分'),[{category_key:'食事',name:'食事・水分'}]);
  assert.deepEqual(await rename(A,'外泊','外泊の連絡'),[{category_key:'外泊',name:'外泊の連絡'}]);
  assert.deepEqual(await query('select * from public.handoff_entries'),entriesBefore);
  assert.deepEqual(await query('select category from public.handoff_quick_inputs where id=$1',[quick[0].id]),[{category:'外泊'}]);
  assert.deepEqual(await categories(B),[]);
  assert.deepEqual(await rename(B,'食事','別事業所の変更'),[]);
  await assert.rejects(add(B,'別事業所の追加'),/row-level security/);
  await assert.rejects(add(A,'食事・水分'),/unique constraint/);
  await assert.rejects(add(A,' '),/check constraint/);
  await assert.rejects(query('delete from public.handoff_categories where organization_id=$1',[A]),/permission denied/);
  await assert.rejects(query("update public.handoff_categories set category_key='変更' where organization_id=$1",[A]),/permission denied/);
  await assert.rejects(add(A,'長'.repeat(41)),/check constraint/);

  await as(LEGACY,'authenticated');
  const [category]=await add(A,'受け渡し');
  assert.match(category.category_key,/^[0-9a-f-]{36}$/);
  const [newTemplate]=await template(A,'受領した内容',category.category_key);
  assert.equal(newTemplate.category,category.category_key);
  assert.deepEqual(await rename(A,category.category_key,'受け渡し・物品'),[{...category,name:'受け渡し・物品'}]);
  assert.deepEqual(await query('select category from public.handoff_quick_inputs where id=$1',[newTemplate.id]),[{category:category.category_key}]);
  await assert.rejects(template(A,'存在しない分類','任意の分類'),/foreign key constraint/);
  await as(OTHER,'authenticated');
  await assert.rejects(template(B,'他施設の分類',category.category_key),/foreign key constraint/);

  await as(STAFF,'authenticated');
  assert.ok((await categories(A)).some(r=>r.name==='受け渡し・物品'));
  assert.deepEqual(await rename(A,'食事','職員による変更'),[]);
  await assert.rejects(add(A,'職員による追加'),/row-level security/);
  const record=uuid(902);
  await query("insert into public.handoff_entries(id,organization_id,client_id,service_date,shift,body,created_by,categories) values($1,$2,$3,current_date,'day','入力テスト',$4,$5)",[record,A,CA,STAFF,[category.category_key]]);
  assert.deepEqual(await query('select categories from public.handoff_entries where id=$1',[record]),[{categories:[category.category_key]}]);
  await as('','anon');
  await assert.rejects(categories(A),/permission denied/);
  console.log('PASS handoff categories database: legacy keys, new organizations, facility editor, staff, and scope');
 }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
