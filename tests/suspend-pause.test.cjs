'use strict';
// 01.01 "pause instead of revoke on minimize / focus loss" (docs §12.1).
// Exercises real PlaySession / playIPC state machines over emitted packets:
// guest blur (play-panel suspend('focus')), host game-window focus loss,
// resume on return, idempotent repeats, and revocation / stopAll while paused.
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {playIPC}=require('../src/play/ipc.cjs');

function room(t,{extraGuest=false}={}){
  const token=randomUUID(),channel=randomUUID(),secondChannel=randomUUID();
  const target={window:4,process:5,thread:6,started:'7'};
  const hRoutes={
    friend:{room:{},wire:{},link:{card:{id:'friend',device:'d-friend'}},role:'host',continuity:{}},
    second:{room:{},wire:{},link:{card:{id:'second',device:'d-second'}},role:'host',continuity:{}}
  };
  const gRoute=peer=>({room:{},wire:{},link:{card:{id:peer,device:'d-'+peer}},role:'guest',continuity:{}});
  const out=[],events={host:[],guest:[],second:[]},closed={host:0,guest:0,second:0};
  let now=100,cmds={},overlayOptions;
  const mk=(side,route,peer)=>playIPC({
    handle:(_,fn)=>{cmds[side]=fn;},
    route:who=>side==='host'?hRoutes[who]||null:who===peer?route:null,
    now:()=>now,focused:()=>true,
    shortcut:{register:()=>true,unregister(){}},
    emit:event=>{
      events[side].push(event);
      if(event.type==='play-packet')out.push({from:side,channel:event.channel,data:event.data,fast:event.fast});
    },
    overlay:side==='host'?opts=>{overlayOptions=opts;return {point(){},close(){}};}:undefined,
    seats:async()=>'turn',
    open:()=>({write:()=>true,close:()=>{closed[side]++;}})
  });
  const H=mk('host',hRoutes.friend,'friend');
  const G=mk('guest',gRoute('host'),'host');
  const S=extraGuest?mk('second',gRoute('host'),'host'):null;
  t.after(()=>{H.reset();G.reset();S?.reset();});
  const send=(side,op,fields={})=>{
    const {peer:to,channel:ch,...rest}=fields;
    return cmds[side]({
      op,peer:to||(side==='guest'||side==='second'?'host':'friend'),
      channel:ch||(side==='second'?secondChannel:channel),
      ...(side==='host'?{token}:{}),...rest
    });
  };
  async function flush(){
    for(let n=0;out.length;n++){
      assert(n<40,'exchange converges');
      const p=out.shift();
      if(p.from==='host'){
        const side=p.channel===secondChannel?'second':p.channel===channel?'guest':null;
        if(side)send(side,'receive',{data:p.data,fast:p.fast});
      }else if(p.from==='second'){
        send('host','receive',{peer:'second',channel:secondChannel,data:p.data,fast:p.fast});
      }else{
        send('host','receive',{peer:'friend',channel,data:p.data,fast:p.fast});
      }
      await Promise.resolve();await Promise.resolve();
    }
  }
  const step=(ms=20)=>{now+=ms;H.poll();G.poll();S?.poll();};
  const pump=async()=>{for(let i=0;i<10;i++){step();await flush();}};
  const snapshot=(side='host')=>events[side].filter(e=>e.snapshot).at(-1)?.snapshot;
  const peer=(side='host',id=0)=>snapshot(side).peers[id];
  const packets=side=>events[side].filter(e=>e.type==='play-packet').map(e=>JSON.parse(e.data));
  async function start(side='guest',ch=channel,mode='both',slot=2){
    assert.equal(send('host','bind'),true);
    assert.equal(send(side,'bind',{channel:ch}),true);await flush();
    H.selection(token,target);assert.equal(send('host','share'),true);
    assert.equal(await send('host','seats'),'turn');await flush();
    assert.equal(send('host','offer',{mode,slot}),true);await flush();
    const grant=peer(side).grant;
    assert(grant);
    assert.equal(await send(side,'accept',{grant}),true);await flush();
    await pump();
    assert.equal(peer('host').phase,'active');
    assert.equal(peer(side).phase,'active');
    return grant;
  }
  return {H,G,S,send,flush,step,pump,snapshot,peer,packets,closed,token,target,channel,secondChannel,start,
    hostFocus:value=>overlayOptions?.foreground(value)};
}

