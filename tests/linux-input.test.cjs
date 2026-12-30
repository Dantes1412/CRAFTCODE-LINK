'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const path=require('node:path');
const linux=require('../src/linux/input.cjs');

const TARGET={window:11,process:22,thread:33,started:'444'};
const MISSING_HELPER=path.resolve(__dirname,'fixtures','no-such-link-input-helper');

function withHelperPath(value,run){
  const previous=process.env.CRAFTLINK_LINK_INPUT_HELPER;
  if(value===undefined)delete process.env.CRAFTLINK_LINK_INPUT_HELPER;
  else process.env.CRAFTLINK_LINK_INPUT_HELPER=value;
  try{return run();}
  finally{
    if(previous===undefined)delete process.env.CRAFTLINK_LINK_INPUT_HELPER;
    else process.env.CRAFTLINK_LINK_INPUT_HELPER=previous;
  }
}
async function withHelperPathAsync(value,run){
  const previous=process.env.CRAFTLINK_LINK_INPUT_HELPER;
  if(value===undefined)delete process.env.CRAFTLINK_LINK_INPUT_HELPER;
  else process.env.CRAFTLINK_LINK_INPUT_HELPER=value;
  try{return await run();}
  finally{
    if(previous===undefined)delete process.env.CRAFTLINK_LINK_INPUT_HELPER;
    else process.env.CRAFTLINK_LINK_INPUT_HELPER=previous;
  }
}

// Fake helper child: PassThrough stdin/stdout, synchronous line delivery, and
// automatic "neutral" + exit when the client destroys stdin (EOF cleanup).
function fakeSpawn(onRequest){
  const calls=[];
  function launch(file,args,options){
    const child=new EventEmitter();
    child.file=file;child.args=args;child.options=options;
    child.stdin=new PassThrough();
    child.stdout=new PassThrough();
    child.exitCode=null;
    child.killed=false;
    child.requests=[];
    child.kill=()=>{child.killed=true;};
    let buffer='';
    child.stdin.setEncoding('utf8');
    child.stdin.on('data',chunk=>{
      buffer+=chunk;
      while(buffer.includes('\n')){
        const at=buffer.indexOf('\n');
        const line=buffer.slice(0,at);
        buffer=buffer.slice(at+1);
        child.requests.push(line);
        if(onRequest)onRequest(line,child);
      }
    });
    child.say=(...lines)=>child.stdout.write(lines.join('\n')+'\n');
    child.finish=code=>{
      if(child.exitCode!==null)return;
      child.exitCode=code;
      child.emit('close',code);
    };
    child.stdin.once('close',()=>{
      if(child.exitCode!==null)return;
      child.say('neutral');
      child.finish(0);
    });
    calls.push({file,args,options,child});
    return child;
  }
  launch.calls=calls;
  return launch;
}

test('helperPath defaults to bin/linux/link-input and honors the env override',()=>{
  withHelperPath(undefined,()=>{
    assert.equal(linux.helperPath(),path.resolve(__dirname,'..','bin','linux','link-input'));
  });
  withHelperPath('custom/link-input',()=>{
    assert.equal(linux.helperPath(),path.resolve('custom/link-input'));
  });
});

test('available reports a missing helper without spawning',()=>{
  const result=withHelperPath(MISSING_HELPER,()=>linux.available());
  assert.deepEqual(result,{ok:false,reason:'helper-missing',path:MISSING_HELPER});
});

test('openLinuxDevice rejects invalid arguments before spawning',async()=>{
  const spawn=fakeSpawn(()=>assert.fail('must not spawn'));
  const signal=new AbortController().signal;
  const base={target:TARGET,mode:'pointer',slot:1,signal,lost(){},trackClose(){}};
  const aborted=new AbortController();
  aborted.abort();
  const cases=[
    {...base,target:null},
    {...base,target:{window:1,process:2,thread:3}},
    {...base,target:[]},
    {...base,signal:aborted.signal},
    {...base,signal:null},
    {...base,slot:0},
    {...base,slot:9},
    {...base,mode:'pad',slot:1},
    {...base,mode:'xbox',slot:1},
    {...base,xbox:true},
    {...base,mode:'actions',windowFrame:true},
    {...base,text:true},
    {...base,text:true,textStatus(){}},
    {...base,addressBar:true},
    {...base,extra:true},
  ];
  for(const args of cases){
    await assert.rejects(linux.openLinuxDevice(args,spawn),/invalid/);
  }
  assert.equal(spawn.calls.length,0);
});

test('openLinuxDevice rejects without spawning when the signal is already aborted',async()=>{
  const spawn=fakeSpawn(()=>assert.fail('must not spawn'));
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(linux.openLinuxDevice({target:TARGET,mode:'both',slot:2,signal:controller.signal,lost(){},trackClose(){}},spawn),/invalid/);
  assert.equal(spawn.calls.length,0);
});

