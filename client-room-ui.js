(()=>{
 'use strict';
 const card=document.getElementById('clientAdminCard');
 if(card)card.style.display='none';

 // Legacy resident editors must lead to the room-aware management screen.
 const link='<a class="room-manage-link" href="./manage/">利用者の入退居は事業所管理で行う</a>';
 const add=document.getElementById('newClientCode')?.closest('.client-manage-add');
 if(add)add.innerHTML=link;
 const list=document.getElementById('clientManageList');
 if(!list)return;
 function replaceList(){if(!list.querySelector('.room-manage-link'))list.innerHTML=link;}
 replaceList();
 new MutationObserver(replaceList).observe(list,{childList:true});
})();
