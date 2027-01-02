'use strict';
// JS side of 01.01 "real mouse input": hidden local cursor over the game
// surface, 2600 ms name tag instead of a second arrow, and deterministic
// teardown on share stop / grant revocation / restart. Native SendInput
// (native/play/realinput_windows.go) is Go and is not exercised here.
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {cursorWindow}=require('../src/play/cursor.cjs');
const {createOverlay}=require('../src/play/overlay.cjs');
const {playIPC}=require('../src/play/ipc.cjs');

function cursorHarness(rect=[0,0,400,240],scale=.5){
  const windows=[],screen=Object.assign(new EventEmitter(),{
    screenToDipRect:(_,r)=>({x:r.x*scale,y:r.y*scale,width:r.width*scale,height:r.height*scale})
  });
  let loading=Promise.resolve();
  class Window extends EventEmitter{
    constructor(options){
      super();this.options=options;windows.push(this);
      this.webContents=Object.assign(new EventEmitter(),{
        session:{setPermissionRequestHandler(){},setPermissionCheckHandler(){}},
        setWindowOpenHandler(){},getURL:()=>'',
        send:(channel,value)=>{this.sent=value;}
      });
    }
    loadFile(){return loading;}
    setContentProtection(v){this.protected=v;}
    setIgnoreMouseEvents(v){this.ignoreMouse=v;}
    setAlwaysOnTop(){}
    setBounds(b){this.bounds=b;}
    isVisible(){return !!this.visible;}
    showInactive(){this.visible=true;}
    hide(){this.visible=false;}
    destroy(){this.dead=true;this.hide();this.emit('closed');}
    isDestroyed(){return !!this.dead;}
  }
  const dot=cursorWindow({BrowserWindow:Window,screen,area:()=>rect});
  return {dot,windows,screen,setLoading:promise=>{loading=promise;},setRect:value=>{rect=value;}};
}

function globals(t,values){
  for(const [key,value] of Object.entries(values)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
  }
}

