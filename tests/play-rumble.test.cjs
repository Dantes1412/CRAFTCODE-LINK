'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {randomUUID}=require('node:crypto');
const {PlaySession}=require('../src/play/session.cjs');
const {openDevice}=require('../src/play/device.cjs');
const {decode,encode}=require('../src/play/protocol.cjs');

function worker(){
  const p=new EventEmitter();
  p.stdout=Object.assign(new EventEmitter(),{setEncoding(){}});
  p.stdin=Object.assign(new EventEmitter(),{
    writes:[],writableLength:0,
    write(value){this.writes.push(...value.trim().split('\n').map(line=>JSON.parse(line)));return true;},
    destroy(){this.destroyed=true;},
    end(value){this.write(value);this.destroy();}
  });
  p.exitCode=null;
  p.kill=()=>{p.killed=true;};
  p.line=value=>p.stdout.emit('data',value+'\n');
  p.finish=(code=0)=>{p.exitCode=code;p.emit('close',code);};
  return p;
}

function rumblePair(){
  const hostRoute={room:{},wire:{},link:{},role:'host'},guestRoute={room:{},wire:{},link:{},role:'guest'};
  const out=[],target={window:123},guestRumble=[],devices=[];
  let time=10,focused=true,hostCallback;
  const host=new PlaySession({now:()=>time,route:()=>hostRoute,changed(){},
    open:async args=>{
      if(args.mode==='xbox')hostCallback=args.rumble;
      const device={xboxIndex:0,closed:false,write:()=>true,close(){device.closed=true;}};
      devices.push(device);return device;
    },
    send:(peer,channel,raw,fast)=>{out.push({host:true,peer,channel,raw,fast});return true;}});
  const guest=new PlaySession({now:()=>time,route:()=>guestRoute,focused:()=>focused,changed(){},
    rumble:(grant,lo,hi)=>guestRumble.push([grant,lo,hi]),
    send:(peer,channel,raw,fast)=>{out.push({host:false,peer,channel,raw,fast});return true;}});
  host.bind('friend','h');guest.bind('creator','g');host.select(target);
  async function deliver(packet){
    return packet.host?guest.receive('creator','g',packet.raw,packet.fast):host.receive('friend','h',packet.raw,packet.fast);
  }
  async function flush(){while(out.length)await deliver(out.shift());}
  async function inviteXbox(){
    assert(host.discover('friend','h'));assert(guest.discover('creator','g'));await flush();
    assert(host.offer('friend','h','xbox',2,undefined,false,true));await flush();
    const id=host.peers.get('friend').grant.id;
    assert(guest.accept('creator',id,false,true));await flush();
    assert.equal(host.peers.get('friend').grant.phase,'active');
    assert.equal(guest.peers.get('creator').grant.phase,'active');
    return id;
  }
  async function invitePlain(mode='actions'){
    assert(host.discover('friend','h'));assert(guest.discover('creator','g'));await flush();
    assert(host.offer('friend','h',mode,2));await flush();
    const id=host.peers.get('friend').grant.id;
    assert(guest.accept('creator',id));await flush();
    assert.equal(host.peers.get('friend').grant.phase,'active');
    assert.equal(guest.peers.get('creator').grant.phase,'active');
    return id;
  }
  return {host,guest,out,flush,inviteXbox,invitePlain,guestRumble,devices,advance:ms=>{time+=ms;},
    callback:()=>hostCallback,blur(){focused=false;guest.poll();}};
}

test('rumble protocol frame is ordered, exact and bounded to 16-bit motors',()=>{
  const grant=randomUUID();
  const ok=encode('rumble',grant,{lo:32896,hi:65535});
  assert.deepEqual(decode(ok,false),{v:1,op:'rumble',grant,lo:32896,hi:65535});
  assert.equal(decode(ok,true),null);
  for(const fields of [{lo:-1,hi:0},{lo:0,hi:65536},{lo:1.5,hi:0},{lo:'1',hi:0},{lo:0,hi:0,extra:1}]){
    assert.equal(decode(JSON.stringify({v:1,op:'rumble',grant,...fields}),false),null);
  }
  assert.equal(decode(JSON.stringify({v:1,op:'rumble',grant:'bad',lo:0,hi:0}),false),null);
});

