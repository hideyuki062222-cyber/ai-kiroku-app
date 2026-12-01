(function(root){
 'use strict';
 const internal=/^(?:resident-\S+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;
 function visibleRoom(value){
  const text=String(value??'').trim();
  return internal.test(text.normalize('NFKC'))?'':text;
 }
 function room(client){
  return visibleRoom(client?.room_number)||visibleRoom(client?.code);
 }
 function label(client){
  if(!client)return '利用者';
  return [room(client),String(client.display_name??'').trim()].filter(Boolean).join(' ')||'利用者';
 }
 const api=Object.freeze({room,label});
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NexiaClientDisplay=api;
})(globalThis);
