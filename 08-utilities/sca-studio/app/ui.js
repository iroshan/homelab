const $=id=>document.getElementById(id);
let state,tab='practice',mic=null,testMic=null,token=0,playing=null,reply=null,completed=0,phase='idle',busy=false,ending=false;
let micRequest=0, testRequest=0, sampleVersion=0;
let lastPlayback=null, flushTimer=null, pendingReason='', pendingSpoken='', pendingEnd=null, pendingTurnId=null, userTyped=false, micStoppedByTab=false;
let turnSeq=0, turnSeqStation=null;
let recorder=null, closingRecording=Promise.resolve(), startingRecording=Promise.resolve();
let prepDeadline=0, twoMinChimedStation=null, activeWorkspaceTab='transcript', lastWorkspaceStation=null, lastWorkspaceStage=null;
const exportingAudio=new Set();
function initTheme(){
  const saved=localStorage.getItem('sca-theme')||'dark';
  document.documentElement.dataset.theme=saved;
  const btn=$('themeToggle');
  if(btn){
    btn.textContent=saved==='dark'?'Light mode':'Dark mode';
    btn.onclick=()=>{
      const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
      document.documentElement.dataset.theme=next;
      localStorage.setItem('sca-theme',next);
      btn.textContent=next==='dark'?'Light mode':'Dark mode';
    };
  }
}
initTheme();
function fmtMMSS(sec){
  const s=Math.max(0,Math.floor(sec));
  return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
}
function parsePatientInfo(brief){
  const text=String(brief||'');
  const nameMatch=/(?:^|\n)\s*(?:\*\*|#{1,4}\s*)?(?:Patient(?:\s+Name)?|Name|Caller(?:\s+Name)?)\s*:\s*\*?\*?\s*([^\n,|]+)/i.exec(text);
  const ageMatch=/(?:^|\n)\s*(?:\*\*|#{1,4}\s*)?Age\s*:\s*\*?\*?\s*([^\n,|]+)/i.exec(text)||/\b(\d{1,2}\s*(?:years?\s*old|yo|y\/o|months?\s*old))\b/i.exec(text);
  const name=(nameMatch?nameMatch[1]:'').replace(/\*+/g,'').trim();
  const age=(ageMatch?ageMatch[1]:'').replace(/\*+/g,'').trim();
  const initials=name?name.split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join(''):'PT';
  return {name,age,initials};
}
function setWorkspaceTab(name){
  if(name!=='tutor')stopTutorVoice();
  activeWorkspaceTab=name;
  for(const [k,id] of [['transcript','wtabTranscript'],['debrief','wtabDebrief'],['tutor','wtabTutor'],['scheme','wtabScheme']]){
    $(id)?.classList.toggle('selected',k===name);
  }
  const s=state?.current;
  if(!s)return;
  const ended=s.stage==='ended';
  $('transcript').hidden=name!=='transcript'||(!ended&&!s.turns.length&&s.stage==='brief');
  $('debrief').hidden=!ended||name!=='debrief';
  if($('tutorPanel'))$('tutorPanel').hidden=!ended||name!=='tutor';
  $('fullcase').hidden=!ended||name!=='scheme';
}
for(const [k,id] of [['transcript','wtabTranscript'],['debrief','wtabDebrief'],['tutor','wtabTutor'],['scheme','wtabScheme']]){
  if($(id))$(id).onclick=()=>{if(!$(id).disabled)setWorkspaceTab(k);};
}
let tutorMode='discuss', tutorMic=null, tutorAudio=null, tutorPlayToken=0, tutorBusy=false;
function stopTutorAudio(){
  tutorPlayToken++;
  if(tutorAudio){tutorAudio.pause();tutorAudio=null;}
  if($('tutorStopAudio'))$('tutorStopAudio').hidden=true;
}
function stopTutorVoice(){
  stopTutorAudio();
  if(tutorMic){tutorMic.close();tutorMic=null;}
  if($('tutorMicBtn'))$('tutorMicBtn').textContent='Speak to Tutor';
}
function setTutorMode(m){
  tutorMode=m==='drill'?'drill':'discuss';
  $('tutorModeDiscuss')?.classList.toggle('selected',tutorMode==='discuss');
  $('tutorModeDrill')?.classList.toggle('selected',tutorMode==='drill');
  if($('tutorInput'))$('tutorInput').placeholder=tutorMode==='drill'
    ?'Click Speak to Tutor to practise out loud, or type your practice GP wording…'
    :'Ask about your score, NICE guidance, or phrasing from this station…';
}
function renderTutor(s){
  const log=$('tutorLog');if(!log)return;
  log.replaceChildren();
  const msgs=s?.tutor||[];
  if(!msgs.length){
    const empty=node('p','Pick a quick prompt above, click Speak to Tutor, or ask a question below. Supports Google Cloud Chirp 3 HD UK voices (GCP credits) or local Kokoro UK voices.');
    empty.className='meta';empty.style.margin='8px 4px';
    log.append(empty);
  }else{
    for(const m of msgs){
      const div=node('div','');
      div.className='turn '+(m.role==='user'?'gp':'pt');
      const tag=m.role==='user'?(m.mode==='drill'?'You · Practice Drill':'You · GP'):(m.mode==='drill'?'SCA Tutor · Drill':'SCA Examiner Tutor');
      div.append(node('b',tag),node('span',m.text));
      log.append(div);
    }
    log.scrollTop=log.scrollHeight;
  }
  if($('tutorVoice')&&state?.tutorVoice)$('tutorVoice').value=state.tutorVoice;
}
async function playTutorChunks(chunks,firstWav,voice){
  if(!chunks?.length)return;
  stopTutorAudio();
  const stamp=++tutorPlayToken;
  if($('tutorStopAudio'))$('tutorStopAudio').hidden=false;
  const setStatus=t=>{if($('tutorStatus'))$('tutorStatus').textContent=t;};
  try{
    let nextP=chunks.length>1?call('speak',{text:chunks[1],voice,preview:true}).catch(()=>''):null;
    for(let i=0;i<chunks.length;i++){
      if(stamp!==tutorPlayToken)return;
      const wav=i===0?(firstWav||await call('speak',{text:chunks[0],voice,preview:true})):await nextP;
      if(stamp!==tutorPlayToken)return;
      if(i+1<chunks.length&&i>0)nextP=call('speak',{text:chunks[i+1],voice,preview:true}).catch(()=>'');
      if(!wav)continue;
      setStatus(`Tutor speaking (${i+1}/${chunks.length})…`);
      const audio=new Audio('data:audio/wav;base64,'+wav);
      tutorAudio=audio;
      await new Promise(resolve=>{
        audio.onended=resolve;audio.onerror=resolve;audio.onpause=resolve;
        audio.play().catch(()=>resolve());
      });
      if(tutorAudio===audio)tutorAudio=null;
    }
  }finally{
    if(stamp===tutorPlayToken){
      if($('tutorStopAudio'))$('tutorStopAudio').hidden=true;
      setStatus(tutorMic?'Listening — speak your next response…':'Ready · click Speak to Tutor or type below');
    }
  }
}
async function sendTutorMessage(text,overrideMode){
  const s=state?.current;
  if(!s||s.stage!=='ended'||tutorBusy)return;
  const clean=String(text||'').trim();if(!clean)return;
  if(overrideMode)setTutorMode(overrideMode);
  stopTutorAudio();
  tutorBusy=true;
  if($('tutorSend'))$('tutorSend').disabled=true;
  if($('tutorStatus'))$('tutorStatus').textContent='Tutor is preparing coaching…';
  try{
    const speak=$('tutorSpeak')?.checked!==false;
    const voice=$('tutorVoice')?.value||state?.tutorVoice||'bf_emma';
    const res=await call('tutorTurn',{id:s.id,text:clean,mode:tutorMode,speak,voice});
    if(state?.current?.id===s.id){
      state.current.tutor=res.tutor||[];
      renderTutor(state.current);
    }
    if(speak&&res.voiceError){
      warn(res.voiceError);
      if($('tutorStatus'))$('tutorStatus').textContent=res.voiceError;
    }else if(speak&&res.chunks?.length){
      playTutorChunks(res.chunks,res.firstWav,res.voice||voice).catch(()=>{});
    }else if($('tutorStatus')){
      $('tutorStatus').textContent='Ready · click Speak to Tutor or type below';
    }
  }catch(e){
    warn(e.message);
    if($('tutorStatus'))$('tutorStatus').textContent='Error: '+e.message;
  }finally{
    tutorBusy=false;
    if($('tutorSend'))$('tutorSend').disabled=false;
  }
}
function playTwoMinChime(){
  try{
    const c=new AudioContext(), o=c.createOscillator(), g=c.createGain();
    o.type='sine';o.frequency.setValueAtTime(660,c.currentTime);o.frequency.setValueAtTime(880,c.currentTime+0.14);
    g.gain.setValueAtTime(0.06,c.currentTime);g.gain.exponentialRampToValueAtTime(0.0001,c.currentTime+0.35);
    o.connect(g).connect(c.destination);o.start();o.stop(c.currentTime+0.36);
    setTimeout(()=>c.close().catch(()=>{}),500);
  }catch{}
}
function closeRecording(){
  const old=recorder;recorder=null;
  if(old)closingRecording=old.finish().catch(e=>warn('Recording save failed. '+e.message));
  return closingRecording;
}
function updateAudioButton(s){
  const isWeb=!!window.studio?.isWeb;
  const ready=['recorded','replay'].includes(s.audioStatus);
  const working=exportingAudio.has(s.id);
  $('mp3').disabled=working || (!s.turns.length && s.audioStatus==='transcript');
  $('mp3').textContent=working?'Preparing MP3…':ready?(isWeb?'Download MP3':'Show MP3 in folder'):s.audioStatus==='pending'?'Save recorded MP3':'Create transcript MP3';
  $('mp3status').textContent=working?(isWeb?'Preparing MP3 on server…':'Saving on this laptop…'):s.audioStatus==='recorded'?'Recorded consultation · microphone and patient playback':s.audioStatus==='replay'?'Transcript replay · two generated voices':s.audioStatus==='transcript'?'Transcript replay available with two generated voices.':'';
  if(s.audioIncomplete && s.audioStatus==='recorded')$('mp3status').textContent+=' · Part of the audio could not be captured.';
  const player=$('mp3player');
  if(player){
    if(ready){
      const url=(isWeb?'/audio/':'studio://room/audio/')+encodeURIComponent(s.id)+'?s='+s.audioStatus;
      if(player.dataset.url!==url){player.src=url;player.dataset.url=url;}
      player.hidden=false;
    }else{
      if(player.dataset.url){player.pause();player.removeAttribute('src');delete player.dataset.url;}
      player.hidden=true;
    }
  }
}
async function exportAudio(s,show){
  if(exportingAudio.has(s.id))return;
  if(show && window.studio?.isWeb && ['recorded','replay'].includes(s.audioStatus)){
    const a=document.createElement('a');a.href='/audio/'+encodeURIComponent(s.id)+'?download=1';a.download='';document.body.appendChild(a);a.click();a.remove();return;
  }
  exportingAudio.add(s.id);updateAudioButton(s);
  try{
    await call(show && !window.studio?.isWeb?'showAudio':'exportAudio',{id:s.id});
    if(show && window.studio?.isWeb){
      const a=document.createElement('a');a.href='/audio/'+encodeURIComponent(s.id)+'?download=1';a.download='';document.body.appendChild(a);a.click();a.remove();
    }
  }
  finally{exportingAudio.delete(s.id);if(state?.current?.id===s.id)render(await call('state'));}
}
function clearFlush(){if(flushTimer){clearTimeout(flushTimer);flushTimer=null;}}
function nextTurnId(stationId){
  if(turnSeqStation!==stationId){
    turnSeqStation=stationId;
    turnSeq=state?.current?.id===stationId?(state.current.lastVoiceTurnId||0):0;
  }
  return ++turnSeq;
}
function heldText(){
  return userTyped?pendingSpoken.trim():$('doctor').value.trim();
}
function setHeld(text,reason,end,turnId){
  pendingReason=reason;
  if(Number.isFinite(end))pendingEnd=end;
  if(Number.isInteger(turnId))pendingTurnId=turnId;
  if(userTyped){pendingSpoken=text;}
  else{$('doctor').value=text;pendingSpoken='';}
  syncPending();
}
function clearHeld(clearInput=true){
  clearFlush();pendingReason='';pendingSpoken='';pendingEnd=null;pendingTurnId=null;
  if(clearInput&&!userTyped)$('doctor').value='';
  syncPending();
}
function syncPending(){
  const box=$('pendingbox');if(!box)return;
  const held=heldText(), live=state?.current?.stage==='live';
  if(!live||!pendingReason||!held){box.hidden=true;if(!held)pendingReason='';return;}
  const wait=busy||phase!=='idle'||!!state?.current?.waiting;
  const prefix=pendingReason==='thinking'
    ?'Follow-up heard while patient was thinking'
    :pendingReason==='preserved'
    ?'Pending spoken question'
    :'Holding your spoken phrase';
  $('pendingtext').textContent=wait
    ?`${prefix}: “${held}” — will stay ready to send once the patient finishes.`
    :`${prefix}: “${held}” — click Send saved question, keep speaking to add to it, or clear.`;
  $('sendpending').disabled=wait;
  box.hidden=false;
}
function diagnostic(event,ms,id=state?.current?.id,turnId){
  if(id)call('voiceEvent',{id,event,ms,turnId}).catch(()=>{});
}
const setPhase=(p,message)=>{phase=p;$('phase').textContent=message;buttons();};
const warn=msg=>{$('message').textContent=msg;$('message').hidden=!msg;};
async function call(op,args){const r=await window.studio.call(op,args);if(!r.ok)throw Error(r.error);return r.value;}
function action(id,fn){$(id).onclick=async()=>{warn('');try{await fn();}catch(e){warn(e.message);}};}
function node(tag,text){const n=document.createElement(tag);n.textContent=text;return n;}
function showTab(name){
  if(name!=='setup'){stopTest();sampleVersion++;stopPreview();}
  if(name!=='practice'){stopTutorVoice();}
  if(name!=='practice'&&tab==='practice'&&state?.current?.stage==='live'&&(mic||window.studioRealtime?.isActive())){stopMic();micStoppedByTab=true;}
  tab=name;for(const s of ['practice','library','episodes','ingest','history','setup']){if($(s))$(s).hidden=s!==name;}
  document.querySelectorAll('[data-nav]').forEach(b=>b.classList.toggle('selected',b.dataset.nav===name));
  if(name==='library')renderLibrary();
  if(name==='history')renderHistory();
  if(name==='episodes')window.studioEpisodes?.onOpen();
  if(name==='practice'&&micStoppedByTab&&state?.current?.stage==='live'&&!mic){
    micStoppedByTab=false;
    warn('Microphone was muted while you left the Practice room. Click Enable microphone to resume speaking.');
  }
}
document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>showTab(b.dataset.nav));
function openPhotoLightbox(src,caption){
  let ov=document.getElementById('photoLightbox');
  if(!ov){
    ov=document.createElement('div');
    ov.id='photoLightbox';
    ov.className='photo-lightbox';
    ov.hidden=true;
    const inner=document.createElement('div');
    inner.className='photo-lightbox-inner';
    const close=document.createElement('button');
    close.type='button';close.className='photo-lightbox-close';close.textContent='× Close';
    close.onclick=()=>{ov.hidden=true;};
    const img=document.createElement('img');img.id='photoLightboxImg';
    const cap=document.createElement('p');cap.id='photoLightboxCap';cap.className='photo-lightbox-cap';
    inner.append(close,img,cap);
    ov.append(inner);
    ov.onclick=e=>{if(e.target===ov)ov.hidden=true;};
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!ov.hidden)ov.hidden=true;});
    document.body.append(ov);
  }
  const img=document.getElementById('photoLightboxImg');
  const cap=document.getElementById('photoLightboxCap');
  img.src=src;img.alt=caption||'Clinical photo';
  cap.textContent=caption||'Clinical photo';
  ov.hidden=false;
}
function makeCasePhotoFigure(file,alt){
  const src='/case-image/'+encodeURIComponent(file);
  const fig=document.createElement('figure');
  fig.className='case-photo';
  const img=document.createElement('img');
  img.src=src;img.alt=alt||'Clinical image';img.loading='lazy';
  img.title='Click to enlarge clinical photo';
  img.onclick=()=>openPhotoLightbox(src,alt||'Clinical image');
  const cap=document.createElement('figcaption');
  cap.textContent=(alt||'Clinical image')+' (click to zoom)';
  fig.append(img,cap);
  return fig;
}
function record(text){
  const el=$('brief');el.replaceChildren();
  const rawLines=String(text||'').replace(/\r\n/g,'\n').split('\n');
  while(rawLines.length && (!rawLines.at(-1).trim() || /^Investigation Results:\s*$/i.test(rawLines.at(-1).trim())))rawLines.pop();
  const isEntryStart=l=>/^(?:Telephone\s+appt|Video\s+appt|Face[-\s]to[-\s]face|F2F\s+appt|GP\s+appt|Clinic\s+letter|Discharge\s+summary|Investigation\s+Results?:|Examination:|Results?:|Blood\s+results?:|ECG:|BP:|Observations?:|Dear\s+|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b|[-•*]\s+)/i.test(l);
  const isSubHead=l=>/^(?:Investigation\s+Results?|Examination|Blood\s+results?|Results?|Observations?)\s*:$/i.test(l);
  let section='', buf='', listMode=false;
  const flush=()=>{
    if(!buf)return;
    const clean=buf.replace(/([a-z0-9])\.([A-Z][a-z]+:)/g,'$1. $2').replace(/\s+/g,' ').trim();
    if(clean){
      const kv=/^([A-Za-z][A-Za-z /()-]{1,28}):\s+(.+)$/.exec(clean);
      if(!section&&kv){
        const p=node('p','');p.className='brief-kv';
        p.append(node('strong',kv[1]+': '),document.createTextNode(kv[2]));
        el.append(p);
      }else{
        el.append(node('p',clean));
      }
    }
    buf='';
  };
  for(const raw of rawLines){
    const rawTrim=raw.trim();
    const imgMatch=/^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(rawTrim);
    if(imgMatch){
      flush();
      const base=imgMatch[2].split('/').pop();
      if(base)el.append(makeCasePhotoFigure(base,imgMatch[1]));
      continue;
    }
    const line=rawTrim.replace(/\*\*/g,'');
    if(!line){flush();continue;}
    if(/^#{2,}/.test(line)){
      flush();
      section=line.replace(/^#{2,}\s*/,'').trim();
      listMode=/past medical|medication|allerg|drug|immunis|social|family/i.test(section);
      el.append(node('h4',section));
      continue;
    }
    if(isSubHead(line)){
      flush();
      el.append(node('h5',line.replace(/:$/,'')));
      continue;
    }
    if(listMode){
      if(buf&&/^[a-z(]/.test(line)&&!/[.!?]$/.test(buf)){buf+=' '+line;}
      else{flush();buf=line;}
      continue;
    }
    if(!section){flush();buf=line;flush();continue;}
    if(!buf){buf=line;continue;}
    if(isEntryStart(line)){flush();buf=line;continue;}
    const prevEndsSentence=/[.!?]$/.test(buf);
    const prevEndsColon=/:$/.test(buf);
    const nextStartsLower=/^[a-z(]/.test(line);
    if(nextStartsLower||prevEndsColon||!prevEndsSentence){
      buf+=' '+line;
    }else{
      flush();buf=line;
    }
  }
  flush();
}
function renderCatalog(){
  const sel=$('stationpick');
  const pool=state?.catalog||(state?.stationMode==='telephone'?(state?.allCatalog||[]).filter(c=>c.modality==='telephone'):(state?.allCatalog||[]));
  if(!sel||!pool.length)return;
  const scope=$('stationPlanScope')?.value||'all';
  const q=($('stationfilter')?.value||'').trim().toLowerCase();
  const prev=sel.value;
  sel.replaceChildren();
  let items=pool.filter(c=>{
    if(scope==='top100'&&!c.plan)return false;
    if(scope==='top100_active'&&(!c.plan||c.plan.mock))return false;
    if(scope==='plan_mock'&&!c.plan?.mock)return false;
    if(!q)return true;
    return c.title.toLowerCase().includes(q)||String(c.number).includes(q)||c.modality.includes(q)||(c.plan?.focus||'').toLowerCase().includes(q)||(`ceg${c.plan?.ceg||''}`).includes(q);
  });
  if(scope==='plan_mock')items=[...items].sort((a,b)=>(a.plan?.mockOrder||99)-(b.plan?.mockOrder||99));
  else if(scope==='top100'||scope==='top100_active')items=[...items].sort((a,b)=>(a.plan?.rank||999)-(b.plan?.rank||999));
  if(!items.length){sel.append(new Option('No matching stations',''));$('pickload').disabled=true;return;}
  for(const c of items){
    const tag=c.modality==='video'?'Video':'Tel';
    const prefix=scope==='plan_mock'&&c.plan
      ? `Mock #${String(c.plan.mockOrder).padStart(2,'0')} (#${c.plan.rank}) · `
      : (scope==='top100'||scope==='top100_active')&&c.plan
      ? `#${String(c.plan.rank).padStart(2,'0')} [${c.plan.weekShort}] · `
      : `${String(c.number).padStart(3,'0')} · `;
    const mockTag=scope==='all'&&c.plan?.mock?' [MOCK]':'';
    sel.append(new Option(`${prefix}${c.title} [${tag}]${mockTag}${c.done?' ✓':''}`,c.file));
  }
  if(items.some(c=>c.file===prev))sel.value=prev;
  $('pickload').disabled=false;
}
function renderLibrary(){
  const list=$('liblist'), count=$('libcount');
  if(!list||!state?.allCatalog)return;
  const q=($('libsearch')?.value||'').trim().toLowerCase();
  const filter=$('libfilter')?.value||'all';
  const isPlanView=filter==='top100'||filter==='top100_active'||filter.startsWith('plan_');
  let items=state.allCatalog.filter(c=>{
    if(filter==='top100'&&!c.plan)return false;
    if(filter==='top100_active'&&(!c.plan||c.plan.mock))return false;
    if(filter.startsWith('plan_')){
      const wk=filter.slice(5);
      if(c.plan?.week!==wk)return false;
    }
    if(filter==='unseen'&&c.done)return false;
    if(filter==='done'&&!c.done)return false;
    if(filter==='telephone'&&c.modality!=='telephone')return false;
    if(filter==='video'&&c.modality!=='video')return false;
    if(filter==='photo'&&!c.hasImages)return false;
    if(filter==='custom'&&!c.custom)return false;
    if(!q)return true;
    return c.title.toLowerCase().includes(q)||String(c.number).includes(q)||c.modality.includes(q)||(c.plan?.focus||'').toLowerCase().includes(q)||(`ceg${c.plan?.ceg||''}`).includes(q);
  });
  if(filter==='plan_mock')items=[...items].sort((a,b)=>(a.plan?.mockOrder||99)-(b.plan?.mockOrder||99));
  else if(isPlanView)items=[...items].sort((a,b)=>(a.plan?.rank||999)-(b.plan?.rank||999));
  const blocked=['live','paused'].includes(state.current?.stage);
  const doneInView=items.filter(c=>c.done).length;
  if(count){
    const baseMsg=isPlanView
      ? `Feb 2027 Plan · Showing ${items.length} stations (${doneInView}/${items.length} completed)`+(filter==='plan_mock'?' · Sitting order: 1–6 → 10-min break → 7–12 (9 Video + 3 Audio)':' · Reserved Mock (#89–100) excluded from random picks')
      : `Showing ${items.length} of ${state.allCatalog.length} stations`;
    count.textContent=baseMsg+(blocked?' · Finish or end your active consultation before switching stations.':'');
  }
  list.replaceChildren();
  if(!items.length){list.append(node('p','No stations match that filter.'));return;}
  for(const c of items){
    const b=document.createElement('button');
    b.type='button';
    b.disabled=blocked;
    const titleWrap=node('span','');titleWrap.className='lib-title-wrap';
    const titleText=filter==='plan_mock'&&c.plan
      ? `Mock #${String(c.plan.mockOrder).padStart(2,'0')} (Plan #${c.plan.rank}) · ${c.title}`
      : isPlanView&&c.plan
      ? `#${String(c.plan.rank).padStart(2,'0')} · ${c.title}`
      : `Station ${String(c.number).padStart(3,'0')} · ${c.title}`;
    titleWrap.append(node('span',titleText));
    if(isPlanView&&c.plan?.focus){
      const f=node('span',c.plan.focus);f.className='lib-focus';
      titleWrap.append(f);
    }
    const tags=node('span','');tags.className='tags';
    if(c.plan?.mock){
      const mp=node('span',filter==='plan_mock'?`Slot ${c.plan.mockOrder}`:'MOCK');mp.className='pill mock';tags.append(mp);
    }else if(c.plan){
      const pp=node('span',isPlanView?c.plan.weekShort:`Top #${c.plan.rank}`);pp.className='pill plan';tags.append(pp);
    }
    if(isPlanView&&c.plan?.ceg){const cg=node('span',`CEG${c.plan.ceg}`);cg.className='pill ceg';tags.append(cg);}
    if(c.custom){const cp=node('span','Custom');cp.className='pill custom';tags.append(cp);}
    if(c.hasImages){const ph=node('span','Photo');ph.className='pill photo';tags.append(ph);}
    const mod=node('span',c.modality==='video'?'Video':'Telephone');mod.className='pill '+(c.modality==='video'?'video':'');
    tags.append(mod);
    if(c.done){const d=node('span','Done');d.className='pill done';tags.append(d);}
    if(c.safety){const sf=node('span','Safety');sf.className='pill safety';tags.append(sf);}
    b.append(titleWrap,tags);
    b.onclick=async()=>{
      warn('');
      try{prepDeadline=0;render(await call('sheet',{file:c.file}));showTab('practice');call('warm').catch(e=>warn(e.message));}
      catch(e){warn(e.message);}
    };
    const epInfo=state.episodeByFile?.[c.file];
    const epBtn=window.studio?.isWeb?document.createElement('button'):null;
    if(epBtn){
      epBtn.type='button';
      epBtn.className='quiet lib-ep-btn'+(epInfo?.hasAudio?' ready':'');
      epBtn.textContent=epInfo?.hasAudio?'🎧 Play':epInfo?'🎧 Edit':'🎧 Episode';
      epBtn.title=epInfo?.hasAudio?'Listen to Audio Episode':'Create Audio Episode';
      epBtn.onclick=()=>{
        warn('');
        window.studioEpisodes?.openForCase(c.file,epInfo);
      };
    }
    if(c.custom&&window.studio?.isWeb){
      const wrap=node('div','');wrap.className='lib-row';
      const del=node('button','Delete');del.type='button';del.className='quiet lib-del ctrl-danger';
      del.disabled=blocked;
      del.onclick=async()=>{
        if(!confirm(`Delete custom case “${c.title}”?`))return;
        warn('');
        try{render(await call('deleteCustomCase',{file:c.file}));}catch(e){warn(e.message);}
      };
      wrap.append(b,epBtn,del);
      list.append(wrap);
    }else if(epBtn){
      const wrap=node('div','');wrap.className='lib-row';
      wrap.append(b,epBtn);
      list.append(wrap);
    }else{
      list.append(b);
    }
  }
}
function renderHistory(){
  const prog=$('progress'), past=$('past');
  if(!past||!state)return;
  const total=state.remote||0;
  const uniqueDone=new Set((state.history||[]).map(h=>h.file)).size;
  const safetyCount=(state.history||[]).filter(h=>h.safety).length;
  if(prog){
    prog.replaceChildren();
    const facts=node('div','');facts.className='facts';
    for(const [val,lbl] of [
      [`${uniqueDone} / ${total}`,'Unique stations done'],
      [String(state.history.length),'Total completed'],
      [String(safetyCount),'Safety-flagged'],
    ]){
      const box=node('div','');box.append(node('strong',val),node('span',lbl));facts.append(box);
    }
    prog.append(facts);
    const latestBands=state.history.find(h=>h.bands)?.bands;
    if(latestBands){
      const map={clear_pass:'Clear Pass',borderline_pass:'Borderline Pass',borderline_fail:'Borderline Fail',clear_fail:'Clear Fail'};
      prog.append(node('p',`Latest v3 band estimates — Data gathering: ${map[latestBands.d1]||latestBands.d1} · Management: ${map[latestBands.d2]||latestBands.d2} · Relating: ${map[latestBands.d3]||latestBands.d3}`));
    }
  }
  const safetyOnly=!!$('safetyonly')?.checked;
  const rows=safetyOnly?state.history.filter(h=>h.safety):state.history;
  past.replaceChildren();
  if(!rows.length){
    past.append(node('p',safetyOnly?'No safety-flagged stations in your history.':'Your completed stations and replay drills will appear here.'));
    return;
  }
  for(const h of rows){
    const mod=h.modality==='video'?'Video':'Tel';
    const b=node('button',`Station ${String(h.number).padStart(3,'0')} [${mod}] · ${new Date(h.created).toLocaleDateString('en-GB')} · ${h.topic}${h.safety?' [Safety]':''}${h.drill?' — '+h.drill:''}`);
    b.onclick=async()=>{try{render(await call('review',{id:h.id}));showTab('practice');}catch(e){warn(e.message);}};
    if(window.studio?.isWeb){
      const wrap=node('div','');wrap.className='lib-row history-row';
      const epInfo=state.episodeBySession?.[h.id];
      const upBtn=node('button',epInfo?.hasAudio?'🎧 Play Upgrade':epInfo?'✨ Edit Upgrade':'✨ Upgrade Audio');
      upBtn.type='button';
      upBtn.className='quiet lib-ep-btn'+(epInfo?.hasAudio?' ready':'');
      upBtn.title=epInfo?.hasAudio?'Play your personalised upgraded episode':'Generate a personalised upgraded audio episode from this attempt';
      upBtn.onclick=()=>{warn('');window.studioEpisodes?.openForAttempt(h.id,epInfo);};
      wrap.append(b,upBtn);
      past.append(wrap);
    }else{
      past.append(b);
    }
  }
}
function formatTranscriptText(s){
  const mode=s.modality==='video'?'Video':'Telephone';
  const dur=s.started&&s.ended?Math.round((s.ended-s.started)/1000):null;
  const durStr=dur!=null?` · ${Math.floor(dur/60)}m ${String(dur%60).padStart(2,'0')}s`:'';
  const header=`Station ${String(s.number).padStart(3,'0')} (${mode}${durStr}) — ${s.topic||''}`.trim();
  const body=s.turns.map((t,i)=>`${i+1}. ${t.role==='doctor'?'GP':'Patient'}: ${t.text}`).join('\n');
  return header+'\n\n'+body+'\n';
}
function formatFullReviewText(s){
  const parts=[formatTranscriptText(s),'--- CANDIDATE BRIEF ---\n'+s.brief];
  if(s.caseReview?.criteria?.length){
    const domains=['Domain 1: Data gathering & diagnosis','Domain 2: Clinical management & medical complexity','Domain 3: Relating to others'];
    const lines=[];
    for(const [i,title] of domains.entries()){
      lines.push(title);
      for(const k of s.caseReview.criteria.filter(x=>x.domain===i+1))lines.push(`- [${k.id}] ${k.text}`);
    }
    if(s.caseReview.pitfalls?.length){
      lines.push('Negative pitfalls:');
      for(const p of s.caseReview.pitfalls)lines.push(`- (D${p.domain}) ${p.text}`);
    }
    parts.push('--- MARKING CRITERIA ---\n'+lines.join('\n'));
  }
  if(s.caseReview?.actor)parts.push('--- ACTOR BRIEF ---\n'+s.caseReview.actor);
  return parts.join('\n\n')+'\n';
}
function renderFullCase(s){
  const box=$('fullcase'), body=$('fullcasebody');
  if(!box||!body)return;
  if(s.stage!=='ended'||!s.caseReview){box.hidden=true;body.replaceChildren();return;}
  box.hidden=false;body.replaceChildren();
  // NICE / CKS 1-Page Examiner Crib Sheet & Model GP Phrasing (permanent study asset)
  const cribWrap=document.createElement('div');
  cribWrap.className='crib-sheet';
  cribWrap.style.cssText='margin:0 0 18px;padding:14px 16px;border:1px solid var(--border);border-radius:12px;background:var(--surface-2,rgba(127,127,127,.06))';
  if(s.cribSheet){
    const cs=s.cribSheet;
    cribWrap.append(node('h4','NICE / CKS 1-Page Examiner Crib Sheet & Model GP Phrasing'));
    if(cs.headline){const p=node('p',cs.headline);p.style.fontWeight='600';cribWrap.append(p);}
    const addList=(heading,items)=>{
      if(!items?.length)return;
      cribWrap.append(node('h5',heading));
      const ul=document.createElement('ul');
      for(const item of items)ul.append(node('li',item));
      cribWrap.append(ul);
    };
    addList('Key red flags & differentials',cs.redFlags);
    addList('UK NICE / CKS clinical management',cs.niceManagement);
    const mp=cs.modelPhrasing||{};
    const phrases=[
      ['Opening & ICE',mp.openingAndIce],
      ['Patient-friendly explanation',mp.explanation],
      ['Shared management plan',mp.sharedPlan],
      ['Specific safety-netting',mp.safetyNet],
    ].filter(([,v])=>v);
    if(phrases.length){
      cribWrap.append(node('h5','Model GP phrasing (verbatim examples)'));
      const ul=document.createElement('ul');
      for(const [k,v] of phrases){
        const li=document.createElement('li');
        li.append(node('strong',k+': '),document.createTextNode(`“${v}”`));
        ul.append(li);
      }
      cribWrap.append(ul);
    }
    addList('Common examiner pitfalls',cs.pitfalls);
  }else if(state?.hasVertex){
    cribWrap.append(node('h4','NICE / CKS Examiner Crib Sheet'));
    const btn=node('button','Generate NICE / CKS crib sheet (GCP Credits)');
    btn.type='button';btn.className='quiet';
    btn.onclick=async()=>{
      btn.disabled=true;btn.textContent='Generating via Vertex AI Pro…';
      try{
        const r=await call('generateCaseAssets',{file:s.file,wantCrib:true,wantPersona:true});
        if(state?.current?.id===s.id){state.current.cribSheet=r.cribSheet;renderFullCase(state.current);}
      }catch(e){warn(e.message);btn.disabled=false;btn.textContent='Generate NICE / CKS crib sheet (GCP Credits)';}
    };
    cribWrap.append(btn);
  }
  if(cribWrap.childNodes.length)body.append(cribWrap);
  const domains=['Domain 1 · Data gathering & diagnosis','Domain 2 · Clinical management & medical complexity','Domain 3 · Relating to others'];
  for(const [i,title] of domains.entries()){
    const items=(s.caseReview.criteria||[]).filter(k=>k.domain===i+1);
    if(!items.length)continue;
    body.append(node('h4',title));
    const ul=document.createElement('ul');
    for(const k of items)ul.append(node('li',k.text));
    body.append(ul);
  }
  if(s.caseReview.pitfalls?.length){
    body.append(node('h4','Negative pitfalls to avoid'));
    const ul=document.createElement('ul');
    for(const p of s.caseReview.pitfalls)ul.append(node('li',`Domain ${p.domain}: ${p.text}`));
    body.append(ul);
  }
  if(s.caseReview.actor){
    body.append(node('h4','Role player / actor instructions'),node('pre',s.caseReview.actor));
  }
  if(s.caseReview.refImages?.length){
    body.append(node('h4','Reference & teaching images'));
    const grid=document.createElement('div');
    grid.className='case-photo-grid';
    for(const im of s.caseReview.refImages){
      grid.append(makeCasePhotoFigure(im.file,im.alt));
    }
    body.append(grid);
  }
}
function buttons(){
  const rt=!!window.studioRealtime?.isActive();
  const wait=!rt&&(busy||phase!=='idle'||!!state?.current?.waiting);
  $('doctor').disabled=wait;$('form').querySelector('button').disabled=wait;
  $('interrupt').disabled=!reply&&!rt;
  if($('endspeech'))$('endspeech').disabled=state?.current?.stage!=='live'||ending||(!rt&&!mic);
  const recovery=state?.current?.stage==='live'&&state.current.waiting&&!busy&&!ending;
  $('recovery').hidden=!recovery;
  if(!recovery)$('replaceform').hidden=true;
  syncPending();
}
function medianMs(arr){
  if(!arr?.length)return null;
  const v=[...arr].sort((a,b)=>a-b), m=Math.floor(v.length/2);
  return v.length%2?v[m]:(v[m-1]+v[m])/2;
}
function formatSpeed(s){
  if(s.turnTimings?.length){
    const ordinary=s.turnTimings.filter(t=>t.path!=='pending-send').map(t=>t.experiencedMs);
    const held=s.turnTimings.filter(t=>t.path==='pending-send').map(t=>t.experiencedMs);
    const parts=[];
    if(ordinary.length)parts.push('Typical reply '+(medianMs(ordinary)/1000).toFixed(1)+' s ('+ordinary.length+')');
    const dispatch=s.dispatchTimes||[];
    if(dispatch.length)parts.push('To AI '+(medianMs(dispatch)/1000).toFixed(1)+' s');
    if(held.length)parts.push(held.length+' held '+(medianMs(held)/1000).toFixed(1)+' s');
    return parts.join(' · ');
  }
  if(s.latencies.length)return 'Typical reply '+(medianMs(s.latencies)/1000).toFixed(1)+' s ('+s.latencies.length+', legacy)';
  return '';
}
function renderReport(s){
  const panel=$('report'),r=s.report;
  panel.replaceChildren();
  $('mark').hidden=r?.version===4;
  $('mark').textContent=r?(r.version<4?'Upgrade to full v4 feedback':'Generate detailed feedback'):'Generate feedback';
  $('mark').disabled=!s.turns.some(t=>t.role==='doctor');
  $('copytranscript').disabled=!s.turns.length;
  $('copyreview').disabled=!s.turns.length;
  if(!r){
    if(!s.turns.some(t=>t.role==='doctor')){
      const msg=node('p','No spoken or typed doctor turns were saved for this station, so feedback cannot be generated.');
      msg.className='meta';panel.append(msg);
    }else if(state?.activeDebriefProvider==='chatgpt'&&!state?.creditCheck){
      const tip=node('p','Tip: tick the ChatGPT usage checkbox in Connection & audio (or choose OpenAI/Gemini debrief) before clicking Generate feedback.');
      tip.className='meta';panel.append(tip);
    }
    return;
  }
  if(r.version!==2&&r.version!==3&&r.version!==4){
    for(const [k,title] of Object.entries({gathering:'Data gathering',management:'Clinical management',relating:'Relating to others',quote:'Your words',strength:'What worked',opportunity:'Missed opportunity',drill:'Practise on replay'}))
      panel.append(node('h4',title),node('p',r[k]));
    return;
  }
  const bandLabels={clear_pass:'Clear Pass (CP)',borderline_pass:'Pass (P)',borderline_fail:'Fail (F)',clear_fail:'Clear Fail (CF)'};
  if(r.bands){
    const grid=node('div','');grid.className='bands';
    if(r.overallBand){
      const ob=node('div','');ob.className='band '+(r.overallBand||'');
      ob.append(node('span','Overall estimate'),node('strong',bandLabels[r.overallBand]||r.overallBand));
      grid.append(ob);
    }
    for(const [key,title] of [['d1','Data Gathering'],['d2','Clinical Management (Weighted)'],['d3','Relating to Others']]){
      const b=node('div','');b.className='band '+(r.bands[key]||'');
      b.append(node('span',title),node('strong',bandLabels[r.bands[key]]||r.bands[key]));
      grid.append(b);
    }
    panel.append(grid);
  }
  const priority=r.findings.find(f=>f.id===r.safetyId);
  if(r.safetyCap||priority){
    const box=node('section','');box.className='safety-banner';
    box.append(node('h3','⚠ Critical Safety Priority'),node('p',r.safetyCap||priority.note));
    panel.append(box);
  }
  for(const [title,value] of [['What worked',r.strength],['Focus for replay',r.opportunity],['ICE & dilemma check',r.iceCheck],['Pacing & structure',r.pacingNote],['A line to try',r.example],['Next-station drill',r.drill]]){
    if(value)panel.append(node('h4',title),node('p',value));
  }
  if(r.rewrites?.length){
    panel.append(node('h3','Say this instead (targeted rewrites)'));
    for(const rw of r.rewrites){
      const card=node('div','');card.className='rewrite';
      card.append(node('b',`Turn ${rw.turn} — you said: “${rw.said}”`),node('p',`Try instead: “${rw.better}”`),node('p',rw.why));
      panel.append(card);
    }
  }
  const noteText=r.version===4
    ?'Full-criteria AI practice coaching (band estimates are practice guides, not official RCGP scores). Expand any criterion for verbatim transcript turns.'
    :'AI practice coaching on selected criteria (band estimates are practice guides, not official RCGP scores).';
  const noteEl=node('p',noteText);noteEl.className='meta';panel.append(noteEl);
  const labels={met:'Met',partial:'Partly met',absent:'Not addressed',unclear:'Insufficient evidence'};
  const icons={met:'✓',partial:'◐',absent:'✗',unclear:'—'};
  const domains=[['d1',1,'Data Gathering & Diagnosis'],['d2',2,'Clinical Management & Complexity'],['d3',3,'Relating to Others']];
  for(const [key,num,title] of domains){
    const df=r.findings.filter(x=>x.domain===num);
    const dom=r.domains?.[key];
    const card=node('section','');card.className='domain-card';
    const head=node('div','');head.className='domain-card-head';
    head.append(node('h3',title));
    const stats=node('div','');stats.className='domain-stats';
    const metCount=df.filter(x=>x.status==='met').length;
    const partCount=df.filter(x=>x.status==='partial').length;
    const scorePill=node('span',`${metCount}/${df.length} met${partCount?` · ${partCount} partial`:''}`);
    scorePill.className='pill';
    stats.append(scorePill);
    if(r.bands?.[key]){
      const bp=node('span',bandLabels[r.bands[key]]||r.bands[key]);
      bp.className='pill '+(r.bands[key].includes('fail')?'safety':'done');
      stats.append(bp);
    }
    head.append(stats);card.append(head);
    if(dom?.concerns?.length){
      const tags=node('div','');tags.className='concern-tags';
      for(const c of dom.concerns){const t=node('span','⚠ '+c);t.className='concern-tag';tags.append(t);}
      card.append(tags);
    }
    for(const f of df){
      const row=node('div','');row.className='crit-row';
      const ch=node('div','');ch.className='crit-head';
      const ic=node('span',icons[f.status]||'—');ic.className='crit-icon '+f.status;ic.title=labels[f.status];
      const ct=node('span',`${f.text} — ${labels[f.status].toLowerCase()}`);ct.className='crit-text';
      ch.append(ic,ct);row.append(ch);
      if(f.note){const cn=node('p',f.note);cn.className='crit-note';row.append(cn);}
      const turns=[...new Set([f.doctorTurn,f.patientTurn,f.outcomeTurn].filter(Boolean))].sort((a,b)=>a-b);
      if(turns.length){
        const evidence=node('details','');
        evidence.append(node('summary',`Transcript evidence (turn ${turns.join(', ')})`));
        for(const n of turns){
          const turn=s.turns[n-1];
          if(turn)evidence.append(node('h4',(turn.role==='doctor'?'You · GP':'Patient')+' · turn '+n),node('p',turn.text));
        }
        row.append(evidence);
      }
      card.append(row);
    }
    if(dom){
      for(const [heading,items,cls,prefix] of [
        ['What was done well',dom.doneWell,'well','✓ '],
        ['What was missing',dom.missing,'miss','⚠ '],
        ['How to improve',dom.improve,'tip','💡 '],
      ]){
        if(!items?.length)continue;
        const blk=node('div','');blk.className='coach-block';
        blk.append(node('h4',heading));
        const ul=document.createElement('ul');ul.className='coach-list '+cls;
        for(const txt of items)ul.append(node('li',prefix+txt));
        blk.append(ul);card.append(blk);
      }
    }
    panel.append(card);
  }
}
function render(next){
  state=next;const s=state.current, live=s?.stage==='live',ended=s?.stage==='ended';
  if(state.notice)warn(state.notice);
  $('pool').textContent=state.stationMode==='telephone'?state.telephone:state.remote;
  if($('poollabel'))$('poollabel').textContent=state.stationMode==='telephone'?'Telephone stations':'Remote stations (Tel + Video)';
  if($('stationMode'))$('stationMode').value=state.stationMode||'remote';
  renderCatalog();
  if($('navIngest'))$('navIngest').hidden=!window.studio?.isWeb;
  $('welcome').hidden=!!s;$('station').hidden=!s;
  if($('practiceHead'))$('practiceHead').hidden=!!s;
  $('account').textContent=state.connected?'Connected':state.session==='connected'?'Plan permission needed':'Disconnected';
  $('connect').textContent=state.connected?'Disconnect ChatGPT':'Sign in with ChatGPT';
  const sel=$('model');sel.replaceChildren();if(!state.models.length)sel.append(new Option('Connect to load models',''));
  for(const m of state.models)sel.append(new Option(m.displayName,m.slug));sel.value=state.model;
  $('cap').checked=state.creditCheck;
  $('voice').value=state.voiceChoice||'auto';
  $('protectPlayback').checked=state.protectPlayback;
  $('recogniser').value=state.recogniser;
  $('captions').checked=state.liveCaptions;
  window.studioRealtime?.renderSetup(state);
  if(s){
    const modeLabel=s.modality==='video'?'Video':'Telephone';
    $('stationlabel').textContent='Station '+String(s.number).padStart(3,'0')+' · '+modeLabel;
    if($('heading'))$('heading').textContent=modeLabel+' consultation';
    const pt=parsePatientInfo(s.brief);
    if($('patientMeta'))$('patientMeta').textContent=pt.name?(pt.age?`${pt.name}, ${pt.age}`:pt.name):'';
    if($('startAvatar'))$('startAvatar').textContent=pt.initials;
    if($('liveAvatar'))$('liveAvatar').textContent=pt.initials;
    if($('liveCallerName'))$('liveCallerName').textContent=pt.name?`${pt.name}${pt.age?' · '+pt.age:''}`:'Live consultation';
    if($('startTitle'))$('startTitle').textContent=s.stage==='paused'?'Consultation paused':(pt.name?`${pt.name} is waiting`:'Your patient is waiting');
    if($('startEyebrow'))$('startEyebrow').textContent=s.stage==='paused'?'Paused · Timer frozen':'Step 1 · Read brief & prepare';
    if($('stagePill')){
      const pill=$('stagePill');
      pill.className='stage-pill '+(s.stage==='live'?'live':s.stage==='paused'?'paused':s.stage==='ended'?'ended':'ready');
      pill.textContent=s.stage==='live'?'LIVE':s.stage==='paused'?'PAUSED':s.stage==='ended'?'DEBRIEF':'READY';
    }
    if($('enginePill')){
      const eng=s.stage==='live'?(s.voiceEngine||state.voiceEngine):state.voiceEngine;
      const localLabel=state.activeSpeechBackend==='google-tts'?'Google Cloud Speech + ChatGPT':state.activeSpeechBackend==='deepgram'?'Deepgram + ChatGPT':'Local speech';
      const engMap={'openai-realtime':'OpenAI Realtime','vertex-live':'Vertex AI Live (GCP)','gemini-live':'Gemini Live','local':localLabel};
      if(eng&&engMap[eng]){$('enginePill').textContent=engMap[eng];$('enginePill').hidden=false;}
      else $('enginePill').hidden=true;
    }
    if($('quickPause')){
      $('quickPause').hidden=!['live','paused'].includes(s.stage);
      $('quickPause').textContent=s.stage==='paused'?'Resume':'Pause';
    }
    if($('quickEnd'))$('quickEnd').hidden=!['live','paused'].includes(s.stage);
    if($('quickNext'))$('quickNext').hidden=s.stage!=='ended';
    if($('brief').dataset.station!==s.id){record(s.brief);$('brief').dataset.station=s.id;$('notes').open=true;if($('jotting'))$('jotting').value='';if($('coachHint')){$('coachHint').textContent='';$('coachHint').hidden=true;}turnSeqStation=null;prepDeadline=0;$('minutes').value='12';}
    if($('scratchpad'))$('scratchpad').hidden=ended;
    if($('coachCard')){
      $('coachCard').hidden=ended||!window.studio?.isWeb;
      if($('coachToggle'))$('coachToggle').checked=state.coachEnabled===true;
      if($('coachBody'))$('coachBody').hidden=!state.coachEnabled;
      if($('coachBtn'))$('coachBtn').disabled=!['live','paused'].includes(s.stage);
    }
    $('startbox').hidden=!['brief','paused'].includes(s.stage);$('livebox').hidden=!live;
    const readyToBegin=typeof state.canBegin==='boolean'?state.canBegin:(state.connected&&state.creditCheck&&!!state.models.length);
    const engLabel=state.voiceEngine==='openai-realtime'?'OpenAI Realtime Voice (WebRTC)':state.voiceEngine==='vertex-live'?'Vertex AI Gemini Live (GCP Credits)':state.voiceEngine==='gemini-live'?'Google Gemini Live Voice':'Local speech';
    $('ready').textContent=readyToBegin?`Engine: ${engLabel}. The timer begins when you start.`:'Configure your selected voice engine / API key (or ChatGPT plan) in Connection & audio before starting.';
    $('stationlength').hidden=s.stage!=='brief';
    if($('picker'))$('picker').hidden=s.stage!=='brief';
    $('begin').disabled=!readyToBegin;
    $('begin').textContent=s.stage==='paused'?'Resume consultation':'Begin consultation';
    $('random').hidden=s.stage!=='brief';
    if($('preptimer')){$('preptimer').hidden=s.stage!=='brief';$('preptimer').textContent=prepDeadline?'Stop reading timer':'3:00 reading timer';}
    $('endpaused').hidden=s.stage!=='paused';
    if(ended)updateAudioButton(s);
    if(s.stage==='paused'){if(mic||window.studioRealtime?.isActive())stopMic();closeRecording();$('ready').textContent=s.waiting?'Your question is saved and the timer is paused. Resume when ready.':'Consultation paused. Resume whenever you are ready.';}
    if($('turnBadge'))$('turnBadge').textContent=String(s.turns.length);
    $('turns').replaceChildren();
    for(const [idx,t] of s.turns.entries()){
      const div=node('div','');
      div.className='turn '+(t.role==='doctor'?'gp':'pt');
      div.append(node('b',`${t.role==='doctor'?'You · GP':'Patient'} · #${idx+1}`),node('span',t.text));
      $('turns').append(div);
    }
    if(live&&$('turns'))$('turns').scrollTop=$('turns').scrollHeight;
    const usageNote=s.usage?.usd>0
      ? ` · Est. API cost: ~$${s.usage.usd.toFixed(2)} (~${Math.max(1,Math.round(s.usage.usd*79))}p · ${s.usage.model||s.voiceEngine})`
      : s.stage==='ended'&&s.voiceEngine==='local'
      ? ' · $0 extra (ChatGPT / local speech)'
      : '';
    $('topic').textContent=(s.topic||'')+usageNote;renderReport(s);renderFullCase(s);renderTutor(s);
    if($('debriefEpisode')){
      const upInfo=state.episodeBySession?.[s.id];
      $('debriefEpisode').textContent=upInfo?.hasAudio?'🎧 Play My Upgrade':upInfo?'✨ Open My Upgrade':'✨ Upgrade My Consult to Audio';
      $('debriefEpisode').classList.toggle('ready',!!upInfo?.hasAudio);
    }
    if($('workspaceBar')){
      const showBar=live||s.stage==='paused'||ended||s.turns.length>0;
      $('workspaceBar').hidden=!showBar;
      if($('wtabDebrief'))$('wtabDebrief').disabled=!ended;
      if($('wtabTutor'))$('wtabTutor').disabled=!ended||!window.studio?.isWeb;
      if($('wtabScheme'))$('wtabScheme').disabled=!ended;
      if($('openTutorBtn'))$('openTutorBtn').hidden=!ended||!window.studio?.isWeb;
      if(lastWorkspaceStation!==s.id||lastWorkspaceStage!==s.stage){
        stopTutorVoice();
        lastWorkspaceStation=s.id;lastWorkspaceStage=s.stage;
        activeWorkspaceTab=ended?'debrief':'transcript';
      }
      if(!ended&&activeWorkspaceTab!=='transcript')activeWorkspaceTab='transcript';
      setWorkspaceTab(activeWorkspaceTab);
    }else{
      $('debrief').hidden=!ended;
      $('transcript').hidden=!s.turns.length;
    }
    $('speed').textContent=formatSpeed(s);
    if(live&&phase==='idle'&&!window.studioRealtime?.isActive())$('phase').textContent=s.waiting?'Your question is saved. Retry, edit or skip it to continue.':heldText()?'Your spoken follow-up is saved below — click Send saved question or keep speaking.':mic?'Listening for your next turn…':'Type your next turn or enable the microphone.';
  }
  renderHistory();
  if(tab==='library')renderLibrary();
  buttons();clock();
  window.studioEpisodes?.onStateChange(state);
}
function updatePacing(s,sec){
  if(!$('dgBar')||!$('cmBar'))return;
  const totalSec=s.stage==='brief'?Number($('minutes').value)*60:Math.round((s.durationMs??720000)/1000);
  const halfSec=Math.max(1,Math.round(totalSec/2));
  const elapsed=s.stage==='brief'?0:Math.max(0,Math.min(totalSec,totalSec-sec));
  const dg=Math.min(elapsed,halfSec);
  const cm=Math.max(0,elapsed-halfSec);
  $('dgTime').textContent=`${fmtMMSS(dg)} / ${fmtMMSS(halfSec)}`;
  $('cmTime').textContent=`${fmtMMSS(cm)} / ${fmtMMSS(totalSec-halfSec)}`;
  $('dgBar').style.width=(dg/halfSec*100).toFixed(1)+'%';
  $('cmBar').style.width=(cm/Math.max(1,totalSec-halfSec)*100).toFixed(1)+'%';
  if($('pacingHint')){
    if(s.stage==='brief')$('pacingHint').textContent=prepDeadline?'Reading prep timer active':`Target: ${fmtMMSS(halfSec)} Data Gathering · ${fmtMMSS(totalSec-halfSec)} Management`;
    else if(s.stage==='paused')$('pacingHint').textContent='Paused · timer frozen';
    else if(s.stage==='ended')$('pacingHint').textContent=`Completed in ${fmtMMSS(elapsed)}`;
    else if(sec<=120)$('pacingHint').textContent='Final 2 min · safety-netting & wrap-up';
    else if(elapsed>=halfSec-20&&elapsed<=halfSec+25)$('pacingHint').textContent='Halfway · transition to Clinical Management';
    else if(elapsed<halfSec)$('pacingHint').textContent='Phase 1 · Data Gathering & ICE';
    else $('pacingHint').textContent='Phase 2 · Clinical Management & shared plan';
  }
}
function clock(){
  const s=state?.current;if(!s)return;
  const el=$('timer');
  if(s.stage==='brief'&&prepDeadline){
    const rem=Math.max(0,Math.ceil((prepDeadline-Date.now())/1000));
    el.textContent='Prep '+fmtMMSS(rem);
    el.classList.toggle('timer-warn',rem<=60&&rem>20);
    el.classList.toggle('timer-danger',rem<=20);
    updatePacing(s,Number($('minutes').value)*60);
    if(rem===0){prepDeadline=0;if($('preptimer'))$('preptimer').textContent='3:00 reading timer';playTwoMinChime();}
    return;
  }
  const sec=s.stage==='paused'?Math.ceil(s.remaining/1000)
    :s.stage==='live'?Math.max(0,Math.ceil((s.deadline-Date.now())/1000))
    :s.stage==='ended'?(Number.isFinite(s.remaining)?Math.ceil(s.remaining/1000):Math.max(0,Math.ceil((s.deadline-s.ended)/1000)))
    :Number($('minutes').value)*60;
  el.textContent=fmtMMSS(sec);
  el.classList.toggle('timer-warn',s.stage==='live'&&sec<=180&&sec>60);
  el.classList.toggle('timer-danger',s.stage==='live'&&sec<=60);
  updatePacing(s,sec);
  if(s.stage==='live'&&sec<=120&&sec>115&&twoMinChimedStation!==s.id){
    twoMinChimedStation=s.id;
    if(mic||window.studioRealtime?.isActive())playTwoMinChime();
  }
}
setInterval(clock,250);
function caption(text='',draft=false){
  $('caption').hidden=!text||(draft&&!$('captions').checked);
  $('caption').textContent=text;
}
function stopMic(){caption();recorder?.attachMic(null);recorder?.attachRemote?.(null);clearFlush();micRequest++;mic?.close();mic=null;window.studioRealtime?.stop();$('microphone').textContent='Enable microphone';$('micstatus').textContent='Microphone off';$('signal').style.setProperty('--level',0);if(phase==='recognising')setPhase('idle','Microphone off');buttons();}
function stopTest(){testRequest++;testMic?.close();testMic=null;$('testmic').textContent='Test microphone';}
let preview;
function stopPreview(){preview?.pause();preview=null;}
function unfinishedAcknowledgement(text){
  const phrase=text.toLowerCase().replace(/[^a-z\s]/g,' ').replace(/\s+/g,' ').trim();
  return /^(?:(?:okay|ok|right|mm|hm|mhm|yeah|um|uh|well|yes) )*(?:and|but|so)$/.test(phrase);
}
async function startMic(){
  if(window.studioRealtime?.isRealtimeMode(state)){
    if(window.studioRealtime.isActive()){stopMic();return;}
    micStoppedByTab=false;
    const req=++micRequest;
    const s=state.current;
    const eng=s.voiceEngine||state.voiceEngine;
    await window.studioRealtime.start(s,eng,{
      setStatus(phaseText,statusText){$('phase').textContent=phaseText;$('micstatus').textContent=statusText;},
      setPhase(phaseText){$('phase').textContent=phaseText;},
      setCaption(text,draft){caption(text,draft);},
      onTurns(patch){
        if(!patch||state?.current?.id!==s.id||!Array.isArray(patch.turns))return;
        state.current.turns=patch.turns;
        if(Number.isInteger(patch.lastVoiceTurnId))state.current.lastVoiceTurnId=patch.lastVoiceTurnId;
        if($('turnBadge'))$('turnBadge').textContent=String(patch.turns.length);
        const box=$('turns');
        if(box){
          box.replaceChildren();
          for(const [idx,t] of patch.turns.entries()){
            const div=node('div','');
            div.className='turn '+(t.role==='doctor'?'gp':'pt');
            div.append(node('b',`${t.role==='doctor'?'You · GP':'Patient'} · #${idx+1}`),node('span',t.text));
            box.append(div);
          }
          box.scrollTop=box.scrollHeight;
        }
        if($('transcript')&&activeWorkspaceTab==='transcript')$('transcript').hidden=false;
      },
      onState(next){if(state?.current?.id===s.id)render(next);},
      onError(msg){warn(msg);},
      getRecorder(){return recorder;},
      attachMic(stream){
        if(!s.recordAudio||!stream)return;
        if(recorder?.id===s.id){recorder.attachMic(stream);return;}
        const candidate=new StationRecorder(s.id);
        startingRecording=(async()=>{
          try{
            await candidate.start(stream);
            if(req===micRequest&&state.current?.stage==='live'&&!ending)recorder=candidate;
            else await candidate.finish();
          }catch(e){await candidate.finish().catch(()=>{});warn('MP3 recording unavailable. '+e.message);}
        })();
      },
      attachRemote(stream){
        startingRecording.then(()=>{if(recorder?.id===s.id)recorder.attachRemote?.(stream);});
      },
    });
    if(req!==micRequest||state.current?.stage!=='live'){window.studioRealtime.stop();return;}
    $('microphone').textContent='Mute microphone';
    buttons();
    return;
  }
  if(mic){stopMic();return;}
  micStoppedByTab=false;
  const req=++micRequest;
  let context=null, serial=0, queue=Promise.resolve();
  const recent=()=>lastPlayback?.station===state.current?.id&&performance.now()-lastPlayback.at<320?{...lastPlayback,during:false}:null;
  const audible=()=>!!reply&&phase==='playing'&&!!playing&&!playing.paused;
  const betweenChunks=()=>!!reply&&!audible()&&completed>0;
  // Keep listening during thinking & pre-first-audio preparing so follow-up clauses are never dropped;
  // gate noisy-room protection across audible playback, between-sentence preparing gaps, and the 320 ms tail.
  const listenAllowed=()=>{
    if(state?.current?.stage!=='live'||state.current.waiting||ending)return false;
    if(audible())return !state.protectPlayback;
    if(state.protectPlayback&&(betweenChunks()||recent()))return false;
    return true;
  };
  const scheduleFlush=(station,end,turnId)=>{
    clearFlush();
    flushTimer=setTimeout(()=>{
      flushTimer=null;
      if(req!==micRequest||ending||busy||reply||state?.current?.id!==station||state?.current?.stage!=='live')return;
      if(mic?.talk)return;
      const held=heldText();
      if(!held)return;
      clearHeld(true);
      if(unfinishedAcknowledgement(held)){diagnostic('unfinished-acknowledgement',undefined,station,turnId);setPhase('idle','Listening for your next turn…');return;}
      doctorTurn(held,true,end,{path:'flushed',turnId}).catch(e=>warn(e.message));
    },2000);
  };
  const device=new LaptopMic(listenAllowed,audible,
    ()=>{clearFlush();serial++;
      const preAudioWait=(busy&&!reply)||(!!reply&&!audible()&&completed===0);
      const spokenSoFar=()=>lastPlayback?.id===reply?.id?lastPlayback.text:reply.chunks.slice(0,completed).join(' ');
      context=audible()
        ?{id:reply.id,text:reply.chunks.slice(0,completed+1).join(' '),during:true}
        :betweenChunks()
        ?{id:reply.id,text:spokenSoFar(),during:false}
        :preAudioWait
        ?{busyWait:true}
        :recent();
      if(!context){caption();$('phase').textContent='Listening…';}},
    (data,end,continued=false,preview=null,encodeFinal=null)=>{
      if($('caption').textContent.startsWith('Draft'))caption();
      const segment=serial, over=context?{...context}:null, station=state.current?.id;
      if(over&&!over.busyWait){
        if(reply&&over.id===reply.id)over.text=audible()?reply.chunks.slice(0,completed+1).join(' '):(lastPlayback?.id===reply.id?lastPlayback.text:reply.chunks.slice(0,completed).join(' '));
        else if(lastPlayback?.id===over.id)over.text=lastPlayback.text;
      }
      const recognise=async()=>{
        if(req!==micRequest||ending)return;
        const turnId=nextTurnId(station);
        if(!reply&&!busy)setPhase('recognising','Transcribing on this laptop…');
        const start=performance.now();
        if(Number.isFinite(end))diagnostic('vad-tail',Math.max(0,start-end),station,turnId);
        const early=preview?await preview:null;
        if(req!==micRequest||ending)return;
        const usedEarly=!!(early&&typeof early.text==='string');
        const text=usedEarly?early.text:await call('listen',{data:data??encodeFinal(),id:station});
        if(req!==micRequest||state.current?.id!==station||state.current.stage!=='live'||ending)return;
        if(usedEarly){
          diagnostic('recognition-overlap',Math.max(0,Math.min(start,early.done)-early.started),station,turnId);
          diagnostic('recognition',early.done-early.started,station,turnId);
        }else diagnostic('recognition',performance.now()-start,station,turnId);
        const verdict=(over&&!over.busyWait)?overlapDecision(text,over.text,over.during):text.trim()?'speech':'no-speech';
        if(verdict!=='speech'){diagnostic(verdict,undefined,station,turnId);return;}
        // Preserve spoken follow-up into #pendingbox without touching a manual typed draft.
        const existingHeld=heldText();
        const combined=[existingHeld,text.trim()].filter(Boolean).join(' ');
        if(!existingHeld&&over?.busyWait&&unfinishedAcknowledgement(text)){
          diagnostic('unfinished-acknowledgement',undefined,station,turnId);return;
        }
        if(over?.busyWait||(busy&&!reply)||state.current?.waiting){
          setHeld(combined,'thinking',end,turnId);
          diagnostic('speech-during-thinking',undefined,station,turnId);
          return;
        }
        if(reply){
          if(!over||over.id!==reply.id){
            setHeld(combined,'preserved',end,turnId);
            diagnostic('turn-preserved',undefined,station,turnId);
            return;
          }
          diagnostic('overlap-confirmed',undefined,station,turnId);
          await cut();
        }
        if(continued){
          setHeld(combined,'holding',end,turnId);
          diagnostic('long-turn-joined',undefined,station,turnId);
          setPhase('idle','Go on — keeping your explanation together…');
          scheduleFlush(station,end,turnId);return;
        }
        if(serial!==segment||unfinishedAcknowledgement(combined)||/\b(?:and|but|because|so that)[\s.,…-]*$/i.test(combined)){
          setHeld(combined,'holding',end,turnId);
          diagnostic('incomplete-phrase',undefined,station,turnId);
          setPhase('idle','Go on — I’m keeping those words with your next phrase.');
          scheduleFlush(station,end,turnId);return;
        }
        clearHeld(true);
        // Do not hold the recognition queue while the patient is talking.
        doctorTurn(combined,true,end,{path:'model',turnId}).catch(e=>warn(e.message));
      };
      queue=queue.then(recognise).catch(e=>warn(e.message)).finally(()=>{
        if(req===micRequest&&phase==='recognising'&&!busy)setPhase('idle','Listening for your next turn…');
      });
    },
    power=>$('signal').style.setProperty('--level',Math.min(1,power*7)));
  let previewRunning=false;
  let captionRunning=false;
  device.onCaption=(encode,rolling)=>{
    if(!$('captions').checked||captionRunning||busy||reply||ending||req!==micRequest||state.current?.stage!=='live')return;
    const segment=serial,station=state.current.id;
    captionRunning=true;
    call('caption',{id:station,data:encode()}).then(text=>{
      if(!text||!device.talk||segment!==serial||req!==micRequest||ending||busy||reply||state.current?.id!==station||state.current.stage!=='live')return;
      caption('Draft · '+(rolling?'… ':'')+text,true);
    }).catch(()=>{}).finally(()=>{captionRunning=false;});
  };
  device.onPause=encode=>{
    if(previewRunning||busy||reply||ending||req!==micRequest||state.current?.stage!=='live')return null;
    previewRunning=true;
    const started=performance.now();
    return call('listen',{data:encode(),id:state.current.id})
      .then(text=>({text,started,done:performance.now()}),()=>null)
      .finally(()=>{previewRunning=false;});
  };
  await device.open();
  if(req!==micRequest||state.current?.stage!=='live'){device.close();return;}
  mic=device;
  if(state.current.recordAudio && device.stream){
    const id=state.current.id;
    if(recorder?.id===id)recorder.attachMic(device.stream);
    else {
      const candidate=new StationRecorder(id);
      startingRecording=(async()=>{
        try{
          await candidate.start(device.stream);
          if(req===micRequest && mic===device && state.current?.stage==='live' && !ending)recorder=candidate;
          else await candidate.finish();
        }catch(e){await candidate.finish().catch(()=>{});warn('MP3 recording unavailable. '+e.message);}
      })();
      await startingRecording;
      if(req!==micRequest)return;
    }
  }
  $('microphone').textContent='Mute microphone';$('micstatus').textContent='Microphone on';$('phase').textContent='Listening for your next turn…';
  buttons();
}
async function endMySpeech(){
  const s=state?.current;if(!s||s.stage!=='live'||ending)return;
  if(window.studioRealtime?.isActive()){
    diagnostic('manual-end-speech');
    window.studioRealtime.commitSpeech();
    return;
  }
  if(mic?.flushNow?.()){
    diagnostic('manual-end-speech');
    return;
  }
  const held=heldText();
  if(held&&!busy&&!reply){
    clearFlush();clearHeld(true);
    diagnostic('manual-end-speech');
    await doctorTurn(held,true,performance.now(),{path:'flushed',turnId:nextTurnId(s.id)});
  }
}
async function cut(){
  if(window.studioRealtime?.isActive()){window.studioRealtime.interrupt();return;}
  clearFlush();token++;const r=reply;reply=null;
  call('cancelSpeak').catch(()=>{});
  if(playing){playing.pause();playing=null;if(r)lastPlayback={station:r.station,id:r.id,text:r.chunks.slice(0,completed+1).join(' '),at:performance.now()};}
  if(r){await call('heard',{id:r.station,reply:r.id,count:completed,interrupted:true});}
  busy=false;setPhase('idle','Listening for your next turn…');
}
function play(audio,stamp){
  return new Promise((resolve,reject)=>{
    const stop=setInterval(()=>{if(stamp!==token){clearInterval(stop);resolve(false);}},35);
    const done=value=>{clearInterval(stop);resolve(value);};
    audio.onended=()=>done(true);
    audio.onerror=()=>{clearInterval(stop);reject(Error('Patient audio could not play.'));};
    audio.play().catch(e=>{clearInterval(stop);if(stamp!==token)resolve(false);else reject(e);});
  });
}
async function doctorTurn(text,voice,end,meta={}){
  const s=state.current;if(s?.stage!=='live'||busy)return;
  clearFlush();lastPlayback=null;
  const stamp=++token;busy=true;setPhase('thinking','Patient is considering your question…');
  const commitAt=performance.now();
  const path=meta.path||(voice?'model':'typed');
  const turnId=meta.turnId||nextTurnId(s.id);
  if(voice&&text)caption('Heard · '+text);
  try{
    const speechEnd=voice&&path==='model'&&Number.isFinite(end)?performance.timeOrigin+end:undefined;
    const r=await call('turn',{id:s.id,text,voice,turnId,speechEnd,playVoice:!!mic,replace:meta.replace,expectedTurnId:meta.expectedTurnId});
    if(stamp!==token||ending)return;
    reply={...r,station:s.id};completed=0;
    const tid=r.turnId||turnId;
    if(!mic){await call('heard',{id:s.id,reply:r.id,count:r.chunks.length});reply=null;$('transcript').open=true;}
    else{
      const prepare=chunk=>call('speak',{text:chunk,voice:s.voice,reply:r.id}).then(wav=>({wav}),error=>({error}));
      const ttsStart=performance.now();
      let next=prepare(r.chunks[0]);
      let measuredFirst=false;
      for(let i=0;i<r.chunks.length;i++){
        setPhase('preparing','Preparing the patient’s voice…');
        const {wav,error}=await next;
        if(stamp!==token)return;
        if(error)throw error;
        if(i+1<r.chunks.length)next=prepare(r.chunks[i+1]);
        if(!wav){
          diagnostic('empty-chunk-skipped',undefined,s.id,tid);
          completed=i+1;await call('heard',{id:s.id,reply:r.id,count:completed});
          continue;
        }
        if(!measuredFirst){measuredFirst=true;diagnostic('first-voice-ready',performance.now()-ttsStart,s.id,tid);}
        const audio=new Audio('data:audio/wav;base64,'+wav);playing=audio;
        if(i===0&&voice){
          audio.onplaying=()=>{
            const now=performance.now();
            const experiencedMs=Number.isFinite(end)?now-end:now-commitAt;
            const commitMs=now-commitAt;
            call('latency',{id:s.id,ms:experiencedMs,commitMs,turnId:tid,path:r.opening?'opening':path}).catch(()=>{});
          };
        }
        setPhase('playing',state.protectPlayback?'Patient speaking · use Interrupt patient to take the floor':'Patient speaking · short acknowledgements let them continue');
        let detach;
        try{detach=recorder?.playback(audio);}catch(e){if(recorder)recorder.error=e;warn('Patient audio could not be added to the recording.');}
        try{if(!await play(audio,stamp)||stamp!==token)return;}finally{detach?.();}
        lastPlayback={station:s.id,id:r.id,text:r.chunks.slice(0,i+1).join(' '),at:performance.now()};
        playing=null;completed=i+1;await call('heard',{id:s.id,reply:r.id,count:completed});
      }
      reply=null;
    }
  }catch(e){
    if(reply&&stamp===token){
      diagnostic('playback-failure',undefined,s.id,turnId);
      // Preserve remaining reply text in transcript if audio playback fails so trainee doesn't lose the patient's answer.
      await call('heard',{id:s.id,reply:reply.id,count:reply.chunks.length}).catch(()=>{});
      reply=null;playing=null;
      $('transcript').open=true;
    }
    if(!ending)warn(e.message);
  }
  finally{if(stamp===token){busy=false;setPhase('idle','');}render(await call('state'));}
}
async function ended(expired=false){
  if(ending)return;ending=true;
  const hadPending=!!heldText();
  clearHeld(true);userTyped=false;micStoppedByTab=false;
  try{await window.studioRealtime?.flush?.().catch(()=>{});stopMic();await cut();await startingRecording;await closeRecording();const id=state?.current?.id;render(expired?await call('state'):await call('end',{id}));if(window.innerWidth<=1100)$('notes').open=false;
    if(state.current?.audioStatus==='pending')exportAudio(state.current,false).catch(e=>warn(e.message));
    if(expired)warn('Time is up. Your consultation has been saved.'+(hadPending?' Your unsent pending question was not delivered.':''));}
  finally{ending=false;}
}
action('new',async()=>{prepDeadline=0;render(await call('sheet'));call('warm').catch(e=>warn(e.message));});
action('random',async()=>{prepDeadline=0;render(await call('sheet'));call('warm').catch(e=>warn(e.message));});
action('pickload',async()=>{const file=$('stationpick')?.value;if(!file)return;prepDeadline=0;render(await call('sheet',{file}));call('warm').catch(e=>warn(e.message));});
if($('stationPlanScope'))$('stationPlanScope').onchange=renderCatalog;
action('preptimer',()=>{prepDeadline=prepDeadline?0:Date.now()+180000;$('preptimer').textContent=prepDeadline?'Stop reading timer':'3:00 reading timer';clock();});
action('next',async()=>{prepDeadline=0;render(await call('sheet'));call('warm').catch(e=>warn(e.message));});
action('replay',async()=>{prepDeadline=0;render(await call('sheet',{replay:state.current.id}));call('warm').catch(e=>warn(e.message));});
action('tosetup',async()=>showTab('setup'));
async function pauseStation(){
  const s=state?.current;if(!s||s.stage!=='live'||ending)return;
  stopMic();await cut();await startingRecording;await closeRecording();
  render(await call('pause',{id:s.id}));
}
action('begin',async()=>{
  prepDeadline=0;stopTest();stopPreview();const wasWaiting=!!state.current?.waiting;
  render(await call('begin',{minutes:Number($('minutes').value),recordAudio:$('recordAudio').checked}));
  if(window.innerWidth<=1100)$('notes').open=false;
  call('warm').catch(e=>warn(e.message));
  try{await startMic();}catch(e){warn('Microphone unavailable. You can type your turns. '+e.message);}
  if(wasWaiting&&state.current?.waiting)doctorTurn('',false).catch(e=>warn(e.message));
});
action('microphone',startMic);if($('endspeech'))action('endspeech',endMySpeech);action('interrupt',async()=>{diagnostic('manual-interrupt');await cut();});
if($('pausebtn'))action('pausebtn',pauseStation);
if($('quickPause'))action('quickPause',async()=>{
  if(state?.current?.stage==='live')await pauseStation();
  else if(state?.current?.stage==='paused')$('begin').click();
});
if($('quickEnd'))action('quickEnd',async()=>{if(confirm('Finish this consultation and open the debrief?'))await ended();});
if($('quickNext'))action('quickNext',async()=>{prepDeadline=0;render(await call('sheet'));call('warm').catch(e=>warn(e.message));});
action('end',async()=>{if(confirm('Finish this consultation and open the debrief?'))await ended();});
action('endpaused',async()=>{if(confirm('Finish the saved consultation?'))await ended();});
action('retry',()=>doctorTurn('',false,undefined,{turnId:state.current.turns.filter(t=>t.role==='doctor').at(-1)?.turnId}));
action('editquestion',async()=>{
  $('replacement').value=state.current.turns.at(-1)?.text||'';
  $('replaceform').hidden=false;
  $('replacement').focus();
});
action('cancelreplace',()=>{$('replaceform').hidden=true;});
$('replaceform').onsubmit=async e=>{
  e.preventDefault();
  if($('recovery').hidden)return;
  const text=$('replacement').value.trim();
  if(!text)return;
  warn('');
  await doctorTurn(text,false,undefined,{replace:true,expectedTurnId:state.current.turns.at(-1)?.turnId??null});
};
action('skipquestion',async()=>{
  if($('recovery').hidden)return;
  render(await call('skipQuestion',{id:state.current.id,expectedTurnId:state.current.turns.at(-1)?.turnId??null}));
});
$('doctor').oninput=()=>{clearFlush();if(!pendingReason)userTyped=!!$('doctor').value.trim();syncPending();};
action('sendpending',async()=>{
  if(busy||state.current?.waiting)return;
  const text=heldText(), end=pendingEnd, turnId=pendingTurnId;
  if(!text)return;
  clearHeld(true);
  await doctorTurn(text,true,end,{path:'pending-send',turnId});
});
action('clearpending',async()=>{clearHeld(true);});
$('form').onsubmit=async e=>{
  e.preventDefault();
  if(window.studioRealtime?.isActive()){
    const text=$('doctor').value.trim();if(!text)return;
    $('doctor').value='';userTyped=false;warn('');
    try{await window.studioRealtime.sendText(text);}catch(err){warn(err.message);}
    return;
  }
  if(busy||state.current?.waiting)return;
  clearFlush();const text=$('doctor').value.trim();if(!text)return;
  $('doctor').value='';userTyped=false;if(!pendingSpoken){pendingReason='';pendingEnd=null;pendingTurnId=null;}syncPending();warn('');
  await doctorTurn(text,false);
};
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&tab==='practice'&&(reply||window.studioRealtime?.isActive())&&state?.current?.stage==='live'){
    e.preventDefault();diagnostic('manual-interrupt');cut().catch(err=>warn(err.message));
  }else if(e.code==='Space'&&!e.repeat&&tab==='practice'&&state?.current?.stage==='live'&&(mic||window.studioRealtime?.isActive())&&!/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target?.tagName||'')&&!e.target?.isContentEditable){
    e.preventDefault();endMySpeech().catch(err=>warn(err.message));
  }
});
action('mp3',()=>exportAudio(state.current,true));
action('copytranscript',async()=>{
  if(!state?.current?.turns?.length)return;
  await navigator.clipboard.writeText(formatTranscriptText(state.current));
  const b=$('copytranscript');b.textContent='Copied transcript';setTimeout(()=>{if(b.textContent==='Copied transcript')b.textContent='Copy transcript';},1800);
});
action('copyreview',async()=>{
  if(!state?.current?.turns?.length)return;
  await navigator.clipboard.writeText(formatFullReviewText(state.current));
  const b=$('copyreview');b.textContent='Copied review pack';setTimeout(()=>{if(b.textContent==='Copied review pack')b.textContent='Copy full review';},1800);
});
if($('openTutorBtn'))$('openTutorBtn').onclick=()=>{setWorkspaceTab('tutor');call('warm',{force:true}).catch(()=>{});};
if($('tutorModeDiscuss'))$('tutorModeDiscuss').onclick=()=>setTutorMode('discuss');
if($('tutorModeDrill'))$('tutorModeDrill').onclick=()=>setTutorMode('drill');
if($('tutorVoice'))$('tutorVoice').onchange=async()=>{try{render(await call('settings',{tutorVoice:$('tutorVoice').value}));}catch(e){warn(e.message);}};
if($('tutorClear'))action('tutorClear',async()=>{if(!state?.current)return;stopTutorAudio();render(await call('tutorClear',{id:state.current.id}));});
if($('tutorStopAudio'))$('tutorStopAudio').onclick=stopTutorAudio;
document.querySelectorAll('[data-tprompt]').forEach(btn=>{
  btn.onclick=()=>sendTutorMessage(btn.dataset.tprompt,btn.dataset.tmode);
});
if($('tutorForm'))$('tutorForm').onsubmit=async e=>{
  e.preventDefault();
  const inp=$('tutorInput');const txt=inp.value.trim();if(!txt)return;
  inp.value='';
  await sendTutorMessage(txt);
};
if($('tutorMicBtn'))action('tutorMicBtn',async()=>{
  if(tutorMic){stopTutorVoice();if($('tutorStatus'))$('tutorStatus').textContent='Microphone off';return;}
  if(state?.current?.stage!=='ended')return;
  stopTutorAudio();
  call('warm',{force:true}).catch(()=>{});
  const device=new LaptopMic(
    ()=>!tutorBusy&&!tutorAudio&&activeWorkspaceTab==='tutor'&&state?.current?.stage==='ended',
    ()=>false,
    ()=>{if($('tutorStatus'))$('tutorStatus').textContent='Listening…';},
    async(data)=>{
      if(tutorBusy||!tutorMic)return;
      const stt=$('tutorStt')?.value||'google';
      const sttLabel=stt==='google'?'Google Cloud STT':stt==='deepgram'?'Deepgram STT':stt==='local'?'local Whisper':(state?.activeSpeechBackend==='google-tts'?'Google Cloud STT':state?.activeSpeechBackend==='deepgram'?'Deepgram STT':'local Whisper');
      if($('tutorStatus'))$('tutorStatus').textContent=`Transcribing your speech (${sttLabel})…`;
      try{
        const heard=await call('listen',{data,backend:stt,source:'tutor'});
        if(heard&&heard.trim())await sendTutorMessage(heard.trim());
        else if($('tutorStatus'))$('tutorStatus').textContent='Listening — speak your next response…';
      }catch(e){warn(e.message);}
    },
    ()=>{}
  );
  await device.open();
  tutorMic=device;
  $('tutorMicBtn').textContent='Stop Tutor mic';
  if($('tutorStatus'))$('tutorStatus').textContent='Listening — speak to your AI Tutor…';
});
if($('coachToggle'))$('coachToggle').onchange=async()=>render(await call('settings',{coachEnabled:$('coachToggle').checked}));
if($('coachBtn'))action('coachBtn',async()=>{
  const s=state?.current;if(!s)return;
  const btn=$('coachBtn');btn.disabled=true;btn.textContent='Thinking of a gentle nudge…';
  try{
    const r=await call('coach',{id:s.id});
    if($('coachHint')){$('coachHint').textContent=r.hint||'Keep exploring ICE and safety-netting.';$('coachHint').hidden=false;}
  }finally{btn.disabled=!['live','paused'].includes(state?.current?.stage);btn.textContent='I’m stuck · give me a gentle nudge';}
});
function renderIngestValidation(v,metaText=''){
  const box=$('ingestChecks');if(!box)return;
  box.replaceChildren();
  const addPill=(txt,cls='')=>{const p=node('span',txt);p.className='pill '+(cls||'');box.append(p);};
  addPill(v.playable?`✓ Playable · ${v.modality}`:'✗ Not playable',v.playable?'done':'safety');
  addPill(`${v.patientName||'Patient'} · Voice: ${v.voice}`);
  addPill(`${v.criteriaCount} criteria (D1:${v.domainCounts.d1} · D2:${v.domainCounts.d2} · D3:${v.domainCounts.d3})`,'video');
  if(v.pitfallsCount)addPill(`${v.pitfallsCount} safety pitfall${v.pitfallsCount===1?'':'s'}`,'safety');
  if($('ingestMeta')&&metaText)$('ingestMeta').textContent=metaText;
  const dup=$('ingestDupWarn');
  if(dup){
    if(v.duplicate){dup.textContent=`Note: A similar station already exists (#${String(v.duplicate.number).padStart(3,'0')} ${v.duplicate.title}). Change the filename if you want to keep both.`;dup.hidden=false;}
    else dup.hidden=true;
  }
}
if($('ingestFile'))$('ingestFile').onchange=async e=>{
  const f=e.target.files?.[0];if(!f)return;
  $('ingestRaw').value=await f.text();
  if($('ingestStatus'))$('ingestStatus').textContent=`Loaded ${f.name} (${$('ingestRaw').value.length.toLocaleString()} chars)`;
};
if($('ingestClear'))$('ingestClear').onclick=()=>{
  $('ingestRaw').value='';$('ingestPreviewCard').hidden=true;
  if($('ingestStatus'))$('ingestStatus').textContent='';
};
if($('ingestRun'))action('ingestRun',async()=>{
  const raw=$('ingestRaw').value.trim();
  if(raw.length<100)throw Error('Paste more case text first (at least 100 characters).');
  const btn=$('ingestRun');btn.disabled=true;
  if($('ingestStatus'))$('ingestStatus').textContent='Converting and validating with AI…';
  try{
    const res=await call('ingestPreview',{
      rawText:raw,
      provider:$('ingestProvider').value,
      modality:$('ingestModality').value,
      gender:$('ingestGender').value,
    });
    $('ingestFilename').value=res.filename;
    $('ingestMd').value=res.markdown;
    renderIngestValidation(res.validation,`Converted via ${res.provider} (${res.model})`);
    $('ingestPreviewCard').hidden=false;
    if($('ingestStatus'))$('ingestStatus').textContent='Validated! Review below and click Save.';
  }finally{btn.disabled=false;}
});
if($('ingestRevalidate'))action('ingestRevalidate',async()=>{
  const res=await call('ingestValidate',{filename:$('ingestFilename').value,markdown:$('ingestMd').value});
  $('ingestFilename').value=res.filename;
  renderIngestValidation(res.validation,'Re-validated manually');
});
async function saveIngestedCase(openAfter){
  const res=await call('ingestSave',{filename:$('ingestFilename').value,markdown:$('ingestMd').value,openAfter});
  render(res.state);
  $('ingestPreviewCard').hidden=true;
  $('ingestRaw').value='';
  if($('ingestStatus'))$('ingestStatus').textContent=`Saved ${res.savedFile} to your station bank!`;
  if(openAfter)showTab('practice');
}
if($('ingestSave'))action('ingestSave',()=>saveIngestedCase(false));
if($('ingestSaveOpen'))action('ingestSaveOpen',()=>saveIngestedCase(true));
if($('stationfilter'))$('stationfilter').oninput=renderCatalog;
if($('libsearch'))$('libsearch').oninput=renderLibrary;
if($('libfilter'))$('libfilter').onchange=renderLibrary;
if($('safetyonly'))$('safetyonly').onchange=renderHistory;
if($('stationMode'))$('stationMode').onchange=async()=>render(await call('settings',{stationMode:$('stationMode').value}));
action('mark',async()=>{
  const b=$('mark'), box=$('reportLoading'), titleEl=$('reportLoadingTitle'), detailEl=$('reportLoadingDetail');
  const upBtn=$('debriefEpisode');
  b.disabled=true;b.textContent='Generating feedback…';
  if(upBtn)upBtn.disabled=true;
  const provMap={vertex:'Vertex AI Gemini 3.1 Pro',openai:'OpenAI',gemini:'Google AI Studio Gemini',chatgpt:'ChatGPT'};
  const provLabel=provMap[state?.activeDebriefProvider]||'AI Examiner';
  if(titleEl)titleEl.textContent=`Generating RCGP Examiner Feedback (${provLabel})…`;
  const startedAt=Date.now();
  const updateLoading=()=>{
    const sec=Math.floor((Date.now()-startedAt)/1000);
    const stage=sec<8?'Reading your consultation transcript & mapping turns…'
      :sec<20?'Scoring all 3 RCGP domains (DG&D, weighted CM&C, RTO)…'
      :'Auditing clinical safety & writing targeted GP rewrites…';
    if(detailEl)detailEl.textContent=`${stage} (${sec}s)`;
  };
  updateLoading();
  if(box)box.hidden=false;
  const timer=setInterval(updateLoading,1000);
  try{
    const targetId=state?.current?.id;
    let st=await call('report',{upgrade:true,async:true});
    render(st);
    const deadline=Date.now()+360000;
    while(Date.now()<deadline){
      const cur=st?.current;
      const job=st?.reportJob;
      if(!cur||cur.id!==targetId)break;
      if(cur.report?.version===4)break;
      if(job&&job.status==='error')throw Error(job.error||'Feedback generation failed.');
      if(!job||job.status!=='running')break;
      await new Promise(r=>setTimeout(r,2000));
      st=await call('state');
      if(st?.current?.id===targetId&&st.current.report?.version===4){render(st);break;}
    }
  }finally{
    clearInterval(timer);
    if(box)box.hidden=true;
    if(upBtn)upBtn.disabled=false;
    if(state?.current)renderReport(state.current);
  }
});
action('connect',async()=>{const b=$('connect');b.disabled=true;
  try{if(state.connected){render(await call('disconnect'));}else{$('cancel').hidden=false;render(await call('connect'));}}finally{b.disabled=false;$('cancel').hidden=true;}});
