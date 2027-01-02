'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {driverControl,driverPrompt,linuxForced}=require('../src/play/driver.cjs');

function tempDir(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'craftlink-driver-linux-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('Linux driver state is forced/enabled/blocked/absent from marker and uinput availability',async t=>{
  const dir=tempDir(t),markerPath=path.join(dir,'xbox-disabled');
  let available={ok:true,reason:'ready'},confirmCalls=0,commandCalls=0;
  const control=driverControl({platform:'linux',markerPath,available:()=>available,enabled:()=>true,
    english:()=>false,confirm:async()=>{confirmCalls++;return false;},stopInputs(){},settled:async()=>{},notify(){},
    state:async()=>{throw Error('Windows state must be ignored on Linux');},
    command:async()=>{commandCalls++;throw Error('Windows command must be ignored on Linux');}});
  assert.deepEqual(await control.run('state'),{state:'enabled'});
  available={ok:false,reason:'permission'};
  assert.deepEqual(await control.run('state'),{state:'blocked'});
  available={ok:false,reason:'helper-missing'};
  assert.deepEqual(await control.run('state'),{state:'absent'});
  available={ok:false,reason:'missing'};
  assert.deepEqual(await control.run('state'),{state:'absent'});
  available={ok:true,reason:'ready'};
  fs.writeFileSync(markerPath,'off\n');
  assert.deepEqual(await control.run('state'),{state:'forced'});
  assert.equal(linuxForced(markerPath),true);
  assert.equal(linuxForced(path.join(dir,'no-such-marker')),false);
  // Only a regular file is a marker; a directory at the same path is ignored.
  const asDir=path.join(dir,'dir-marker');
  fs.mkdirSync(asDir);
  const dirControl=driverControl({platform:'linux',markerPath:asDir,available:()=>({ok:true,reason:'ready'}),
    enabled:()=>true,confirm:async()=>true,english:()=>false,stopInputs(){},settled:async()=>{},notify(){}});
  assert.equal(linuxForced(asDir),false);
  assert.deepEqual(await dirControl.run('state'),{state:'enabled'});
  assert.equal(confirmCalls,0);assert.equal(commandCalls,0);
});

test('Linux off flow confirms, stops inputs, waits, writes a 0600 marker and verifies forced',async t=>{
  const dir=tempDir(t),markerPath=path.join(dir,'nested','xbox-disabled');
  const events=[];
  let markerAtStop,markerAtSettled,markerAtNotify,prompt;
  const control=driverControl({platform:'linux',markerPath,available:()=>({ok:true,reason:'ready'}),
    enabled:()=>true,english:()=>false,
    confirm:async options=>{events.push('confirm');prompt=options;return true;},
    stopInputs:()=>{events.push('stop');markerAtStop=fs.existsSync(markerPath);},
    settled:async()=>{events.push('settled');markerAtSettled=fs.existsSync(markerPath);},
    notify:state=>{events.push(['notify',state]);markerAtNotify=fs.existsSync(markerPath);}});
  assert.deepEqual(await control.run('off'),{state:'ok',driver:'forced'});
  assert.deepEqual(events,['confirm','stop','settled',['notify','forced']]);
  assert.equal(markerAtStop,false);
  assert.equal(markerAtSettled,false);
  assert.equal(markerAtNotify,true);
  assert.equal(prompt.title,'CRAFTCODE LINK · Виртуальный геймпад');
  assert.deepEqual(prompt.buttons,['Отмена','Отключить геймпады']);
  assert.equal(fs.readFileSync(markerPath,'utf8'),'off\n');
  if(process.platform!=='win32'){
    assert.equal(fs.statSync(markerPath).mode&0o777,0o600);
    assert.equal(fs.statSync(path.dirname(markerPath)).mode&0o777,0o700);
  }
  // No temporary file is left behind.
  assert.deepEqual(fs.readdirSync(path.dirname(markerPath)),['xbox-disabled']);
  // The marker survives a new controller instance ("restart").
  const restarted=driverControl({platform:'linux',markerPath,available:()=>({ok:true,reason:'ready'}),
    enabled:()=>true,english:()=>false,
    confirm:async()=>assert.fail('no dialog when already forced'),
    stopInputs:()=>assert.fail('no stop when already forced'),
    settled:async()=>assert.fail('no settle when already forced'),
    notify:()=>assert.fail('no notify when already forced')});
  assert.deepEqual(await restarted.run('state'),{state:'forced'});
  assert.deepEqual(await restarted.run('off'),{state:'ok',driver:'forced'});
});

