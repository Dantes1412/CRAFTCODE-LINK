'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const fsSync=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {randomUUID}=require('node:crypto');
const {createAIDiagnostics,redact,parseCommandLine}=require('../src/ai-diagnostics.cjs');
const reports=require('../src/diagnostic-reports/reports.cjs');
const contract=require('../src/diagnostic-reports/contract.cjs');

const OK_ANSWER='ROOT CAUSE: test cause\nEVIDENCE: test evidence\nSAFE NEXT STEPS: test step\nAUTO-FIX CANDIDATES: none';

async function tempProfile(t){
  const base=await fs.realpath(os.tmpdir());
  const dir=await fs.mkdtemp(path.join(base,'link-ai-test-'));
  t.after(async()=>{await fs.rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:25});});
  return dir;
}

function buildReport({leak='/home/alice/private/report 10.0.0.7'}={}){
  const sessionId=randomUUID(),instanceId=randomUUID();
  const base=Date.parse('2026-12-30T10:00:00.000Z');
  const rows=[];
  const push=(event,fields,mono)=>{
    const row={schemaVersion:1,eventId:randomUUID(),processInstanceId:instanceId,sessionId,
      tsUtc:new Date(base+rows.length*1000).toISOString(),monotonicMs:mono,seq:rows.length+1,severity:'info',
      event,category:contract.category(event),fields};
    assert.equal(contract.validEvent(row),true);
    rows.push(row);
  };
  push('diagnostics.started',{version:'0.9.1',platform:'linux',arch:'x64',osBuild:0,electron:'45.2.3',node:'26.0.0',maxBytes:1048576},0);
  push('diagnostics.marker',{markerKind:'AUDIO_ISSUE'},1000);
  push('ui.recovery',{state:'renderer',reason:'crashed'},2000);
  push('diagnostics.stopped',{complete:true,droppedEventCount:0,reason:'user'},3000);
  const lines=rows.map(row=>JSON.stringify(row)+'\n');
  // An invalid extra row and extra meta field try to smuggle secrets; the AI
  // summary must rebuild from the strict contract and ignore both.
  const smuggled={...rows[0],eventId:randomUUID(),seq:rows.length+1,event:'diagnostics.marker',category:'ui',fields:{markerKind:'AUDIO_ISSUE',leak}};
  assert.equal(contract.validEvent(smuggled),false);
  lines.push(JSON.stringify(smuggled)+'\n');
  const events=Buffer.from(lines.join(''));
  const summary=reports.eventSummary();
  for(const line of lines)summary.note(JSON.parse(line),Buffer.byteLength(line));
  const info={...summary.data,complete:true};
  const counts={};
  for(const row of rows)counts[row.event]=(counts[row.event]||0)+1;
  const meta={schemaVersion:1,sessionId,started:rows[0].tsUtc,ended:rows.at(-1).tsUtc,
    version:'0.9.1',platform:'linux',arch:'x64',osBuild:0,electron:'45.2.3',node:'26.0.0',maxBytes:1048576,
    categories:['app','ui'],note:leak,secret:'must-not-appear'};
  return {info,events,counts,meta};
}

function fakeReports(report){
  const calls={list:0,read:0};
  const record={name:`LINK_DIAG_1799999999999_${report.meta.sessionId}.jsonl`,started:1799999999999,id:report.meta.sessionId};
  return {
    calls,
    list:async()=>{calls.list++;return [record];},
    read:async(profile,item)=>{calls.read++;assert.equal(item.sha,undefined);return report;}
  };
}

function fakeSpawn(options={}){
  const calls=[];
  const spawn=(cmd,args,opts)=>{
    const child=new EventEmitter();
    child.stdout=new EventEmitter();
    child.stderr=new EventEmitter();
    child.kills=[];
    const call={cmd,args,options:opts,child,stdin:'',attached:null,attachedContent:null,attachedStat:null,attachError:null};
    calls.push(call);
    child.stdin={
      write(chunk){call.stdin+=String(chunk);},
      end(chunk){if(chunk!==undefined)call.stdin+=String(chunk);},
      on(){},once(){}
    };
    child.kill=signal=>{
      child.kills.push(signal);
      if(options.hang){if(signal==='SIGKILL')process.nextTick(()=>child.emit('close',null,'SIGKILL'));return true;}
      process.nextTick(()=>child.emit('close',null,signal));
      return true;
    };
    process.nextTick(async()=>{
      if(options.delay)await options.delay();
      if(options.error){child.emit('error',options.error);return;}
      if(options.hang)return;
      const index=args.indexOf('--file');
      if(index>=0){
        const file=args[index+1];
        call.attached=file;
        try{call.attachedContent=await fs.readFile(file,'utf8');call.attachedStat=await fs.stat(file);}catch(error){call.attachError=error;}
      }
      const stdout=typeof options.stdout==='function'?options.stdout(call):options.stdout??OK_ANSWER;
      if(Array.isArray(options.chunks)){
        for(const chunk of options.chunks)child.stdout.emit('data',Buffer.from(chunk));
      }else if(stdout)child.stdout.emit('data',Buffer.from(stdout));
      if(options.stderr)child.stderr.emit('data',Buffer.from(options.stderr));
      child.emit('close',options.code??0,null);
    });
    return child;
  };
  spawn.calls=calls;
  return spawn;
}

