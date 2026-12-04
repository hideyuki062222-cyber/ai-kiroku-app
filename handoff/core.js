/* Pure handoff rules shared by the screen and regression tests. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HandoffRules=api;})(typeof globalThis==='object'?globalThis:this,()=>{
 'use strict';
 const date=(value=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
 const jstClock=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const clockMinutes=value=>{
  const parts=jstClock.formatToParts(value);
  return Number(parts.find(p=>p.type==='hour').value)*60+Number(parts.find(p=>p.type==='minute').value);
 };
 const moveDay=(day,days)=>new Date(Date.parse(day+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
 const dutyDay=(value=new Date())=>clockMinutes(value)<570?moveDay(date(value),-1):date(value);
 const dutyShift=(value=new Date())=>{const minutes=clockMinutes(value);return minutes<570||minutes>=1050?'night':'day';};
 const entryDay=e=>{
  if(e.duty_date_explicit||e.shift!=='night'||!e.created_at)return e.service_date;
  const at=new Date(e.created_at);
  return Number.isFinite(+at)&&date(at)===e.service_date?dutyDay(at):e.service_date;
 };
 const hasFollowUp=e=>e.carry_over===true||!!e.due_date;
 const carry=e=>!e.archived&&!e.resolved&&hasFollowUp(e);
 const inShift=(e,shift)=>shift==='all'||e.shift===shift||carry(e);
 const onDay=(e,day)=>!e.archived&&(entryDay(e)===day||(entryDay(e)<day&&carry(e)));
 const overdue=(e,now=new Date())=>!e.archived&&!e.resolved&&!!e.due_date&&now.getTime()>new Date(e.due_date+'T'+(e.due_time?String(e.due_time).slice(0,8):'23:59:59')+'+09:00').getTime();
 const active=c=>!!c&&!c.revoked_at;
 const needsConfirmation=e=>e.scope!=='general'&&e.is_important===true&&!e.archived;
 const unread=(e,uid,receipts)=>needsConfirmation(e)&&e.created_by!==uid&&!receipts.some(c=>c.entry_id===e.id&&c.user_id===uid&&active(c));
 const awaiting=(e,members,receipts)=>needsConfirmation(e)?members.filter(m=>m.user_id!==e.created_by&&!receipts.some(c=>c.entry_id===e.id&&c.user_id===m.user_id&&active(c))):[];
 const prioritize=(items,uid,receipts,now=new Date())=>[...items].sort((a,b)=>Number(overdue(b,now))-Number(overdue(a,now))||Number(b.is_important)-Number(a.is_important)||Number(unread(b,uid,receipts))-Number(unread(a,uid,receipts))||String(b.created_at).localeCompare(String(a.created_at))||String(a.id).localeCompare(String(b.id)));
 const lastCompletion=(id,events)=>events.filter(e=>e.entry_id===id&&e.action==='completed').sort((a,b)=>Number(b.workflow_revision)-Number(a.workflow_revision)||String(b.occurred_at).localeCompare(String(a.occurred_at)))[0]||null;
 const itemText=items=>items.map(item=>item.text).join('\n');
 function composeNote(manual,items){
  const selected=items.map(({category,text})=>({category,text:text.trim()})).filter(item=>item.text);
  return {body:[manual.trim(),itemText(selected)].filter(Boolean).join('\n'),items:selected,categories:[...new Set(selected.map(item=>item.category))]};
 }
 function readNote(body,items){
  if(!Array.isArray(items)||!items.length||items.some(item=>typeof item?.category!=='string'||typeof item.text!=='string'||!item.text))return {manual:body,items:[]};
  const tail=itemText(items);
  if(body===tail)return {manual:'',items};
  if(body.endsWith('\n'+tail))return {manual:body.slice(0,-tail.length-1),items};
  return {manual:body,items:[]};
 }
 return Object.freeze({date,moveDay,dutyDay,dutyShift,entryDay,hasFollowUp,carry,inShift,onDay,overdue,active,needsConfirmation,unread,awaiting,prioritize,lastCompletion,composeNote,readNote});
});