test('pointer session sends target/setup, writes state and keys, and closes neutrally',async()=>{
  const controller=new AbortController();
  const lost=[];
  let barrier;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      assert.deepEqual(JSON.parse(child.requests[0]),TARGET);
      assert.deepEqual(JSON.parse(line),{mode:'pointer',slot:2,confirm:true});
      assert.deepEqual(child.args,[]);
      child.say('ready');
    }
  });
  const handle=await linux.openLinuxDevice({target:TARGET,mode:'pointer',slot:2,signal:controller.signal,lost:r=>lost.push(r),trackClose:p=>{barrier=p;}},spawn);
  const child=spawn.calls[0].child;
  assert.equal(child.file,linux.helperPath());
  assert.equal(child.options.shell,false);
  assert.deepEqual(child.options.stdio,['pipe','pipe','ignore']);
  assert.equal(handle.xboxIndex,undefined);
  assert.equal(typeof handle.close,'function');
  assert.equal(typeof handle.write,'function');
  assert.equal(typeof handle.key,'function');
  // Local protocol validation matches the Windows wrapper.
  assert.equal(handle.write([4,0,0]),false);
  assert.equal(handle.write([0,0]),false);
  assert.equal(handle.key([1024]),false);
  assert.equal(handle.key([2048,65]),false);
  // State frames and wheel commands are accepted in pointer mode.
  assert.equal(handle.write([1,100,200]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[1,100,200]);
  assert.equal(handle.write([0,100,200]),true);
  assert.equal(handle.key([4096,-1,100,200]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[4096,-1,100,200]);
  // Held acknowledgements must match the pending masks in order.
  child.say('held 1');
  child.say('held 0');
  handle.close();
  assert.equal(await barrier,true);
  assert.equal(child.exitCode,0);
  assert.deepEqual(lost,[]);
  // target + setup + two states + one wheel command.
  assert.equal(child.requests.length,5);
});

test('privilege before ready rejects and reports privilege to lost',async()=>{
  const controller=new AbortController();
  const lost=[];
  let barrier;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      child.say('privilege');
      child.finish(1);
    }
  });
  const opened=linux.openLinuxDevice({target:TARGET,mode:'actions',slot:1,signal:controller.signal,lost:r=>lost.push(r),trackClose:p=>{barrier=p;}},spawn);
  await assert.rejects(opened,/closed/);
  assert.equal(await barrier,false);
  assert.deepEqual(lost,['privilege']);
});

test('unexpected held acknowledgement is a terminal input failure',async()=>{
  const controller=new AbortController();
  const lost=[];
  let barrier;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length===2)child.say('ready');
  });
  const handle=await linux.openLinuxDevice({target:TARGET,mode:'both',slot:1,signal:controller.signal,lost:r=>lost.push(r),trackClose:p=>{barrier=p;}},spawn);
  const child=spawn.calls[0].child;
  assert.equal(handle.write([1,0,0]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[1,0,0]);
  child.say('held 2'); // helper must acknowledge the requested mask 1 first
  assert.equal(await barrier,false);
  assert.deepEqual(lost,['input']);
});

test('text mode accepts held states with edit bits stripped and text status lines',async()=>{
  const controller=new AbortController();
  const statuses=[];
  let barrier;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      assert.deepEqual(JSON.parse(line),{mode:'both',slot:3,confirm:true,text:true});
      child.say('ready');
    }
  });
  const handle=await linux.openLinuxDevice({target:TARGET,mode:'both',slot:3,signal:controller.signal,lost:r=>assert.fail('unexpected lost '+r),trackClose:p=>{barrier=p;},
    text:true,textStatus:blocked=>statuses.push(blocked)},spawn);
  const child=spawn.calls[0].child;
  child.say('text-unavailable');
  child.say('text-ready');
  assert.deepEqual(statuses,[true,false]);
  // Discrete lane: character and Escape are both allowed in "both" mode.
  assert.equal(handle.key([2048,65]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[2048,65]);
  assert.equal(handle.key([1024]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[1024]);
  // While typing, Space/Enter bits never reach the held state.
  assert.equal(handle.write([64|128,10,20]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[0,10,20]);
  assert.equal(handle.write([1,10,20]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[1,10,20]);
  child.say('held 1');
  handle.close();
  assert.equal(await barrier,true);
});

test('windowFrame acknowledgements accept requested/applied pairs',async()=>{
  const controller=new AbortController();
  const lost=[];
  let barrier;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      assert.deepEqual(JSON.parse(line),{mode:'both',slot:2,confirm:true,windowFrame:true});
      child.say('ready');
    }
  });
  const handle=await linux.openLinuxDevice({target:TARGET,mode:'both',slot:2,signal:controller.signal,lost:r=>lost.push(r),trackClose:p=>{barrier=p;},windowFrame:true},spawn);
  const child=spawn.calls[0].child;
  assert.equal(handle.write([5,100,200]),true);
  child.say('held 5 5');
  // Motion without a mask change needs no acknowledgement.
  assert.equal(handle.write([5,101,200]),true);
  // An applied mask that is not a subset of the request is rejected.
  assert.equal(handle.write([3,101,200]),true);
  child.say('held 3 7');
  assert.equal(await barrier,false);
  assert.deepEqual(lost,['input']);
});