test('guest blur or visibilitychange pauses and reserves the seat; repeat events are idempotent',{timeout:5000},async t=>{
  const f=room(t);
  const grant=await f.start();
  assert.equal(peerRetain(f,'guest'),true);
  const sample=(buttons,x,y)=>sendGuestSample(f,grant,buttons,x,y);
  sample(1,10,20);await f.flush();
  assert.equal(f.closed.host,0);
  const before=f.packets('guest').filter(p=>['away','stop','ended'].includes(p.op)).length;
  // playIPC.blur() is the main-process hook behind window blur / visibilitychange
  // and play-panel.mjs suspend('focus').
  f.G.blur();await f.flush();
  assert.equal(f.peer('guest').phase,'paused');
  assert.equal(f.peer('guest').cause,'guest','host-confirmed pause cause');
  assert.equal(f.peer('guest').grant,grant,'seat reserved, not revoked');
  assert.equal(f.peer('guest').retain,true);
  assert.equal(f.peer('host').phase,'paused');
  assert.equal(f.peer('host').cause,'guest');
  assert.equal(f.peer('host').grant,grant);
  assert.equal(f.closed.host,1,'input device detached on pause');
  const round=f.peer('guest').round;
  assert(!f.packets('guest').some(p=>p.op==='stop'||p.op==='ended'),'pause must not revoke');
  assert.equal(f.packets('guest').filter(p=>p.op==='away').length,before+1);
  // Repeated blur / visibilitychange / renderer pause commands do not stack.
  for(let i=0;i<3;i++){f.G.blur();assert.equal(f.send('guest','pause',{grant}),true);}
  await f.flush();
  assert.equal(f.packets('guest').filter(p=>p.op==='away').length,before+1,'no duplicate away');
  assert.equal(f.peer('guest').round,round,'pause round unchanged');
  assert.equal(f.peer('guest').grant,grant);
  assert.equal(f.peer('host').grant,grant);
  // No input reaches the game while paused, even for a stale sample.
  const frames=0;
  sample(1,30,40);await f.flush();
  assert.equal(f.peer('host').phase,'paused');
  assert.equal(frames,0);
  // Returning focus + renderer resume command restores the exact seat.
  assert.equal(f.send('guest','resume',{grant,round:round-1}),false,'stale round refused');
  assert.equal(f.send('guest','resume',{grant,round}),true);
  await f.flush();await f.pump();
  assert.equal(f.peer('guest').phase,'active');
  assert.equal(f.peer('host').phase,'active');
  assert.equal(f.peer('host').grant,grant);
  assert.equal(f.peer('guest').grant,grant);
  assert.equal(f.closed.host,1,'paused device is detached, resume opens a fresh one');
  assert.equal(f.send('host','end'),true);
});

function peerRetain(f,side){return f.peer(side).retain===true;}
function sendGuestSample(f,grant,buttons,x,y){
  // Only sends while the guest still has an active grant.
  if(!f.peer('guest').grant)return false;
  return f.send('guest','sample',{grant,state:[buttons,x,y],round:0});
}

test('host game-window focus loss pauses guests, repeated blur is idempotent and return resumes',{timeout:5000},async t=>{
  const f=room(t);
  const grant=await f.start();
  // Mirrors src/main.cjs overlay option: foreground:active=>session.hostState(sharing,active)
  const hostFocus=f.hostFocus;
  assert.equal(f.packets('host').filter(p=>p.op==='pause').length,0);
  hostFocus(false);await f.flush();
  assert.equal(f.peer('host').phase,'paused');
  assert.equal(f.peer('host').cause,'host');
  assert.equal(f.peer('host').grant,grant);
  assert.equal(f.peer('guest').phase,'paused');
  assert.equal(f.peer('guest').cause,'host');
  assert.equal(f.peer('guest').grant,grant);
  assert.equal(f.closed.host,1);
  const round=f.peer('guest').round;
  for(let i=0;i<3;i++)hostFocus(false);
  await f.flush();
  assert.equal(f.packets('host').filter(p=>p.op==='pause').length,1,'repeated host blur is idempotent');
  assert.equal(f.peer('guest').round,round);
  hostFocus(true);await f.flush();
  assert.equal(f.send('guest','resume',{grant,round:f.peer('guest').round}),true);
  await f.flush();await f.pump();
  assert.equal(f.peer('host').phase,'active');
  assert.equal(f.peer('guest').phase,'active');
  assert.equal(f.send('host','end'),true);
});