test('Linux off is idempotent and never writes a marker when there is nothing to disable',async t=>{
  const dir=tempDir(t),markerPath=path.join(dir,'xbox-disabled');
  let available={ok:false,reason:'permission'},confirmCalls=0,stopCalls=0;
  const control=driverControl({platform:'linux',markerPath,available:()=>available,enabled:()=>true,
    english:()=>false,confirm:async()=>{confirmCalls++;return true;},stopInputs:()=>stopCalls++,
    settled:async()=>{},notify:()=>assert.fail('no notify without a state change')});
  assert.deepEqual(await control.run('off'),{state:'ok',driver:'blocked'});
  assert.equal(fs.existsSync(markerPath),false);
  available={ok:false,reason:'helper-missing'};
  assert.deepEqual(await control.run('off'),{state:'ok',driver:'absent'});
  assert.equal(fs.existsSync(markerPath),false);
  assert.equal(confirmCalls,0);assert.equal(stopCalls,0);
  const disabled=driverControl({platform:'linux',markerPath,available:()=>({ok:true,reason:'ready'}),
    enabled:()=>false,english:()=>false,confirm:async()=>assert.fail('no confirm'),
    stopInputs(){},settled:async()=>{},notify(){}});
  assert.deepEqual(await disabled.run('off'),{state:'unsupported'});
  assert.deepEqual(await disabled.run('on'),{state:'unsupported'});
  const active=driverControl({platform:'linux',markerPath,available:()=>({ok:true,reason:'ready'}),
    enabled:()=>true,english:()=>false,confirm:async()=>assert.fail('no confirm'),
    stopInputs(){},settled:async()=>{},notify(){}});
  assert.deepEqual(await active.run('bogus'),{state:'error'});
});

test('Linux on removes the marker after confirmation and reports the re-read state',async t=>{
  const dir=tempDir(t),markerPath=path.join(dir,'xbox-disabled');
  let available={ok:true,reason:'ready'},events=[],prompt;
  fs.writeFileSync(markerPath,'off\n');
  const make=options=>driverControl({platform:'linux',markerPath,available:()=>available,enabled:()=>true,
    english:()=>options.en,
    confirm:async promptOptions=>{prompt=promptOptions;events.push('confirm');return options.answer;},
    stopInputs:()=>assert.fail('on must not stop inputs'),
    settled:async()=>assert.fail('on must not wait'),
    notify:state=>events.push(['notify',state])});

  // Cancelled on keeps the marker and reports forced.
  let control=make({en:false,answer:false});
  assert.deepEqual(await control.run('state'),{state:'forced'});
  assert.deepEqual(await control.run('on'),{state:'cancelled',driver:'forced'});
  assert.equal(fs.existsSync(markerPath),true);
  assert.deepEqual(events,['confirm']);
  assert.equal(prompt.title,'CRAFTCODE LINK · Виртуальный геймпад');
  assert.deepEqual(prompt.buttons,['Отмена','Включить обратно']);

  // Confirmed on deletes the marker and reports enabled.
  events=[];control=make({en:false,answer:true});
  assert.deepEqual(await control.run('on'),{state:'ok',driver:'enabled'});
  assert.equal(fs.existsSync(markerPath),false);
  assert.deepEqual(events,['confirm',['notify','enabled']]);
  // Already enabled: idempotent success without a dialog.
  assert.deepEqual(await control.run('on'),{state:'ok',driver:'enabled'});
  assert.equal(events.length,2);

  // Rights were lost while disabled: the marker is still removed and blocked is reported.
  fs.writeFileSync(markerPath,'off\n');available={ok:false,reason:'permission'};
  events=[];control=make({en:true,answer:true});
  assert.deepEqual(await control.run('state'),{state:'forced'});
  assert.deepEqual(await control.run('on'),{state:'ok',driver:'blocked'});
  assert.equal(fs.existsSync(markerPath),false);
  assert.deepEqual(events,['confirm',['notify','blocked']]);
  assert.equal(prompt.buttons[0],'Cancel');assert.equal(prompt.buttons[1],'Turn back on');

  // On a blocked host, on is an idempotent success without a dialog.
  events=[];control=make({en:false,answer:true});
  assert.deepEqual(await control.run('on'),{state:'ok',driver:'blocked'});
  assert.deepEqual(events,[]);
});

