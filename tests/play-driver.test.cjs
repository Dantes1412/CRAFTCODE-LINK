'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {checkDriver,driverCommand,driverPrompt,driverControl}=require('../src/play/driver.cjs');
const {panelModel}=require('../src/play/overlay.cjs');

const ok=stdout=>async()=>({stdout});

test('driver state and commands use only the fixed helper arguments',async()=>{
  for(const [line,state] of [['enabled','enabled'],['disabled','disabled'],['forced','forced'],['absent','absent'],['blocked','blocked'],['weird','unsupported'],['','unsupported']]){
    assert.equal(await checkDriver(ok(line+'\n')),state);
  }
  assert.equal(await checkDriver(async()=>{throw Error('missing');}),'unsupported');
  const calls=[];
  const run=async(file,args)=>{calls.push(args);return {stdout:'ok\n'};};
  assert.deepEqual(await driverCommand('off',false,run),{state:'ok'});
  assert.deepEqual(await driverCommand('on',true,run),{state:'ok'});
  assert.deepEqual(calls,[['--driver-off-ru'],['--driver-on-en']]);
  for(const value of ['cancelled','error','untrusted','unsupported','anything']){
    const expected=value==='anything'?'error':value;
    assert.deepEqual(await driverCommand('off',false,async()=>({stdout:value+'\n'})),{state:expected});
  }
  assert.deepEqual(await driverCommand('on',false,async()=>{throw Error('x');}),{state:'error'});
  assert.deepEqual(await driverCommand('bogus',false,async()=>assert.fail('never runs')),{state:'error'});
});

test('force-off stops every grant before the helper and reports success only after the state flips',async()=>{
  const events=[];
  let state='enabled';
  const control=driverControl({
    confirm:async options=>{events.push(['confirm',options.buttons]);return true;},
    english:()=>false,enabled:()=>true,
    stopInputs:()=>events.push('stop'),
    settled:async()=>{await new Promise(r=>setTimeout(r,5));events.push('settled');},
    notify:value=>events.push(['notify',value]),
    state:async()=>state,
    command:async(action,en)=>{events.push(['command',action,en]);state=action==='off'?'disabled':'enabled';return {state:'ok'};}
  });
  assert.deepEqual(await control.run('state'),{state:'enabled'});
  const reply=await control.run('off');
  assert.deepEqual(reply,{state:'ok',driver:'disabled'});
  assert.deepEqual(events,[['confirm',['Отмена','Отключить']],'stop','settled',['command','off',false],['notify','disabled']]);
  events.length=0;
  const back=await control.run('on');
  assert.deepEqual(back,{state:'ok',driver:'enabled'});
  assert.deepEqual(events,[['confirm',['Отмена','Включить обратно']],['command','on',false],['notify','enabled']]);
});

test('driver switch refuses without consent, stays busy while pending and never trusts an unconfirmed result',async()=>{
  let state='enabled',confirmAnswer=false,stopped=0,commands=0,release;
  const control=driverControl({
    confirm:()=>confirmAnswer instanceof Promise?confirmAnswer:Promise.resolve(confirmAnswer),
    english:()=>true,enabled:()=>true,stopInputs:()=>stopped++,
    settled:async()=>{},notify(){},state:async()=>state,
    command:async()=>{commands++;return {state:'ok'};}
  });
  assert.deepEqual(await control.run('off'),{state:'cancelled',driver:'enabled'});
  assert.equal(stopped,0);assert.equal(commands,0);
  confirmAnswer=true;
  // Helper claims success, but the state did not change: report an error.
  assert.deepEqual(await control.run('off'),{state:'error',driver:'enabled'});
  // Already disabled is an idempotent success without a dialog.
  state='disabled';
  assert.deepEqual(await control.run('off'),{state:'ok',driver:'disabled'});
  // Unsupported host or invalid action.
  assert.deepEqual(await control.run('bogus'),{state:'error'});
  const disabled=driverControl({confirm:async()=>true,english:()=>false,enabled:()=>false,stopInputs(){},settled:async()=>{},notify(){},state:async()=>'enabled',command:async()=>{throw Error('no');}});
  assert.deepEqual(await disabled.run('off'),{state:'unsupported'});
  // Busy while a confirmation is open.
  confirmAnswer=new Promise(resolve=>{release=resolve;});
  state='enabled';
  const pending=control.run('off');
  assert.deepEqual(await control.run('off'),{state:'busy'});
  release(false);
  assert.deepEqual(await pending,{state:'cancelled',driver:'enabled'});
});

test('force-off cancels cleanly when the elevated helper is declined',async()=>{
  const control=driverControl({confirm:async()=>true,english:()=>false,enabled:()=>true,stopInputs(){},settled:async()=>{},notify(){},
    state:async()=>'enabled',command:async()=>({state:'cancelled'})});
  assert.deepEqual(await control.run('off'),{state:'cancelled',driver:'enabled'});
  const prompt=driverPrompt('off',false);
  assert.equal(prompt.defaultId,0);assert.equal(prompt.cancelId,0);
  assert(prompt.detail.includes('античит')===false&&prompt.detail.includes('USB/IP'));
});

test('the in-game overlay exposes the XInput off switch only to the host and only for current XInput grants',async()=>{
  const peer={gameRole:'host',peer:'guest',channel:'wire',phase:'active',slot:2,mode:'xbox',grant:'g1',xboxIndex:1};
  const state={game:{phase:'local'},sharing:true,peers:[peer],pairs:[],recovering:[]};
  const roster={names:new Map([['guest','Player']]),friends:[]};
  let calls=0,mode='sync';
  const model=panelModel({lobby:{roster:()=>roster,invite:()=>true},read:()=>state,
    driverOff:()=>{calls++;return mode==='sync'?true:Promise.resolve(true);}}, 'turn');
  let m=model.render();
  assert(m.xboxOff);
  assert.equal(model.command({op:'driverOff',id:m.xboxOff}),true);
  assert.equal(calls,1);
  assert.equal(model.command({op:'driverOff',id:m.xboxOff,extra:1}),false);
  assert.equal(model.command({op:'driverOff',id:'stale'}),false);
  // Promise-returning main flow resolves through the same bound reference.
  mode='async';
  const result=model.command({op:'driverOff',id:m.xboxOff});
  assert.equal(typeof result.then,'function');
  assert.equal(await result,true);
  // An ordinary pointer/keyboard grant does not show the XInput switch.
  state.peers=[{...peer,mode:'both',slot:2}];
  m=model.render();
  assert(!m.xboxOff);
  assert.equal(model.command({op:'driverOff',id:m.xboxOff||'x'}),false);
  // A non-XInput neighbour beside XInput does not break the switch, and a
  // new grant changes the bound reference so a stale click is rejected.
  state.peers=[peer,{...peer,peer:'other',channel:'wire2',grant:'g2',slot:3,mode:'xbox',xboxIndex:2}];
  m=model.render();
  const first=m.xboxOff;
  state.peers=[peer];
  model.render();
  assert.equal(model.command({op:'driverOff',id:first}),false);
});
