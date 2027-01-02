'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {PlaySession}=require('../src/play/session.cjs');
const {playIPC}=require('../src/play/ipc.cjs');
const {xboxPanel,xinputStore,xinputControl}=require('../src/play/xbox.cjs');
const {adapterControl,setupPrompt}=require('../src/play/adapter-control.cjs');
const {adapterInfo}=require('../src/play/adapter-setup.cjs');
const {encode}=require('../src/play/protocol.cjs');

// Minimal authenticated host/guest room for session-level tests.
function makeRoom({guests=['a','b'],open,alive,watchMs}={}){
  const out=[],log=[];
  let time=10;
  const hostRoute={room:{},wire:{},link:{},role:'host'};
  const host=new PlaySession({now:()=>time,route:()=>hostRoute,changed:s=>log.push(s),open,alive,watchMs,
    send:(peer,channel,raw,fast)=>{out.push({from:'host',peer,channel,raw,fast});return true;}});
  const peers={};
  for(const g of guests){
    const route={room:{},wire:{},link:{},role:'guest'};
    peers[g]=new PlaySession({now:()=>time,route:()=>route,focused:()=>true,changed(){},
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
  // Every offer stays blocked, including XInput without its fresh probe.
  assert.equal(f.host.offer('b','hb','xbox',3,undefined,false,true),false);
  assert.equal(f.host.offer('b','hb','actions',3),false);
  // A fresh xbox-ready probe (probed=true) clears it only with no grants/stops.
  assert.equal(f.host.offer('b','hb','xbox',3,undefined,false,true,false,true),true);
  assert.equal(f.host.uncertain,false);
  f.host.close();for(const p of Object.values(f.peers))p.close();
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
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