test('Linux driver refuses concurrent actions and reports write failures without leaving temp files',async t=>{
  const dir=tempDir(t),markerPath=path.join(dir,'xbox-disabled');
  // Busy while a confirmation is open; cancel is clean and releases busy.
  const gate=Promise.withResolvers();
  const control=driverControl({platform:'linux',markerPath,available:()=>({ok:true,reason:'ready'}),enabled:()=>true,
    english:()=>true,confirm:()=>gate.promise,stopInputs(){},settled:async()=>{},notify(){}});
  const pending=control.run('off');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(control.busy(),true);
  assert.deepEqual(await control.run('off'),{state:'busy'});
  assert.deepEqual(await control.run('on'),{state:'busy'});
  gate.resolve(false);
  assert.deepEqual(await pending,{state:'cancelled',driver:'enabled'});
  assert.equal(control.busy(),false);
  assert.equal(fs.existsSync(markerPath),false);

  // Write failure: marker path is an existing directory; the temp file is cleaned up.
  const asDir=path.join(dir,'marker-directory');
  fs.mkdirSync(asDir);
  const failed=driverControl({platform:'linux',markerPath:asDir,available:()=>({ok:true,reason:'ready'}),
    enabled:()=>true,english:()=>false,confirm:async()=>true,stopInputs(){},settled:async()=>{},
    notify:()=>assert.fail('no notify on write failure')});
  assert.deepEqual(await failed.run('off'),{state:'error',driver:'enabled'});
  assert.deepEqual(fs.readdirSync(dir).sort(),['marker-directory']);

  // Write failure when a parent path component is a regular file.
  const blocker=path.join(dir,'blocker');
  fs.writeFileSync(blocker,'x');
  const badParent=driverControl({platform:'linux',markerPath:path.join(blocker,'xbox-disabled'),
    available:()=>({ok:true,reason:'ready'}),enabled:()=>true,english:()=>false,confirm:async()=>true,
    stopInputs(){},settled:async()=>{},notify:()=>assert.fail('no notify on write failure')});
  assert.deepEqual(await badParent.run('off'),{state:'error',driver:'enabled'});
  assert.equal(fs.readFileSync(blocker,'utf8'),'x');
});

test('Linux on reports deletion failures and treats a missing marker as already removed',async t=>{
  const dir=tempDir(t),markerPath=path.join(dir,'xbox-disabled');
  const original=fs.unlinkSync;
  const events=[];
  const make=()=>driverControl({platform:'linux',markerPath,available:()=>({ok:true,reason:'ready'}),
    enabled:()=>true,english:()=>false,confirm:async()=>true,stopInputs(){},settled:async()=>{},
    notify:state=>events.push(state)});
  fs.writeFileSync(markerPath,'off\n');
  fs.unlinkSync=file=>{
    if(file===markerPath){const error=new Error('denied');error.code='EACCES';throw error;}
    return original(file);
  };
  try{
    assert.deepEqual(await make().run('on'),{state:'error',driver:'forced'});
    assert.equal(fs.existsSync(markerPath),true);
    assert.deepEqual(events,[]);
  }finally{fs.unlinkSync=original;}

  // ENOENT during removal is not an error.
  fs.unlinkSync=file=>{
    if(file===markerPath){original(file);const error=new Error('gone');error.code='ENOENT';throw error;}
    return original(file);
  };
  try{
    assert.deepEqual(await make().run('on'),{state:'ok',driver:'enabled'});
    assert.equal(fs.existsSync(markerPath),false);
    assert.deepEqual(events,['enabled']);
  }finally{fs.unlinkSync=original;}
  assert.equal(fs.unlinkSync,original);
});