test('openDevice parses helper rumble lines and rejects malformed values',async()=>{
  const target={window:1,thread:2,process:3,started:'4'};
  const seen=[],lost=[],child=worker();
  const opening=openDevice({target,mode:'xbox',slot:1,xbox:true,signal:new AbortController().signal,
    lost:reason=>lost.push(reason),trackClose:()=>{},rumble:(lo,hi)=>seen.push([lo,hi])},()=>child);
  assert.deepEqual(child.stdin.writes[1],{mode:'pad',slot:1,virtualXbox:true,confirm:true});
  child.line('ready xbox 0');
  const device=await opening;
  child.line('rumble 0 0');
  child.line('rumble 32896 16448');
  assert.deepEqual(seen,[[0,0],[32896,16448]]);
  assert.deepEqual(lost,[]);
  child.line('rumble 65536 0');
  assert.deepEqual(lost,['input']);
  child.finish(0);

  const bad=worker(),badLost=[];
  const badOpening=openDevice({target,mode:'xbox',slot:1,xbox:true,signal:new AbortController().signal,
    lost:reason=>badLost.push(reason),trackClose:()=>{},rumble:()=>{}},()=>bad);
  bad.line('ready xbox 0');await badOpening;
  bad.line('rumble 1 2 3');
  assert.deepEqual(badLost,['input']);
  bad.finish(0);
});

test('host feedback is forwarded to the active grant, deduped, throttled and sent as zero on pause',async()=>{
  const f=rumblePair();
  const id=await f.inviteXbox();
  assert.equal(typeof f.callback(),'function');
  f.callback()(32896,16448);
  await f.flush();
  assert.deepEqual(f.guestRumble.at(-1),[id,32896,16448]);
  f.callback()(32896,16448);
  assert.equal(f.out.length,0,'duplicate rumble is not sent');
  f.callback()(0,0);
  await f.flush();
  assert.deepEqual(f.guestRumble.at(-1),[id,0,0]);
  assert.equal(f.out.length,0);

  // Changes inside one 33 ms window coalesce to the latest value.
  const before=f.guestRumble.length;
  f.callback()(1000,0);f.callback()(2000,0);f.callback()(3000,0);
  assert.equal(f.guestRumble.length,before,'throttled changes are not sent immediately');
  f.advance(40);
  await new Promise(resolve=>setTimeout(resolve,60));
  await f.flush();
  assert.deepEqual(f.guestRumble.slice(before),[ [id,3000,0] ]);

  // Pause detaches the helper, sends zero first and silences late feedback.
  f.host.hostState(true,false);
  const packets=f.out.map(packet=>JSON.parse(packet.raw));
  assert.equal(packets[0].op,'rumble');
  assert.equal(packets[0].lo,0);assert.equal(packets[0].hi,0);
  assert.equal(packets.at(-1).op,'pause');
  await f.flush();
  assert.deepEqual(f.guestRumble.at(-1),[id,0,0]);
  assert.equal(f.host.peers.get('friend').grant.phase,'paused');
  assert.equal(f.guest.peers.get('creator').grant.phase,'paused');
  assert.equal(f.devices[0].closed,true);
  const count=f.guestRumble.length;
  f.callback()(5000,5000);await f.flush();
  assert.equal(f.guestRumble.length,count,'paused grant never forwards feedback');
  f.host.close();f.guest.close();
});

test('stop sends zero before ending the grant and guest focus loss clears local rumble',async()=>{
  for(const action of ['stop','blur']){
    const f=rumblePair();
    const id=await f.inviteXbox();
    f.callback()(12000,34000);
    await f.flush();
    assert.deepEqual(f.guestRumble.at(-1),[id,12000,34000]);
    if(action==='stop'){
      f.host.stop('friend',id);
      const ops=f.out.map(packet=>JSON.parse(packet.raw)).map(packet=>packet.op);
      assert.equal(ops[0],'rumble');
      assert.ok(ops.includes('stop'));
      await f.flush();
      assert.deepEqual(f.guestRumble.at(-1),[id,0,0]);
      assert.equal(f.guest.peers.get('creator').grant,null);
    }else{
      f.blur();await f.flush();
      assert.deepEqual(f.guestRumble.at(-1),[id,0,0]);
      assert.equal(f.guest.peers.get('creator').grant.phase,'paused');
    }
    f.host.close();f.guest.close();
  }
});