test('pointer surface hides the local cursor over the game and releases it on disarm',{timeout:5000},async t=>{
  const handlers=new Map(),element={
    attributes:{},focus(){},setAttribute(name,value){this.attributes[name]=value;},
    addEventListener(kind,listener,{signal}){
      handlers.set(kind,listener);
      signal.addEventListener('abort',()=>handlers.delete(kind),{once:true});
    },
    getBoundingClientRect:()=>({left:0,top:0}),style:{setProperty(){}},classList:{add(){},remove(){}},
    setPointerCapture(){},hasPointerCapture(){return false;},releasePointerCapture(){}
  };
  const video={videoWidth:100,videoHeight:100,getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})};
  globals(t,{window:{isSecureContext:false},document:{activeElement:element,hasFocus:()=>true},
    requestAnimationFrame:()=>1,cancelAnimationFrame(){}});
  const {armGameSurface}=await import('../src/renderer/play-input.mjs');
  for(const [mode,expected] of [['both','true'],['pointer','true'],['actions','false']]){
    const samples=[],close=armGameSurface({element,video,mode,sample:v=>samples.push(v),sendKey:v=>samples.push(v),
      live:()=>true,stop:()=>assert.fail('disarm must not revoke')});
    t.after(close);
    await Promise.resolve();
    assert.equal(element.attributes['data-pointer'],expected,'CSS selector for hidden local cursor');
    assert.equal(element.hidden,false);
    // production stylesheet: hidden local cursor exactly for data-pointer=true
    const css=fs.readFileSync(path.join(__dirname,'../src/renderer/play.css'),'utf8');
    assert.match(css,/#playSurface\[data-pointer=true\]\{cursor:none\}/);
    assert.match(css,/#playSurface\[data-pointer=true\]\.pressed::before/);
    if(mode==='actions'){
      assert.equal(samples.at(-1)[0],0);
      close();continue;
    }
    assert.equal(samples.length,1,'initial neutral sample');
    handlers.get('pointerdown')({isTrusted:true,button:2,pointerId:1,clientX:25,clientY:50,
      preventDefault(){},stopPropagation(){}});
    assert.equal(samples.at(-1)[0],2,'right button down');
    assert.equal(samples.at(-1)[1],Math.round(.25*65535));
    assert.equal(samples.at(-1)[2],Math.round(.5*65535));
    handlers.get('pointerup')({isTrusted:true,button:2,pointerId:1,clientX:25,clientY:50,
      preventDefault(){},stopPropagation(){}});
    assert.equal(samples.at(-1)[0],0,'right button up');
    handlers.get('wheel')({isTrusted:true,deltaY:-50,deltaMode:0,clientX:25,clientY:50,
      preventDefault(){},stopPropagation(){}});
    assert.equal(samples.at(-1)[0],4096);
    assert.equal(samples.at(-1)[1],1);
    close();close();
    assert.equal(element.hidden,true);
    assert.equal(handlers.size,0,'all input handlers released');
  }
  // Name tag replaces the arrow; no SVG arrow is rendered in either surface.
  const html=fs.readFileSync(path.join(__dirname,'../src/play/cursor.html'),'utf8');
  const css=fs.readFileSync(path.join(__dirname,'../src/renderer/cursor.css'),'utf8');
  assert.match(html,/<div class="link-dot"><b dir="auto"><\/b><\/div>/);
  assert(!/<svg/.test(html));
  assert.match(css,/#playDot>svg\{display:none\}/);
  assert.match(css,/\.link-dot>b:empty\{display:none\}/);
});

test('cursorWindow shows a bounded name tag with a 2600 ms idle timer and reuses the window across moves',{timeout:5000},async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const h=cursorHarness([0,0,400,240],.5);
  t.after(()=>h.dot.close());
  h.dot.move({x:32768,y:32768,name:'Алиса'});
  await Promise.resolve();
  assert.equal(h.windows.length,1);
  const win=h.windows[0];
  assert.equal(win.options.show,false);
  assert.equal(win.options.focusable,false);
  assert.equal(win.options.skipTaskbar,true);
  assert.equal(win.options.alwaysOnTop,true);
  assert.equal(win.protected,true);
  assert.equal(win.ignoreMouse,true);
  assert.equal(win.options.webPreferences.sandbox,true);
  assert.equal(win.options.webPreferences.nodeIntegration,false);
  assert.equal(win.visible,true);
  assert.equal(win.sent.name,'Алиса');
  assert.deepEqual(win.bounds,{x:24,y:58,width:176,height:56});
  assert.equal(win.bounds.x+win.sent.x,Math.round(32768*(200-1)/65535));
  assert.equal(win.bounds.y+win.sent.y,Math.round(32768*(120-1)/65535));
  t.mock.timers.tick(2599);
  assert.equal(win.visible,true,'name tag stays for 2599 ms');
  // A fresh move restarts the idle timer on the same hidden surface.
  h.dot.move({x:65535,y:0,name:'Алиса'});
  assert.equal(h.windows.length,1);
  t.mock.timers.tick(2599);
  assert.equal(win.visible,true,'second move resets the 2600 ms timer');
  t.mock.timers.tick(1);
  assert.equal(win.visible,false,'hidden after 2600 ms of idle');
  assert.equal(win.dead,undefined,'idle hides but does not destroy the surface');
  // Restart after idle reuses the window.
  h.dot.move({x:100,y:200,name:'Боб'});
  assert.equal(h.windows.length,1);
  assert.equal(win.visible,true);
  assert.equal(win.sent.name,'Боб');
  h.dot.clear();
  assert.equal(win.visible,false);
  t.mock.timers.tick(3000);
  assert.equal(win.visible,false,'clear cancels the pending idle timer');
  h.dot.close();
  assert.equal(win.dead,true);
  h.dot.move({x:100,y:100,name:'Алиса'});
  await Promise.resolve();
  assert.equal(h.windows.length,2,'a new turn creates a fresh surface');
  assert.equal(h.windows[1].sent.name,'Алиса');
});

