'use strict';
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {validOwner}=require('../window-sources.cjs');

// Read-only, local checks. Never enumerate remote controllers or pass any
// executable, flags, device ID or installation path from the renderer.
const adapter=path.join(__dirname,'..','..','bin','link-play.exe');
const failed=new Set(['xbox-untrusted','xbox-unavailable','xbox-missing','xbox-disabled','privilege','unsupported','view-only']);
// Linux creates virtual pads through uinput; a persistent marker blocks the
// probe until the local owner turns gamepads back on. Availability is checked
// synchronously, so link-play.exe is never spawned on Linux.
async function checkLinuxXbox(target,signal,options={}){
  if(signal?.aborted||!validOwner(target))return null;
  try{
    const forced=typeof options.forced==='function'?options.forced:
      options.markerPath?()=>require('./driver.cjs').linuxForced(options.markerPath):()=>false;
    if(forced())return {state:'xbox-disabled'};
    if(signal?.aborted)return null;
    const available=typeof options.available==='function'?options.available:require('../linux/input.cjs').available;
    const result=available();
    if(signal?.aborted)return null;
    if(result?.ok)return {state:'ready',free:15};
    if(result?.reason==='helper-missing')return {state:'xbox-missing'};
    if(result?.reason==='permission')return {state:'permission'};
    return {state:'xbox-unavailable'};
  }catch{return null;}
}

function checkXbox(target,signal,launch=spawn,options={}){
  if((options?.platform||process.platform)==='linux')return checkLinuxXbox(target,signal,options||{});
  return new Promise(resolve=>{
    if(signal.aborted||!validOwner(target))return resolve(null);
    const child=launch(adapter,[],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
    let done=false,text='';
    const end=result=>{
      if(done)return;
      done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);
      if(child.exitCode===null)child.kill();
      resolve(result);
    };
    const cancel=()=>end(null);
    const timer=setTimeout(cancel,4200);
    for(const io of [child,child.stdin,child.stdout])io.once('error',cancel);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{text+=chunk;if(text.length>32)cancel();});
    child.once('close',code=>{
      if(code!==0)return cancel();
      const line=text.replace(/\r?\n$/,'');
      const match=/^xbox-ready (1[0-5]|[0-9])(?: (clean|busy))?$/.exec(line);
      if(match&&match[2]==='clean'&&Number(match[1])!==15)return end(null);
      end(match?{state:'ready',free:Number(match[1]),...(match[2]==='clean'&&{clean:true})}:failed.has(line)?{state:line}:null);
    });
    signal.addEventListener('abort',cancel,{once:true});
    const {window,process,thread,started}=target;
    child.stdin.end(JSON.stringify({window,process,thread,started})+'\n{"mode":"xbox-check","slot":1}\n');
  }).catch(()=>null);
}

// The probe is scoped to the currently shared window. Only successful,
// current checks enable the host's explicit system-controller offer.
function xboxPanel({check=checkXbox,now,valid,enabled=()=>true,gate}){
  let pending,last;
  const allowed=()=>{
    try{return enabled()===true;}catch{return false;}
  };
  const open=()=>{
    if(!gate)return true;
    try{return !!gate();}catch{return false;}
  };
  function reset(){
    last=null;pending?.controller.abort();pending=null;
  }
  async function probe(target,token){
    if(!allowed()||!valid(target,token))return null;
    if(pending?.target===target&&pending.token===token)return pending.task;
    if(last?.target===target&&last.token===token&&now()-last.at<1000)return last.result;
    reset();
    const controller=new AbortController();
    const record=pending={controller,target,token};
    record.task=Promise.resolve().then(()=>check(target,controller.signal)).catch(()=>null).then(value=>{
      if(pending!==record||controller.signal.aborted)return null;
      pending=null;
      if(!allowed()||!valid(target,token))return null;
      const result=value||{state:'xbox-unavailable'};
      last={target,token,result,at:now()};
      return result;
    });
    return record.task;
  }
  return {probe,reset,canOffer(target,token){
    return allowed()&&open()&&valid(target,token)&&last?.target===target&&last.token===token&&
      now()-last.at<60000&&last.result.state==='ready'&&Number.isInteger(last.result.free)&&last.result.free>0&&last.result.free<=15;
  },canReset(target,token){
    // Only a new helper that explicitly attests all four XInput slots are
    // empty may clear an uncertain XInput release. Old binaries omit the
    // token; Linux/other checks never set it.
    return allowed()&&open()&&valid(target,token)&&last?.target===target&&last.token===token&&
      now()-last.at<60000&&last.result.state==='ready'&&last.result.free===15&&last.result.clean===true;
  }};
}

// Local-only preference. XInput stays off until the owner of this PC enables
// it explicitly. The file lives next to other main-process preferences.
function xinputStore({directory,file='xinput.json',fsImpl=fs}){
  if(typeof directory!=='string'||!directory)throw TypeError('directory');
  const target=path.join(directory,file);
  let enabled=false;
  try{
    const stat=fsImpl.statSync(target);
    if(stat.isFile()&&stat.size<256){
      const value=JSON.parse(fsImpl.readFileSync(target,'utf8'));
      enabled=value?.enabled===true;
    }
  }catch{}
  return {
    get:()=>enabled,
    path:target,
    set(value){
      if(typeof value!=='boolean')throw TypeError('invalid');
      if(value===enabled)return enabled;
      fsImpl.mkdirSync(directory,{recursive:true});
      const temp=target+'.'+randomUUID()+'.tmp';
      try{
        fsImpl.writeFileSync(temp,JSON.stringify({enabled:value}),{flag:'wx',mode:0o600});
        fsImpl.renameSync(temp,target);
      }finally{try{fsImpl.rmSync(temp,{force:true});}catch{}}
      enabled=value;
      return enabled;
    }
  };
}

// The renderer can read and change one boolean only. Turning XInput off is
// refused while an accepted virtual controller is still active, so grants
// are never dropped silently by a settings click.
function xinputControl({store,active=()=>false}){
  return {
    run(raw){
      const current=store.get()===true;
      if(!raw||typeof raw!=='object'||Array.isArray(raw))return {state:'error',enabled:current};
      const keys=Object.keys(raw);
      if(keys.some(key=>!['op','enabled'].includes(key)))return {state:'error',enabled:current};
      if(raw.op==='get')return keys.length===1?{state:'ok',enabled:current}:{state:'error',enabled:current};
      if(raw.op!=='set'||typeof raw.enabled!=='boolean')return {state:'error',enabled:current};
      if(raw.enabled===current)return {state:'ok',enabled:current};
      if(raw.enabled===false&&active()===true)return {state:'active',enabled:current};
      try{store.set(raw.enabled);}catch{return {state:'error',enabled:store.get()===true};}
      return {state:'ok',enabled:store.get()===true};
    }
  };
}
module.exports={xboxPanel,checkXbox,checkLinuxXbox,xinputStore,xinputControl};