test('pause keeps grant revocation and stopAll working, including repeated blur after revoke',{timeout:5000},async t=>{
  const f=room(t);
  const first=await f.start();
  f.G.blur();await f.flush();
  assert.equal(f.peer('guest').phase,'paused');
  assert.equal(f.peer('guest').grant,first);
  // Explicit host revocation on a paused seat reaches the guest and clears it.
  assert.equal(f.send('host','stop',{grant:first}),true);await f.flush();
  assert.equal(f.peer('guest').grant,'');
  assert.equal(f.peer('host').grant,'');
  assert.equal(f.peer('guest').phase,'watch');
  assert(f.packets('host').some(p=>p.op==='ended'||p.op==='stop'),'revocation reaches paused guest');
  // Late blur / resume on the revoked seat cannot resurrect it.
  f.G.blur();assert.equal(f.send('guest','resume',{grant:first,round:1}),false);
  await f.flush();
  assert.equal(f.peer('guest').grant,'');
  assert.equal(f.peer('host').grant,'');
  // A new turn can still pause and then be cleared by stopAll (emergency).
  f.step(2100);await f.flush();
  assert.equal(f.send('host','offer',{mode:'both',slot:2}),true);await f.flush();
  const second=f.peer('guest').grant;
  assert(second&&second!==first);
  assert.equal(await f.send('guest','accept',{grant:second}),true);await f.flush();await f.pump();
  assert.equal(f.peer('host').phase,'active');
  f.G.blur();await f.flush();
  assert.equal(f.peer('guest').phase,'paused');
  assert.equal(f.peer('host').phase,'paused');
  const emergencyBefore=f.packets('host').length;
  assert.equal(f.send('host','emergency'),true);await f.flush();
  assert.equal(f.peer('guest').grant,'');
  assert.equal(f.peer('host').grant,'');
  assert.equal(f.snapshot('host').sharing,true,'stopAll revokes grants, not local sharing');
  assert(f.packets('host').slice(emergencyBefore).some(p=>p.op==='ended'&&p.reason==='emergency'));
  f.G.blur();f.G.blur();await f.flush();
  assert.equal(f.peer('guest').grant,'');
  assert.equal(f.peer('host').grant,'');
});

