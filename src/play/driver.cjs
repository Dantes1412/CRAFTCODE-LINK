'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {execFile}=require('node:child_process');
const helper=path.resolve(__dirname,'../../bin/link-play.exe');

// Read-only status of the reviewed XInput drivers. Never accepts a path,
// device or command from a renderer or a peer.
const states=new Set(['enabled','disabled','forced','absent','blocked']);
async function checkDriver(run=execFile){
  try{
    const {stdout}=await run(helper,['--driver-state'],{shell:false,windowsHide:true,timeout:8500,maxBuffer:32});
    const value=stdout.trim();
    return states.has(value)?value:'unsupported';
  }catch{return 'unsupported';}
}

// One explicit local action. The helper launches the pinned elevated
// component, which asks its own confirmation before switching the drivers.
async function driverCommand(action,en,run=execFile){
  if(action!=='off'&&action!=='on')return {state:'error'};
  try{
    const {stdout}=await run(helper,['--driver-'+action+'-'+(en?'en':'ru')],{shell:false,windowsHide:true,maxBuffer:32});
    const value=stdout.trim();
    return {state:['ok','cancelled','error','untrusted','unsupported'].includes(value)?value:'error'};
  }catch{return {state:'error'};}
}

// Linux has no driver switch or elevation prompt: the persistent marker file
// in userData only blocks new virtual gamepad offers until it is removed.
function linuxForced(markerPath){
  if(typeof markerPath!=='string'||!markerPath)return false;
  try{return fs.lstatSync(markerPath).isFile();}catch{return false;}
}

