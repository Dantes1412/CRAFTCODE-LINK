import {language} from './locale.mjs';

// Local-only labels. Never render an IPC-provided error string, path or HTML.
const ERROR_TEXT={
  'no-report':['Нет сохранённого отчёта диагностики. Остановите запись и повторите попытку.','No saved diagnostic report. Stop recording and try again.'],
  'provider-unavailable':['Локальный CLI-агент не найден. Установите opencode или задайте CRAFTLINK_AI_DIAG_CMD.','Local CLI agent not found. Install opencode or set CRAFTLINK_AI_DIAG_CMD.'],
  'provider-failed':['CLI-агент завершился с ошибкой. Проверьте его настройки и повторите попытку.','The CLI agent failed. Check its setup and try again.'],
  timeout:['CLI-агент не ответил вовремя. Повторите попытку позже.','The CLI agent timed out. Try again later.'],
  'empty-response':['CLI-агент вернул пустой ответ. Повторите попытку.','The CLI agent returned an empty response. Try again.'],
  'busy-recording':['Дождитесь остановки записи диагностики и повторите попытку.','Wait for diagnostic recording to stop and try again.'],
  'report-busy':['Отчёт диагностики сейчас обновляется. Повторите попытку.','The diagnostic report is being updated. Try again.'],
  busy:['AI-анализ уже выполняется. Дождитесь завершения.','AI analysis is already running. Wait for it to finish.'],
  cooldown:['Повторный автоматический запуск для этого сбоя пока ограничен.','Automatic runs for this failure are temporarily rate-limited.'],
  'rate-limit':['Достигнут лимит автоматических запусков за час.','The hourly limit for automatic runs was reached.'],
  'auto-disabled':['Автоматический запуск при сбоях выключен.','Automatic runs on failures are off.'],
  storage:['Не удалось сохранить данные AI-диагностики. Проверьте доступ к диску.','Could not save AI diagnostic data. Check disk access.'],
  invalid:['Некорректная команда AI-диагностики.','Invalid AI diagnostics command.'],
  internal:['Не удалось выполнить AI-диагностику. Повторите попытку.','Could not run AI diagnostics. Try again.']
};
const UNAVAILABLE=[ 'AI-диагностика недоступна. Перезапустите LINK и повторите попытку.','AI diagnostics are unavailable. Restart LINK and try again.'];
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REPORT_RE=/^LINK_AI_\d{1,20}_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/;
const PROVIDERS=new Set(['opencode','omarchy','custom']);

function translate(t,ru,en){
  if(typeof t==='function')return t(ru,en);
  return language==='en'?en:ru;
}
function errorText(code,t){
  const item=Object.hasOwn(ERROR_TEXT,code)?ERROR_TEXT[code]:ERROR_TEXT.internal;
  return translate(t,item[0],item[1]);
}
function validStatus(value){
  return !!value&&typeof value==='object'&&typeof value.enabled==='boolean'&&typeof value.auto==='boolean'&&
    typeof value.running==='boolean'&&(value.provider===null||typeof value.provider==='string');
}

export function aiStatusText(status,{t}={}){
  if(!status||typeof status!=='object')return translate(t,'Проверяем состояние…','Checking status…');
  const parts=[];
  if(status.running)parts.push(translate(t,'AI-анализ выполняется…','Running AI analysis…'));
  else if(!status.enabled)parts.push(translate(t,'Локальный CLI-агент не найден: установите opencode или задайте CRAFTLINK_AI_DIAG_CMD.','Local CLI agent not found: install opencode or set CRAFTLINK_AI_DIAG_CMD.'));
  else parts.push(translate(t,'Готово','Ready'));
  if(typeof status.provider==='string'&&PROVIDERS.has(status.provider))parts.push(translate(t,'CLI: ','CLI: ')+status.provider);
  parts.push(status.auto?translate(t,'Автозапуск при сбоях: вкл','Run automatically on failures: on'):translate(t,'Автозапуск при сбоях: выкл','Run automatically on failures: off'));
  if(typeof status.lastError==='string'&&Object.hasOwn(ERROR_TEXT,status.lastError))parts.push(translate(t,'Последняя ошибка: ','Last error: ')+errorText(status.lastError,t));
  if(typeof status.lastCorrelationId==='string'&&UUID_RE.test(status.lastCorrelationId))parts.push('Correlation ID: '+status.lastCorrelationId);
  if(typeof status.lastReport==='string'&&REPORT_RE.test(status.lastReport))parts.push(translate(t,'Отчёт: ','Report: ')+status.lastReport);
  return parts.join(' · ');
}