test('xbox mode spawns a virtual pad and reads the ready xbox slot receipt',async()=>{
  const controller=new AbortController();
  let barrier;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      assert.deepEqual(JSON.parse(line),{mode:'pad',slot:3,virtualXbox:true,confirm:true});
      child.say('ready xbox 2');
    }
  });
  const handle=await linux.openLinuxDevice({target:TARGET,mode:'xbox',slot:3,signal:controller.signal,lost:r=>assert.fail('unexpected lost '+r),trackClose:p=>{barrier=p;},xbox:true},spawn);
  const child=spawn.calls[0].child;
  assert.equal(handle.xboxIndex,2);
  assert.equal(handle.write([0x1000,-32767,0,0,0,10,20]),true);
  assert.deepEqual(JSON.parse(child.requests.at(-1)),[0x1000,-32767,0,0,0,10,20]);
  assert.equal(handle.write([0,0,0]),false);
  assert.equal(handle.key([1024]),false);
  // Pad frames never use held acknowledgements.
  handle.close();
  assert.equal(await barrier,true);
  assert.equal(child.requests.length,3);
});

test('an unreleased status triggers the release pass before the close barrier resolves',async()=>{
  const controller=new AbortController();
  const lost=[];
  let barrier;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length!==2)return;
    const request=JSON.parse(line);
    if(request.mode==='both'){
      child.say('ready');
    }else if(request.mode==='release'){
      assert.deepEqual(request,{mode:'release',slot:1,held:1});
      child.say('neutral');
      child.finish(0);
    }else{
      assert.fail('unexpected mode '+request.mode);
    }
  });
  const handle=await linux.openLinuxDevice({target:TARGET,mode:'both',slot:1,signal:controller.signal,lost:r=>lost.push(r),trackClose:p=>{barrier=p;}},spawn);
  const child=spawn.calls[0].child;
  assert.equal(handle.write([1,0,0]),true);
  child.say('held 1');
  child.say('unreleased');
  child.finish(0);
  assert.equal(await barrier,true);
  assert.equal(spawn.calls.length,2);
  assert.deepEqual(lost,['device']);
});

test('openLinuxDevice reports device loss when the helper binary is missing',async()=>{
  await withHelperPathAsync(MISSING_HELPER,async()=>{
    const controller=new AbortController();
    const lost=[];
    let barrier;
    await assert.rejects(linux.openLinuxDevice({target:TARGET,mode:'pointer',slot:1,signal:controller.signal,lost:r=>lost.push(r),trackClose:p=>{barrier=p;}}),/closed/);
    assert.deepEqual(lost,['device']);
    assert.equal(await barrier,false);
  });
});

test('availableSeatsLinux returns turn only for a writable uinput helper',async()=>{
  const signal=new AbortController().signal;
  const spawn=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      assert.deepEqual(JSON.parse(child.requests[0]),TARGET);
      assert.deepEqual(JSON.parse(line),{mode:'seats',slot:1});
      child.say('turn');
      child.finish(0);
    }
  });
  assert.equal(await linux.availableSeatsLinux(TARGET,signal,spawn),'turn');

  const denied=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      child.say('privilege');
      child.finish(1);
    }
  });
  assert.equal(await linux.availableSeatsLinux(TARGET,signal,denied),null);

  const notTurn=fakeSpawn((line,child)=>{
    if(child.requests.length===2){
      child.say('unsupported');
      child.finish(0);
    }
  });
  assert.equal(await linux.availableSeatsLinux(TARGET,signal,notTurn),null);
  assert.equal(await linux.availableSeatsLinux({window:1},signal,spawn),null);

  const aborted=new AbortController();
  aborted.abort();
  assert.equal(await linux.availableSeatsLinux(TARGET,aborted.signal,spawn),null);

  // Missing helper with the real launcher: null without throwing.
  await withHelperPathAsync(MISSING_HELPER,async()=>{
    assert.equal(await linux.availableSeatsLinux(TARGET,signal),null);
  });
});
