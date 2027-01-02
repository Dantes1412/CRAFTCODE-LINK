// Only an explicit local choice can probe a system controller. A new
// recipient, seat, window or invitation always clears the host's approval.
export function xboxChoice({$,t,command,refresh,keys,platform}){
  const box=$('playXbox'),consent=$('playXboxConsent'),retry=$('playXboxRetry');
  const isLinux=()=>(typeof platform==='function'?platform():platform)==='linux';
  let current=null;
  const errors={
    'xbox-missing':t('Настройте XInput на этом ПК после звонка. Сейчас можно предложить клавиши.','Set up XInput on this PC after the call. You can offer keys for now.'),
    'xbox-untrusted':t('LINK не смог подтвердить версию драйвера. Подключение заблокировано.','LINK could not verify the driver version. Connection blocked.'),
    'xbox-disabled':t('Драйвер XInput отключён принудительно. Включите его в «Настройки → Геймпады».','The XInput driver is force-disabled. Turn it back on in Settings → Controllers.'),
    'unsupported':t('XInput недоступен для этого окна.','XInput is unavailable for this window.'),
    'offline':t('Другу нужна версия LINK с поддержкой XInput.','Your friend needs a version of LINK with XInput.'),
    'full':t('Свободных мест XInput нет. Отключите лишний геймпад или верните текущий ход.','No free XInput slots. Disconnect a spare controller or revoke the current turn.')
  };
  const linuxErrors={
    'permission':t('Нет доступа к /dev/uinput. Добавьте правило udev uaccess (Настройки → Геймпады).','No access to /dev/uinput. Add the udev uaccess rule (Settings → Controllers).'),
    'xbox-missing':t('Хелпер link-input не найден. Проверьте установку LINK.','The link-input helper was not found. Check your LINK installation.'),
    'xbox-untrusted':t('LINK не смог подтвердить версию компонента. Подключение заблокировано.','LINK could not verify the component version. Connection blocked.'),
    'xbox-unavailable':t('Устройство /dev/uinput недоступно. Проверьте систему или установите LINK заново.','/dev/uinput is unavailable. Check the system or reinstall LINK.'),
    'xbox-disabled':t('Геймпады отключены принудительно. Включите их в Настройки → Геймпады.','Gamepads are force-disabled. Turn them back on in Settings → Controllers.'),
    'unsupported':t('Виртуальный геймпад недоступен для этого окна.','Virtual gamepad is unavailable for this window.'),
    'offline':t('Другу нужна версия LINK с поддержкой виртуального геймпада.','Your friend needs a version of LINK that supports virtual gamepads.'),
    'full':t('Свободных мест для геймпадов нет. Отключите лишний геймпад или верните текущий ход.','No free gamepad slots. Disconnect a spare controller or revoke the current turn.')
  };
  function applyPlatformText(){
    $('playXboxRow').querySelector('span').textContent=isLinux()?
      t('Разрешаю виртуальный геймпад. Его ввод виден и другим приложениям. Только для локальных игр без античита: в онлайн-играх с античитом использование может привести к блокировке или бану.','Allow a virtual controller. Other apps can also receive its input. For local games without anti-cheat only: using it in online games with anti-cheat may lead to a block or ban.'):
      t('Разрешаю виртуальный Xbox 360. Он виден системе и другим приложениям. Только для локальных игр без античита: в онлайн-играх с античитом использование может привести к блокировке или бану.','I allow a virtual Xbox 360 controller. It is visible to the system and other applications. For local games without anti-cheat only: using it in online games with anti-cheat may lead to a block or ban.');
  }
  applyPlatformText();
  retry.textContent=t('Проверить ещё раз','Check again');
  $('playXboxKeys').textContent=t('Через клавиши','Use keys');
  $('playXboxKeys').onclick=keys;
  consent.onchange=refresh;
  retry.onclick=()=>{reset();refresh();};
  function reset(){
    clearTimeout(current?.timer);
    current=null;consent.checked=false;box.hidden=true;
    applyPlatformText();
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
    applyPlatformText();
    if(!token||!candidate||!slot){reset();return false;}
    const id=JSON.stringify([token,candidate.channel,candidate.request?.id,slot,!!candidate.xbox]);
    if(current?.id!==id){
      reset();
      current={id,state:candidate.xbox?'checking':'offline'};
      if(candidate.xbox)void check(current,token);
    }
    box.hidden=false;
    const {state}=current,ready=state==='ready',linux=isLinux();
    $('playXboxRow').hidden=!ready;
    $('playXboxSettings').hidden=!['xbox-missing','xbox-untrusted','xbox-unavailable','xbox-disabled','permission'].includes(state);
    retry.hidden=ready||state==='checking'||state==='offline';
    const freeSlots=[1,2,4,8].filter(bit=>bit&(current.free||0)).length;
    $('playXboxStatus').textContent=ready?
      (linux?
        t('Свободно мест: '+freeSlots+' из 4. Игра увидит отдельный виртуальный геймпад.','Free slots: '+freeSlots+' of 4. The game will see a separate virtual controller.'):
        t('Свободно мест XInput: '+freeSlots+' из 4. Windows назначит номер XInput; он может отличаться от места P',
          'Free XInput slots: '+freeSlots+' of 4. Windows assigns the XInput number; it may differ from seat P')+slot+'.'):
      state==='checking'?(linux?
        t('Проверяем виртуальный геймпад…','Checking the virtual gamepad…'):
        t('Проверяем XInput на этом ПК…','Checking XInput on this PC…')):
      state==='expired'?t('Проверьте свободные места ещё раз.','Check for free slots again.'):
      (linux?linuxErrors:errors)[state]||(linux?
        t('Не удалось проверить виртуальный геймпад.','Could not check the virtual gamepad.'):
        t('Не удалось проверить XInput.','XInput check failed.'));
    return ready&&consent.checked;
  }
  return {reset,update};
}
