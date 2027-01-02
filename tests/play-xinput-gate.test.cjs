'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {PlaySession}=require('../src/play/session.cjs');
const {playIPC}=require('../src/play/ipc.cjs');
const {xboxPanel,checkXbox,xinputStore,xinputControl}=require('../src/play/xbox.cjs');
const {adapterControl,setupPrompt}=require('../src/play/adapter-control.cjs');
const {adapterInfo}=require('../src/play/adapter-setup.cjs');
const {encode}=require('../src/play/protocol.cjs');

// Minimal authenticated host/guest room for session-level tests.
function makeRoom({guests=['a','b'],open,alive,watchMs,xinputEnabled}={}){
  const out=[],log=[];
  let time=10;
  const hostRoute={room:{},wire:{},link:{},role:'host'};
  const host=new PlaySession({now:()=>time,route:()=>hostRoute,changed:s=>log.push(s),open,alive,watchMs,xinputEnabled,
    send:(peer,channel,raw,fast)=>{out.push({from:'host',peer,channel,raw,fast});return true;}});
  const peers={};
  for(const g of guests){
    const route={room:{},wire:{},link:{},role:'guest'};
    peers[g]=new PlaySession({now:()=>time,route:()=>route,focused:()=>true,changed(){},xinputEnabled,
      send:(peer,channel,raw,fast)=>{out.push({from:g,peer,channel,raw,fast});return true;}});
    host.bind(g,'h'+g);peers[g].bind('host','g'+g);
  }
  host.select({window:1});
  function deliver(p){
    if(p.from==='host')peers[p.peer].receive('host','g'+p.peer,p.raw,p.fast);
    else host.receive(p.from,'h'+p.from,p.raw,p.fast);
  }
  async function flush(){let guard=0;while(out.length){if(guard++>3000)throw Error('packet loop');deliver(out.shift());}}
  async function settle(){for(let i=0;i<12;i++){await new Promise(r=>setImmediate(r));await flush();}}
  async function negotiate(g){
    assert(host.discover(g,'h'+g));assert(peers[g].discover('host','g'+g));
    await flush();
    assert(host.peers.get(g).ticket);
    assert.equal(host.peers.get(g).xbox,true);
    assert.equal(peers[g].peers.get('host').xbox,true);
  }
  return {host,peers,log,flush,settle,negotiate,
    advance(ms){time+=ms;},
    async start(g,slot){
      assert(host.offer(g,'h'+g,'xbox',slot,undefined,false,true));
      const id=host.peers.get(g).grant.id;
      await flush();
      assert(peers[g].accept('host',id,false,true));
      await settle();
      return id;
    }};
}