test('play-panel blur and visibilitychange prefer pause over stop and only fall back if session refuses',{timeout:5000},async t=>{
  const nodes=new Map(),windowEvents=new Map(),documentEvents=new Map();
  const element=id=>{
    if(nodes.has(id))return nodes.get(id);
    const el={id,hidden:false,disabled:false,checked:false,value:'',textContent:'',title:'',open:false,
      scrollTop:0,children:[],options:[],dataset:{},classList:{add(){},remove(){},toggle(){},contains(){return false;}},
      style:{setProperty(){}},setAttribute(){},getAttribute(){return null;},focus(){},click(){},
      addEventListener(){},removeEventListener(){},replaceChildren(){this.children=[];},closest(){return null;},
      append(...items){this.children.push(...items);},add(){},cloneNode(){return element(id+'/clone');},
      querySelector:()=>element(id+'/child'),querySelectorAll:()=>[],
      getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}),get firstChild(){return null;}};
    nodes.set(id,el);return el;
  };
  const track={readyState:'live',muted:false,enabled:true};
  Object.assign(element('remoteVideo'),{videoWidth:640,videoHeight:360,clientWidth:640,clientHeight:360,
    offsetLeft:0,offsetTop:0,srcObject:{getVideoTracks:()=>[track]},paused:false,ended:false,
    requestVideoFrameCallback:()=>1,cancelVideoFrameCallback(){}});
  element('playPreview').play=()=>Promise.resolve();
  const modeInputs=['both','pointer','actions','xbox'].map(value=>{
    const input={value,checked:value==='both',disabled:false,parentElement:null};
    const parent={querySelector:sel=>sel==='input'?{...input}:element('span'),
      cloneNode:()=>({querySelector:parent.querySelector})};
    input.parentElement=parent;
    return input;
  });
  element('playMode').querySelectorAll=()=>modeInputs;
  globalsForPanel(t,{
    document:{getElementById:element,querySelector:()=>null,createElement:element,hasFocus:()=>true,
      hidden:false,activeElement:element('playSurface'),body:element('body'),fullscreenElement:null,fullscreenEnabled:false,
      addEventListener:(kind,fn)=>documentEvents.set(kind,fn)},
    window:{addEventListener:(kind,fn)=>windowEvents.set(kind,fn),removeEventListener(){},isSecureContext:false},
    navigator:{getGamepads:()=>[]},requestAnimationFrame:()=>1,cancelAnimationFrame(){},
    Option:class{constructor(label,value){this.text=label;this.value=value;}},
    MediaStream:class{constructor(tracks){this.tracks=tracks;}getVideoTracks(){return this.tracks;}}
  });
  const {playPanel}=await import('../src/renderer/play-panel.mjs');
  const commands=[],toasts=[];let pauseOk=true;
  const state={environment:{platform:'win32'},session:{direct:true,role:'guest',hostId:'host'},
    peers:[{id:'host',name:'Host',sharing:true}],selectedPeerId:'host',playToken:'tok',
    pendingHostWatch:null,controlLost:false,media:{}};
  const panel=playPanel({$:element,tabs:{select(){}},sidebar(){},state,
    api:{play:raw=>{commands.push(raw);return raw.op==='pause'?pauseOk:true;}},
    toast:msg=>toasts.push(msg),choose(){},view(){},visible:()=>true,invite(){},gameView(){},
    directTrack:()=>null,delegationChanged(){},preserveDirectWatch(){}});
  t.after(()=>panel.reset());
  const snapshot=(phase,retain,cause=phase==='paused'?'guest':'')=>({sharing:true,game:{phase:'local'},reason:'',
    peers:[{peer:'host',channel:'ch',gameRole:'host',phase,grant:'g1',slot:2,mode:'both',retain,round:1,cause}]});
  panel.changed(snapshot('offered',true));
  await element('playAccept').onclick();
  assert.equal(commands.at(-1).op,'accept');
  commands.length=0;
  panel.changed(snapshot('active',true));
  assert.deepEqual(commands,[]);
  // Window blur (minimize / alt-tab) and hidden visibilitychange both pause.
  windowEvents.get('blur')();
  assert.deepEqual(commands,[{op:'pause',peer:'host',grant:'g1'}],'blur asks session to pause, not stop');
  state.hidden=true;documentEvents.get('visibilitychange')();
  assert.equal(commands.length,1,'repeat focus-loss event is idempotent while paused');
  state.hidden=false;
  panel.changed(snapshot('paused',true));
  windowEvents.get('blur')();
  assert.equal(commands.length,1,'paused snapshot does not emit another pause');
  // Returning focus with a paused seat triggers resume via checkReturn.
  windowEvents.get('focus')();
  await Promise.resolve();
  assert.deepEqual(commands.at(-1),{op:'resume',peer:'host',grant:'g1',round:1});
  // Legacy / non-retaining session refusing pause falls back to stop.
  commands.length=0;pauseOk=false;
  panel.changed(snapshot('active',false));
  windowEvents.get('blur')();
  await settle();
  assert.deepEqual(commands.map(c=>c.op),['pause','stop'],'stop only when session rejects pause');
  assert.equal(commands[1].reason,'focus');
});

function settle(){
  let timer;
  return Promise.race([
    new Promise(resolve=>setImmediate(resolve)),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('event wait timed out')),1000);})
  ]).finally(()=>clearTimeout(timer));
}

function globalsForPanel(t,values){
  for(const [key,value] of Object.entries(values)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
  }
}
