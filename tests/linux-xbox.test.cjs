'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {checkXbox,xboxPanel}=require('../src/play/xbox.cjs');
const {playIPC}=require('../src/play/ipc.cjs');
const {encode}=require('../src/play/protocol.cjs');
const target={window:4,process:5,thread:6,started:'7'};

test('Linux checkXbox reports uinput/helper states without ever spawning link-play.exe',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'craftlink-linux-xbox-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let spawns=0;
  const launch=()=>{spawns++;throw Error('link-play.exe must not spawn on Linux');};
  const check=options=>checkXbox(target,new AbortController().signal,launch,{platform:'linux',...options});

  assert.deepEqual(await check({available:()=>({ok:true,reason:'ready'}),forced:()=>false}),{state:'ready',free:15});
  assert.deepEqual(await check({available:()=>({ok:false,reason:'helper-missing'}),forced:()=>false}),{state:'xbox-missing'});
  assert.deepEqual(await check({available:()=>({ok:false,reason:'permission'}),forced:()=>false}),{state:'permission'});
  assert.deepEqual(await check({available:()=>({ok:false,reason:'missing'}),forced:()=>false}),{state:'xbox-unavailable'});
  assert.deepEqual(await check({available:()=>({ok:false,reason:'other'}),forced:()=>false}),{state:'xbox-unavailable'});
  // The forced marker wins over an otherwise ready helper.
  assert.deepEqual(await check({available:()=>({ok:true,reason:'ready'}),forced:()=>true}),{state:'xbox-disabled'});

  // A marker file enables the same forced state unless an explicit forced() is given.
  const marker=path.join(dir,'xbox-disabled');
  fs.writeFileSync(marker,'off\n');
  assert.deepEqual(await check({markerPath:marker,available:()=>({ok:true,reason:'ready'})}),{state:'xbox-disabled'});
  assert.deepEqual(await check({markerPath:marker,available:()=>({ok:true,reason:'ready'}),forced:()=>false}),{state:'ready',free:15});
  fs.unlinkSync(marker);
  assert.deepEqual(await check({markerPath:marker,available:()=>({ok:true,reason:'ready'})}),{state:'ready',free:15});
  // A directory at the marker path is not a marker.
  fs.mkdirSync(marker);
  assert.deepEqual(await check({markerPath:marker,available:()=>({ok:true,reason:'ready'})}),{state:'ready',free:15});

  // Abort, invalid targets and exceptions resolve to null.
  const aborted=new AbortController();aborted.abort();
  assert.equal(await checkXbox(target,aborted.signal,launch,{platform:'linux',available:()=>({ok:true})}),null);
  assert.equal(await checkXbox({window:0},new AbortController().signal,launch,{platform:'linux',available:()=>({ok:true})}),null);
  assert.equal(await checkXbox(null,new AbortController().signal,launch,{platform:'linux',available:()=>({ok:true})}),null);
  assert.equal(await check({available:()=>{throw Error('boom');},forced:()=>false}),null);
  assert.equal(await check({available:()=>({ok:true}),forced:()=>{throw Error('boom');}}),null);
  assert.equal(spawns,0);
});

test('xboxPanel gate can veto an offer and fails closed on throw; permission never allows an offer',async()=>{
  let now=0,state='ready',gate=()=>true;
  const panel=xboxPanel({check:async()=>({state,free:1}),now:()=>now,valid:()=>true,gate:()=>gate()});
  const token='token-1';
  await panel.probe(target,token);
  assert(panel.canOffer(target,token));
  gate=()=>false;
  assert.equal(panel.canOffer(target,token),false);
  gate=()=>{throw Error('gate failed');};
  assert.equal(panel.canOffer(target,token),false);
  gate=()=>true;
  assert(panel.canOffer(target,token));
  for(const next of ['permission','xbox-missing','xbox-unavailable','xbox-disabled']){
    now+=1500;state=next;await panel.probe(target,token);
    assert.equal(panel.canOffer(target,token),false,next);
  }
});

test('Linux playIPC derives the free seat mask from offered and active xbox grants and enforces xboxGate',async t=>{
  const peers=['a','b','c','d','e'];
  const contexts={};
  for(const peer of peers)contexts[peer]={room:{},wire:{},link:{card:{id:peer,device:'device-'+peer}},role:'host'};
  const context=peer=>contexts[peer]||null;
  const token=randomUUID(),channels=Object.fromEntries(peers.map(p=>[p,randomUUID()]));
  const packets=[],devices=[];
  let task,checks=0,gate=true,result={state:'ready',free:15};
  const adapter=playIPC({handle:(_,fn)=>task=fn,route:context,now:()=>1000,focused:()=>true,
    shortcut:{register:()=>true,unregister(){}},emit:e=>{if(e.type==='play-packet')packets.push(e);},
    seats:async()=>'turn',platform:'linux',xboxGate:()=>gate,
    checkXbox:async()=>{checks++;return {...result};},
    open:async args=>{devices.push(args);return {xboxIndex:devices.length-1,write:()=>true,close(){}};}});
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
  adapter.selection(token,target);assert(call('share'));
  assert.equal(await call('seats'),'turn');
  for(const peer of peers)await handshake(peer);
  const offer=(peer,slot)=>call('offer',{peer,channel:channels[peer],mode:'xbox',slot,confirmXbox:true});

  // Fresh probe, cached result, then explicit cache reset via xboxReset().
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:15});
  assert.equal(checks,1);
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:15});
  assert.equal(checks,1);
  adapter.xboxReset();
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:15});
  assert.equal(checks,2);

  // xboxGate=false blocks the offer even after a ready probe; true works.
  gate=false;
  adapter.xboxReset();
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:15});
  assert.equal(checks,3);
  assert.equal(offer('a',2),false);
  gate=true;
  assert.equal(offer('a',2),true);
  const grantA=JSON.parse(packets.at(-1).data).grant;
  assert.equal(JSON.parse(packets.at(-1).data).op,'seatOffer');
  // Accepting makes the grant active; its seat stays occupied either way.
  call('receive',{peer:'a',channel:channels.a,fast:false,data:encode('accept',grantA,{xbox:true})});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(devices.length,1);

  // P2 occupied -> free 13; then P3, P4 and P1 fill the mask down to zero.
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:13});
  assert.equal(checks,4);
  assert.equal(offer('b',3),true);
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:9});
  assert.equal(offer('c',4),true);
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:1});
  assert.equal(offer('d',1),true);
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:0});
  // All four seats are taken: a fifth offer cannot pass even after a cache reset.
  adapter.xboxReset();
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:0});
  assert.equal(offer('e',2),false);
  assert.equal(offer('e',3),false);

  // A permission problem is reported to the UI but never authorises an offer.
  result={state:'permission'};gate=true;adapter.xboxReset();
  assert.deepEqual(await call('controllerCheck'),{state:'permission'});
  assert.equal(offer('e',2),false);
});
