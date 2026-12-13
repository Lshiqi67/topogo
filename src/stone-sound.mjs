// A short wooden knock and the higher overtones of a stone. No sample download.
export function setupStoneSound(button){
  const storageKey='topogo.sound';
  let context,enabled=false;
  try{enabled=localStorage.getItem(storageKey)==='on';}catch{}
  if(!window.AudioContext){button.hidden=true;return ()=>{};}
  function update(){
    button.setAttribute('aria-pressed',String(enabled));
    button.title=enabled?'关闭落子音效':'开启落子音效';
  }
  function play(color){
    if(!enabled)return;
    try{
      context??=new AudioContext();
      if(context.state==='suspended')context.resume().catch(()=>{});
      const now=context.currentTime;
      for(const [hz,volume,duration] of [[560,.07,.11],[1170,.09,.063],[2440,.05,.029],[4150,.028,.012]]){
        const tone=context.createOscillator(),amp=context.createGain();
        tone.frequency.value=hz*(color===1?.94:1.03);
        amp.gain.setValueAtTime(volume,now);
        amp.gain.exponentialRampToValueAtTime(.0001,now+duration);
        tone.connect(amp).connect(context.destination);
        tone.start(now);tone.stop(now+duration);
      }
    }catch{button.hidden=true;enabled=false;}
  }
  update();
  button.onclick=()=>{
    enabled=!enabled;
    update();play(1);
    try{localStorage.setItem(storageKey,enabled?'on':'off');}catch{}
  };
  return play;
}