test('overlay point state machine gates the name tag on namedCursor, clears on stop and restarts cleanly',{timeout:5000},async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let watcher,screen,windows=[];
  class Window extends EventEmitter{
    constructor(options){
      super();this.options=options;windows.push(this);
      this.webContents=Object.assign(new EventEmitter(),{
        session:{setPermissionRequestHandler(){},setPermissionCheckHandler(){}},
        setWindowOpenHandler(){},getURL:()=>'',
        send:(channel,value)=>{this.sent=value;}
      });
    }
    loadFile(){return Promise.resolve();}
    setContentProtection(){}setIgnoreMouseEvents(){}setAlwaysOnTop(){}setBounds(b){this.bounds=b;}
    isVisible(){return !!this.visible;}showInactive(){this.visible=true;}
    hide(){this.visible=false;}destroy(){this.dead=true;this.hide();this.emit('closed');}
    isDestroyed(){return !!this.dead;}
  }
  screen=Object.assign(new EventEmitter(),{
    screenToDipRect:(_,r)=>({x:r.x,y:r.y,width:r.width,height:r.height}),
    getDisplayMatching:()=>({id:1,bounds:{x:0,y:0,width:1280,height:720}})
  });
  const names=new Map([['a','Алиса'],['b','']]);
  const controls=createOverlay({
    lobby:{roster:()=>({names,friends:[]})},read:()=>({sharing:true,game:{phase:'local'},peers:[]}),status(){}
  },(_,fn)=>{watcher=fn;return {close(){}};},{electron:{BrowserWindow:Window,screen},probe:async()=>'turn'});
  t.after(()=>controls.close());
  watcher('active',[0,0,800,600]);
  controls.point('a',100,200,false);
  controls.point(null,100,200,true);
  controls.point('b',100,200,true);
  await Promise.resolve();
  assert.equal(windows.length,0,'no name tag without a named cursor option or known name');
  controls.point('a',100,200,true);
  await Promise.resolve();
  assert.equal(windows.length,1);
  const cursor=windows[0];
  assert.equal(cursor.options.focusable,false);
  assert.equal(cursor.sent.name,'Алиса');
  t.mock.timers.tick(2599);
  assert.equal(cursor.visible,true);
  controls.point('a',300,400,true);
  t.mock.timers.tick(2599);
  assert.equal(cursor.visible,true,'repeat point refreshes the name tag');
  t.mock.timers.tick(1);
  assert.equal(cursor.visible,false);
  // Empty name closes the surface instead of leaving a stale tag.
  controls.point('a',100,100,true);await Promise.resolve();
  assert.equal(cursor.visible,true);
  controls.point('b',100,100,true);
  assert.equal(cursor.dead,true);
  // Sharing stops: watcher hides and clears the name tag.
  controls.point('a',100,100,true);await Promise.resolve();
  assert.equal(windows.length,2);
  watcher('inactive');
  assert.equal(windows[1].visible,false);
  t.mock.timers.tick(3000);
  assert.equal(windows[1].visible,false,'stop cancels the name tag timer');
  watcher('active',[0,0,800,600]);
  controls.point('a',120,130,true);await Promise.resolve();
  assert.equal(windows.length,2,'same overlay reuses the cursor after return');
  assert.equal(windows[1].visible,true);
  watcher('view-only');
  assert.equal(windows[1].visible,false);
  controls.park();
  assert.equal(windows[1].dead,true);
  // Next turn starts a fresh surface.
  watcher('active',[0,0,800,600]);
  controls.point('a',10,10,true);await Promise.resolve();
  assert.equal(windows.length,3);
  assert.equal(windows[2].sent.name,'Алиса');
  controls.close();
  assert.equal(windows[2].dead,true);
});

