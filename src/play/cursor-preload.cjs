'use strict';
const {ipcRenderer}=require('electron');
ipcRenderer.on('cursor-dot',(_event,{x,y,name})=>{
  const caption=document.querySelector('b');
  caption.textContent=name;
  const left=Math.max(0,Math.min(x+12,innerWidth-caption.offsetWidth));
  const top=Math.max(0,Math.min(y+14,innerHeight-caption.offsetHeight));
  caption.style.left=left+'px';
  caption.style.top=top+'px';
});
