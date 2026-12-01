const {PGlite}=require(process.env.PGLITE_PATH||'@electric-sql/pglite');
const assert=require('node:assert/strict'),fs=require('node:fs');
const {setup,ids}=require('./scoped_fixture.cjs');

(async()=>{
 const db=new PGlite();
 const {A,B,ADMIN,STAFF,OTHER,STAFFID}=ids;
 const table='public.attendance_shift_patterns';
 const query=async(sql,parameters=[]) => (await db.query(sql,parameters)).rows;
 const login=async(user,role='authenticated')=>{
  await db.exec('reset role;set role '+role);
  await query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
 };
 const add=(org,name='短時間勤務',end=905,rest=45)=>query(
  `insert into ${table}(organization_id,name,start_minute,end_minute,break_minutes) values($1,$2,520,$3,$4) returning *`,
  [org,name,end,rest]
 );
 const retire=id=>query(`update ${table} set is_active=false where id=$1 returning is_active`,[id]);
 const patterns=()=>query(`select * from ${table} order by organization_id`);
 const months=()=>query('select * from public.attendance_months');
 try{
  await setup(db,{migrate:false});
  const attendance=fs.readFileSync('supabase/attendance_setup.sql','utf8');
  const start=attendance.indexOf('create function public.attendance_rows_valid');
  assert.ok(start>0);
  await db.exec('create schema attendance_backup;'+attendance.slice(start));
  const blank={t:'',s:null,e:null,b:0,g:'',h:'',night:''};
  const draft=Array.from({length:31},()=>({...blank}));
  draft[0]={...blank,t:'A',s:540,e:1080,b:60,h:'保存済みテスト'};
  await login(STAFF);
  const save=`insert into public.attendance_months(organization_id,staff_id,period,rows) values($1,$2,$3,$4)`;
  await query(save,[A,STAFFID,'2099-01-01',JSON.stringify(draft)]);
  const original=await months();
  await db.exec('reset role');
  await db.exec(fs.readFileSync('supabase/migrations/20261201143500_attendance_shift_patterns.sql','utf8'));
  await login(ADMIN);
  assert.deepEqual(await months(),original);
  const [pattern]=await add(A);
  assert.equal(pattern.is_active,true);
  await assert.rejects(add(A),/unique constraint/);
  await assert.rejects(add(A,'終了時刻が早い',510),/check constraint/);
  await assert.rejects(add(A,'休憩が長い',905,386),/check constraint/);
  await assert.rejects(add(B),/row-level security/);

  await login(OTHER);
  const [otherPattern]=await add(B);
  assert.deepEqual(await patterns(),[otherPattern]);
  assert.deepEqual(await retire(pattern.id),[]);
  await login(STAFF);
  assert.deepEqual(await patterns(),[pattern]);
  await assert.rejects(add(A,'職員による追加'),/row-level security/);
  assert.deepEqual(await retire(pattern.id),[]);
  draft[1]={...blank,t:'shift_'+pattern.id,s:520,e:905,b:45};
  await query(save,[A,STAFFID,'2099-02-01',JSON.stringify(draft)]);
  const beforeRetire=await months();

  await login(ADMIN);
  await assert.rejects(query(`update ${table} set start_minute=500 where id=$1`,[pattern.id]),/permission denied/);
  await assert.rejects(query(`delete from ${table} where id=$1`,[pattern.id]),/permission denied/);
  assert.deepEqual(await retire(pattern.id),[{is_active:false}]);
  assert.deepEqual(await months(),beforeRetire);
  const [replacement]=await add(A,pattern.name,910,0);
  assert.notEqual(replacement.id,pattern.id);
  await login(STAFF);
  assert.ok((await patterns()).some(row=>row.id===pattern.id&&row.is_active===false));
  await db.exec('reset role');
  await query('update public.organizations set is_active=false where id=$1',[A]);
  await login(ADMIN);
  assert.deepEqual(await patterns(),[]);
  await assert.rejects(add(A,'停止済み事業所'),/row-level security/);
  await login('','anon');
  await assert.rejects(patterns(),/permission denied/);
  console.log('attendance shift patterns: facility scope, admin-only writes, validation and attendance history OK');
 }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
