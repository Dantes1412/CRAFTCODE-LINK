'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {PlaySession}=require('../src/play/session.cjs');
const {playIPC}=require('../src/play/ipc.cjs');
const {encode}=require('../src/play/protocol.cjs');

// Host session with several independent guests. Every guest has its own real
// PlaySession, so capabilities, offers, consents and stops use wire packets.
function room({open,openPower,guests=['a','b']}={}){
  const out=[],log=[],devices=[];
  let time=10;
  const hostRoute={room:{},wire:{},link:{},role:'host'};
  const host=new PlaySession({now:()=>time,route:()=>hostRoute,changed:s=>log.push(s),
    open:open||(()=>{
      const device={xboxIndex:devices.length,frame:null,closed:false,
        write(state){this.frame=state;return true;},close(){this.closed=true;}};
      devices.push(device);return device;
    }),openPower,
    send:(peer,channel,raw,fast)=>{out.push({from:'host',peer,channel,raw,fast});return true;}});
  const peers={};
  for(const g of guests){
    const route={room:{},wire:{},link:{},role:'guest'};
    peers[g]=new PlaySession({now:()=>time,route:()=>route,focused:()=>true,changed(){},
      send:(peer,channel,raw,fast)=>{out.push({from:g,peer,channel,raw,fast});return true;}});
    host.bind(g,'h'+g);peers[g].bind('host','g'+g);
  }
  host.select({window:1});
  const deliver=p=>p.from==='host'?peers[p.peer].receive('host','g'+p.peer,p.raw,p.fast):
    host.receive(p.from,'h'+p.from,p.raw,p.fast);
  async function flush(){let guard=0;while(out.length){if(guard++>3000)throw Error('packet loop');deliver(out.shift());}}
  async function settle(){for(let i=0;i<12;i++){await new Promise(resolve=>setImmediate(resolve));await flush();}}
  async function negotiate(g){
    assert(host.discover(g,'h'+g));assert(peers[g].discover('host','g'+g));
    await flush();
    const ticket=host.peers.get(g).ticket;
    assert(ticket);assert.equal(ticket,peers[g].peers.get('host').ticket);
    assert.equal(host.peers.get(g).xbox,true);
    assert.equal(peers[g].peers.get('host').xbox,true);
    return ticket;
  }
  async function offer(g,slot){
    assert(host.offer(g,'h'+g,'xbox',slot,undefined,false,true));
    const id=host.peers.get(g).grant.id;
    await flush();
    return id;
  }
  async function start(g,slot){
    const id=await offer(g,slot);
    assert(peers[g].accept('host',id,false,true));
    await settle();
    assert.equal(host.peers.get(g).grant.phase,'active');
    return id;
  }
  async function poll(){host.poll();for(const p of Object.values(peers))p.poll();await settle();}
  return {host,peers,devices,log,flush,settle,negotiate,offer,start,poll,
    deviceFor(g){return devices.find(d=>d.slot===g||d.guest===g);},
    advance(ms){time+=ms;}};
}