async function makeAI(t,overrides={}){
  const profile=overrides.profile||await tempProfile(t);
  const report=overrides.report===undefined?buildReport():overrides.report;
  const reportApi=overrides.reports||fakeReports(report);
  const spawn=overrides.spawn||fakeSpawn({stdout:overrides.stdout});
  const clock={value:overrides.start??1700000000000};
  const now=overrides.now||(()=>clock.value);
  const env=overrides.env||{PATH:'/usr/bin',HOME:'/home/tester',SECRET_TOKEN:'fixture-secret',DBUS_SESSION_BUS_ADDRESS:'unix:path=/run/user/1000/bus'};
  const which=overrides.which||(async command=>command==='opencode'?'/usr/bin/opencode':null);
  const ai=createAIDiagnostics({
    profile,appVersion:'0.9.1',reports:reportApi,spawn,now,platform:'linux',env,fixes:overrides.fixes||{},which,
    ...(overrides.options||{})
  });
  return {ai,profile,report,reportApi,spawn,clock};
}

test('redaction removes paths, IPs, emails, tokens and secrets without breaking timestamps',()=>{
  const jwt='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz0123456789';
  const input=[
    'posix=/home/alice/secret/file.txt users=/Users/carol/Documents/x tmp=/tmp/link/sock',
    'quoted="/home/alice/My Secret/file name.txt" single=\'/tmp/with space/log file\'',
    'win=C:\\Users\\Bob\\AppData\\Local\\CraftCode\\x.dat unc=\\\\fileserver\\share\\private\\log.txt',
    'ipv4=192.168.10.25 loop=127.0.0.1 ipv6=2001:db8::1 loop6=::1 mac=AA:BB:CC:DD:EE:FF',
    'mail=alice@example.com password=hunter2 token=abc123secret Bearer abc.def.ghi',
    `jwt=${jwt} key=sk-live1234567890 restore=CCF1:AbCdEf123456`,
    'json={"token":"jsonsecret123","password":"hunter2","api_key":"abc"}',
    'home=~/.config/CRAFTCODE LINK/private.json env=$HOME/.ssh/id_ed25519',
    'url=https://user:urlpass@example.org/path?access_token=querysecret',
    'time=2026-12-30T12:34:56.789Z'
  ].join('\n');
  const out=redact(input);
  for(const leak of ['/home/alice','My Secret','file name.txt','with space','/tmp/link','/Users/carol','/tmp/link','C:\\Users\\Bob','\\\\fileserver','192.168.10.25','127.0.0.1',
    '2001:db8::1','::1','AA:BB:CC:DD:EE:FF','alice@example.com','hunter2','abc123secret','abc.def.ghi',jwt,'sk-live1234567890','CCF1:AbCdEf123456',
    'jsonsecret123','~/.config','$HOME/.ssh','urlpass','querysecret']){
    assert(!out.includes(leak),`leaked ${leak}\n${out}`);
  }
  assert(out.includes('[REDACTED]'));
  assert(out.includes('2026-12-30T12:34:56.789Z'));
  assert(!redact('C:\\Users\\bob\\x /home/alice/y',{extra:['bob']}).includes('bob'));
  assert.equal(redact('Authorization: Bearer top-secret-value'),'Authorization: [REDACTED]');
  assert.equal(redact(null),'');
});

