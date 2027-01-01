// Only an explicit local choice can probe a system controller. A new
// recipient, seat, window or invitation always clears the host's approval.
export function xboxChoice({$,t,command,refresh,keys}){
  const box=$('playXbox'),consent=$('playXboxConsent'),retry=$('playXboxRetry');
  let current=null;
  const errors={
    'xbox-missing':t('Настройте XInput на этом ПК после звонка. Сейчас можно предложить клавиши.','Set up XInput on this PC after the call. You can offer keys for now.'),
    'xbox-untrusted':t('LINK не смог подтвердить версию драйвера. Подключение заблокировано.','LINK could not verify the driver version. Connection blocked.'),
    'xbox-disabled':t('Драйвер XInput отключён принудительно. Включите его в «Настройки → Геймпады».','The XInput driver is force-disabled. Turn it back on in Settings → Controllers.'),
    'unsupported':t('XInput недоступен для этого окна.','XInput is unavailable for this window.'),
    'offline':t('Другу нужна версия LINK с поддержкой XInput.','Your friend needs a version of LINK with XInput.'),
    'full':t('Свободных мест XInput нет. Отключите лишний геймпад или верните текущий ход.','No free XInput slots. Disconnect a spare controller or revoke the current turn.')
  };
  $('playXboxRow').querySelector('span').textContent=t('Разрешаю системный геймпад. Его ввод виден и другим приложениям.','Allow a system controller. Other apps can also receive its input.');
  retry.textContent=t('Проверить ещё раз','Check again');
  $('playXboxKeys').textContent=t('Через клавиши','Use keys');
  $('playXboxKeys').onclick=keys;
  consent.onchange=refresh;
  retry.onclick=()=>{reset();refresh();};
  function reset(){
    clearTimeout(current?.timer);
    current=null;consent.checked=false;box.hidden=true;
  }
  async function check(entry,token){
    const reply=await command({op:'controllerCheck',token});
    if(current!==entry)return;
    entry.state=reply?.state==='ready'&&!reply.free?'full':reply?.state||'unavailable';
    entry.free=entry.state==='ready'?reply.free:0;
    if(entry.state==='ready')entry.timer=setTimeout(()=>{
      if(current===entry){entry.state='expired';consent.checked=false;refresh();}
    },55000);
    refresh();
  }
  function update(token,candidate,slot){
    if(!token||!candidate||!slot){reset();return false;}
    const id=JSON.stringify([token,candidate.channel,candidate.request?.id,slot,!!candidate.xbox]);
    if(current?.id!==id){
      reset();
      current={id,state:candidate.xbox?'checking':'offline'};
      if(candidate.xbox)void check(current,token);
    }
    box.hidden=false;
    const {state}=current,ready=state==='ready';
    $('playXboxRow').hidden=!ready;
    $('playXboxSettings').hidden=!['xbox-missing','xbox-untrusted','xbox-unavailable','xbox-disabled'].includes(state);
    retry.hidden=ready||state==='checking'||state==='offline';
    const freeSlots=[1,2,4,8].filter(bit=>bit&(current.free||0)).length;
    $('playXboxStatus').textContent=ready?
      t('Свободно мест XInput: '+freeSlots+' из 4. Windows назначит номер XInput; он может отличаться от места P',
        'Free XInput slots: '+freeSlots+' of 4. Windows assigns the XInput number; it may differ from seat P')+slot+'.':
      state==='checking'?t('Проверяем XInput на этом ПК…','Checking XInput on this PC…'):
      state==='expired'?t('Проверьте свободные места ещё раз.','Check for free slots again.'):
      errors[state]||t('Не удалось проверить XInput.','XInput check failed.');
    return ready&&consent.checked;
  }
  return {reset,update};
}