// Two real playIPC adapters wired to each other over emitted packets:
// host shares the window and renders the name tag, guest sends mouse samples.
function room(t,{namedCursor=true}={}){
  const token=randomUUID(),channel=randomUUID();
  const target={window:4,process:5,thread:6,started:'7'};
  const hRoute={room:{},wire:{},link:{card:{id:'friend',device:'d1'}},role:'host',continuity:{}};
  const gRoute={room:{},wire:{},link:{card:{id:'host',device:'d2'}},role:'guest',continuity:{}};
  const out=[],events={host:[],guest:[]},points=[],closed={host:0,guest:0};
  let now=100,hCmd,gCmd;
  const mk=(side,route)=>playIPC({
    handle:(_,fn)=>{if(side==='host')hCmd=fn;else gCmd=fn;},
    route:who=>who===(side==='host'?'friend':'host')?route:null,
    now:()=>now,focused:()=>true,
    shortcut:{register:()=>true,unregister(){}},
    emit:event=>{
      events[side].push(event);
      if(event.type==='play-packet')out.push({from:side,channel:event.channel,data:event.data,fast:event.fast});
    },
    overlay:side==='host'?()=>({point:(...args)=>points.push(args),park(){points.push(['park']);},close(){points.push(['close']);}}):undefined,
    seats:async()=>'turn',
    open:()=>({write:()=>true,close:()=>{closed[side]++;}})
  });
  const H=mk('host',hRoute),G=mk('guest',gRoute);
  t.after(()=>{H.reset();G.reset();});
  const send=(side,op,fields={})=>(side==='host'?hCmd:gCmd)({op,peer:side==='host'?'friend':'host',channel,token,...fields});
  async function flush(){
    for(let n=0;out.length;n++){
      assert(n<40,'exchange converges');
      const p=out.shift();
      send(p.from==='host'?'guest':'host','receive',{data:p.data,fast:p.fast});
      await Promise.resolve();await Promise.resolve();
    }
  }
  const step=(ms=20)=>{now+=ms;H.poll();G.poll();};
  const dots=side=>events[side].filter(e=>e.type==='play-dot');
  const snapshot=(side='host')=>events[side].filter(e=>e.snapshot).at(-1)?.snapshot;
  async function pump(){for(let i=0;i<10;i++){step();await flush();}}
  async function start(){
    assert.equal(send('host','bind'),true);
    assert.equal(send('guest','bind'),true);await flush();
    H.selection(token,target);assert.equal(send('host','share'),true);
    assert.equal(await send('host','seats'),'turn');await flush();
    if(namedCursor)assert.equal(send('host','playOptions',{namedCursor:true,quickSeats:false}),true);
    assert.equal(send('host','offer',{mode:'both',slot:2}),true);await flush();
    const grant=snapshot('guest').peers.find(p=>p.phase==='offered').grant;
    assert.equal(await send('guest','accept',{grant}),true);await flush();
    await pump();
    assert.equal(snapshot('host').peers[0].phase,'active');
    assert.equal(snapshot('guest').peers[0].phase,'active');
    return grant;
  }
  const draw=(buttons,x,y,grant)=>send('guest','sample',{grant,state:[buttons,x,y],round:0});
  return {H,G,send,flush,step,pump,start,draw,dots,snapshot,points,closed,token,target};
}

test('playIPC cursor state emits name only for namedCursor and resets on share stop, revoke and restart',{timeout:5000},async t=>{
  const f=room(t);
  let grant=await f.start();
  assert.equal(f.snapshot('host').namedCursor,true);
  assert.equal(f.draw(1,100,200,grant),true);
  await f.flush();
  assert.deepEqual(f.dots('host').at(-1),{type:'play-dot',token:f.token,peer:'friend',x:100,y:200});
  assert.deepEqual(f.points.at(-1),['friend',100,200,true]);
  const before=f.dots('host').length;
  f.step(10);f.draw(1,100,200,grant);await f.flush();
  assert.equal(f.dots('host').length,before,'same point within 40 ms is not repainted');
  f.step(50);f.draw(3,300,400,grant);await f.flush();
  assert.equal(f.dots('host').at(-1).x,300);
  assert.deepEqual(f.points.at(-1),['friend',300,400,true]);
  // Turning off names hides the tag but keeps pointer updates flowing.
  assert.equal(f.send('host','playOptions',{namedCursor:false,quickSeats:false}),true);
  assert.equal(f.dots('host').at(-1).hide,true);
  assert.deepEqual(f.points.at(-1),[null]);
  f.step(50);f.draw(0,10,20,grant);await f.flush();
  assert.equal(f.dots('host').at(-1).peer,'');
  assert.deepEqual(f.points.at(-1),['friend',10,20,false]);
  // Stopping the share clears the dot, panel and token.
  assert.equal(f.send('host','end'),true);
  assert.equal(f.dots('host').at(-1).hide,true);
  assert.deepEqual(f.points.at(-1),['close']);
  await f.flush();
  assert.equal(f.snapshot('host').sharing,false);
  assert.equal(f.snapshot('guest').peers[0].grant,'');
  // Revoking the grant mid-share clears the dot without tearing down sharing.
  f.H.selection(f.token,f.target);assert.equal(f.send('host','share'),true);
  assert.equal(await f.send('host','seats'),'turn');await f.flush();
  assert.equal(f.send('host','playOptions',{namedCursor:true,quickSeats:false}),true);
  assert.equal(f.send('host','offer',{mode:'both',slot:2}),true);await f.flush();
  grant=f.snapshot('guest').peers.find(p=>p.phase==='offered').grant;
  assert.equal(await f.send('guest','accept',{grant}),true);await f.flush();
  await f.pump();
  assert.equal(f.draw(0,55,66,grant),true);await f.flush();
  assert.equal(f.dots('host').at(-1).peer,'friend');
  assert.equal(f.send('host','stop',{grant}),true);await f.flush();
  assert.equal(f.dots('host').at(-1).hide,true,'grant revocation hides the name tag');
  assert.equal(f.snapshot('host').sharing,true);
  assert.equal(f.snapshot('guest').peers[0].grant,'');
  const afterRevoke=f.dots('host').length;
  f.draw(1,99,99,grant);await f.flush();
  assert.equal(f.dots('host').length,afterRevoke,'revoked grant cannot paint');
  // A restarted turn repaints the name tag from a clean state.
  // Guest offer rate is 0.5/s with burst 2, so let the allowance refill.
  f.step(2100);await f.flush();
  assert.equal(f.send('host','offer',{mode:'both',slot:2}),true);await f.flush();
  const next=f.snapshot('guest').peers.find(p=>p.phase==='offered').grant;
  assert.equal(await f.send('guest','accept',{grant:next}),true);
  await f.flush();await f.pump();
  assert.equal(f.draw(0,77,88,next),true);await f.flush();
  assert.equal(f.dots('host').at(-1).peer,'friend');
  assert.equal(f.dots('host').at(-1).x,77);
  assert.deepEqual(f.points.at(-1),['friend',77,88,true]);
});

