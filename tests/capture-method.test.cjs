'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {GameCapture,resolveCaptureMethod}=require('../src/game-capture.cjs');

function setup(method='dxgi',{startDxgi=true}={}){
  const owner={window:55,process:22,thread:44,started:'134180035109452818'};
  const selection={together:true,token:'a',id:'window:55:0',owner};
  const frame={send:(...event)=>events.push(event)};
  const options={op:'start',token:'a',width:2560,height:1440,captureMethod:method};
  const events=[],calls=[],released=[],imports=[],sent=[];
  let deliver=null,current=true,committed=false,denied=false;
  const native={
    start(...args){const callback=args.pop();calls.push(['start',...args]);deliver=callback;return 1;},
    stop(){calls.push(['stop']);},
    resize(w,h){calls.push(['resize',w,h]);return 1;},
    release(id){released.push(id);},
  };
  if(startDxgi)native.startDxgi=function(...args){
    const callback=args.pop();calls.push(['dxgi',...args]);deliver=callback;return 1;
  };
  const textures={
    importSharedTexture(params){imports.push(params);return {...params,release(){this.done=true;}};},
    async sendSharedTexture(params,token){sent.push({params,token});},
  };
  const capture=new GameCapture({textures,inspect:async()=>owner,load:()=>native,
    authorized:(s,f,pending)=>current&&s===selection&&f===frame&&pending!==committed,
    commit(s){assert.equal(s,selection);committed=true;},
    deny(s){assert.equal(s,selection);denied=true;}});
  return {
    capture,frame,selection,owner,options,events,calls,released,imports,sent,native,
    deliver:(id)=>deliver&&deliver(id,2560,1440,Buffer.alloc(8)),
    fail:(code)=>deliver&&deliver(0,code,12),
    start:()=>capture.start(options,selection,frame),
    op:(op,extra)=>capture.command({op,token:'a',...extra}),
    get denied(){return denied;},
    expire(){current=false;},
  };
}

test('capture method resolves auto and WGC to WGC and accepts only explicit DXGI',()=>{
  for(const value of [undefined,null,'auto','wgc'])assert.equal(resolveCaptureMethod(value),'wgc');
  assert.equal(resolveCaptureMethod('dxgi'),'dxgi');
  for(const value of ['', 'WGC', 'dxgi-mode', 1, {}])assert.equal(resolveCaptureMethod(value),null);
});

test('Auto and WGC keep the original native entry point and argument order',async()=>{
  for(const method of ['auto','wgc','auto']){
    const f=setup(method,{startDxgi:true});
    assert.equal(await f.start(),true);
    assert.deepEqual(f.calls[0],['start',55,22,44,134180035109452818n,2560,1440]);
    assert.equal(f.op('stop'),true);
  }
  const invalid=setup('other');
  assert.equal(await invalid.start(),false);
  assert.equal(invalid.calls.length,0);
  assert.equal(invalid.events.length,0);
});

test('DXGI uses the separate startDxgi entry with the same owner verification',async()=>{
  const f=setup('dxgi');
  assert.equal(await f.start(),true);
  assert.deepEqual(f.calls[0],['dxgi',55,22,44,134180035109452818n,2560,1440]);
  assert.equal(f.op('resize',{width:1920,height:1080}),false);
  await f.deliver(7);
  assert.equal(f.imports[0].textureInfo.pixelFormat,'nv12');
  assert.equal(f.sent.length,1);
  assert.equal(f.op('ready'),true);
  assert.equal(f.op('resize',{width:1920,height:1080}),true);
  assert.deepEqual(f.calls.at(-1),['resize',1920,1080]);
  assert.equal(f.op('stop'),true);
});

test('a build without startDxgi reports the unavailable state without consuming consent',async()=>{
  const f=setup('dxgi',{startDxgi:false});
  assert.equal(await f.start(),false);
  assert.equal(f.calls.length,0);
  assert.equal(f.denied,false);
  assert.equal(f.capture.active,null);
  assert.deepEqual(f.events,[['craftlink:capture-error','a','dxgi',0x80004005]]);
});