function writeMarker(markerPath){
  const directory=path.dirname(markerPath);
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const temporary=path.join(directory,`.xbox-disabled.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  let fd;
  try{
    fd=fs.openSync(temporary,'wx',0o600);
    fs.writeFileSync(fd,'off\n');
    fs.fsyncSync(fd);
    fs.closeSync(fd);fd=undefined;
    fs.renameSync(temporary,markerPath);
  }catch(error){
    if(fd!==undefined){try{fs.closeSync(fd);}catch{}}
    try{fs.unlinkSync(temporary);}catch{}
    throw error;
  }
}

function removeMarker(markerPath){
  try{fs.unlinkSync(markerPath);}
  catch(error){if(error?.code!=='ENOENT')throw error;}
}

function linuxState(markerPath,available){
  if(linuxForced(markerPath))return 'forced';
  try{
    const result=available();
    if(result?.ok)return 'enabled';
    if(result?.reason==='permission')return 'blocked';
    return 'absent';
  }catch{return 'absent';}
}

function driverPrompt(action,en,platform='win32'){
  const off=action==='off';
  if(platform==='linux'){
    return {
      type:'warning',
      title:en?'CRAFTCODE LINK · Virtual gamepad':'CRAFTCODE LINK · Виртуальный геймпад',
      message:off?(en?'Turn the virtual gamepads off?':'Отключить виртуальные геймпады?'):
        (en?'Turn the virtual gamepads back on?':'Включить виртуальные геймпады обратно?'),
      detail:off?(en?'Active virtual gamepads will be disconnected. New ones will not appear until you select Turn back on. No administrator rights are needed. The uinput kernel module is not removed; other apps keep their own virtual devices.':
          'Активные виртуальные геймпады будут отключены. Новые не появятся, пока вы не нажмёте «Включить обратно». Права администратора не нужны. Модуль ядра uinput не выгружается; виртуальные устройства других программ продолжат работать.'):
        (en?'LINK will be able to create virtual gamepads for guests again. No administrator rights are needed.':
          'LINK снова сможет создавать виртуальные геймпады для гостей. Права администратора не нужны.'),
      buttons:off?(en?['Cancel','Turn gamepads off']:['Отмена','Отключить геймпады']):
        (en?['Cancel','Turn back on']:['Отмена','Включить обратно']),
      defaultId:0,cancelId:0
    };
  }
  return {
    type:'warning',
    title:'CRAFTCODE LINK · XInput',
    message:off?(en?'Force-disable the XInput driver?':'Принудительно отключить драйвер XInput?'):
      (en?'Turn the XInput driver back on?':'Включить драйвер XInput обратно?'),
    detail:off?(en?'Active controllers will be disconnected. New ones will not appear until you select Turn back on. Windows will ask for administrator approval. Other apps that use USB/IP or ViGEmBus will also lose virtual devices.':
        'Активные геймпады будут отключены. Новые не появятся, пока вы не нажмёте «Включить обратно». Windows запросит права администратора. Другие программы, использующие USB/IP или ViGEmBus, тоже потеряют виртуальные устройства.'):
      (en?'Windows will expose the virtual controllers to the system again. Administrator approval is required.':
        'Windows снова покажет виртуальные геймпады системе. Понадобятся права администратора.'),
    buttons:off?(en?['Cancel','Turn off']:['Отмена','Отключить']):(en?['Cancel','Turn on']:['Отмена','Включить обратно']),
    defaultId:0,cancelId:0
  };
}

// Switching drivers stops every active grant first and waits for the
// helpers to confirm their devices are gone (bounded). Success is reported
// only after the native state was re-read and matches the requested one.
function driverControl({platform='win32',markerPath,available,confirm,english,enabled,stopInputs,settled,notify,state=checkDriver,command=driverCommand}){
  if(platform==='linux'){
    const probe=typeof available==='function'?available:require('../linux/input.cjs').available;
    const read=()=>linuxState(markerPath,probe);
    let pending=null;
    async function run(action){
      if(action==='state')return {state:read()};
      if(action!=='off'&&action!=='on')return {state:'error'};
      if(!enabled())return {state:'unsupported'};
      if(pending)return {state:'busy'};
      const task=pending=action;
      try{
        const before=read();
        if(action==='off'){
          if(before!=='enabled')return {state:'ok',driver:before};
          if(!await confirm(driverPrompt('off',english(),'linux')))return {state:'cancelled',driver:before};
          stopInputs?.();
          await settled?.();
          writeMarker(markerPath);
          const after=read();
          notify?.(after);
          return after==='forced'?{state:'ok',driver:'forced'}:{state:'error',driver:after};
        }
        if(before!=='forced')return {state:'ok',driver:before};
        if(!await confirm(driverPrompt('on',english(),'linux')))return {state:'cancelled',driver:'forced'};
        removeMarker(markerPath);
        const after=read();
        notify?.(after);
        return after==='forced'?{state:'error',driver:'forced'}:{state:'ok',driver:after};
      }catch{
        return {state:'error',driver:read()};
      }finally{if(pending===task)pending=null;}
    }
    return {run,busy:()=>!!pending};
  }
  let pending=null;
  async function run(action){
    if(action==='state')return {state:await state()};
    if(action!=='off'&&action!=='on')return {state:'error'};
    if(!enabled())return {state:'unsupported'};
    if(pending)return {state:'busy'};
    const task=pending=action;
    try{
      const before=await state();
      if(before==='unsupported')return {state:'unsupported'};
      if(action==='off'&&before==='absent')return {state:'ok',driver:before};
      if(action==='off'&&(before==='disabled'||before==='forced'))return {state:'ok',driver:before};
      if(action==='on'&&(before==='enabled'||before==='absent'))return {state:'ok',driver:before};
      if(action==='on'&&before==='blocked')return {state:'error',driver:before};
      if(!await confirm(driverPrompt(action,english())))return {state:'cancelled',driver:before};
      if(action==='off'){
        stopInputs?.();
        await settled?.();
      }
      const reply=await command(action,english());
      const after=await state();
      notify?.(after);
      if(reply.state==='cancelled')return {state:'cancelled',driver:after};
      // The re-read state decides: an accepted off may be recorded as a
      // pending driver-state change even if the helper reported a detail.
      const reached=action==='off'?(after==='disabled'||after==='forced'):after==='enabled';
      if(reached)return {state:'ok',driver:after};
      if(reply.state==='ok')return {state:'error',driver:after};
      return {state:reply.state,driver:after};
    }catch{return {state:'error',driver:await state().catch(()=>'unsupported')};}
    finally{if(pending===task)pending=null;}
  }
  return {run,busy:()=>!!pending};
}
module.exports={checkDriver,driverCommand,driverPrompt,driverControl,linuxForced};
