import {language} from './locale.mjs';
import {transferMeter} from './transfer-progress.mjs';
import {bindControllerTest} from './play-controller-test.mjs';

const t=(ru,en)=>language==='en'?en:ru;
const stages={
  check:t('Проверяем компоненты и места…','Checking components and slots…'),
  install:t('Настраиваем XInput…','Setting up XInput…'),
  repair:t('Восстанавливаем компоненты…','Repairing components…'),
  remove:t('Удаляем VIIPER…','Removing VIIPER…'),
  removeDriver:t('Удаляем компоненты и usbip-win2…','Removing components and usbip-win2…'),
  automatic:t('Настраиваем автоматический режим…','Setting up automatic mode…'),
  compatible:t('Возвращаем совместимый режим…','Restoring compatible mode…'),
  apps:t('Открываем параметры Windows…','Opening Windows Settings…'),
  download:t('Загружаем компоненты…','Downloading components…'),
  prepare:t('Готовим компоненты для Windows…','Preparing components for Windows…'),
  cancel:t('Отменяем загрузку…','Cancelling download…')
};
const driverStates={
  enabled:t('Драйвер XInput включён. Виртуальные геймпады доступны приложениям.','The XInput driver is on. Virtual controllers are available to apps.'),
  disabled:t('Драйвер XInput отключён принудительно. Виртуальные геймпады не появятся, пока вы не включите его обратно.','The XInput driver is force-disabled. Virtual controllers will not appear until you turn it back on.'),
  forced:t('Драйвер XInput отключён принудительно. Виртуальные геймпады не появятся, пока вы не включите его обратно.','The XInput driver is force-disabled. Virtual controllers will not appear until you turn it back on.'),
  absent:t('Виртуальные драйверы XInput на этом ПК не найдены.','No virtual XInput drivers were found on this PC.'),
  blocked:t('Не удалось подтвердить состояние драйвера XInput.','Could not verify the XInput driver state.'),
  unsupported:t('Управление драйвером доступно в LINK Playtest на ПК x64 с Windows 10 версии 1903 или новее.','Driver control requires LINK Playtest on an x64 PC running Windows 10 version 1903 or later.')
};
const messages={
  ready:t('Компоненты готовы','Components ready'),
  missing:t('Нужна настройка','Setup required'),
  disabled:t('Драйвер XInput отключён. Включите его обратно.','The XInput driver is disabled. Turn it back on.'),
  untrusted:t('Не удалось подтвердить версию компонента.','Could not verify a component version.'),
  unsupported:t('Настройка доступна в LINK Playtest на ПК x64 с Windows 10 версии 1903 или новее.','Setup requires LINK Playtest on an x64 PC running Windows 10 version 1903 or later.'),
  busy:t('Завершите звонок, игровую LAN и передачу файлов. Повторите проверку.','Finish calls, Game LAN sessions and file transfers, then check again.'),
  offline:t('При текущих настройках сети загрузка с GitHub недоступна. Можно играть через клавиши.','Current network settings block downloads from GitHub. You can still play using keys.'),
  cancelled:t('Действие отменено.','Action cancelled.'),
  download:t('Загрузка не удалась. Проверьте подключение и повторите попытку.','Download failed. Check your connection and try again.'),
  setup:t('Установка не завершена. Проверьте компоненты ещё раз.','Setup incomplete. Check the components again.'),
  error:t('Не удалось выполнить действие. Повторите проверку.','Could not complete the action. Check again.'),
  removed:t('VIIPER удалён из LINK.','VIIPER removed from LINK.'),
  'removed-all':t('Компоненты LINK и usbip-win2 удалены. Если ViGEmBus не нужен другим программам, удалите его в «Приложения Windows».','LINK components and usbip-win2 removed. If no other app needs ViGEmBus, uninstall it in Windows apps.'),
  'removed-partial':t('Компоненты LINK удалены, но usbip-win2 был отключён, поэтому полное удаление драйвера не подтверждено. Перезагрузите Windows и проверьте компоненты ещё раз.','LINK components were removed, but usbip-win2 was disabled, so full driver removal could not be confirmed. Restart Windows and check the components again.'),
  forced:t('Сначала включите драйвер XInput обратно: принудительное отключение ещё действует.','Turn the XInput driver back on first: force-disable is still active.'),
  apps:t('После изменения драйвера снова проверьте XInput.','Check XInput again after changing the driver.'),
  restart:t('Перезагрузите Windows и снова проверьте XInput.','Restart Windows, then check XInput again.'),
  protected:t('Закройте защищённую игру и повторите проверку.','Close the protected game and check again.'),
  privilege:t('Перезапустите LINK без прав администратора.','Restart LINK without administrator privileges.'),
  blocked:t('Не удалось подтвердить состояние драйвера или совместимость. Проверьте ещё раз.','Could not confirm the driver state or compatibility. Check again.')
};
const components={
  ready:t('Установлен','Installed'),missing:t('Не установлен','Missing'),
  disabled:t('Отключён','Disabled'),
  untrusted:t('Не проверен','Unverified'),unknown:t('Нет данных','Unknown')
};
const powerStates={
  enabled:t('Драйвер включён. В совместимом режиме LINK его не отключает.','Driver enabled. In Compatible mode LINK leaves it enabled.'),
  sleeping:t('Драйвер в режиме сна. Проверка XInput не включает его.','Driver asleep. Checking XInput does not wake it.'),
  busy:t('Драйвер оставлен включённым. Есть другие подключения или не удалось подтвердить, что он свободен.','Driver left enabled. Other connections are active or LINK could not confirm the driver is idle.'),
  blocked:t('Управление недоступно. Возможно, драйвер отключён вручную. LINK не будет включать или заменять его.','Driver control unavailable. The driver may have been disabled manually. LINK will not enable or replace it.'),
  unsupported:t('Автоматический режим на этом ПК недоступен.','Automatic mode is unavailable on this PC.')
};
const automaticHint=t(
  'Выбирайте «Автоматический», только если USB/IP на этом ПК использует один LINK. Windows один раз запросит права администратора для установки отдельного компонента. Он запускается по требованию, включает драйвер для геймпада и отключает при подтверждённом простое.',
  'Choose Automatic only if LINK is the only app using USB/IP on this PC. Windows requests administrator approval once to install a separate component. It runs on demand, enabling the driver for the controller and disabling it only when confirmed idle.'
);
const compatibleHint=t(
  'Перед удалением VIIPER выберите «Совместимый». После подтверждения Windows удалит компонент управления. LINK включит драйвер, только если сам его отключил. Общий драйвер останется в Windows.',
  'Choose Compatible before removing VIIPER. After confirmation, Windows removes the control component. LINK only re-enables a driver it disabled itself. The shared driver stays installed.'
);