action('cancel',()=>call('cancelLogin'));
action('refresh',async()=>render(await call('refresh')));action('usage',()=>call('usage'));
$('cap').onchange=async()=>render(await call('settings',{creditCheck:$('cap').checked}));
$('model').onchange=async()=>render(await call('settings',{model:$('model').value}));
$('voice').onchange=async()=>render(await call('settings',{voiceChoice:$('voice').value}));
$('recogniser').onchange=async()=>{render(await call('settings',{recogniser:$('recogniser').value}));call('warm').catch(e=>warn(e.message));};
$('minutes').onchange=clock;
$('captions').onchange=async()=>{if($('caption').textContent.startsWith('Draft'))caption();render(await call('settings',{liveCaptions:$('captions').checked}));};
$('protectPlayback').onchange=async()=>render(await call('settings',{protectPlayback:$('protectPlayback').checked}));
action('sample',async()=>{if(state.current?.stage==='live')throw Error('Use the sound check between stations.');stopTest();stopPreview();const v=++sampleVersion;
  $('testresult').textContent='Preparing a local voice sample…';
  const wav=await call('speak',{text:'Hello doctor. I wanted to talk to you about something that’s been worrying me.',voice:$('sampleVoice').value,preview:true});
  if(tab!=='setup'||v!==sampleVersion)return;
  preview=new Audio('data:audio/wav;base64,'+wav);await preview.play();$('testresult').textContent='Playing on your laptop speakers or headphones.';});