test('DXGI startup and live failures report codes, and access denial consumes consent',async()=>{
  const unsupported=setup('dxgi');
  assert.equal(await unsupported.start(),true);
  unsupported.fail(0x887a0004);
  assert.deepEqual(unsupported.events,[
    ['craftlink:capture-error','a','dxgi',0x887a0004],
    ['craftlink:wgc-ended','a'],
  ]);
  assert.equal(unsupported.capture.active,null);
  assert.equal(unsupported.denied,false);
  assert.deepEqual(unsupported.calls.at(-1),['stop']);

  const denied=setup('dxgi');
  assert.equal(await denied.start(),true);
  denied.fail(0x80070005);
  assert.equal(denied.denied,true);
  assert.deepEqual(denied.events,[
    ['craftlink:capture-error','a','dxgi',0x80070005],
    ['craftlink:wgc-ended','a'],
  ]);

  const live=setup('dxgi');
  assert.equal(await live.start(),true);
  await live.deliver(9);
  assert.equal(live.op('ready'),true);
  live.fail(0x887a0026);
  assert.deepEqual(live.events,[
    ['craftlink:capture-error','a','dxgi',0x887a0026],
    ['craftlink:wgc-ended','a'],
  ]);
  assert.equal(live.capture.active,null);
});

test('renderer sends the selected capture method and forwards DXGI error details',async t=>{
  let receive;
  const mocks={
    window:{addEventListener(kind,fn){assert.equal(kind,'message');receive=fn;}},
    MediaStreamTrackGenerator:class {
      writable=new WritableStream();
      stop(){}
    },
    VideoFrame:class {
      displayWidth=1280;displayHeight=720;
      close(){}
    },
  };
  for(const [key,value] of Object.entries(mocks)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
    globalThis[key]=value;
  }
  const {captureGame}=await import('../src/renderer/game-capture.mjs?capture-method-errors');
  const sent=[],issues=[];
  const api={async gameCapture(request){
    sent.push(request);
    if(request.op==='start'){
      queueMicrotask(()=>{
        receive({source:window,data:{kind:'link-wgc',token:'dxgi-token',error:{method:'dxgi',code:0x887a0004}}});
        receive({source:window,data:{kind:'link-wgc',token:'dxgi-token',ended:true}});
      });
      return true;
    }
    return true;
  }};
  const result=await captureGame(api,'dxgi-token',{width:1280,height:720,captureMethod:'dxgi'},
    new AbortController().signal,()=>{},issue=>issues.push(issue));
  assert.equal(result,null);
  assert.equal(sent[0].op,'start');
  assert.equal(sent[0].captureMethod,'dxgi');
  assert.deepEqual(issues,[{method:'dxgi',code:0x887a0004}]);
});

test('capture method texts and stall hint are limited to WGC and manual choice',async()=>{
  const {normalizeCaptureMethod,captureErrorText,captureStalled,FREEZE_THRESHOLD_MS}=await import('../src/renderer/capture-method.mjs');
  assert.equal(normalizeCaptureMethod('dxgi'),'dxgi');
  assert.equal(normalizeCaptureMethod('unknown'),'auto');
  assert.match(captureErrorText(0x887a0004),/удалённый рабочий стол/);
  assert.match(captureErrorText(0x887a0022),/захватывают другие программы/);
  assert.match(captureErrorText(0x887a0026),/потерял доступ/);
  assert.match(captureErrorText(0x887a0028),/удалённого рабочего стола/);
  assert.match(captureErrorText(0x80070005),/защищённого рабочего стола/);
  assert.match(captureErrorText(0x80070032),/HDR/);
  assert.match(captureErrorText(0x887a0005),/Графическое устройство/);
  assert.match(captureErrorText(0x80004005),/недоступен/);
  const at=10_000;
  assert.equal(captureStalled({method:'wgc',frameAge:()=>FREEZE_THRESHOLD_MS-1},at),false);
  assert.equal(captureStalled({method:'wgc',frameAge:()=>FREEZE_THRESHOLD_MS},at),true);
  assert.equal(captureStalled({method:'dxgi',frameAge:()=>99_000},at),false);
});