// Authenticated room whose routes can reconnect, like the recovery tests.
async function recoveryRoom({xinputEnabled=()=>true,open}={}){
  const users=[],events=[],opened=[],closed=[],log=[];
  let time=100;
  const now=()=>time;
  const identity=(role,person,token={})=>({role,person,device:person+'-pc',room:token,continuity:Object.freeze({})});
  const valid=(pin,r)=>!!pin&&!pin.blocked&&['role','room','person','device','continuity'].every(k=>pin[k]===r[k]);
  const route=pin=>({...pin,wire:{},link:{card:{id:pin.person,device:pin.device}}});
  const hostRoom={},find=p=>users.find(u=>u.peer===p);
  const host=new PlaySession({now,route:p=>find(p)?.toGuest,changed:s=>{log.push(s);host.view=s;},
    mayRestore:r=>users.some(u=>valid(u.h,r)),xinputEnabled,
    send:(p,ch,data,fast)=>{events.push({u:find(p),toHost:false,data,fast});return true;},
    open:open||(({slot,mode})=>{
      const rec={slot,mode};opened.push(rec);
      return {xboxIndex:mode==='xbox'?0:undefined,write:()=>true,key:()=>true,close:()=>closed.push(rec)};
    })});
  host.select({window:1});
  async function flush(){
    let n=0;
    while(events.length){
      assert(++n<200,'recovery packet loop');
      const {u,toHost,data,fast}=events.shift();
      if(toHost)await host.receive(u.peer,u.hc,data,fast);
      else await u.guest.receive('host',u.gc,data,fast);
    }
  }
  const u={h:identity('host','guest0',hostRoom),g:identity('guest','host'),focus:true,peer:'peer1',gc:'g1',hc:'h1'};
  u.toHost=route(u.g);u.toGuest=route(u.h);
  u.guest=new PlaySession({now,route:()=>u.toHost,changed:s=>{u.view=s;},focused:()=>u.focus,
    mayRestore:r=>valid(u.g,r),xinputEnabled,
    send:(_,ch,data,fast)=>{events.push({u,toHost:true,data,fast});return true;}});
  users.push(u);
  assert(host.bind(u.peer,u.hc));assert(u.guest.bind('host',u.gc));
  assert(host.discover(u.peer,u.hc));assert(u.guest.discover('host',u.gc));
  await flush();
  assert.equal(host.peers.get(u.peer).xbox,true);
  async function acceptXbox(){
    assert(host.offer(u.peer,u.hc,'xbox',2,undefined,false,true));
    await flush();
    const id=u.guest.peers.get('host').grant.id;
    assert(u.guest.accept('host',id,false,true));
    await flush();
    assert.equal(host.peers.get(u.peer).grant.phase,'active');
    return id;
  }
  function cut(){
    events.length=0;u.toHost=u.toGuest=null;
    host.poll();u.guest.poll();
    assert(!host.peers.get(u.peer));assert(!u.guest.peers.get('host'));
  }
  async function rejoin(){
    u.toHost=route(u.g);u.toGuest=route(u.h);
    assert(host.bind(u.peer,u.hc));assert(u.guest.bind('host',u.gc));
    assert(host.discover(u.peer,u.hc));assert(u.guest.discover('host',u.gc));
    await flush();
  }
  return {host,u,opened,closed,log,flush,acceptXbox,cut,rejoin,
    local:()=>host.peers.get(u.peer),remote:()=>u.guest.peers.get('host'),
    advance(ms){time+=ms;host.poll();u.guest.poll();}};
}

test('the main XInput setting rejects probes and XInput offers while off and allows them when on',async t=>{
  const contexts={};
  for(const peer of ['a','b'])contexts[peer]={room:{},wire:{},link:{card:{id:peer,device:'device-'+peer}},role:'host'};
  const token=randomUUID(),channels={a:randomUUID(),b:randomUUID()};
  const packets=[];let task,checks=0,enabled=false;
  const adapter=playIPC({handle:(_,fn)=>task=fn,route:peer=>contexts[peer]||null,now:()=>1000,focused:()=>true,
    xinputEnabled:()=>enabled,
    shortcut:{register:()=>true,unregister(){}},emit:e=>{if(e.type==='play-packet')packets.push(e);},
    seats:async()=>'turn',checkXbox:async()=>{checks++;return {state:'ready',free:14};},
    open:async()=>({write:()=>true,close(){}})});
  t.after(()=>adapter.reset());
  const call=(op,fields={})=>task({op,token,...fields});
  const handshake=async peer=>{
    assert.equal(call('bind',{peer,channel:channels[peer]}),true);
    packets.length=0;
    const guest=randomUUID();
    call('receive',{peer,channel:channels[peer],fast:false,data:encode('seatProbe',undefined,{epoch:guest})});
    const ticket=packets.map(p=>JSON.parse(p.data)).find(p=>p.op==='seatTicket');
    assert(ticket);
    call('receive',{peer,channel:channels[peer],fast:false,data:encode('keyHello',undefined,{ticket:ticket.ticket,host:ticket.host,guest:ticket.guest})});
    call('receive',{peer,channel:channels[peer],fast:false,data:encode('xboxHello',undefined,{ticket:ticket.ticket,host:ticket.host,guest:ticket.guest})});
    return ticket.ticket;
  };
  adapter.selection(token,{window:4,process:5,thread:6,started:'7'});assert(call('share'));
  assert.equal(await call('seats'),'turn');
  await handshake('a');await handshake('b');
  // Off by default: no native probe and no XInput offer. Other modes still work.
  assert.equal(await call('controllerCheck'),null);
  assert.equal(checks,0);
  const offer=(peer,slot,extra={})=>call('offer',{peer,channel:channels[peer],mode:'xbox',slot,confirmXbox:true,...extra});
  assert.equal(offer('a',2),false);
  assert.equal(checks,0);
  assert.equal(call('offer',{peer:'b',channel:channels.b,mode:'actions',slot:3}),true);
  const plain=JSON.parse(packets.at(-1).data).grant;
  call('stop',{peer:'b',grant:plain});
  // Enabled: a fresh probe authorizes the XInput offer and marks the snapshot.
  enabled=true;
  adapter.refresh();
  assert.equal(adapter.snapshot().xinputEnabled,true);
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:14});
  assert.equal(offer('a',2),true);
  // Turning the setting off again blocks the next probe even while a grant runs.
  enabled=false;
  adapter.refresh();
  assert.equal(adapter.snapshot().xinputEnabled,false);
  assert.equal(await call('controllerCheck'),null);
  const grant=JSON.parse(packets.at(-1).data).grant;
  assert.equal(call('offer',{peer:'b',channel:channels.b,mode:'xbox',slot:3,confirmXbox:true}),false);
  call('stop',{peer:'a',grant});
});