export function bindAiDiagnostics($,api,{t,confirm}={}){
  const runBtn=$('aiDiagnosticRun'),autoBox=$('aiDiagnosticAuto'),statusEl=$('aiDiagnosticStatus');
  const outputEl=$('aiDiagnosticOutput'),copyBtn=$('aiDiagnosticCopy'),clearBtn=$('aiDiagnosticClear');
  let state=null,pending=false,saving=false,output='',notice='',noticeError=false,unreachable=false,serial=0;

  function setOutput(value){
    if(!outputEl)return;
    if(outputEl.tagName==='TEXTAREA'&&typeof outputEl.value==='string')outputEl.value=value;
    else outputEl.textContent=value;
    if('hidden' in outputEl||outputEl.hidden!==undefined)outputEl.hidden=!value;
  }
  function render(){
    const running=!!state?.running;
    if(autoBox){
      autoBox.checked=!!state?.auto;
      autoBox.disabled=pending||saving||!state||unreachable;
    }
    if(runBtn){
      runBtn.disabled=pending||saving||running||!state||unreachable;
      if(typeof runBtn.setAttribute==='function')runBtn.setAttribute('aria-busy',String(pending||running));
    }
    if(copyBtn)copyBtn.disabled=!output;
    if(clearBtn)clearBtn.disabled=!output;
    if(statusEl){
      let message,error=false;
      if(notice){message=notice;error=noticeError;}
      else if(unreachable){message=translate(t,UNAVAILABLE[0],UNAVAILABLE[1]);error=true;}
      else if(pending){message=translate(t,'AI-анализ выполняется…','Running AI analysis…');}
      else{message=aiStatusText(state,{t});error=!!state?.lastError&&!state?.running;}
      statusEl.textContent=message;
      statusEl.hidden=!message;
      if(typeof statusEl.setAttribute==='function'){
        statusEl.setAttribute('role','status');
        statusEl.setAttribute('aria-live','polite');
      }
      if(statusEl.classList)statusEl.classList.toggle('diagnostic-warning',error);
    }
  }
  async function loadStatus(keepNotice){
    const ticket=++serial;
    try{
      const next=await api.aiDiagnostics({op:'status'});
      if(ticket!==serial)return;
      if(!validStatus(next))throw Error('Invalid status');
      state=next;unreachable=false;
      if(!keepNotice){notice='';noticeError=false;}
    }catch{
      if(ticket===serial)unreachable=true;
    }finally{
      if(ticket===serial)render();
    }
  }
  async function refresh(){
    notice='';noticeError=false;
    await loadStatus(false);
    return state;
  }
  async function run(){
    if(pending||saving)return null;
    pending=true;notice='';noticeError=false;render();
    let result=null;
    try{
      result=await api.aiDiagnostics({op:'run',reason:'manual'});
      if(result&&result.ok===true){
        output=typeof result.report==='string'?result.report:'';
        setOutput(output);
        const parts=[translate(t,'Готово','Done')];
        if(result.truncated)parts.push(translate(t,'ответ обрезан','response truncated'));
        if(typeof result.correlationId==='string'&&UUID_RE.test(result.correlationId))parts.push('Correlation ID: '+result.correlationId);
        notice=parts.join(' · ');noticeError=false;
      }else{
        const code=result&&typeof result.error==='string'&&Object.hasOwn(ERROR_TEXT,result.error)?result.error:'internal';
        notice=errorText(code,t);noticeError=true;
      }
    }catch{
      unreachable=true;notice='';noticeError=false;
    }finally{
      pending=false;render();
      try{
        const next=await api.aiDiagnostics({op:'status'});
        if(validStatus(next)){state=next;unreachable=false;}
      }catch{}
      render();
    }
    return result;
  }
  async function toggleAuto(){
    if(saving||pending||!state||unreachable)return null;
    const desired=!!autoBox?.checked;
    const previous=state.auto;
    saving=true;notice='';noticeError=false;
    state={...state,auto:desired};
    render();
    let result=null;
    try{
      result=await api.aiDiagnostics({op:'settings',auto:desired});
      if(validStatus(result)&&result.ok!==false){
        state=result;unreachable=false;
        notice=desired?translate(t,'Автозапуск при сбоях включён.','Automatic runs on failures enabled.'):
          translate(t,'Автозапуск при сбоях выключен.','Automatic runs on failures disabled.');
        noticeError=false;
      }else{
        state={...state,auto:previous};
        const code=result&&typeof result.error==='string'&&Object.hasOwn(ERROR_TEXT,result.error)?result.error:'internal';
        notice=errorText(code,t);noticeError=true;
      }
    }catch{
      state={...state,auto:previous};unreachable=true;
    }finally{
      saving=false;render();
    }
    return result;
  }
  async function copy(){
    if(!output){
      notice=translate(t,'Нет отчёта для копирования.','There is no report to copy.');
      noticeError=true;render();return false;
    }
    let ok=false;
    try{
      if(typeof api.copyText==='function'){await api.copyText(output);ok=true;}
      else if(globalThis.navigator?.clipboard?.writeText){await globalThis.navigator.clipboard.writeText(output);ok=true;}
    }catch{}
    notice=ok?translate(t,'Отчёт скопирован.','Report copied.'):translate(t,'Не удалось скопировать отчёт.','Could not copy the report.');
    noticeError=!ok;render();
    return ok;
  }
  function clear(){
    output='';setOutput('');
    notice=translate(t,'Вывод очищен. Сохранённый файл отчёта остался на диске.','Output cleared. The saved report file remains on disk.');
    noticeError=false;
    render();
  }
  if(runBtn)runBtn.onclick=()=>{void run();};
  if(autoBox)autoBox.onchange=()=>{void toggleAuto();};
  if(copyBtn)copyBtn.onclick=()=>{void copy();};
  if(clearBtn)clearBtn.onclick=clear;
  void refresh();
  return {refresh,run,toggleAuto,copy,clear};
}