test('manual run sends only edited data through a temp file, redacts the answer and saves a 0600 report',async t=>{
  const stdout='ROOT CAUSE: audio pipeline stalled at /home/alice/private/audio.conf on 10.0.0.42\n'+
    'EVIDENCE: token=supersecret123 mail bob@example.com\nSAFE NEXT STEPS: restart capture\nAUTO-FIX CANDIDATES: none';
  const {ai,profile,spawn}=await makeAI(t,{stdout});
  const initial=await ai.command({op:'status'});
  assert.equal(initial.enabled,true);
  assert.equal(initial.provider,'opencode');
  assert.equal(initial.auto,false);
  assert.equal(initial.running,false);
  assert.equal(initial.lastCorrelationId,null);
  assert.equal(initial.lastError,null);
  assert.equal(initial.limits.cooldownMs,600000);
  assert.equal(initial.limits.maxPerHour,3);
  const result=await ai.command({op:'run',reason:'manual'});
  assert.equal(result.ok,true);
  assert.match(result.correlationId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(result.provider,'opencode');
  assert.equal(result.reasonCode,'manual');
  assert.equal(result.auto,false);
  assert.equal(result.saved,true);
  assert.equal(result.savedName,path.basename(result.savedName));
  assert.match(result.savedName,/^LINK_AI_\d+_[0-9a-f-]{36}\.md$/);
  assert.equal(result.truncated,false);
  assert.equal(spawn.calls.length,1);
  const call=spawn.calls[0];
  assert.equal(call.cmd,'opencode');
  assert.deepEqual(call.args.slice(0,6),['run','--format','default','--title','CRAFTCODE LINK AI diagnostics','--file']);
  assert.equal(call.args.length,8);
  assert(!call.args.includes('--auto'));
  assert.match(call.args[7],new RegExp(result.correlationId));
  assert(!call.args.slice(0,7).join(' ').includes('/home/alice'));
  assert.equal(call.options.shell,false);
  assert.equal(call.options.windowsHide,true);
  assert.equal(call.options.env.SECRET_TOKEN,undefined);
  assert.equal(call.options.env.DBUS_SESSION_BUS_ADDRESS,undefined);
  assert.equal(call.options.env.PATH,'/usr/bin');
  assert.ok(call.attached);
  assert(!call.attached.startsWith(profile+path.sep));
  assert.equal(call.attachError,null);
  assert.ok(call.attachedContent&&call.attachedContent.length>0);
  assert(call.attachedContent.includes(result.correlationId));
  for(const part of ['/home/alice/private/report','10.0.0.7','must-not-appear'])assert(!call.attachedContent.includes(part),`prompt leaked ${part}`);
  for(const part of ['ROOT CAUSE:','EVIDENCE:','SAFE NEXT STEPS:','AUTO-FIX CANDIDATES:','AUDIO_ISSUE','Correlation ID:'])assert(call.attachedContent.includes(part),`prompt missing ${part}`);
  assert.equal(fsSync.existsSync(call.attached),false,'temporary attachment must be removed');
  if(process.platform!=='win32')assert.equal(call.attachedStat.mode&0o777,0o600);
  assert(!result.report.includes('/home/alice'));
  assert(!result.report.includes('10.0.0.42'));
  assert(!result.report.includes('supersecret123'));
  assert(!result.report.includes('bob@example.com'));
  assert(result.report.includes('[REDACTED]'));
  assert(!JSON.stringify(result).includes(profile));
  const aiDir=path.join(profile,'reports','ai');
  const reportPath=path.join(aiDir,result.savedName);
  const saved=await fs.readFile(reportPath,'utf8');
  for(const part of [result.correlationId,'AUDIO_ISSUE','opencode','ROOT CAUSE:','## Summary','## AI response'])assert(saved.includes(part),`saved report missing ${part}`);
  for(const part of ['/home/alice','10.0.0.42','supersecret123','bob@example.com','10.0.0.7','must-not-appear'])assert(!saved.includes(part),`saved report leaked ${part}`);
  const contextPath=path.join(aiDir,`context-${result.correlationId}.txt`);
  const context=await fs.readFile(contextPath,'utf8');
  assert(context.includes(result.correlationId));
  assert(!context.includes('/home/alice'));
  assert(!context.includes('10.0.0.7'));
  assert(!context.includes('must-not-appear'));
  if(process.platform!=='win32'){
    assert.equal((await fs.stat(reportPath)).mode&0o777,0o600);
    assert.equal((await fs.stat(contextPath)).mode&0o777,0o600);
    assert.equal((await fs.stat(aiDir)).mode&0o777,0o700);
  }
  const status=await ai.command({op:'status'});
  assert.equal(status.lastCorrelationId,result.correlationId);
  assert.equal(status.lastReport,result.savedName);
  assert.equal(status.lastError,null);
  assert.equal(status.running,false);
});

test('provider timeout, spawn errors, nonzero exit and oversized output are bounded and redacted',async t=>{
  let run=await makeAI(t,{spawn:fakeSpawn({code:2,stderr:'fatal at /home/alice/secret 10.1.1.1 token=abc12345'})});
  let result=await run.ai.command({op:'run',reason:'manual'});
  assert.equal(result.ok,false);
  assert.equal(result.error,'provider-failed');
  assert.match(result.detail,/\[REDACTED\]/);
  for(const leak of ['/home/alice','10.1.1.1','abc12345'])assert(!result.detail.includes(leak));
  assert.equal((await run.ai.command({op:'status'})).lastError,'provider-failed');
  assert.deepEqual((await fs.readdir(path.join(run.profile,'reports','ai'))).filter(name=>name.startsWith('LINK_AI_')),[]);

  run=await makeAI(t,{spawn:fakeSpawn({error:Object.assign(new Error('spawn /home/alice/opencode ENOENT'),{code:'ENOENT'})})});
  result=await run.ai.command({op:'run',reason:'manual'});
  assert.equal(result.ok,false);
  assert.equal(result.error,'provider-failed');
  assert(!result.detail.includes('/home/alice'));

  const throwing=()=>{throw new Error('boom /home/alice/secret');};
  const throwingProfile=await tempProfile(t);
  const throwingAI=createAIDiagnostics({profile:throwingProfile,reports:fakeReports(buildReport()),spawn:throwing,platform:'linux',env:{PATH:'/usr/bin'},which:async()=>'/usr/bin/opencode'});
  result=await throwingAI.command({op:'run',reason:'manual'});
  assert.equal(result.ok,false);
  assert.equal(result.error,'provider-failed');
  assert(!result.detail.includes('/home/alice'));

  const hanging=fakeSpawn({hang:true});
  const timeoutProfile=await tempProfile(t);
  const timeoutAI=createAIDiagnostics({profile:timeoutProfile,reports:fakeReports(buildReport()),spawn:hanging,platform:'linux',env:{PATH:'/usr/bin'},which:async()=>'/usr/bin/opencode',timeoutMs:25,killGraceMs:10});
  result=await timeoutAI.command({op:'run',reason:'manual'});
  assert.equal(result.ok,false);
  assert.equal(result.error,'timeout');
  assert.deepEqual(hanging.calls[0].child.kills,['SIGTERM','SIGKILL']);

  const huge=fakeSpawn({stdout:'A'.repeat(5000)});
  const truncProfile=await tempProfile(t);
  const truncAI=createAIDiagnostics({profile:truncProfile,reports:fakeReports(buildReport()),spawn:huge,platform:'linux',env:{PATH:'/usr/bin'},which:async()=>'/usr/bin/opencode',maxOutputBytes:256});
  result=await truncAI.command({op:'run',reason:'manual'});
  assert.equal(result.ok,true);
  assert.equal(result.truncated,true);
  assert.ok(result.report.length<=256);
});

test('concurrent runs are single-flight and status reflects an active run',async t=>{
  const spawn=fakeSpawn({delay:()=>new Promise(resolve=>setTimeout(resolve,30)),stdout:OK_ANSWER});
  const {ai}=await makeAI(t,{spawn});
  const [first,second]=await Promise.all([
    ai.command({op:'run',reason:'manual'}),ai.command({op:'run',reason:'manual'})
  ]);
  assert.equal(spawn.calls.length,1);
  assert.equal(first.ok,true);
  assert.equal(second.ok,true);
  assert.equal(first.correlationId,second.correlationId);

  const spawn2=fakeSpawn({delay:()=>new Promise(resolve=>setTimeout(resolve,120)),stdout:OK_ANSWER});
  const secondRun=await makeAI(t,{spawn:spawn2});
  const pending=secondRun.ai.command({op:'run',reason:'manual'});
  let during=null;
  for(let i=0;i<60;i++){
    during=await secondRun.ai.command({op:'status'});
    if(during.running)break;
    await new Promise(resolve=>setTimeout(resolve,2));
  }
  assert.equal(during.running,true);
  const joined=await secondRun.ai.command({op:'run',reason:'manual'});
  const done=await pending;
  assert.equal(done.ok,true);
  assert.equal(joined.ok,true);
  assert.equal(spawn2.calls.length,1);
  assert.equal((await secondRun.ai.command({op:'status'})).running,false);
});

test('auto triggers use reason codes, per-code cooldown, hourly cap and honor auto off',async t=>{
  const spawn=fakeSpawn({stdout:OK_ANSWER});
  const {ai,clock}=await makeAI(t,{spawn,options:{cooldownMs:1000,maxPerHour:3}});
  assert.equal((await ai.command({op:'settings',auto:true})).auto,true);
  const marker={event:'diagnostics.marker',fields:{markerKind:'AUDIO_ISSUE'}};
  let result=await ai.observe(marker);
  assert.equal(result.ok,true);
  assert.equal(result.reasonCode,'AUDIO_ISSUE');
  assert.equal(result.auto,true);
  assert.equal(spawn.calls.length,1);
  result=await ai.observe(marker);
  assert.equal(result.ok,false);
  assert.equal(result.error,'cooldown');
  assert.equal(spawn.calls.length,1);
  clock.value+=999;
  assert.equal((await ai.observe(marker)).error,'cooldown');
  clock.value+=1;
  result=await ai.observe(marker);
  assert.equal(result.ok,true);
  assert.equal(spawn.calls.length,2);
  clock.value+=5000;
  assert.equal(await ai.observe({event:'diagnostics.marker',fields:{markerKind:'OTHER'}}),null);
  assert.equal(spawn.calls.length,2);
  clock.value+=1;
  result=await ai.observe({type:'window-recovery',state:'renderer',reason:'crashed'});
  assert.equal(result.ok,true);
  assert.equal(result.reasonCode,'RENDERER_CRASH');
  assert.equal(spawn.calls.length,3);
  clock.value+=1;
  result=await ai.observe({type:'window-recovery',state:'gpu',reason:'crashed'});
  assert.equal(result.ok,false);
  assert.equal(result.error,'rate-limit');
  assert.equal(spawn.calls.length,3);
  clock.value+=60*60*1000;
  result=await ai.observe({event:'play.grant.transition',fields:{slot:2,mode:'pad',from:'active',to:'paused',reason:'input'}});
  assert.equal(result.ok,true);
  assert.equal(result.reasonCode,'PLAY_INPUT');
  assert.equal(spawn.calls.length,4);
  clock.value+=60*60*1000;
  assert.equal(await ai.observe({type:'play-status',snapshot:{peers:[{slot:3,mode:'pad',phase:'active'}]}}),null);
  clock.value+=1000;
  result=await ai.observe({type:'play-status',snapshot:{peers:[],reason:'timeout'}});
  assert.equal(result.ok,true);
  assert.equal(result.reasonCode,'PLAY_TIMEOUT');
  assert.equal(spawn.calls.length,5);
  clock.value+=60*60*1000;
  result=await ai.observe({event:'ui.recovery',fields:{state:'unresponsive'}});
  assert.equal(result.ok,true);
  assert.equal(result.reasonCode,'UI_UNRESPONSIVE');
  assert.equal(spawn.calls.length,6);

  const spawnOff=fakeSpawn({stdout:OK_ANSWER});
  const off=await makeAI(t,{spawn:spawnOff});
  const saved=await off.ai.command({op:'settings',auto:false});
  assert.equal(saved.ok,true);
  assert.equal(saved.auto,false);
  const ignored=await off.ai.observe(marker);
  assert.equal(ignored.ok,false);
  assert.equal(ignored.error,'auto-disabled');
  assert.equal(spawnOff.calls.length,0);
});

test('auto-fix uses only the allowlist, has its own limits, catches errors and writes a redacted audit log',async t=>{
  const fixCalls=[];
  const fixes={
    AUDIO_ISSUE:{id:'restart-audio-capture',run:async context=>{fixCalls.push(['audio',context]);}},
    'PLAY_INPUT_*':{id:'release-play-inputs',run:async context=>{fixCalls.push(['input',context]);}},
    SCREEN_FROZEN:{id:'broken-fix',run:async()=>{throw new Error('fix failed at /home/alice/secret token=abc12345');}}
  };
  const spawn=fakeSpawn({stdout:OK_ANSWER});
  const {ai,profile,clock}=await makeAI(t,{spawn,fixes,options:{cooldownMs:100,maxPerHour:10,fixCooldownMs:10000,maxFixesPerHour:2}});
  assert.equal((await ai.command({op:'settings',auto:true})).auto,true);
  let result=await ai.observe({event:'diagnostics.marker',fields:{markerKind:'AUDIO_ISSUE'}});
  assert.equal(result.ok,true);
  assert.equal(fixCalls.length,1);
  assert.equal(fixCalls[0][0],'audio');
  assert.equal(fixCalls[0][1].reasonCode,'AUDIO_ISSUE');
  assert.equal(fixCalls[0][1].correlationId,result.correlationId);
  assert.deepEqual(result.fix,{action:'restart-audio-capture',result:'ok'});
  const auditPath=path.join(profile,'reports','ai','audit.jsonl');
  let lines=(await fs.readFile(auditPath,'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(lines.length,1);
  assert.equal(lines[0].correlationId,result.correlationId);
  assert.equal(lines[0].reasonCode,'AUDIO_ISSUE');
  assert.equal(lines[0].action,'restart-audio-capture');
  assert.equal(lines[0].result,'ok');
  assert.equal(lines[0].error,undefined);
  assert.ok(Number.isFinite(Date.parse(lines[0].ts)));
  if(process.platform!=='win32')assert.equal((await fs.stat(auditPath)).mode&0o777,0o600);
  const status=await ai.command({op:'status'});
  assert.deepEqual(status.lastAudit,lines[0]);

  clock.value+=200;
  result=await ai.observe({event:'diagnostics.marker',fields:{markerKind:'AUDIO_ISSUE'}});
  assert.equal(result.ok,true);
  assert.equal(fixCalls.length,1);
  assert.deepEqual(result.fix,{action:'restart-audio-capture',result:'rate-limited'});
  lines=(await fs.readFile(auditPath,'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(lines.length,2);
  assert.equal(lines.at(-1).result,'rate-limited');

  clock.value+=200;
  result=await ai.observe({event:'play.grant.transition',fields:{slot:2,mode:'pad',from:'active',to:'paused',reason:'input'}});
  assert.equal(result.ok,true);
  assert.equal(result.reasonCode,'PLAY_INPUT');
  assert.equal(fixCalls.length,2);
  assert.equal(fixCalls[1][0],'input');
  assert.deepEqual(result.fix,{action:'release-play-inputs',result:'ok'});

  clock.value+=200;
  result=await ai.observe({type:'diagnostics.marker',markerKind:'SCREEN_FROZEN'});
  assert.equal(result.ok,true);
  assert.equal(result.reasonCode,'SCREEN_FROZEN');
  assert.equal(fixCalls.length,2);
  assert.deepEqual(result.fix,{action:'broken-fix',result:'rate-limited'});

  // A fix that throws is caught, audited redacted, and analysis still runs.
  const spawnFail=fakeSpawn({stdout:OK_ANSWER});
  const failing=await makeAI(t,{spawn:spawnFail,fixes:{SCREEN_FROZEN:{id:'broken-fix',run:async()=>{
    throw new Error('fix failed at /home/alice/secret token=abc12345');
  }}},options:{fixCooldownMs:10000,maxFixesPerHour:1}});
  assert.equal((await failing.ai.command({op:'settings',auto:true})).auto,true);
  result=await failing.ai.observe({event:'diagnostics.marker',fields:{markerKind:'SCREEN_FROZEN'}});
  assert.equal(result.ok,true);
  assert.equal(result.fix.action,'broken-fix');
  assert.equal(result.fix.result,'failed');
  assert(result.fix.error.includes('[REDACTED]'));
  assert(!result.fix.error.includes('/home/alice'));
  assert(!result.fix.error.includes('abc12345'));
  const failingAudit=path.join(failing.profile,'reports','ai','audit.jsonl');
  const failingLines=(await fs.readFile(failingAudit,'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(failingLines.length,1);
  assert.equal(failingLines[0].result,'failed');
  const serialized=JSON.stringify(failingLines[0]);
  for(const leak of ['/home/alice','abc12345','alice'])assert(!serialized.includes(leak),`audit leaked ${leak}: ${serialized}`);
  assert.equal(spawnFail.calls.length,1);

  // No allowlist entry means no fix and no audit line for that reason.
  clock.value+=200;
  const beforeCount=(await fs.readFile(auditPath,'utf8')).trim().split('\n').length;
  result=await ai.observe({event:'diagnostics.marker',fields:{markerKind:'INPUT_STOPPED'}});
  assert.equal(result.ok,true);
  assert.equal(result.fix,undefined);
  assert.equal((await fs.readFile(auditPath,'utf8')).trim().split('\n').length,beforeCount);

  // Manual IPC never accepts arbitrary fix names; autoFix requires a known reason.
  const bad=await ai.command({op:'run',reason:'manual',fix:'evil'});
  assert.equal(bad.ok,false);
  assert.equal(bad.error,'invalid');
  const badFlag=await ai.command({op:'run',reason:'manual',autoFix:true});
  assert.equal(badFlag.ok,false);
  assert.equal(badFlag.error,'invalid');
  const manualFixes=[];
  const manual=await makeAI(t,{fixes:{AUDIO_ISSUE:{id:'restart-audio-capture',run:async()=>{manualFixes.push(1);}}}});
  const beforeManual=manual.spawn.calls.length;
  const explicit=await manual.ai.command({op:'run',reason:'AUDIO_ISSUE',autoFix:true});
  assert.equal(explicit.ok,true);
  assert.equal(explicit.fix.action,'restart-audio-capture');
  assert.equal(explicit.fix.result,'ok');
  assert.equal(manualFixes.length,1);
  assert.equal(manual.spawn.calls.length,beforeManual+1);
});

test('settings persist at 0600, load on restart, validate strictly and state survives restart',async t=>{
  const spawn=fakeSpawn({stdout:OK_ANSWER});
  const {ai,profile}=await makeAI(t,{spawn});
  const dir=path.join(profile,'reports','ai');
  let status=await ai.command({op:'status'});
  assert.equal(status.auto,false);
  assert.equal(status.enabled,true);
  assert.equal(status.provider,'opencode');
  assert.equal(status.providerPreference,'auto');
  for(const bad of [
    null,[],{op:'nope'},{op:'status',extra:1},{op:'run',reason:'EVIL'},
    {op:'run',reason:'manual',fix:'x'},{op:'run',reason:'manual',correlationId:'not-a-uuid'},
    {op:'run',reason:'manual',autoFix:'yes'},{op:'settings'},{op:'settings',auto:'yes'},
    {op:'settings',provider:'sh'},{op:'settings',auto:true,provider:'opencode',command:'rm -rf /'},
    {op:'settings',auto:true,extra:1}
  ]){
    const result=await ai.command(bad);
    assert.equal(result.ok,false,JSON.stringify(bad));
    assert.equal(result.error,'invalid',JSON.stringify(bad));
  }
  const updated=await ai.command({op:'settings',auto:false,provider:'opencode'});
  assert.equal(updated.ok,true);
  assert.equal(updated.auto,false);
  assert.equal(updated.provider,'opencode');
  assert.equal(updated.providerPreference,'opencode');
  assert.equal(updated.enabled,true);
  const settingsPath=path.join(dir,'settings.json');
  assert.deepEqual(JSON.parse(await fs.readFile(settingsPath,'utf8')),{auto:false,provider:'opencode'});
  if(process.platform!=='win32')assert.equal((await fs.stat(settingsPath)).mode&0o777,0o600);
  assert.equal((await ai.command({op:'settings',provider:'bad'})).error,'invalid');
  assert.deepEqual(JSON.parse(await fs.readFile(settingsPath,'utf8')),{auto:false,provider:'opencode'});

  const restarted=createAIDiagnostics({profile,reports:fakeReports(buildReport()),spawn:fakeSpawn({stdout:OK_ANSWER}),platform:'linux',env:{PATH:'/usr/bin'},which:async command=>command==='opencode'?'/usr/bin/opencode':null});
  const loaded=await restarted.command({op:'status'});
  assert.equal(loaded.auto,false);
  assert.equal(loaded.providerPreference,'opencode');
  assert.equal(loaded.provider,'opencode');
  assert.equal(loaded.enabled,true);
  const missing=await restarted.command({op:'settings',provider:'omarchy'});
  assert.equal(missing.ok,true);
  assert.equal(missing.providerPreference,'omarchy');
  assert.equal(missing.enabled,false);
  assert.equal(missing.provider,null);

  const clock={value:1700000000000};
  const spawnA=fakeSpawn({stdout:OK_ANSWER});
  const first=await makeAI(t,{spawn:spawnA,now:()=>clock.value,options:{cooldownMs:10000}});
  assert.equal((await first.ai.command({op:'settings',auto:true})).auto,true);
  const triggered=await first.ai.observe({event:'diagnostics.marker',fields:{markerKind:'AUDIO_ISSUE'}});
  assert.equal(triggered.ok,true);
  assert.equal(spawnA.calls.length,1);
  const statePath=path.join(first.profile,'reports','ai','state.json');
  if(process.platform!=='win32')assert.equal((await fs.stat(statePath)).mode&0o777,0o600);
  const spawnB=fakeSpawn({stdout:OK_ANSWER});
  const resumed=createAIDiagnostics({profile:first.profile,reports:fakeReports(buildReport()),spawn:spawnB,now:()=>clock.value+5000,platform:'linux',env:{PATH:'/usr/bin'},which:async()=>'/usr/bin/opencode',cooldownMs:10000,maxPerHour:3});
  const suppressed=await resumed.observe({event:'diagnostics.marker',fields:{markerKind:'AUDIO_ISSUE'}});
  assert.equal(suppressed.ok,false);
  assert.equal(suppressed.error,'cooldown');
  assert.equal(spawnB.calls.length,0);
  clock.value+=5000;
  const allowed=await resumed.observe({event:'diagnostics.marker',fields:{markerKind:'AUDIO_ISSUE'}});
  assert.equal(allowed.ok,true);
  assert.equal(spawnB.calls.length,1);
});

test('custom provider is parsed without a shell and receives the prompt via stdin',async t=>{
  const spawn=fakeSpawn({stdout:OK_ANSWER});
  const env={PATH:'/usr/bin',DBUS_SESSION_BUS_ADDRESS:'unix:path=/run/user/1000/bus',
    CRAFTLINK_AI_DIAG_CMD:'/opt/tools/my-agent --mode "safe check" --label \'a b\''};
  const {ai}=await makeAI(t,{spawn,env,which:async command=>command==='/opt/tools/my-agent'?'/opt/tools/my-agent':null});
  const status=await ai.command({op:'status'});
  assert.equal(status.provider,'custom');
  assert.equal(status.enabled,true);
  const result=await ai.command({op:'run',reason:'manual'});
  assert.equal(result.ok,true);
  assert.equal(result.provider,'custom');
  assert.equal(spawn.calls.length,1);
  const call=spawn.calls[0];
  assert.equal(call.cmd,'/opt/tools/my-agent');
  assert.deepEqual(call.args,['--mode','safe check','--label','a b']);
  assert.equal(call.options.shell,false);
  assert.equal(call.options.env.DBUS_SESSION_BUS_ADDRESS,undefined);
  assert.equal(call.options.env.CRAFTLINK_AI_DIAG_CMD,undefined);
  assert(call.stdin.includes(result.correlationId));
  assert(call.stdin.includes('ROOT CAUSE:'));
  assert(!call.stdin.includes('/home/alice'));
  assert(!call.stdin.includes('10.0.0.7'));
  assert.deepEqual(parseCommandLine('a "b c" d'),['a','b c','d']);
  assert.deepEqual(parseCommandLine('a "unterminated'),[]);
  assert.deepEqual(parseCommandLine('a\nb'),['a','b']);
});

test('a real DiagnosticsManager report is read through reports.cjs and analyzed',async t=>{
  const {DiagnosticsManager}=require('../src/diagnostic-reports/manager.cjs');
  const profile=await tempProfile(t);
  const manager=new DiagnosticsManager({profile,appVersion:'0.9.1',openDirectory:async()=>''});
  t.after(async()=>{await manager.close();});
  await manager.command({op:'start'});
  await manager.command({op:'marker',kind:'AUDIO_ISSUE'});
  await manager.command({op:'stop'});
  await manager.close();
  const spawn=fakeSpawn({stdout:OK_ANSWER});
  const ai=createAIDiagnostics({profile,appVersion:'0.9.1',spawn,platform:'linux',env:{PATH:'/usr/bin'},which:async()=>'/usr/bin/opencode'});
  const result=await ai.command({op:'run',reason:'manual'});
  assert.equal(result.ok,true);
  assert.equal(spawn.calls.length,1);
  const prompt=spawn.calls[0].attachedContent;
  assert(prompt.includes('AUDIO_ISSUE'));
  assert(prompt.includes('"complete": true'));
  assert(prompt.includes('diagnostics.started'));
  assert(prompt.includes('diagnostics.stopped'));
  assert(prompt.includes(result.correlationId));
  const saved=await fs.readFile(path.join(profile,'reports','ai',result.savedName),'utf8');
  assert(saved.includes(result.correlationId));
  assert(saved.includes('ROOT CAUSE: test cause'));
});

test('renderer helper binds controls, renders reports as text, toggles auto and copies safely',async t=>{
  const {bindAiDiagnostics,aiStatusText}=await import('../src/renderer/ai-diagnostics.mjs');
  const elements=new Map();
  const $=id=>{
    if(!elements.has(id))elements.set(id,{
      textContent:'',hidden:false,disabled:false,checked:false,
      classList:{toggles:[],toggle(name,value){this.toggles.push([name,value]);}},
      attrs:{},setAttribute(key,value){this.attrs[key]=String(value);},getAttribute(key){return this.attrs[key]??null;}
    });
    return elements.get(id);
  };
  const calls=[];
  let status={enabled:true,auto:true,provider:'opencode',running:false,lastCorrelationId:null,lastReport:null,lastError:null,limits:{cooldownMs:600000,maxPerHour:3}};
  const api={
    aiDiagnostics:async argument=>{
      calls.push(argument);
      if(argument.op==='status')return {...status};
      if(argument.op==='settings'){status={...status,auto:argument.auto};return {ok:true,...status};}
      if(argument.op==='run')return {ok:true,correlationId:'11111111-1111-4111-8111-111111111111',provider:'opencode',reasonCode:'manual',
        report:'<img src=x onerror=alert(1)> ROOT CAUSE: test',truncated:false,durationMs:12,saved:true,
        savedName:'LINK_AI_1_11111111-1111-4111-8111-111111111111.md'};
      throw Error('unexpected');
    },
    copied:[],
    async copyText(text){this.copied.push(text);}
  };
  const bound=bindAiDiagnostics($,api);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal($('aiDiagnosticAuto').checked,true);
  assert.match($('aiDiagnosticStatus').textContent,/opencode/);
  assert.equal($('aiDiagnosticRun').disabled,false);
  assert.equal($('aiDiagnosticStatus').attrs.role,'status');
  assert.equal($('aiDiagnosticOutput').textContent,'');

  // running status disables the run button
  const original=api.aiDiagnostics;
  api.aiDiagnostics=async()=>({...status,running:true});
  await bound.refresh();
  assert.equal($('aiDiagnosticRun').disabled,true);
  assert.match($('aiDiagnosticStatus').textContent,/выполняется|Running/);
  api.aiDiagnostics=original;
  await bound.refresh();
  assert.equal($('aiDiagnosticRun').disabled,false);

  const result=await bound.run();
  assert.equal(result.ok,true);
  assert(calls.some(call=>call.op==='run'&&call.reason==='manual'));
  assert.equal($('aiDiagnosticOutput').textContent,result.report);
  assert.equal($('aiDiagnosticOutput').innerHTML,undefined);
  assert.match($('aiDiagnosticStatus').textContent,/Correlation ID: 11111111-1111-4111-8111-111111111111/);
  assert.equal($('aiDiagnosticCopy').disabled,false);
  assert.equal(await bound.copy(),true);
  assert.deepEqual(api.copied,[result.report]);
  assert.match($('aiDiagnosticStatus').textContent,/скопирован|copied/i);

  $('aiDiagnosticAuto').checked=false;
  $('aiDiagnosticAuto').onchange();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert(calls.some(call=>call.op==='settings'&&call.auto===false));
  assert.equal($('aiDiagnosticAuto').checked,false);

  $('aiDiagnosticClear').onclick();
  assert.equal($('aiDiagnosticOutput').textContent,'');
  assert.equal($('aiDiagnosticCopy').disabled,true);

  api.aiDiagnostics=async argument=>argument.op==='status'?{...status,enabled:true,running:false}:{ok:false,error:'no-report',detail:'/home/alice/secret'};
  const failed=await bound.run();
  assert.equal(failed.ok,false);
  assert.match($('aiDiagnosticStatus').textContent,/Нет сохранённого отчёта|No saved diagnostic report/);
  assert(!$('aiDiagnosticStatus').textContent.includes('/home/alice'));
  assert(!$('aiDiagnosticStatus').textContent.includes('detail'));

  const safe=aiStatusText({enabled:true,auto:false,provider:'<img>',running:false,lastError:'<script>',lastCorrelationId:'../../etc/passwd',lastReport:'C:\\Users\\Alice\\x.md'});
  assert(!safe.includes('<img>'));
  assert(!safe.includes('<script>'));
  assert(!safe.includes('etc/passwd'));
  assert(!safe.includes('Alice'));
});