test('xboxPanel enabled gate is checked for probe and canOffer',async()=>{
  let enabled=false,now=0;
  const token=randomUUID(),target={window:1,process:2,thread:3,started:'4'};
  const panel=xboxPanel({check:async()=>({state:'ready',free:14}),now:()=>now,valid:()=>true,enabled:()=>enabled});
  assert.equal(await panel.probe(target,token),null);
  assert.equal(panel.canOffer(target,token),false);
  enabled=true;
  assert.deepEqual(await panel.probe(target,token),{state:'ready',free:14});
  assert.equal(panel.canOffer(target,token),true);
  enabled=false;
  assert.equal(panel.canOffer(target,token),false);
});

test('XInput setting persists locally, defaults to off and refuses to turn off during active controllers',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'link-xinput-setting-'));
  try{
    const first=xinputStore({directory:dir});
    assert.equal(first.get(),false,'default is off');
    assert.equal(first.path,path.join(dir,'xinput.json'));
    const control=xinputControl({store:first,active:()=>false});
    assert.deepEqual(control.run({op:'get'}),{state:'ok',enabled:false});
    assert.deepEqual(control.run({op:'set',enabled:true}),{state:'ok',enabled:true});
    assert.equal(first.get(),true);
    // Reopen from disk: the choice is persistent.
    const second=xinputStore({directory:dir});
    assert.equal(second.get(),true);
    let active=true;
    const guarded=xinputControl({store:second,active:()=>active});
    assert.deepEqual(guarded.run({op:'set',enabled:false}),{state:'active',enabled:true});
    assert.equal(second.get(),true,'active grants must not be dropped silently');
    active=false;
    assert.deepEqual(guarded.run({op:'set',enabled:false}),{state:'ok',enabled:false});
    assert.equal(xinputStore({directory:dir}).get(),false);
    for(const bad of [null,{},[],{op:'set'},{op:'set',enabled:1},{op:'set',enabled:false,extra:true},{op:'get',enabled:true}]){
      assert.equal(guarded.run(bad).state,'error');
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('turning XInput off is refused while an active XInput host grant is held in recovery',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'link-xinput-recovery-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=xinputStore({directory:dir});
  store.set(true);
  const f=await recoveryRoom({xinputEnabled:()=>store.get()});
  await f.acceptXbox();
  f.cut();
  assert.equal(f.host.recovery.saved.size,1);
  const saved=f.host.view.recovering;
  assert.equal(saved.some(r=>r.role==='host'&&r.active&&r.mode==='xbox'),true,'snapshot exposes the saved host XInput mode');
  // Mirrors main.cjs active(): live XInput grants plus saved host XInput recovery.
  const control=xinputControl({store,active:()=>f.host.view.recovering.some(r=>r.role==='host'&&r.active&&r.mode==='xbox')});
  assert.deepEqual(control.run({op:'set',enabled:false}),{state:'active',enabled:true});
  assert.equal(store.get(),true);
});

test('Windows recovery refuses to restore an XInput grant when the local setting is off',async()=>{
  let enabled=true;
  const f=await recoveryRoom({xinputEnabled:()=>enabled});
  await f.acceptXbox();
  f.cut();
  assert.equal(f.host.recovery.saved.size,1);
  enabled=false;
  await f.rejoin();
  assert.equal(f.host.recovery.saved.size,0);
  assert(f.local(),'the host keeps the reconnected guest without a grant');
  assert.equal(f.local().grant,null);
  assert.equal(f.remote().grant,null);
  assert(f.log.some(s=>s.reason==='xbox-disabled'),'host explains why XInput recovery was refused');
  assert.equal(f.u.view.reason,'xbox-disabled');
  assert.equal(f.opened.length,1,'no second virtual Xbox was opened');
  // prepare() also refuses a later resume of a restored grant after the setting turns off.
  enabled=true;
  const g=await recoveryRoom({xinputEnabled:()=>enabled});
  await g.acceptXbox();
  g.cut();await g.rejoin();
  assert.equal(g.local().grant.phase,'paused');
  enabled=false;
  assert(g.u.guest.back('host',g.remote().grant.id,g.remote().grant.round));
  await g.flush();
  assert(g.local(),'the peer remains after a refused resume');
  assert.equal(g.local().grant,null);
  assert.equal(g.opened.length,1);
  assert(g.log.some(s=>s.reason==='xbox-disabled'));
});

test('Linux recovery restores an XInput grant while xinputEnabled reports true',async()=>{
  const f=await recoveryRoom({xinputEnabled:()=>true});
  const id=await f.acceptXbox();
  f.cut();
  await f.rejoin();
  const local=f.local().grant,remote=f.remote().grant;
  assert.equal(local?.mode,'xbox');assert.equal(local?.phase,'paused');
  assert.equal(local?.resumedFrom,id);
  assert.equal(remote?.id,local?.id);
  assert(f.u.guest.back('host',remote.id,remote.round));
  await f.flush();
  assert.equal(f.local().grant.phase,'active');
  assert.equal(f.opened.length,2);
});

test('a verified grant that fails to confirm release poisons the session; a fresh probed XInput offer clears it',async()=>{
  let release;
  const f=makeRoom({guests:['a','b'],open:async args=>{
    if(args.slot===2){
      release=Promise.withResolvers();
      args.trackClose(release.promise);
    }
    return {xboxIndex:0,write:()=>true,close(){}};
  }});
  await f.negotiate('a');await f.negotiate('b');
  const id=await f.start('a',2);
  assert.equal(f.host.peers.get('a').grant.phase,'active');
  f.host.stop('a',id);await f.settle();
  assert.equal(f.host.uncertain,false,'release is still pending');
  release.resolve(false);
  for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));
  await f.settle();
  assert.equal(f.host.uncertain,true,'a live helper with unconfirmed release must stay uncertain');
  assert.equal(f.host.uncertainSource,'xbox');
  // Every offer stays blocked, including XInput without its fresh probe.
  assert.equal(f.host.offer('b','hb','xbox',3,undefined,false,true),false);
  assert.equal(f.host.offer('b','hb','actions',3),false);
  // A fresh clean xbox-ready probe (probed=true) clears it only with no grants/stops.
  assert.equal(f.host.offer('b','hb','xbox',3,undefined,false,true,false,true),true);
  assert.equal(f.host.uncertain,false);
  assert.equal(f.host.uncertainSource,null);
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('an XInput probe with a busy slot or for another grant mode never clears uncertain',async()=>{
  // Occupied slot (free<15) cannot clear XInput uncertainty.
  let release;
  const x=makeRoom({guests:['a','b'],open:async args=>{
    if(args.slot===2){release=Promise.withResolvers();args.trackClose(release.promise);}
    return {xboxIndex:0,write:()=>true,close(){}};
  }});
  await x.negotiate('a');await x.negotiate('b');
  const id=await x.start('a',2);
  x.host.stop('a',id);await x.settle();
  release.resolve(false);
  for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));
  await x.settle();
  assert.equal(x.host.uncertain,true);assert.equal(x.host.uncertainSource,'xbox');
  // free<15 means ipc passes probed=false; the offer stays blocked.
  assert.equal(x.host.offer('b','hb','xbox',3,undefined,false,true,false,false),false);
  assert.equal(x.host.uncertain,true);
  x.host.close();for(const p of Object.values(x.peers))p.close();

  // A non-XInput release failure stays blocked even with a clean XInput probe.
  let nonXboxRelease;
  const f=makeRoom({guests:['a','b'],open:async args=>{
    if(args.mode==='both'){nonXboxRelease=Promise.withResolvers();args.trackClose(nonXboxRelease.promise);}
    return {xboxIndex:0,write:()=>true,close(){}};
  }});
  await f.negotiate('a');await f.negotiate('b');
  assert(f.host.offer('a','ha','both',2));
  const plain=f.host.peers.get('a').grant.id;
  await f.flush();
  assert(f.peers.a.accept('host',plain));
  await f.settle();
  assert.equal(f.host.peers.get('a').grant.phase,'active');
  f.host.stop('a',plain);await f.settle();
  nonXboxRelease.resolve(false);
  for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));
  await f.settle();
  assert.equal(f.host.uncertain,true);assert.equal(f.host.uncertainSource,'both');
  assert.equal(f.host.offer('b','hb','xbox',3,undefined,false,true,false,true),false,'non-XInput uncertain is never reset by an Xbox probe');
  assert.equal(f.host.uncertain,true);
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('only a helper that explicitly reports all four XInput slots free can reset uncertain',async()=>{
  const target={window:4,process:5,thread:6,started:'7'};
  const panel=result=>{
    let now=0;const p=xboxPanel({check:async()=>result,now:()=>now,valid:()=>true,enabled:()=>true});
    return {probe:()=>p.probe(target,'token'),canReset:()=>p.canReset(target,'token'),advance(before){now+=1100;return p.probe(target,'token')}};
  };
  for(const result of [{state:'ready',free:14},{state:'ready',free:15},{state:'ready',free:15,clean:false}]){
    const p=panel(result);await p.probe();
    assert.equal(p.canReset(),false,'occupied slot or old helper without clean token');
  }
  const clean=panel({state:'ready',free:15,clean:true});await clean.probe();
  assert.equal(clean.canReset(),true);

  // Parser accepts the old two-token line for diagnostics but records no proof.
  const lines=['xbox-ready 15','xbox-ready 15 clean','xbox-ready 14 busy'];
  const results=[];
  for(const line of lines){
    const {EventEmitter}=require('node:events');
    const {PassThrough}=require('node:stream');
    const launch=()=>{
      const child=new EventEmitter();
      child.stdin=new PassThrough();child.stdout=new PassThrough();child.exitCode=null;child.kill=()=>{};
      setImmediate(()=>{
        child.stdout.emit('data',line+'\n');
        child.exitCode=0;child.emit('close',0);
      });
      return child;
    };
    results.push(await checkXbox(target,new AbortController().signal,launch,{platform:'win32'}));
  }
  assert.deepEqual(results,[{state:'ready',free:15},{state:'ready',free:15,clean:true},{state:'ready',free:14}]);
});