test('Linux driver prompts use neutral virtual gamepad text in RU and EN; Windows prompts stay unchanged',()=>{
  assert.deepEqual(driverPrompt('off',false,'linux'),{
    type:'warning',
    title:'CRAFTCODE LINK · Виртуальный геймпад',
    message:'Отключить виртуальные геймпады?',
    detail:'Активные виртуальные геймпады будут отключены. Новые не появятся, пока вы не нажмёте «Включить обратно». Права администратора не нужны. Модуль ядра uinput не выгружается; виртуальные устройства других программ продолжат работать.',
    buttons:['Отмена','Отключить геймпады'],defaultId:0,cancelId:0
  });
  assert.deepEqual(driverPrompt('on',false,'linux'),{
    type:'warning',
    title:'CRAFTCODE LINK · Виртуальный геймпад',
    message:'Включить виртуальные геймпады обратно?',
    detail:'LINK снова сможет создавать виртуальные геймпады для гостей. Права администратора не нужны.',
    buttons:['Отмена','Включить обратно'],defaultId:0,cancelId:0
  });
  assert.deepEqual(driverPrompt('off',true,'linux'),{
    type:'warning',
    title:'CRAFTCODE LINK · Virtual gamepad',
    message:'Turn the virtual gamepads off?',
    detail:'Active virtual gamepads will be disconnected. New ones will not appear until you select Turn back on. No administrator rights are needed. The uinput kernel module is not removed; other apps keep their own virtual devices.',
    buttons:['Cancel','Turn gamepads off'],defaultId:0,cancelId:0
  });
  assert.deepEqual(driverPrompt('on',true,'linux'),{
    type:'warning',
    title:'CRAFTCODE LINK · Virtual gamepad',
    message:'Turn the virtual gamepads back on?',
    detail:'LINK will be able to create virtual gamepads for guests again. No administrator rights are needed.',
    buttons:['Cancel','Turn back on'],defaultId:0,cancelId:0
  });
  // Linux prompts never mention UAC or Windows approval.
  for(const en of [false,true])for(const action of ['off','on']){
    const prompt=driverPrompt(action,en,'linux');
    assert.doesNotMatch(prompt.detail,/UAC|Windows/i);
  }

  const windowsOffRu={
    type:'warning',title:'CRAFTCODE LINK · XInput',
    message:'Принудительно отключить драйвер XInput?',
    detail:'Активные геймпады будут отключены. Новые не появятся, пока вы не нажмёте «Включить обратно». Windows запросит права администратора. Другие программы, использующие USB/IP или ViGEmBus, тоже потеряют виртуальные устройства.',
    buttons:['Отмена','Отключить'],defaultId:0,cancelId:0
  };
  const windowsOnEn={
    type:'warning',title:'CRAFTCODE LINK · XInput',
    message:'Turn the XInput driver back on?',
    detail:'Windows will expose the virtual controllers to the system again. Administrator approval is required.',
    buttons:['Cancel','Turn on'],defaultId:0,cancelId:0
  };
  assert.deepEqual(driverPrompt('off',false),windowsOffRu);
  assert.deepEqual(driverPrompt('off',false,'win32'),windowsOffRu);
  assert.deepEqual(driverPrompt('on',true),windowsOnEn);
  assert.deepEqual(driverPrompt('on',true,'win32'),windowsOnEn);
  assert.equal(driverPrompt('off',true,'win32').detail,'Active controllers will be disconnected. New ones will not appear until you select Turn back on. Windows will ask for administrator approval. Other apps that use USB/IP or ViGEmBus will also lose virtual devices.');
  assert.deepEqual(driverPrompt('off',true,'win32').buttons,['Cancel','Turn off']);
  assert.deepEqual(driverPrompt('on',false,'win32').buttons,['Отмена','Включить обратно']);
});
