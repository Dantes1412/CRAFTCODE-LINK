'use strict';
// Linux uinput wrapper for the Remote Play input path (MVP-2).
// It mirrors the public contract of src/play/device.cjs (openDevice /
// availableSeats) and speaks the same line-oriented JSON protocol to
// bin/linux/link-input, without importing Windows window-owner validation.
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {input,grantable,heldState,keyInput}=require('../play/protocol.cjs');

const UINPUT='/dev/uinput';
const opts={shell:false,stdio:['pipe','pipe','ignore']};
const reasons=new Set(['view-only','unsupported','privilege','window','focus','closed','input','timeout','xbox-missing','xbox-untrusted','xbox-unavailable','xbox-disabled']);

// Override is intended for development and tests only.
function helperPath(){
  const override=process.env.CRAFTLINK_LINK_INPUT_HELPER;
  return override?path.resolve(override):path.resolve(__dirname,'../../bin/linux/link-input');
}

// Synchronous preflight: helper executable and /dev/uinput read/write access.
// Returns {ok, reason, path}; reason is 'ready', 'helper-missing', 'permission'
// or 'missing' (no /dev/uinput node or other access error).
function available(){
  const file=helperPath();
  try{fs.accessSync(file,fs.constants.X_OK);}
  catch{return {ok:false,reason:'helper-missing',path:file};}
  try{fs.accessSync(UINPUT,fs.constants.W_OK);}
  catch(error){
    const denied=error?.code==='EACCES'||error?.code==='EPERM';
    return {ok:false,reason:denied?'permission':'missing',path:file};
  }
  return {ok:true,reason:'ready',path:file};
}

// A Linux target is a synthetic owner marker. Requiring the same four fields
// keeps the protocol shape shared with Windows; values are never used as HWND.
function validTarget(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const present=v=>v!==undefined&&v!==null&&typeof v!=='object'&&typeof v!=='function';
  return present(value.window)&&present(value.process)&&present(value.thread)&&present(value.started);
}

// A killed Linux helper loses its uinput devices when the kernel closes its file
// descriptors, so no stuck keys survive. The release pass is still answered by
// the helper ("neutral") for protocol parity with the Windows crash recovery.
function releaseAfterCrash(launch,target,request){
  return new Promise(resolve=>{
    let cleanup;
    try{cleanup=launch(helperPath(),[],opts);}catch{return resolve(false);}
    let reply='',failed=false;
    for(const io of [cleanup,cleanup.stdin,cleanup.stdout])io.once('error',()=>{failed=true;});
    const timer=setTimeout(()=>{
      resolve(false);
      if(cleanup.exitCode===null)cleanup.kill();
    },900);
    timer.unref();
    cleanup.stdout.setEncoding('latin1');
    cleanup.stdout.on('data',chunk=>{
      if(reply.length+chunk.length>32)failed=true;
      else reply+=chunk;
    });
    cleanup.once('close',code=>{
      clearTimeout(timer);
      resolve(!failed&&code===0&&reply.trim()==='neutral');
    });
    cleanup.stdin.end(JSON.stringify(target)+'\n'+JSON.stringify(request)+'\n');
  }).catch(()=>false);
}