test('guest ignores rumble frames for a non-Xbox grant',async()=>{
  for(const mode of ['actions','pointer','both']){
    const f=rumblePair();
    const id=await f.invitePlain(mode);
    assert.equal(f.guest.peers.get('creator').grant.mode,mode);
    f.guest.receive('creator','g',encode('rumble',id,{lo:1234,hi:56}),false);
    f.guest.receive('creator','g',encode('rumble',id,{lo:0,hi:0}),false);
    assert.deepEqual(f.guestRumble,[]);
    f.host.close();f.guest.close();
  }
  // The same frame still works for an active Xbox grant.
  const f=rumblePair();
  const id=await f.inviteXbox();
  f.guest.receive('creator','g',encode('rumble',id,{lo:1234,hi:56}),false);
  assert.deepEqual(f.guestRumble,[[id,1234,56]]);
  f.host.close();f.guest.close();
});

test('guest rumble is throttled to ~30 Hz, coalesces intermediates, dedupes and sends zero immediately',async()=>{
  const f=rumblePair();
  const id=await f.inviteXbox();
  f.guest.receive('creator','g',encode('rumble',id,{lo:100,hi:0}),false);
  assert.deepEqual(f.guestRumble,[[id,100,0]]);
  // Flood of changes inside one 34 ms window keeps only the latest.
  for(let i=1;i<=30;i++)f.guest.receive('creator','g',encode('rumble',id,{lo:100+i,hi:0}),false);
  assert.equal(f.guestRumble.length,1);
  f.advance(40);
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.deepEqual(f.guestRumble.slice(1),[[id,130,0]]);
  // Duplicate value after delivery is not repeated.
  f.guest.receive('creator','g',encode('rumble',id,{lo:130,hi:0}),false);
  assert.equal(f.guestRumble.length,2);
  // A throttled nonzero change is dropped as soon as a stop value arrives.
  f.guest.receive('creator','g',encode('rumble',id,{lo:500,hi:0}),false);
  assert.equal(f.guestRumble.length,2);
  f.guest.receive('creator','g',encode('rumble',id,{lo:0,hi:0}),false);
  assert.deepEqual(f.guestRumble.at(-1),[id,0,0]);
  const stopped=f.guestRumble.length;
  f.guest.receive('creator','g',encode('rumble',id,{lo:0,hi:0}),false);
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(f.guestRumble.length,stopped,'pending intermediate never arrives after zero');
  f.host.close();f.guest.close();
});

test('guest renderer applies rumble only to a dual-rumble pad and resets on stop',async()=>{
  const {createRumblePlayer,playRumble}=await import('../src/renderer/play-rumble.mjs');
  const effects=[];let resets=0;
  const pad={connected:true,vibrationActuator:{
    effects:['dual-rumble'],
    playEffect:(type,options)=>{effects.push([type,options]);return Promise.resolve('complete');},
    reset:()=>{resets++;return Promise.resolve();}
  }};
  const player=createRumblePlayer(()=>pad);
  assert.equal(player.apply(32896,16448),true);
  assert.equal(effects.length,1);
  assert.equal(effects[0][0],'dual-rumble');
  assert.equal(effects[0][1].duration,1000);
  assert.equal(effects[0][1].strongMagnitude,32896/65535);
  assert.equal(effects[0][1].weakMagnitude,16448/65535);
  assert.equal(player.apply(32896,16448),true);
  assert.equal(effects.length,1,'unchanged values do not replay');
  player.apply(0,0);
  assert.equal(resets,1);
  player.stop();
  assert.equal(playRumble({connected:true,vibrationActuator:{effects:['trigger-rumble'],playEffect(){assert.fail('unsupported effect');}}},1,1),false);
  assert.equal(playRumble({connected:true,vibrationActuator:null},1,1),false);
});
