// Screen capture backend selection for native window capture. Auto and WGC
// use Windows Graphics Capture; DXGI (compatible) is an explicit manual mode.
export const CAPTURE_METHODS=Object.freeze(['auto','wgc','dxgi']);
export const FREEZE_HINT='Кадры игры не обновляются. Если полноэкранная игра замерла, выберите «DXGI (совместимый)» способ захвата в настройках трансляции.';
export const FREEZE_THRESHOLD_MS=5000;
export function normalizeCaptureMethod(value){
  return CAPTURE_METHODS.includes(value)?value:'auto';
}
export function captureErrorText(code){
  switch(Number(code)>>>0){
    case 0x887a0004:
      return 'DXGI недоступен для этого экрана: удалённый рабочий стол, виртуальный дисплей или неподдерживаемый режим. Выберите WGC.';
    case 0x887a0022:
      return 'DXGI сейчас недоступен: экран уже захватывают другие программы или рабочий стол защищён. Закройте их или выберите WGC.';
    case 0x887a0026:
      return 'DXGI потерял доступ к экрану: сменился режим или рабочий стол. Начните показ заново или выберите WGC.';
    case 0x887a0028:
      return 'Сеанс удалённого рабочего стола отключён. Показ остановлен; после подключения начните его заново.';
    case 0x80070005:
      return 'Windows запретила захват защищённого рабочего стола (UAC или экран блокировки).';
    case 0x80070032:
      return 'DXGI не поддерживает этот режим: HDR, повёрнутый экран или окно вне одного монитора. Выберите WGC.';
    case 0x887a0005:
    case 0x887a0007:
      return 'Графическое устройство недоступно. Обновите драйвер или выберите WGC.';
    default:
      return 'DXGI-захват недоступен. Выберите WGC или Авто (WGC).';
  }
}
export function captureStalled(session,now=performance.now(),threshold=FREEZE_THRESHOLD_MS){
  if(!session||session.method!=='wgc'||typeof session.frameAge!=='function')return false;
  const age=session.frameAge(now);
  return Number.isFinite(age)&&age>=threshold;
}