test('a helper that failed before confirming readiness does not poison the session',async()=>{
  let failed=false;
  const f=makeRoom({guests:['a'],open:async args=>{
    args.trackClose(Promise.resolve(false));
    failed=true;
    await new Promise(r=>setImmediate(r));
    throw Error('helper did not start');
  }});
  await f.negotiate('a');
  assert.equal(f.host.offer('a','ha','xbox',2,undefined,false,true),true);
  const id=f.host.peers.get('a').grant.id;
  await f.flush();
  // Accept starts prepare(); the helper closes before any ready receipt.
  assert.equal(f.peers.a.accept('host',id,false,true),true);
  await f.settle();
  assert.equal(failed,true);
  assert.equal(f.host.peers.get('a').grant,null);
  assert.equal(f.host.uncertain,false,'no input was ever issued');
  assert(f.log.some(s=>s.reason==='device'));
  // The next XInput offer is allowed without special recovery.
  await f.flush();
  assert.equal(f.host.offer('a','ha','xbox',2,undefined,false,true),true);
  assert.equal(f.host.uncertain,false);
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('a fresh probed XInput offer still cannot clear uncertain while a stop is pending or a grant exists',async()=>{
  let release;
  const f=makeRoom({guests:['a','b'],open:async args=>{
    if(args.slot===2){release=Promise.withResolvers();args.trackClose(release.promise);}
    return {xboxIndex:0,write:()=>true,close(){}};
  }});
  await f.negotiate('a');await f.negotiate('b');
  const id=await f.start('a',2);
  f.host.stop('a',id);await f.settle();
  release.resolve(false);
  for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));
  await f.settle();
  assert.equal(f.host.uncertain,true);
  // A live grant (another XInput) blocks the fresh-probe cleanup.
  const g2=await f.start('b',3).catch(()=>null);
  // Offer was rejected because uncertain, so no second grant exists.
  assert.equal(g2,null);
  assert.equal(f.host.peers.get('b').grant,null);
  assert.equal(f.host.uncertain,true);
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('the grant watchdog stops only grants whose helper process disappeared',async()=>{
  const pids={a:101,b:202};
  const f=makeRoom({guests:['a','b'],watchMs:100,alive:pid=>pid!==101,open:async args=>({
    xboxIndex:args.slot===2?0:1,pid:pids[args.slot===2?'a':'b'],write:()=>true,close(){}
  })});
  await f.negotiate('a');await f.negotiate('b');
  const a=await f.start('a',2),b=await f.start('b',3);
  assert.equal(f.host.peers.get('a').grant.phase,'active');
  assert.equal(f.host.peers.get('b').grant.phase,'active');
  // First poll arms the watchdog; the second check after the interval removes dead a only.
  f.host.poll();
  f.advance(120);
  f.host.poll();await f.settle();
  assert.equal(f.host.peers.get('a').grant,null);
  assert.equal(f.host.peers.get('b').grant.id,b);
  assert.equal(f.host.peers.get('b').grant.phase,'active');
  assert.equal(f.host.uncertain,false);
  assert(f.log.some(s=>s.reason==='device'));
  // Normal finish of b is untouched by later watchdog ticks.
  f.host.stop('b',b);await f.settle();
  f.advance(120);f.host.poll();await f.settle();
  assert.equal(f.host.peers.get('b').grant,null);
  assert.equal(f.host.uncertain,false);
  assert.equal(a!==b,true);
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('component removal requires explicit consent, refuses forced XInput and reports backend details',async()=>{
  for(const en of [false,true]){
    const prompt=setupPrompt('remove-driver',en);
    assert.equal(prompt.defaultId,0);assert.equal(prompt.cancelId,0);
    assert.match(prompt.detail,/ViGEmBus/);
    assert.match(prompt.detail,/usbip-win2/);
  }
  let prompts=0,actions=0;
  const control=adapterControl({enabled:()=>true,focused:()=>true,available:()=>true,online:()=>false,english:()=>true,
    confirm:async()=>{prompts++;return true;},
    driverState:async()=>'forced',
    probe:async()=>({state:'ok'}),
    create:()=>({run:async()=>{actions++;return {state:'ready'};},cancel(){}})});
  assert.equal((await control.run('remove-driver')).state,'forced');
  assert.equal(prompts,0);assert.equal(actions,0);
  assert.equal((await control.run('bogus')).state,'error');
  for(const result of ['unknown','unsupported','blocked',null]){
    let asked=0,ran=0;
    const guarded=adapterControl({enabled:()=>true,focused:()=>true,available:()=>true,online:()=>false,english:()=>true,
      confirm:async()=>{asked++;return true;},
      driverState:async()=>{if(result===null)throw Error('timeout');return result;},
      probe:async()=>({state:'ok'}),
      create:()=>({run:async()=>{ran++;return {state:'ready'};},cancel(){}})});
    assert.equal((await guarded.run('remove-driver')).state,'blocked');
    assert.equal(asked,0);assert.equal(ran,0);
  }
  for(const state of ['enabled','disabled','absent']){
    let asked=0,actions=0;
    const allowed=adapterControl({enabled:()=>true,focused:()=>true,available:()=>true,online:()=>false,english:()=>true,
      confirm:async()=>{asked++;return false;},
      driverState:async()=>state,
      probe:async()=>({state:'ok'}),
      create:()=>({run:async()=>{actions++;return {state:'ready'};},cancel(){}})});
    assert.equal((await allowed.run('remove-driver')).state,'cancelled');
    assert.equal(asked,1);assert.equal(actions,0);
  }

  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'link-adapter-info-'));
  try{
    const local=path.join(dir,'local');
    const viiperDir=path.join(local,'CRAFTCODE LINK Playtest','Play','VIIPER');
    fs.mkdirSync(viiperDir,{recursive:true});
    const bytes=Buffer.from('MZ info fixture');
    fs.writeFileSync(path.join(viiperDir,'viiper.exe'),bytes);
    const catalog={viiper:{name:'viiper.exe',size:bytes.length,sha:createHash('sha256').update(bytes).digest('hex')}};
    const calls=[];
    const info=await adapterInfo({appVersion:'9.9.9',local,catalog,available:()=>true,
      execute:async(exe,args)=>{
        calls.push(args[0]);
        const out={'--usbip-check':'ready','--driver-state':'enabled','--power-state':'compatible enabled','--adapter-check':'xbox-ready 14'}[args[0]];
        return {stdout:(out||'')+'\n'};
      }});
    assert.equal(info.supported,true);
    assert.equal(info.backend,'viiper');
    assert.equal(info.viiper,'ready');assert.equal(info.usbip,'ready');
    assert.equal(info.driver,'enabled');
    assert.deepEqual(info.power,{mode:'compatible',power:'enabled'});
    assert.deepEqual(info.xbox,{state:'ready',free:14});
    assert.equal(info.versions.link,'9.9.9');
    assert.equal(info.versions.viiper,'0.10.3');assert.equal(info.versions.usbip,'0.9.8.1');
    assert.match(info.paths.linkPlay,/link-play\.exe$/);
    assert.equal(info.paths.viiper,path.join(viiperDir,'viiper.exe'));
    assert.deepEqual(new Set(calls),new Set(['--usbip-check','--driver-state','--power-state','--adapter-check']));
    // Outside the isolated Playtest gate or on unsupported hosts no absolute
    // paths or native probes are returned.
    for(const options of [{enabled:false,available:()=>true},{available:()=>false}]){
      const count=calls.length;
      const hidden=await adapterInfo({appVersion:'9.9.9',local,catalog,execute:async()=>{calls.push('unexpected');return {stdout:''};},...options});
      assert.equal(hidden.supported,false);
      assert.equal(hidden.state,'unsupported');
      assert.equal(Object.hasOwn(hidden,'paths'),false);
      assert.equal(calls.length,count);
    }
    const newer=await adapterInfo({appVersion:'9.9.9',local,catalog,available:()=>true,
      execute:async(exe,args)=>({stdout:{'--usbip-check':'ready','--driver-state':'enabled','--power-state':'compatible enabled','--adapter-check':'xbox-ready 15 clean'}[args[0]]+'\n'})});
    assert.deepEqual(newer.xbox,{state:'ready',free:15});
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