// Each set bit denotes a free Windows XInput slot, independent of LINK seats.
function slotSummary(mask){
  if(!Number.isInteger(mask)||mask<0||mask>15)return '';
  if(!mask)return t('Все 4 места заняты. Отсоедините лишний геймпад.','All 4 slots in use. Disconnect a spare controller.');
  const count=[1,2,4,8].filter(bit=>bit&mask).length;
  return t('Свободно '+count+' из 4 мест XInput',count+' of 4 XInput slots free');
}

export function bindPlayAdapter($,api,inCall,platform){
  const isLinux=()=>(typeof platform==='function'?platform():platform)==='linux';
  const stopTest=bindControllerTest($,t);
  const panel=$('pref-controllers'),status=$('adapterStatus'),slots=$('adapterSlots');
  const virtualPadCard=$('virtualPadCard'),virtualPadStatus=$('virtualPadStatus'),
    virtualPadCheck=$('virtualPadCheck'),virtualPadToggle=$('virtualPadToggle');
  const windowsAdapter=$('adapterWindows');
  function applyPlatform(){
    const linux=isLinux();
    if(windowsAdapter)windowsAdapter.hidden=linux;
    if(virtualPadCard)virtualPadCard.hidden=!linux;
    return linux;
  }
  const buttons={check:$('adapterCheck'),install:$('adapterInstall'),repair:$('adapterRepair'),remove:$('adapterRemove'),removeDriver:$('adapterRemoveAll'),apps:$('adapterApps'),
    compatible:$('adapterCompatible'),automatic:$('adapterAutomatic')};
  const driverStatus=$('xinputDriverStatus'),driverToggle=$('xinputDriverToggle');
  const download=$('adapterDownload'),cancel=$('adapterCancel');
  let driverState='',driverPending=false,driverError=false;
  const xinputCard=$('xinputSettingCard'),xinputBox=$('xinputEnabled'),xinputStatus=$('xinputEnabledStatus');
  const xinputAvailable=typeof api.playXinput==='function';
  let xinputEnabled=false,xinputPending=false,xinputNotice='';
  const infoCard=$('adapterInfoCard'),infoRows=$('adapterInfoRows'),infoButton=$('adapterInfoCheck');
  const infoAvailable=typeof api.playAdapterInfo==='function';
  let info=null,infoPending=false;
  if(xinputCard)xinputCard.hidden=!xinputAvailable;
  if(infoCard)infoCard.hidden=!infoAvailable;
  if(infoButton)infoButton.textContent=t('Проверить ещё раз','Check again');
  function drawXinput(){
    if(!xinputCard||!xinputAvailable)return;
    xinputCard.hidden=false;
    xinputBox.checked=xinputEnabled;
    xinputBox.disabled=xinputPending||!!pending;
    xinputStatus.textContent=xinputNotice||(xinputEnabled?
      t('XInput включён. Виртуальный Xbox 360 доступен системе, пока идёт ход.','XInput is on. The virtual Xbox 360 is visible to the system during a turn.'):
      t('XInput выключен. Виртуальные геймпады не предлагаются.','XInput is off. Virtual controllers are not offered.'));
    xinputStatus.dataset.state=xinputNotice?'error':xinputEnabled?'on':'off';
  }
  async function refreshXinput(){
    if(!xinputAvailable)return;
    try{
      const reply=await api.playXinput({op:'get'});
      if(reply?.state==='ok'&&typeof reply.enabled==='boolean')xinputEnabled=reply.enabled;
    }catch{}
    drawXinput();
  }
  if(xinputBox)xinputBox.onchange=async()=>{
    if(xinputPending||!xinputAvailable)return;
    const next=xinputBox.checked;
    xinputPending=true;xinputNotice='';drawXinput();
    try{
      const reply=await api.playXinput({op:'set',enabled:next});
      if(reply?.state==='ok'&&typeof reply.enabled==='boolean'){xinputEnabled=reply.enabled;xinputNotice='';}
      else if(reply?.state==='active'){
        xinputEnabled=reply.enabled===true;xinputBox.checked=xinputEnabled;
        xinputNotice=t('Сначала отзовите управление: активные геймпады XInput ещё работают.','Revoke control first: active XInput controllers are still running.');
      }else xinputNotice=t('Не удалось изменить настройку XInput. Повторите попытку.','Could not change the XInput setting. Try again.');
    }catch{xinputNotice=t('Не удалось изменить настройку XInput. Повторите попытку.','Could not change the XInput setting. Try again.');}
    finally{xinputPending=false;drawXinput();draw();}
  };
  function drawInfo(){
    if(!infoCard||!infoAvailable)return;
    infoCard.hidden=false;
    infoRows.replaceChildren();
    if(!info){
      const line=document.createElement('p');
      line.textContent=infoPending?t('Проверяем компоненты и версии…','Checking components and versions…'):t('Нет данных о компонентах.','No component data.');
      infoRows.append(line);return;
    }
    if(info.supported===false){
      const line=document.createElement('p');
      line.textContent=t('Подробные сведения о компонентах доступны только в LINK Playtest на Windows x64.','Detailed component information is available only in LINK Playtest on Windows x64.');
      infoRows.append(line);return;
    }
    const text=value=>typeof value==='string'&&value.length<=1024?value:'';
    const backend=info.backend==='viiper'?'VIIPER + usbip-win2':info.backend==='vigembus'?
      t('ViGEmBus (совместимый)','ViGEmBus (compatible)'):t('Не обнаружен','Not detected');
    const drivers={
      enabled:t('Включён','Enabled'),disabled:t('Отключён','Disabled'),forced:t('Отключён принудительно','Force-disabled'),
      absent:t('Не найден','Not found'),blocked:t('Состояние не подтверждено','State not confirmed'),unsupported:t('Недоступно','Unavailable')
    };
    const powerLabels={enabled:t('включён','enabled'),sleeping:t('сон','asleep'),busy:t('занят','busy'),blocked:t('не подтверждён','not confirmed'),unsupported:t('недоступно','unavailable')};
    const add=(label,value)=>{
      const row=document.createElement('p'),strong=document.createElement('strong');
      strong.textContent=label+': ';row.append(strong,document.createTextNode(String(value)));infoRows.append(row);
    };
    const state=value=>Object.hasOwn(components,value)?components[value]:components.unknown;
    const versions=info.versions&&typeof info.versions==='object'?info.versions:{};
    const paths=info.paths&&typeof info.paths==='object'?info.paths:{};
    add(t('Backend','Backend'),backend);
    add('VIIPER',state(info.viiper)+(text(versions.viiper)?' · '+versions.viiper:''));
    add('usbip-win2',state(info.usbip)+(text(versions.usbip)?' · '+versions.usbip:''));
    add(t('Драйвер XInput','XInput driver'),Object.hasOwn(drivers,info.driver)?drivers[info.driver]:drivers.unsupported);
    if(info.power&&typeof info.power==='object'){
      const mode=info.power.mode==='automatic'?t('Автоматический','Automatic'):t('Совместимый','Compatible');
      const power=Object.hasOwn(powerLabels,info.power.power)?powerLabels[info.power.power]:powerLabels.unsupported;
      add(t('Режим драйвера','Driver mode'),mode+' · '+power);
    }
    if(info.xbox&&typeof info.xbox==='object'){
      const slots=info.xbox.state==='ready'&&Number.isInteger(info.xbox.free)?[1,2,4,8].filter(bit=>bit&info.xbox.free).length:0;
      add('XInput',info.xbox.state==='ready'?t('Готов, свободно мест: ','Ready, free slots: ')+slots:
        ({'xbox-disabled':t('Отключён','Disabled'),protected:t('Защищённая игра','Protected game'),blocked:t('Не подтверждён','Blocked'),privilege:t('Нужны обычные права','Standard privileges required')}[info.xbox.state]||t('Недоступен','Unavailable')));
    }
    add(t('Версия LINK','LINK version'),text(versions.link)||'—');
    add('link-play.exe',text(paths.linkPlay)||'—');
    add('viiper.exe',text(paths.viiper)||t('Не установлен','Not installed'));
  }
  async function refreshInfo(){
    if(!infoAvailable)return;
    infoPending=true;if(infoButton)infoButton.disabled=true;drawInfo();
    try{
      const reply=await api.playAdapterInfo();
      info=reply&&typeof reply==='object'&&!Array.isArray(reply)?reply:null;
    }catch{info=null;}
    finally{infoPending=false;if(infoButton)infoButton.disabled=false;drawInfo();}
  }
  if(infoButton)infoButton.onclick=()=>{void refreshInfo();};
  function drawDriver(){
    const available=typeof api.playDriver==='function'&&driverState!=='unsupported';
    const off=driverState==='disabled'||driverState==='forced';
    driverStatus.textContent=driverError?t('Не удалось переключить драйвер XInput. Проверьте состояние и повторите попытку.','Could not switch the XInput driver. Check the state and try again.'):
      driverStates[driverState]||driverStates.unsupported;
    driverStatus.dataset.state=driverState||'unknown';
    const canSwitch=available&&['enabled','disabled','forced'].includes(driverState);
    driverToggle.hidden=!canSwitch;
    driverToggle.textContent=off?t('Включить обратно','Turn back on'):t('Принудительно отключить драйвер','Force-disable driver');
    driverToggle.disabled=driverPending||!!pending;
  }
  async function refreshDriver(){
    if(typeof api.playDriver!=='function'){driverState='unsupported';drawDriver();return;}
    try{driverState=(await api.playDriver('state'))?.state||'unsupported';}catch{driverState='unsupported';}
    driverError=false;drawDriver();
  }
  driverToggle.onclick=async()=>{
    if(driverPending||typeof api.playDriver!=='function'||!['enabled','disabled','forced'].includes(driverState))return;
    const action=driverState==='disabled'||driverState==='forced'?'on':'off';
    driverPending=true;driverError=false;drawDriver();
    try{
      const reply=await api.playDriver(action);
      if(reply?.driver)driverState=reply.driver;
      if(reply?.state!=='ok'&&reply?.state!=='cancelled')driverError=true;
    }catch{driverError=true;}
    finally{driverPending=false;drawDriver();}
  };
  const gameSession=$('gameSession'),inLan=()=>!gameSession.hidden;
  $('adapterModeTitle').textContent=t('Режим работы драйвера','Driver mode');
  buttons.compatible.textContent=t('Совместимый','Compatible');
  buttons.automatic.textContent=t('Автоматический','Automatic');
  $('adapterInLan').textContent=t('Чтобы изменить компоненты или режим драйвера, сначала выйдите из игровой LAN.','Leave Game LAN before changing components or driver mode.');
  let pending='',result={},lastCall,stage='';
  const virtualPadStates={
    enabled:t('Готово. Гости смогут получить виртуальный геймпад.','Ready. Guests can receive a virtual gamepad.'),
    blocked:t('Нет доступа к /dev/uinput. Добавьте правило udev uaccess.','No access to /dev/uinput. Add the udev uaccess rule.'),
    absent:t('Нет /dev/uinput или хелпера link-input.','No /dev/uinput or the link-input helper.'),
    forced:t('Геймпады отключены принудительно. Новые не появятся, пока вы не нажмёте «Включить обратно».','Gamepads are force-disabled. New ones will not appear until you select Turn back on.'),
    unsupported:t('Управление геймпадами недоступно.','Gamepad control is unavailable.')
  };
  let padState='',padPending=false,padMessage='';
  function drawVirtualPad(){
    if(!virtualPadCard)return;
    const key=Object.hasOwn(virtualPadStates,padState)?padState:'';
    virtualPadStatus.textContent=padMessage||(key?virtualPadStates[key]:'');
    virtualPadStatus.dataset.state=key||'unknown';
    const canToggle=key==='enabled'||key==='forced';
    virtualPadToggle.hidden=!canToggle;
    virtualPadToggle.textContent=key==='forced'?t('Включить обратно','Turn back on'):t('Отключить геймпады','Turn gamepads off');
    virtualPadToggle.disabled=padPending||!!pending;
    virtualPadCheck.disabled=padPending;
  }
  async function refreshVirtualPad(){
    if(typeof api.playDriver!=='function'){padState='unsupported';padMessage='';drawVirtualPad();return;}
    try{padState=(await api.playDriver('state'))?.state||'unsupported';}catch{padState='unsupported';}
    padMessage='';drawVirtualPad();
  }
  virtualPadCheck.textContent=t('Проверить','Check');
  virtualPadCheck.onclick=()=>{if(!padPending)void refreshVirtualPad();};
  virtualPadToggle.onclick=async()=>{
    if(padPending||typeof api.playDriver!=='function')return;
    const action=padState==='forced'?'on':padState==='enabled'?'off':'';
    if(!action)return;
    padPending=true;padMessage='';drawVirtualPad();
    const failed=()=>t('Не удалось переключить геймпады. Проверьте состояние и повторите попытку.','Could not switch the gamepads. Check the state and try again.');
    try{
      const reply=await api.playDriver(action);
      if(reply&&typeof reply.driver==='string'&&Object.hasOwn(virtualPadStates,reply.driver))padState=reply.driver;
      if(reply?.state==='ok'||reply?.state==='cancelled')padMessage='';
      else if(reply?.state==='busy')padMessage=t('Дождитесь завершения другой операции.','Wait for another operation to finish.');
      else if(reply?.state==='unsupported'){padState='unsupported';padMessage='';}
      else padMessage=failed();
    }catch{padMessage=failed();}
    finally{padPending=false;drawVirtualPad();}
  };
  function progress({bytes,total}){
    if(!['install','repair'].includes(pending)||stage==='cancel'||stage==='prepare'||!Number.isSafeInteger(bytes)||
      !Number.isSafeInteger(total)||total<=0||bytes<0||bytes>total)return;
    stage=bytes===total?'prepare':'download';
    download.hidden=false;
    cancel.hidden=stage!=='download';
    transferMeter($('adapterProgress'),bytes,total,0,stages.download);
    if(status.textContent!==stages[stage])status.textContent=stages[stage];
  }
  cancel.onclick=async()=>{
    if(stage!=='download'||download.hidden)return;
    stage='cancel';cancel.hidden=true;status.textContent=stages.cancel;
    // The original install request reports the final result, even if the
    // download reached completion just before this request arrived.
    try{await api.playAdapter('cancel');}
    catch{if(stage==='cancel'){stage='download';cancel.hidden=false;status.textContent=stages.download;}}
  };
  function component(el,value){
    const key=Object.hasOwn(components,value)?value:'unknown';
    el.textContent=components[key];el.dataset.state=key;
  }
  function draw(){
    const {state,usbip,viiper,free,power,mode='compatible'}=result;
    const available=typeof api.playAdapter==='function'&&state!=='unsupported';
    const driverBlocked=usbip==='untrusted';
    const automatic=mode==='automatic',manualBlock=power==='blocked';
    const present=viiper==='ready'||viiper==='untrusted';
    const canChange=available&&['missing','untrusted','ready','removed','removed-all','removed-partial','cancelled','download','setup'].includes(state);
    const canSetup=canChange&&!manualBlock&&(usbip==='ready'||usbip==='missing')&&(usbip!=='ready'||viiper!=='ready');
    const showMode=available&&(automatic||result.mode==='compatible'||power!==undefined);
    const canAutomate=mode==='compatible'&&power==='enabled'&&viiper==='ready'&&usbip==='ready'&&['ready','cancelled'].includes(state);
    const focused=document.activeElement;
    lastCall=inCall();
    const lan=inLan();
    component($('adapterViiper'),viiper);
    component($('adapterUsbip'),usbip);
    $('adapterMode').hidden=!showMode;
    buttons.automatic.setAttribute('aria-pressed',String(automatic));
    buttons.compatible.setAttribute('aria-pressed',String(mode==='compatible'));
    const powerKey=Object.hasOwn(powerStates,power)?power:'unsupported';
    $('adapterPower').dataset.power=powerKey;
    $('adapterPower').textContent=automatic&&powerKey==='enabled'?
      t('Драйвер включён. LINK отключит его только при подтверждённом простое.','Driver enabled. LINK will disable it only after confirming it is idle.'):powerStates[powerKey];
    $('adapterModeHint').textContent=automatic?compatibleHint:canAutomate?automaticHint:'';
    status.textContent=pending?stages[stage||pending]:driverBlocked&&state==='untrusted'&&!automatic?
      t('Проверьте драйвер в разделе «Приложения Windows».','Review the driver in Windows apps.'):
      manualBlock&&state==='ready'?t('Драйвер недоступен','Driver unavailable'):messages[state]||messages.error;
    status.dataset.state=pending?'pending':state;
    slots.textContent=pending||manualBlock?'':slotSummary(free);slots.hidden=!slots.textContent;
    buttons.install.hidden=!canSetup||viiper!=='missing';
    buttons.repair.hidden=!canSetup||!present;
    buttons.remove.hidden=!canChange||!present||mode!=='compatible';
    if(buttons.removeDriver)buttons.removeDriver.hidden=!canChange||mode!=='compatible'||!(present||usbip==='ready');
    $('adapterDriver').hidden=!canChange||mode!=='compatible'||!(usbip==='ready'||driverBlocked);
    $('adapterInCall').hidden=!lastCall||!available;
    $('adapterInLan').hidden=!lan||!available;
    $('adapterReady').hidden=state!=='ready'||free===0||!!pending||manualBlock;
    $('adapterLegacy').hidden=state!=='missing'||lastCall||!!pending;
    $('adapterWarning').hidden=lastCall||usbip!=='missing'||buttons.install.hidden&&buttons.repair.hidden;
    for(const [action,button] of Object.entries(buttons)){
      if(!button)continue;
      const locked=action!=='check'&&(lastCall||lan);
      const modeLocked=action==='automatic'?!canAutomate:
        action==='compatible'?(!automatic||!canChange):
        action==='removeDriver'&&driverState==='forced';
      button.disabled=!available||locked||modeLocked;
      // Preserve keyboard focus while the native consent dialog is open.
      button.setAttribute('aria-disabled',String(button.disabled||!!pending));
    }
    drawDriver();
    drawXinput();
    if(panel.contains(focused)&&!panel.hidden&&document.hasFocus()&&(focused.closest('[hidden]')||focused.matches(':disabled'))){
      const target=isLinux()?virtualPadCheck:buttons.check;
      if(target&&!target.closest('[hidden]'))target.focus({preventScroll:true});
    }
  }
  async function run(action){
    if(pending)return;
    if(typeof api.playAdapter!=='function'){result={state:'unsupported'};draw();return;}
    if(action!=='check'&&(inCall()||inLan()||buttons[action].disabled||buttons[action].closest('[hidden]'))){draw();return;}
    if(action!=='check')stopTest();
    pending=action;draw();
    try{
      const verb=action==='removeDriver'?'remove-driver':action;
      const reply=await api.playAdapter(verb);
      // Never display native exception text, paths or arbitrary IPC strings.
      if(reply?.state==='cancelled'&&!reply.viiper)result={...result,state:'cancelled'};
      else if((action==='automatic'||action==='compatible')&&!reply?.mode&&reply?.state==='untrusted')result={state:'untrusted'};
      else result=typeof reply?.state==='string'&&Object.hasOwn(messages,reply.state)?reply:{state:'error'};
    }catch{result={state:'error'};}
    finally{pending=stage='';download.hidden=true;draw();if(action==='check')void refreshInfo();}
  }
  for(const [action,button] of Object.entries(buttons))if(button)button.onclick=event=>{
    if(event.isTrusted||action!=='automatic'&&action!=='compatible')void run(action);
  };
  drawXinput();drawInfo();
  // The LAN can close independently while this pane is open. The main
  // process still verifies both session owners before asking for consent.
  new MutationObserver(()=>{if(!panel.hidden&&!isLinux())draw();}).observe(gameSession,{attributes:true,attributeFilter:['hidden']});
  applyPlatform();
  return {
    progress,stopTest,
    useLocalKit(){
      $('adapterWarning').textContent=t(
        'VIIPER и usbip-win2 входят в комплект. Нажмите «Включить XInput» и подтвердите установку драйвера в Windows. USB-устройства могут ненадолго отключиться. Возможна перезагрузка.',
        'VIIPER and usbip-win2 are included. Choose Enable XInput and approve the driver installation in Windows. USB devices may briefly disconnect. A restart may be needed.');
    },
    refresh(){
      void refreshXinput();
      if(applyPlatform()){void refreshVirtualPad();return;}
      void run('check');void refreshDriver();
    },
    platformChanged(){
      if(applyPlatform())drawVirtualPad();
    },
    syncCall(){if(!panel.hidden&&!isLinux()&&lastCall!==inCall())draw();}
  };
}