test('XInput offers may run side by side on unique seats; other modes and duplicate seats are still exclusive',async()=>{
  const f=room({guests:['a','b','c','d','e']});
  for(const g of ['a','b','c','d','e'])await f.negotiate(g);
  // An offered, not yet accepted, ordinary grant blocks any XInput offer.
  assert(f.host.offer('a','ha','both',2));
  assert(!f.host.offer('b','hb','xbox',3,undefined,false,true));
  f.host.stopAll('stopped');await f.settle();
  const a=await f.start('a',2);
  assert.equal(f.devices.length,1);
  // Duplicate game seat is refused, other modes stay single-owner.
  assert(!f.host.offer('b','hb','xbox',2,undefined,false,true));
  for(const mode of ['actions','pointer','both'])assert(!f.host.offer('b','hb',mode,3,undefined,false,false));
  // The second, third and fourth XInput grants are accepted together.
  const b=await f.start('b',3),c=await f.start('c',4),d=await f.start('d',1);
  assert.equal(f.devices.filter(x=>!x.closed).length,4);
  assert.deepEqual(f.devices.map(x=>x.xboxIndex).sort(),[0,1,2,3]);
  assert.equal(f.host.peers.get('a').grant.id,a);
  assert.equal(f.host.peers.get('d').grant.id,d);
  // All four seats and all four XInput grants are taken.
  assert(!f.host.offer('e','he','xbox',2,undefined,false,true));
  assert(!f.host.offer('e','he','xbox',3,undefined,false,true));
  // Stopping one grant leaves the other three untouched.
  f.host.stop('a',a);await f.settle();
  assert(f.devices[0].closed);
  for(const [g,id] of [['b',b],['c',c],['d',d]]){
    assert.equal(f.host.peers.get(g).grant.id,id);
  }
  assert.deepEqual(f.devices.map(x=>x.closed),[true,false,false,false]);
  // The freed seat can be offered again while the rest continue.
  assert(f.host.offer('e','he','xbox',2,undefined,false,true));await f.settle();
  f.host.stopAll('emergency');await f.settle();
  assert.deepEqual(f.host.peers.get('b').grant,null);
  assert.deepEqual(f.host.peers.get('c').grant,null);
  assert.deepEqual(f.host.peers.get('d').grant,null);
  for(const d of f.devices)assert(d.closed);
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('shared turns and pending recovery block every XInput offer',async()=>{
  const f=room({guests:['a','b']});
  await f.negotiate('a');await f.negotiate('b');
  assert(f.host.turns.allow('a','ha',true));
  assert(!f.host.offer('b','hb','xbox',3,undefined,false,true));
  assert(!f.host.offer('a','ha','xbox',2,undefined,false,true));
  assert(f.host.turns.allow('a','ha',false));
  f.host.recovery.saved.add({role:'host',peer:'gone',until:Infinity});
  assert(!f.host.offer('b','hb','xbox',3,undefined,false,true));
  f.host.recovery.saved.clear();
  assert(f.host.offer('b','hb','xbox',3,undefined,false,true));
  await f.settle();
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('several XInput grants share one power lease and release it after the last device is gone',async()=>{
  const events=[];let opened=0;
  const f=room({guests:['a','c'],openPower:()=>{
    events.push('lease');
    return {ready:Promise.resolve(true),healthy:()=>true,finish:async ok=>{events.push('finish:'+ok);return ok;}};
  },open:args=>{
    const closed=Promise.withResolvers(),device={xboxIndex:opened++%4,closed:false,
      write:()=>true,close(){this.closed=true;closed.resolve(true);}};
    args.trackClose?.(closed.promise);
    events.push('open:'+args.slot);return device;
  }});
  await f.negotiate('a');await f.negotiate('c');
  const a=await f.start('a',2);
  assert.deepEqual(events,['lease','open:2']);
  const c=await f.start('c',3);
  assert.deepEqual(events,['lease','open:2','open:3']);
  f.host.stop('a',a);await f.settle();
  assert.deepEqual(events,['lease','open:2','open:3']);
  f.host.stop('c',c);await f.settle();
  assert.deepEqual(events,['lease','open:2','open:3','finish:true']);
  // A new grant starts a fresh lease after the previous one was released.
  const again=await f.start('a',2);
  assert.equal(events.filter(e=>e==='lease').length,2);
  f.host.stopAll('emergency');await f.settle();
  assert.equal(events.filter(e=>e.startsWith('finish:')).length,2);
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('an unhealthy shared power lease stops every XInput grant at once',async()=>{
  let healthy=true;
  const f=room({guests:['a','b'],openPower:()=>({ready:Promise.resolve(true),healthy:()=>healthy,
    finish:async ok=>ok}),open:args=>{
      const closed=Promise.withResolvers();
      const device={xboxIndex:0,closed:false,write:()=>true,close(){this.closed=true;closed.resolve(true);}};
      args.trackClose?.(closed.promise);return device;
    }});
  await f.negotiate('a');await f.negotiate('b');
  await f.start('a',2);await f.start('b',3);
  assert.deepEqual(f.host.peers.get('a').grant.phase,'active');
  healthy=false;
  f.advance(50);
  f.host.poll();
  await f.settle();
  assert.equal(f.host.peers.get('a').grant,null);
  assert.equal(f.host.peers.get('b').grant,null);
  assert(f.log.at(-1).reason==='xbox-unavailable'||f.log.some(s=>s.reason==='xbox-unavailable'));
  assert(f.devices.every(d=>d.closed));
  f.host.close();for(const p of Object.values(f.peers))p.close();
});

test('xboxPanel allows the next XInput offer only while every existing grant is XInput',async t=>{
  const contexts={};
  for(const peer of ['a','b','c'])contexts[peer]={room:{},wire:{},link:{card:{id:peer,device:'device-'+peer}},role:'host'};
  const context=peer=>contexts[peer]||null;
  const token=randomUUID(),channels={a:randomUUID(),b:randomUUID(),c:randomUUID()};
  const packets=[],devices=[];let task,checks=0;
  const adapter=playIPC({handle:(_,fn)=>task=fn,route:context,now:()=>1000,focused:()=>true,
    shortcut:{register:()=>true,unregister(){}},emit:e=>{if(e.type==='play-packet')packets.push(e);},
    seats:async()=>'turn',checkXbox:async()=>{checks++;return {state:'ready',free:14};},
    open:async args=>{const device={xboxIndex:devices.length,write:()=>true,close(){}};devices.push(args);return device;}});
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
  const ticketA=await handshake('a'),ticketB=await handshake('b'),ticketC=await handshake('c');
  // Fresh probe then first XInput offer.
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:14});
  const offer=(peer,slot,extra={})=>call('offer',{peer,channel:channels[peer],mode:'xbox',slot,confirmXbox:true,...extra});
  assert.equal(offer('a',2),true);
  const grantA=JSON.parse(packets.at(-1).data).grant;
  assert(JSON.parse(packets.at(-1).data).op==='seatOffer');
  // Pending XInput offer still lets another friend be probed and offered.
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:14});
  assert.equal(offer('b',3),true);
  const grantB=JSON.parse(packets.at(-1).data).grant;
  // Accept both through the wire and let the fake devices open.
  call('receive',{peer:'a',channel:channels.a,fast:false,data:encode('accept',grantA,{xbox:true})});
  await new Promise(r=>setImmediate(r));
  call('receive',{peer:'b',channel:channels.b,fast:false,data:encode('accept',grantB,{xbox:true})});
  await new Promise(r=>setImmediate(r));
  assert.equal(devices.length,2);
  // A fresh probe still allows a third XInput grant; a duplicate seat is
  // refused by the session and does not consume the approval.
  assert.deepEqual(await call('controllerCheck'),{state:'ready',free:14});
  assert.equal(offer('c',2),false);
  assert.equal(offer('c',4),true);
  assert.equal(checks,3);
  // After a non-XInput grant takes over, probing stops immediately.
  adapter.reset();
  const plain=playIPC({handle:(_,fn)=>task=fn,route:context,now:()=>1000,focused:()=>true,
    shortcut:{register:()=>true,unregister(){}},emit:e=>{if(e.type==='play-packet')packets.push(e);},
    seats:async()=>'turn',checkXbox:async()=>{checks++;return {state:'ready',free:14};},
    open:async()=>({write:()=>true,close(){}})});
  t.after(()=>plain.reset());
  const call2=(op,fields={})=>task({op,token,...fields});
  assert.equal(call2('bind',{peer:'a',channel:channels.a}),true);
  plain.selection(token,{window:4,process:5,thread:6,started:'7'});assert(call2('share'));
  assert.equal(await call2('seats'),'turn');
  packets.length=0;
  const guest=randomUUID();
  call2('receive',{peer:'a',channel:channels.a,fast:false,data:encode('seatProbe',undefined,{epoch:guest})});
  const ticket=packets.map(p=>JSON.parse(p.data)).find(p=>p.op==='seatTicket');
  call2('receive',{peer:'a',channel:channels.a,fast:false,data:encode('keyHello',undefined,{ticket:ticket.ticket,host:ticket.host,guest:ticket.guest})});
  assert.equal(call2('offer',{peer:'a',channel:channels.a,mode:'both',slot:2}),true);
  const grant=JSON.parse(packets.at(-1).data).grant;
  call2('receive',{peer:'a',channel:channels.a,fast:false,data:encode('accept',grant)});
  await new Promise(r=>setImmediate(r));
  const before=checks;
  assert.equal(await call2('controllerCheck'),null);
  assert.equal(checks,before);
  assert.equal(offer('b',3),false);
});
