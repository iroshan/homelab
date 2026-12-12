(() => {
  'use strict';
  if (!isSecureContext || !/^https?:$/.test(location.protocol)) return;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', {scope:'/', updateViaCache:'none'})
      .catch(() => console.warn('Studio offline screen unavailable.'));
  }
  const panel=document.getElementById('installStudio');
  const standalone=matchMedia('(display-mode: standalone)');
  if (!panel || standalone.matches || navigator.standalone) return;
  const apple=/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const install=document.createElement('button');
  install.type='button';
  install.className='quiet';
  install.textContent='Install SCA Studio';
  const help=document.createElement('p');
  help.id='installInstructions';
  help.className='meta';
  help.hidden=true;
  help.textContent=apple
    ? 'In Safari, tap Share, then Add to Home Screen. Choose Open as Web App if shown, then tap Add. Studio needs an internet connection.'
    : 'Open the browser menu and choose Install app or Add to Home screen if available. Studio needs an internet connection.';
  install.setAttribute('aria-controls',help.id);
  install.setAttribute('aria-expanded','false');
  let promptEvent;
  panel.append(install,help);
  panel.hidden=!(apple || matchMedia('(pointer: coarse)').matches || /Android/.test(navigator.userAgent));
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    promptEvent=event;
    panel.hidden=false;
  });
  window.addEventListener('appinstalled',()=>{promptEvent=null;panel.hidden=true;});
  install.onclick=async()=>{
    if(promptEvent){
      const event=promptEvent;
      promptEvent=null;
      try{
        await event.prompt();
        if((await event.userChoice).outcome==='accepted')panel.hidden=true;
        return;
      }catch{ /* Browser may have withdrawn the install prompt. */ }
    }
    help.hidden=!help.hidden;
    install.setAttribute('aria-expanded',String(!help.hidden));
  };
})();