function openLinuxDevice({target,mode,slot,signal,lost,trackClose,windowFrame=false,xbox=false,text=false,addressBar=false,textStatus,rumble,...other},spawnImpl=spawn){
  return new Promise((resolve,reject)=>{
    // Linux uinput cannot verify that the active desktop window belongs to the
    // captured game. Refuse typing/address-bar grants (which could type into a
    // password prompt or terminal); pointer/action seats remain explicitly
    // local-consent and are documented as acting on the active window/desktop.
    if(text||addressBar)return reject(Error('unsupported'));
    if(!signal||signal.aborted||!validTarget(target)||!grantable(mode,slot)||(mode==='xbox')!==xbox||xbox&&typeof trackClose!=='function'||Object.keys(other).length||
       typeof windowFrame!=='boolean'||windowFrame&&mode!=='pointer'&&mode!=='both'||typeof text!=='boolean'||
       typeof addressBar!=='boolean'||addressBar&&!text||rumble!==undefined&&typeof rumble!=='function'||
       text&&(mode!=='both'||typeof textStatus!=='function'||typeof trackClose!=='function'))return reject(Error('invalid'));
    // Immutable copy for the release pass and protocol lines, like device.cjs.
    target={window:target.window,process:target.process,thread:target.thread,started:target.started};
    let child;
    try{child=spawnImpl(helperPath(),[],opts);}catch{return reject(Error('device'));}
    let closed=false,live=false,buffer='',held=0,previous=0,confirmed=0;
    let exited=false,force,deadline,draining,status='',terminal='',malformed=false;
    const tracked=typeof trackClose==='function';
    let textBlocked=false;
    const barrier=Promise.withResolvers();
    const pending=[];
    const startTimer=setTimeout(()=>fail('timeout'),xbox?17000:11500);
    function close(){
      if(closed)return;
      closed=true;clearTimeout(draining);
      signal.removeEventListener('abort',close);clearTimeout(startTimer);
      if(!live)reject(Error('closed'));
      // EOF gives the helper a chance to release held actions and destroy its
      // uinput devices. Never keep writing after revocation.
      if(!exited){
        force=setTimeout(()=>{if(child.exitCode===null)child.kill();},xbox?2200:500);
        deadline=setTimeout(()=>barrier.resolve(false),xbox?2800:1100);
        force.unref();deadline.unref();
      }
      child.stdin.destroy();
    }
    function fail(reason){
      if(closed)return;
      close();lost(reasons.has(reason)?reason:'device');
    }
    // A missing final status is a terminal device failure; an EOF followed by
    // a final line is handled by the stdout parser within a short drain window.
    function drain(){
      if(closed||draining)return;
      draining=setTimeout(()=>fail('device'),60);draining.unref();
    }
    function write(state){
      if(!live||closed||!input(state,mode))return false;
      state=heldState(state,text);
      if(draining)return null;
      if(child.stdin.writableLength>512)return false;
      if(!xbox&&state[0]!==previous){
        if(pending.length>=32)return false;
        previous=state[0];pending.push(previous);
      }
      return child.stdin.write(JSON.stringify(state)+'\n');
    }
    // Discrete commands never enter the held-button queue or crash replay.
    function key(state){
      if(!live||closed||!keyInput(state,mode,text))return false;
      if(draining)return null;
      if(child.stdin.writableLength>512)return false;
      return child.stdin.write(JSON.stringify(state)+'\n');
    }
    signal.addEventListener('abort',close,{once:true});
    child.stdin.once('error',e=>live&&e?.code==='EPIPE'?drain():fail('device'));
    for(const emitter of [child,child.stdout])emitter.once('error',()=>fail('device'));
    child.once('close',code=>{
      exited=true;
      clearTimeout(force);clearTimeout(deadline);
      const clean=code===0&&!malformed&&!buffer&&
        (live?status==='neutral':['window','unsupported','privilege','view-only','invalid','closed','focus',...(xbox?['xbox-missing','xbox-untrusted','xbox-unavailable','xbox-disabled']:[])].includes(terminal));
      const mask=pending.reduce((value,next)=>value|next,held);
      const needsRelease=live&&(code!==0||status==='unreleased');
      if(!xbox&&needsRelease&&mask)
        barrier.resolve(releaseAfterCrash(spawnImpl,target,{mode:'release',slot:1,held:mask}));
      else barrier.resolve(clean);
      fail('device');
    });
    child.stdout.setEncoding('latin1');
    child.stdout.on('data',chunk=>{
      buffer+=chunk;
      if(buffer.length>480){malformed=true;buffer='';return fail('device');}
      while(buffer.includes('\n')){
        const at=buffer.indexOf('\n'),line=buffer.slice(0,at).trim();
        buffer=buffer.slice(at+1);
        if(live&&!status&&text&&(line==='text-unavailable'||line==='text-ready')){
          const blocked=line==='text-unavailable';
          if(!closed&&blocked!==textBlocked){textBlocked=blocked;textStatus(blocked);}
          continue;
        }
        if(!xbox&&live&&!status&&line.startsWith('held ')){
          if(windowFrame){
            const ack=/^held (0|[1-9]\d{0,3}) (0|[1-9]\d{0,3})$/.exec(line);
            const requested=Number(ack?.[1]),applied=Number(ack?.[2]);
            const motion=requested===confirmed;
            if(!ack||(motion?applied===held||(applied&~held)!==0:requested!==pending[0])||
               (applied&~requested)!==0||motion&&((applied^held)&~3)!==0){
              malformed=true;return fail('input');
            }
            if(!motion)confirmed=pending.shift();
            held=applied;continue;
          }
          if(!pending.length||line!=='held '+pending[0]){malformed=true;return fail('input');}
          held=pending.shift();continue;
        }
        if(live&&!status&&(line==='neutral'||line==='unreleased')){status=line;drain();continue;}
        const receipt=xbox&&/^ready xbox ([0-3])$/.exec(line);
        if(live||terminal||(xbox?!receipt:line!=='ready')){
          if(terminal||!reasons.has(line)&&line!=='invalid')malformed=true;
          terminal=line;fail(line);continue;
        }
        live=true;clearTimeout(startTimer);
        if(!closed)resolve({close,write,key,pid:child.pid,...(xbox?{xboxIndex:Number(receipt[1])}:{})});
      }
    });
    try{
      // Register before the first write or await so abort during startup waits
      // for the helper's neutral confirmation.
      if(tracked)trackClose(barrier.promise);
      if(signal.aborted)return close();
      child.stdin.write(JSON.stringify(target)+'\n'+JSON.stringify({mode:xbox?'pad':mode,slot,...(xbox&&{virtualXbox:true}),...(tracked?{confirm:true}:{}),...(windowFrame&&{windowFrame:true}),
        ...(text&&{text:true}),...(addressBar&&{addressBar:true})})+'\n');
    }catch{fail('device');}
  });
}

// Linux has no HWND/turn classification: a writable uinput helper means this
// host can accept an input grant, so the only positive answer is 'turn'.
function availableSeatsLinux(target,signal,launch){
  return new Promise(resolve=>{
    if(signal?.aborted||!validTarget(target))return resolve(null);
    let run=launch;
    if(!run){
      if(!available().ok)return resolve(null);
      run=spawn;
    }
    let child;
    try{child=run(helperPath(),[],opts);}catch{return resolve(null);}
    let status='',done=false;
    const abort=()=>finish(null);
    const finish=value=>{
      if(done)return;
      done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      if(child.exitCode===null)child.kill();
      resolve(value);
    };
    const timer=setTimeout(abort,1700);
    for(const io of [child,child.stdin,child.stdout])io.once('error',()=>finish(null));
    child.stdout.setEncoding('latin1');
    child.stdout.on('data',data=>{status+=data;if(status.length>32)finish(null);});
    child.once('close',code=>{
      if(code!==0)return finish(null);
      finish(status.trim()==='turn'?'turn':null);
    });
    signal?.addEventListener('abort',abort,{once:true});
    const {window,process:pid,thread,started}=target;
    child.stdin.end(JSON.stringify({window,process:pid,thread,started})+'\n'+JSON.stringify({mode:'seats',slot:1})+'\n');
  }).catch(()=>null);
}

module.exports={helperPath,available,openLinuxDevice,availableSeatsLinux};
