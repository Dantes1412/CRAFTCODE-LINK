// Guest-side haptics on the physical controller selected for the active grant.
// Pads without dual-rumble are ignored silently; no state or UI is created.
export function rumbleSupported(pad){
  const actuator=pad?.vibrationActuator;
  return typeof actuator?.playEffect==='function'&&
    (!actuator.effects||actuator.effects.includes('dual-rumble'));
}
function reset(pad){
  try{Promise.resolve(pad?.vibrationActuator?.reset?.()).catch(()=>{});}catch{}
}
export function playRumble(pad,lo,hi){
  if(!Number.isInteger(lo)||!Number.isInteger(hi)||lo<0||hi<0||lo>65535||hi>65535)return false;
  if(!pad?.connected||!rumbleSupported(pad))return false;
  try{
    if(!lo&&!hi){reset(pad);return true;}
    Promise.resolve(pad.vibrationActuator.playEffect('dual-rumble',{
      duration:1000,startDelay:0,strongMagnitude:lo/65535,weakMagnitude:hi/65535
    })).catch(()=>{});
    return true;
  }catch{return false;}
}
// The host dedupes changes, so a nonzero value is sustained locally until an
// explicit stop or the grant ends. Replaying before expiry survives effects
// that auto-complete on a controller.
export function createRumblePlayer(getPad){
  let lo=0,hi=0,timer=null;
  function stop(){
    if(timer){clearInterval(timer);timer=null;}
    if(!lo&&!hi)return;
    lo=hi=0;
    const pad=getPad();
    if(pad)reset(pad);
  }
  function pulse(){
    const pad=getPad();
    if(!pad||!rumbleSupported(pad)){
      lo=hi=0;
      if(timer){clearInterval(timer);timer=null;}
      return false;
    }
    return playRumble(pad,lo,hi);
  }
  function apply(nextLo,nextHi){
    if(!Number.isInteger(nextLo)||!Number.isInteger(nextHi)||
       nextLo<0||nextHi<0||nextLo>65535||nextHi>65535)return false;
    if(!nextLo&&!nextHi){stop();return true;}
    if(lo===nextLo&&hi===nextHi)return true;
    lo=nextLo;hi=nextHi;
    if(!pulse())return false;
    timer??=setInterval(pulse,500);
    return true;
  }
  return {apply,stop};
}