action('testmic',async()=>{if(state.current?.stage==='live')throw Error('Use the sound check between stations.');
  if(testMic){stopTest();$('testresult').textContent='Microphone test stopped.';return;}
  stopPreview();sampleVersion++;const req=++testRequest;
  const device=new LaptopMic(()=>true,()=>false,()=>{$('testresult').textContent='Listening…';},
    async(data)=>{stopTest();$('testresult').textContent='Transcribing on this laptop…';try{const t=await call('listen',{data});$('testresult').textContent=t?'Heard: '+t:'No clear speech detected.';}catch(e){warn(e.message);}},()=>{});
  await device.open();if(req!==testRequest){device.close();return;}testMic=device;$('testmic').textContent='Stop microphone test';$('testresult').textContent='Say a sentence, then pause.';});
if($('debriefEpisode'))$('debriefEpisode').onclick=()=>{
  const s=state?.current;
  if(!s)return;
  const epInfo=state?.episodeBySession?.[s.id];
  window.studioEpisodes?.openForAttempt(s.id,epInfo);
};
window.studioUI={
  showTab,
  getState:()=>state,
  warn,
  refreshState:async()=>{try{render(await call('state'));}catch{}},
};
window.studio.onExpired(()=>ended(true).catch(e=>warn(e.message)));
(async()=>{try{render(await call('state'));if(state.connected)render(await call('refresh'));}catch(e){warn(e.message);}})();