test('guest view name tag shows only the player name and hides after 2600 ms or on teardown',{timeout:5000},async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const nodes=new Map();
  const el=id=>{
    if(!nodes.has(id))nodes.set(id,{id,hidden:false,textContent:'',style:{},clientWidth:200,
      clientHeight:120,offsetWidth:50,offsetHeight:18,querySelector:()=>null});
    return nodes.get(id);
  };
  const name=el('name');
  el('playDot').querySelector=()=>name;
  const state={controlLost:false,session:{},selectedPeerId:'a',playToken:'tok',captureKind:'screen',
    peers:[{id:'a',slot:2,name:'Алиса'}],media:null};
  globals(t,{document:{}});
  const {playView}=await import('../src/renderer/play-view.mjs');
  const view=playView({$:el,state,t:(ru,en)=>en});
  const video=el('remoteVideo');
  Object.assign(video,{clientWidth:200,clientHeight:120,videoWidth:100,videoHeight:100,paused:false,ended:false});
  assert.equal(name.textContent,'');
  view.receive('a',[1,32768,32768,2]);
  assert.equal(el('playDot').hidden,false);
  assert.equal(name.textContent,'Алиса');
  t.mock.timers.tick(2599);
  assert.equal(el('playDot').hidden,false);
  view.receive('a',[1,40000,40000,2]);
  t.mock.timers.tick(2599);
  assert.equal(el('playDot').hidden,false,'each hint refreshes the 2600 ms timer');
  t.mock.timers.tick(1);
  assert.equal(el('playDot').hidden,true);
  assert.equal(name.textContent,'');
  view.receive('a',[1,100,100,2]);
  assert.equal(el('playDot').hidden,false);
  view.receive('a',[1,100,100,-1]);
  assert.equal(el('playDot').hidden,true,'no name hides the tag');
  view.receive('a',[1,100,100,9]);
  assert.equal(el('playDot').hidden,true,'unknown slot hides the tag');
  view.receive('a',[1,100,100,2]);
  view.reset();
  state.controlLost=true;
  view.receive('a',[1,100,100,2]);
  assert.equal(el('playDot').hidden,true,'revoked control cannot show the tag');
  state.controlLost=false;
  view.receive('a',[1,100,100,2]);
  view.reset();
  assert.equal(el('playDot').hidden,true,'stop resets the tag');
  t.mock.timers.tick(3000);
  assert.equal(el('playDot').hidden,true);
});
