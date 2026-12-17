const $=id=>document.getElementById(id);
let state,tab='practice',mic=null,testMic=null,token=0,playing=null,reply=null,completed=0,phase='idle',busy=false,ending=false;
let micRequest=0, testRequest=0, sampleVersion=0;
let lastPlayback=null, flushTimer=null, pendingReason='', pendingSpoken='', pendingEnd=null, pendingTurnId=null, userTyped=false, micStoppedByTab=false;
let turnSeq=0, turnSeqStation=null;
let recorder=null, closingRecording=Promise.resolve(), startingRecording=Promise.resolve();
let prepDeadline=0, twoMinChimedStation=null, activeWorkspaceTab='transcript', lastWorkspaceStation=null, lastWorkspaceStage=null;
const exportingAudio=new Set();
function initTheme(){
  const saved=localStorage.getItem('sca-theme-v2')||'light';
  const sunSvg='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
  const moonSvg='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  const apply=t=>{
    document.documentElement.dataset.theme=t;
    const meta=$('themeColorMeta');
    if(meta)meta.content=t==='dark'?'#101916':'#F4F8F6';
    if($('mobileTheme'))$('mobileTheme').textContent=t==='dark'?'Use light theme':'Use dark theme';
    const iconHtml=t==='dark'?sunSvg:moonSvg;
    const label=t==='dark'?'Switch to light theme':'Switch to dark theme';
    for(const id of ['themeToggle','mobileThemeIconBtn']){
      const b=$(id);
      if(b){
        b.innerHTML=iconHtml;
        b.title=label;
        b.setAttribute('aria-label',label);
      }
    }
  };
  apply(saved);
  if($('mobileTheme'))$('mobileTheme').onclick=()=>$('themeToggle')?.click();
  if($('mobileThemeIconBtn'))$('mobileThemeIconBtn').onclick=()=>$('themeToggle')?.click();
  const btn=$('themeToggle');
  if(btn){
    btn.onclick=()=>{
      const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
      localStorage.setItem('sca-theme-v2',next);
      apply(next);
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
  $('turnReturn').hidden=name!=='transcript'||!turnLink;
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
let crossCoachMode='drill', crossCoachMic=null, crossCoachAudio=null, crossCoachPlayToken=0, crossCoachBusy=false;
function stopCrossCoachAudio(){
  crossCoachPlayToken++;
  if(crossCoachAudio){crossCoachAudio.pause();crossCoachAudio=null;}
  if($('crossCoachStopAudio'))$('crossCoachStopAudio').hidden=true;
}
function stopCrossCoachVoice(){
  stopCrossCoachAudio();
  if(crossCoachMic){crossCoachMic.close();crossCoachMic=null;}
  if($('crossCoachMicBtn'))$('crossCoachMicBtn').textContent='Speak to Coach';
}
function setCrossCoachMode(m){
  crossCoachMode=['drill','prescribing','pacing','coach'].includes(m)?m:'drill';
  document.querySelectorAll('#crossCoachPanel .tutor-mode-group [data-ccmode]').forEach(b=>{
    b.classList.toggle('selected',b.dataset.ccmode===crossCoachMode);
  });
  const placeholders={
    drill:'Speak or type your 2–4 sentence GP response to the patient cue…',
    prescribing:'Give your closed-book drug, dose, counselling & monitoring plan…',
    pacing:'Deliver your 6-minute working judgement and transition into options…',
    coach:'Ask about your recurring patterns, Domain 2 gaps, or exam strategy…',
  };
  if($('crossCoachInput'))$('crossCoachInput').placeholder=placeholders[crossCoachMode]||placeholders.drill;
}
function renderCrossCoach(){
  const panel=$('crossCoachPanel');if(!panel)return;
  const cs=state?.progress?.crossSession;
  const count=cs?.analysedCount||0;
  const sub=$('crossCoachSubtitle');
  if(sub){
    sub.textContent=count
      ? `Active spoken & text drilling across your last ${count} ${count===1?'debrief':'debriefs'}. Compact evidence digest (~0.05p/turn on Vertex, £0 on ChatGPT; text-only by default).`
      : 'Complete and debrief at least one station to unlock cross-session weakness drilling.';
  }
  const disabled=!count;
  if($('crossCoachSend'))$('crossCoachSend').disabled=disabled||crossCoachBusy;
  if($('crossCoachMicBtn'))$('crossCoachMicBtn').disabled=disabled;
  document.querySelectorAll('[data-ccprompt]').forEach(b=>{b.disabled=disabled||crossCoachBusy;});
  const log=$('crossCoachLog');if(!log)return;
  log.replaceChildren();
  const msgs=Array.isArray(state?.crossCoach)?state.crossCoach:[];
  if(!msgs.length){
    const empty=node('p',count
      ?'Pick a quick drill above, click Speak to Coach, or ask a question about your recurring patterns.'
      :'Finish and debrief your first station, then return here for targeted cross-session drills.');
    empty.className='meta';empty.style.margin='8px 4px';
    log.append(empty);
    return;
  }
  const modeLabel={drill:'Weakness Drill',prescribing:'Prescribing & NICE',pacing:'6-Min Hinge',coach:'Pattern Q&A'};
  const historyById=new Map((state?.history||[]).map(h=>[h.id,h]));
  const locked=['live','paused'].includes(state?.current?.stage);
  const renderVerifiedCoachText=(container,rawText)=>{
    const re=/\[\[attempt:([a-zA-Z0-9_-]+)\]\]/g;
    let lastIdx=0, match;
    while((match=re.exec(String(rawText||'')))!==null){
      if(match.index>lastIdx)container.append(document.createTextNode(rawText.slice(lastIdx,match.index)));
      const refId=match[1];
      const h=historyById.get(refId);
      if(h){
        const dt=Number.isFinite(h.created)?new Date(h.created).toLocaleDateString('en-GB',{day:'numeric',month:'short'}):'';
        const num=Number.isFinite(Number(h.number))&&Number(h.number)>0?`Station ${String(h.number).padStart(3,'0')}`:'Attempt';
        const btn=node('button',dt?`${num} · ${dt}`:num);
        btn.type='button';
        btn.className='coach-ref-pill';
        btn.title='Open verified historical report';
        btn.disabled=locked;
        btn.onclick=()=>openAttemptReview(h.id,'insights');
        container.append(btn);
      }else{
        const miss=node('span','(reference unavailable)');
        miss.className='coach-ref-missing';
        container.append(miss);
      }
      lastIdx=match.index+match[0].length;
    }
    if(lastIdx<String(rawText||'').length)container.append(document.createTextNode(String(rawText||'').slice(lastIdx)));
  };
  for(const m of msgs){
    const div=node('div','');
    div.className='turn '+(m.role==='user'?'gp':'pt');
    const lbl=modeLabel[m.mode]||'Coach';
    const tag=m.role==='user'?`You · ${lbl}`:`SCA Coach · ${lbl}`;
    const body=node('span','');
    if(m.role==='assistant')renderVerifiedCoachText(body,m.text);
    else body.textContent=m.text;
    div.append(node('b',tag),body);
    log.append(div);
  }
  log.scrollTop=log.scrollHeight;
}
async function playCrossCoachChunks(chunks,firstWav,voice){
  if(!chunks?.length)return;
  stopCrossCoachAudio();
  const stamp=++crossCoachPlayToken;
  if($('crossCoachStopAudio'))$('crossCoachStopAudio').hidden=false;
  const setStatus=t=>{if($('crossCoachStatus'))$('crossCoachStatus').textContent=t;};
  try{
    let nextP=chunks.length>1?call('speak',{text:chunks[1],voice,preview:true}).catch(()=>''):null;
    for(let i=0;i<chunks.length;i++){
      if(stamp!==crossCoachPlayToken)return;
      const wav=i===0?(firstWav||await call('speak',{text:chunks[0],voice,preview:true})):await nextP;
      if(stamp!==crossCoachPlayToken)return;
      if(i+1<chunks.length&&i>0)nextP=call('speak',{text:chunks[i+1],voice,preview:true}).catch(()=>'');
      if(!wav)continue;
      setStatus(`Coach speaking (${i+1}/${chunks.length})…`);
      const audio=new Audio('data:audio/wav;base64,'+wav);
      crossCoachAudio=audio;
      await new Promise(resolve=>{
        audio.onended=resolve;audio.onpause=resolve;
        audio.onerror=()=>{warn('Coach audio could not be played.');resolve();};
        audio.play().catch(()=>{warn('Tap Send or Speak again to allow playback.');resolve();});
      });
      if(crossCoachAudio===audio)crossCoachAudio=null;
    }
  }finally{
    if(stamp===crossCoachPlayToken){
      if($('crossCoachStopAudio'))$('crossCoachStopAudio').hidden=true;
      setStatus(crossCoachMic?'Listening — speak your next response…':'Ready · pick a quick drill above, speak, or type below');
    }
  }
}
async function sendCrossCoachMessage(text,overrideMode){
  if(crossCoachBusy)return;
  const clean=String(text||'').trim();if(!clean)return;
  if(overrideMode)setCrossCoachMode(overrideMode);
  stopCrossCoachAudio();
  crossCoachBusy=true;
  if($('crossCoachSend'))$('crossCoachSend').disabled=true;
  document.querySelectorAll('[data-ccprompt]').forEach(b=>{b.disabled=true;});
  if($('crossCoachStatus'))$('crossCoachStatus').textContent='Coach is preparing your drill…';
  try{
    const speak=!!$('crossCoachSpeak')?.checked;
    const voice=$('tutorVoice')?.value||state?.tutorVoice||'bf_emma';
    const res=await call('crossCoachTurn',{text:clean,mode:crossCoachMode,speak,voice});
    if(state){
      state.crossCoach=res.crossCoach||[];
      renderCrossCoach();
    }
    if(tab!=='insights')return;
    if(speak&&res.voiceError){
      warn(res.voiceError);
      if($('crossCoachStatus'))$('crossCoachStatus').textContent=res.voiceError;
    }else if(speak&&res.chunks?.length){
      playCrossCoachChunks(res.chunks,res.firstWav,res.voice||voice).catch(()=>{});
    }else if($('crossCoachStatus')){
      $('crossCoachStatus').textContent=crossCoachMic?'Listening — speak your next response…':'Ready · speak or type your response below';
    }
  }catch(e){
    warn(e.message);
    if($('crossCoachStatus'))$('crossCoachStatus').textContent='Error: '+e.message;
  }finally{
    crossCoachBusy=false;
    renderCrossCoach();
  }
}
function openCrossCoach(){
  showTab('insights');
  requestAnimationFrame(()=>{
    const panel=$('crossCoachPanel');
    if(panel){panel.scrollIntoView({behavior:'smooth',block:'start'});$('crossCoachHeading')?.focus({preventScroll:true});}
  });
}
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
  if(state?.current)renderTutor(state.current);
  $('tutorModeDiscuss')?.classList.toggle('selected',tutorMode==='discuss');
  $('tutorModeDrill')?.classList.toggle('selected',tutorMode==='drill');
  if($('tutorInput'))$('tutorInput').placeholder=tutorMode==='drill'
    ?'Click Speak to Tutor to practise out loud, or type your practice GP wording…'
    :'Ask about your score, NICE guidance, or phrasing from this station…';
}
function renderTutor(s){
  const log=$('tutorLog');if(!log)return;
  log.replaceChildren();
  renderMoment(s);
  const msgs=(s?.tutor||[]).filter(t=>!moment||tutorMode!=='drill'||(t.retry?.turn===moment.n&&t.retry.index===moment.index&&t.retry.skill===moment.skill));
  if(!msgs.length){
    const empty=node('p',moment&&tutorMode==='drill'?'Your tutor will compare your response with the saved turn.':'Pick a quick prompt above, click Speak to Tutor, or ask a question below.');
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
        audio.onended=resolve;audio.onpause=resolve;
        audio.onerror=()=>{warn('Tutor audio could not be played.');resolve();};
        audio.play().catch(()=>{warn('Tap Preview voice to allow playback.');resolve();});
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
    const selected=tutorMode==='drill'&&moment?.id===s.id?moment:null;
    const res=await call('tutorTurn',{id:s.id,text:clean,mode:tutorMode,speak,voice,
      retryTurn:selected?.n,retryFinding:selected?.index});
    if(state?.current?.id===s.id){
      state.current.tutor=res.tutor||[];
      renderTutor(state.current);
    }
    if(state.current?.id!==s.id||activeWorkspaceTab!=='tutor'||tab!=='practice'||selected&&selected!==moment)return;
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
  $('mp3status').textContent=working?(isWeb?'Preparing MP3 on server…':'Saving on this laptop…'):s.audioStatus==='recorded'?'Recorded consultation · microphone and patient playback':s.audioStatus==='replay'?'Revision audio · generated transcript replay':s.audioStatus==='transcript'?'Transcript replay available with two generated voices.':'';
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
let suppressRoutePush=false;
let practiceOverview=true;
let overviewBriefId=null;
let reviewRouteMessage='';
let reviewReturnContext=null;
let realtimeMicReady=false;
function updatePracticeView(){
  const stage=state?.current?.stage;
  const openBrief=stage==='brief'&&state.current.id===overviewBriefId;
  const home=!stage||(stage==='ended'&&practiceOverview)||openBrief;
  const unavailable=!!reviewRouteMessage;
  $('reviewUnavailable').hidden=!unavailable;
  $('reviewUnavailableMessage').textContent=reviewRouteMessage;
  $('reviewUnavailableTitle').textContent=reviewRouteMessage==='Opening your saved attempt…'?'Opening saved attempt':'This attempt is unavailable';

  $('welcome').hidden=!home||unavailable;
  $('station').hidden=home||unavailable;
  $('practiceHead').hidden=!home||unavailable;
  const backBtn=$('backToPlan');
  backBtn.hidden=stage!=='ended'&&stage!=='brief';
  if(stage==='ended'&&reviewReturnContext?.fromTab==='insights'){
    backBtn.textContent='← Back to Progress';
  }else if(stage==='ended'&&reviewReturnContext?.fromTab==='history'){
    backBtn.textContent='← Back to History';
  }else{
    backBtn.textContent='← Today’s practice';
  }
  const retBrief=$('returnPausedBrief');
  if(retBrief){
    const pb=stage==='ended'?state?.pausedBrief:null;
    retBrief.hidden=!pb;
    if(pb){
      const lbl=pb.number?'Station '+String(pb.number).padStart(3,'0'):'open briefing';
      retBrief.textContent='Return to open briefing · '+lbl;
    }
  }
  $('station').dataset.stage=stage||'';
}
$('reviewBackToHistory').onclick=()=>showTab('history');
function openPlanHome(){
  reviewReturnContext=null;
  showTab('practice',{overview:true,includeBrief:true});
  if(!$('welcome').hidden){renderSprintHome(practicePlan(state));$('heading').focus();}
}
let historyPosition=null;
let lastAnnouncedPhase='';
function announcePhase(key,text){
  if(!key||key===lastAnnouncedPhase)return;
  lastAnnouncedPhase=key;
  const el=$('phaseAnnounce');
  if(!el)return;
  el.textContent='';
  requestAnimationFrame(()=>{if(lastAnnouncedPhase===key)el.textContent=text;});
}
function studioConfirm({title='Confirm',message='',confirmLabel='Continue',cancelLabel='Cancel',danger=false}={}){
  const dlg=$('studioConfirmDialog');
  if(!dlg||typeof dlg.showModal!=='function')return Promise.resolve(window.confirm(message||title));
  const prevFocus=document.activeElement;
  $('confirmTitle').textContent=title;
  $('confirmMessage').textContent=message;
  const cancelBtn=$('confirmCancel'),okBtn=$('confirmOk');
  cancelBtn.textContent=cancelLabel;
  okBtn.textContent=confirmLabel;
  okBtn.classList.toggle('ctrl-danger',!!danger);
  okBtn.classList.toggle('primary',!danger);
  return new Promise(resolve=>{
    let settled=false;
    const finish=result=>{
      if(settled)return;
      settled=true;
      cancelBtn.onclick=null;
      okBtn.onclick=null;
      dlg.removeEventListener('cancel',onCancel);
      dlg.removeEventListener('click',onBackdrop);
      if(dlg.open)dlg.close();
      if(prevFocus&&typeof prevFocus.focus==='function'&&document.contains(prevFocus))prevFocus.focus();
      resolve(result);
    };
    const onCancel=ev=>{ev.preventDefault();finish(false);};
    const onBackdrop=ev=>{if(ev.target===dlg)finish(false);};
    cancelBtn.onclick=()=>finish(false);
    okBtn.onclick=()=>finish(true);
    dlg.addEventListener('cancel',onCancel);
    dlg.addEventListener('click',onBackdrop);
    dlg.showModal();
    cancelBtn.focus();
  });
}
window.studioConfirm=studioConfirm;
window.addEventListener('beforeunload',e=>{
  const s=state?.current;
  if(s?.stage==='live'||(s?.stage==='brief'&&prepDeadline>Date.now())){
    e.preventDefault();
    e.returnValue='';
  }
});
async function openAttemptReview(id,fromTab='practice',opts={}){
  const cur=state?.current;
  const target=state?.history?.find(h=>h.id===id);
  if(cur?.stage==='brief'){
    if(target?.file&&target.file===cur.file){
      const ok=await studioConfirm({
        title:'Open previous feedback?',
        message:'Viewing your earlier feedback shows the marking scheme and case details for this station. Your open briefing will stay saved so you can return to it afterwards.',
        confirmLabel:'Open previous feedback',
        cancelLabel:'Keep briefing',
      });
      if(!ok)return;
    }else if(prepDeadline>Date.now()){
      const ok=await studioConfirm({
        title:'Pause reading to open feedback?',
        message:'Your 3-minute reading timer is running. Your briefing and notes will stay saved while you view this attempt.',
        confirmLabel:'Open feedback',
        cancelLabel:'Stay in briefing',
      });
      if(!ok)return;
    }
  }
  const next=await call('review',{id});
  if(next.current?.id!==id)throw Error('This attempt is unavailable.');
  reviewReturnContext={fromTab};
  render(next);showTab('practice');setMobileLiveTab('call');setWorkspaceTab('debrief');
  if(opts?.targetTurn&&validTurn(next.current,opts.targetTurn,'doctor')){
    showTurn(next.current,opts.targetTurn,'reviewFocus');
  }else{
    $('finishedTitle').tabIndex=-1;$('finishedTitle').focus();
  }
}
function syncUrl(urlPath,replace=false){
  if(suppressRoutePush||!window.history?.pushState)return;
  try{
    const cur=window.location.pathname+window.location.search;
    if(cur===urlPath)return;
    if(replace)window.history.replaceState({url:urlPath},'',urlPath);
    else window.history.pushState({url:urlPath},'',urlPath);
  }catch{}
}
function buildCasesUrl(){
  const params=new URLSearchParams();
  if(libPlanChip&&libPlanChip!=='top100')params.set('plan',libPlanChip.replace(/^plan_/,''));
  const q=($('libsearch')?.value||'').trim();
  if(/^#?\d+$/.test(q))params.set('q',q);
  const qs=params.toString();
  return '/cases'+(qs?'?'+qs:'');
}
function buildTabUrl(name){
  if(name==='insights')return '/progress';
  if(name==='library')return buildCasesUrl();
  if(name==='drills')return window.explainUI?.currentUrl?.()||'/drills';
  if(name==='episodes')return window.studioEpisodes?.currentUrl?.()||'/episodes';
  if(name==='history')return histFilter&&histFilter!=='all'?`/history?filter=${encodeURIComponent(histFilter)}`:'/history';
  if(name==='ingest')return '/add-case';
  if(name==='setup')return '/settings';
  if(name==='practice'&&!practiceOverview&&state?.current?.stage==='ended'&&state.current.id)return `/review/${encodeURIComponent(state.current.id)}`;
  return '/practice';
}
// The account retains the attempt. Mount its teaching material only in review.
function syncReviewContent(){
  const s=state?.current;
  if(s?.stage!=='ended')return;
  const visible=tab==='practice'&&!$('station').hidden;
  if(!visible){
    for(const id of ['finishedTitle','finishedPatient','finishedDrillHost','report','fullcasebody','tutorLog'])$(id).replaceChildren();
  }else if(!$('finishedTitle').textContent){
    $('finishedTitle').textContent=s.topic||'Station review';
    renderReport(s);renderFullCase(s);renderTutor(s);setWorkspaceTab(activeWorkspaceTab);
  }
}
function syncActiveRoom(){
  const stage=state?.current?.stage;
  const active=stage==='live'||stage==='paused';
  document.body.classList.toggle('is-live-call',tab==='practice'&&active);
  $('returnCall').hidden=tab==='practice'||!active;
  $('returnCall').textContent=stage==='paused'?'Return to paused consultation':'Return to consultation · timer running';
}
$('returnCall').onclick=()=>{showTab('practice');setMobileLiveTab('call');$('quickPause').focus();};
function showTab(name,opts={}){
  stopInputCheck();
  if(tab==='library'&&name!=='library'){
    bankPosition={y:window.scrollY,limit:libRenderLimit};
    if($('stationModes').open)$('stationModes').close();
  }
  if(tab==='history'&&name!=='history'){
    historyPosition={y:window.scrollY,attempt:reviewReturnContext?.fromTab==='history'?state.current?.id:null};
  }
  if(name!=='setup'){stopTest();sampleVersion++;stopPreview();}
  if(name!=='practice'){stopTutorVoice();document.body.classList.remove('focus-mode');if($('focusModeBtn')){$('focusModeBtn').setAttribute('aria-pressed','false');$('focusModeBtn').textContent='Focus';}}
  if(name!=='insights'){stopCrossCoachVoice();}
  if(name!=='drills'){window.explainUI?.stopVoice?.();}
  if(name!=='practice'&&tab==='practice'&&state?.current?.stage==='live'){stopMic();micStoppedByTab=true;}
  reviewRouteMessage=opts.reviewMessage||'';
  if(name==='practice'){
    practiceOverview=!!opts.overview;
    overviewBriefId=opts.includeBrief&&state?.current?.stage==='brief'?state.current.id:null;
    updatePracticeView();
  }
  tab=name;for(const s of ['practice','library','drills','episodes','ingest','history','insights','setup']){if($(s))$(s).hidden=s!==name;}
  document.querySelectorAll('[data-nav]').forEach(b=>{b.classList.toggle('selected',b.dataset.nav===name);if(b.dataset.nav===name)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  const titles={practice:'Practice',library:'Cases',drills:'Drills',episodes:'Audio Episodes',ingest:'Add Case',history:'History',insights:'Progress',setup:'Settings'};
  document.title=`SCA Studio · ${titles[name]||'Practice'}`;
  if(!opts.fromRoute)syncUrl(opts.url||buildTabUrl(name),!!opts.replace);
  if(name!=='library'&&showTopics)setTopics(false);
  if(name==='insights'){
    renderProgress();
    renderCrossCoach();
    window.adviceUI?.onTabOpen?.();
    $('insightsTitle').focus();
  }else{
    $('progressContent').replaceChildren();
    window.adviceUI?.onTabLeave?.();
  }
  if(name==='library'){
    const pos=bankPosition;
    renderLibrary(pos?.limit);
    if(pos)requestAnimationFrame(()=>{if(tab==='library')window.scrollTo(0,pos.y);});
    bankPosition=null;
  }
  if(name!=='history'){
    $('past').replaceChildren();$('sprintPatternChips').replaceChildren();$('progress').replaceChildren();
  }
  if(name==='history'){
    $('histSearch').value=historyQuery;
    const hPos=historyPosition;
    renderHistory();
    if(hPos)requestAnimationFrame(()=>{
      if(tab!=='history')return;
      if(hPos.attempt){
        const button=[...$('past').querySelectorAll('.hist-debrief-btn')].find(b=>b.dataset.attempt===hPos.attempt);
        (button||$('histSearch')).focus({preventScroll:true});
      }
      window.scrollTo(0,hPos.y);
    });
    historyPosition=null;
  }
  syncActiveRoom();
  syncReviewContent();
  window.studioEpisodes?.syncMiniPlayer?.();
  if(name==='episodes')window.studioEpisodes?.onOpen();
  if(name==='drills'){window.explainUI?.onOpen?.();$('drillsTitle')?.focus();}
  if(name==='practice'&&micStoppedByTab&&state?.current?.stage==='live'&&!mic){
    micStoppedByTab=false;
    warn('Microphone was muted while you left the Practice room. Click Enable microphone to resume speaking.');
  }
}
async function applyRouteFromLocation(){
  const p=window.location.pathname.replace(/\/+$/,'')||'/';
  const params=new URLSearchParams(window.location.search);
  suppressRoutePush=true;
  try{
    if(p==='/cases'){
      const pl=params.get('plan');
      {
        const chipVal=pl==='training'?'top100':/^(?:w[1-7]|mock|core|ext|ext3)$/.test(pl)?'plan_'+pl:(pl||'top100');
        libPlanChip=chipVal;
        document.querySelectorAll('[data-plan-chip]').forEach(x=>x.classList.toggle('active',x.dataset.planChip===chipVal));
      }
      if(!bankPosition&&$('libsearch'))setGuardedValue($('libsearch'),/^#?\d+$/.test(params.get('q'))?params.get('q'):'');
      showTab('library',{fromRoute:true});
      return;
    }
    if(p==='/drills'||p.startsWith('/drills/')){
      const rest=p.slice('/drills'.length).replace(/^\/+/,'');
      showTab('drills',{fromRoute:true});
      window.explainUI?.setSubTab?.(rest==='prescribing'?'prescribing':'explanations',{fromRoute:true});
      return;
    }
    if(p==='/episodes'||p.startsWith('/episodes/')){
      showTab('episodes',{fromRoute:true});
      const rest=p.slice('/episodes'.length).replace(/^\/+/,'');
      if(rest==='batch')window.studioEpisodes?.openRoute?.('batch');
      else if(rest==='workbench')window.studioEpisodes?.openRoute?.('workbench');
      else if(rest.startsWith('play/'))window.studioEpisodes?.openRoute?.('play',decodeURIComponent(rest.slice(5)));
      else window.studioEpisodes?.openRoute?.('library');
      return;
    }
    if(p==='/progress'){showTab('insights',{fromRoute:true});return;}
    if(p==='/history'){
      const hf=params.get('filter')||'all';
      histFilter=hf;
      document.querySelectorAll('#histChips button').forEach(x=>x.classList.toggle('active',x.dataset.hfilter===hf));
      showTab('history',{fromRoute:true});
      return;
    }
    if(p==='/add-case'){showTab('ingest',{fromRoute:true});return;}
    if(p==='/settings'){showTab('setup',{fromRoute:true});return;}
    if(p.startsWith('/review/')){
      let sid;
      try{sid=decodeURIComponent(p.slice('/review/'.length));}catch{}
      let next=state?.current?.id===sid&&state.current.stage==='ended'?state:null;
      if(sid&&!next&&!['live','paused'].includes(state?.current?.stage)){
        showTab('practice',{fromRoute:true,reviewMessage:'Opening your saved attempt…'});
        suppressRoutePush=false;
        try{next=await call('review',{id:sid});}catch{}
        if(window.location.pathname.replace(/\/+$/,'')!==p)return;
      }
      if(next?.current?.id===sid&&next.current.stage==='ended'){
        showTab('practice',{fromRoute:true});
        if(next!==state)render(next);
      }else{
        const active=['live','paused'].includes(state?.current?.stage);
        showTab('practice',{fromRoute:true,reviewMessage:active?'Finish your current consultation before opening a saved attempt.':'This saved attempt could not be found. Choose an attempt from History.'});
        $('reviewUnavailableTitle').focus();
      }
      return;
    }
    showTab('practice',{fromRoute:true,overview:true});
  }finally{
    suppressRoutePush=false;
  }
}
window.addEventListener('popstate',()=>{applyRouteFromLocation().catch(()=>{});});
document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>b.dataset.nav==='practice'?openPlanHome():showTab(b.dataset.nav));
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
function appendBriefInline(parent,text){
  const parts=String(text||'').split(/(\*\*[^*]+\*\*)/g);
  for(const part of parts){
    if(part.startsWith('**')&&part.endsWith('**')&&part.length>4){
      parent.append(node('strong',part.slice(2,-2)));
    }else if(part){
      parent.append(document.createTextNode(part));
    }
  }
}
function parsePipeRow(line){
  let s=String(line||'').trim();
  if(s.startsWith('|'))s=s.slice(1);
  if(s.endsWith('|'))s=s.slice(0,-1);
  return s.split('|').map(c=>c.trim());
}
function isTableSeparator(line){
  const cells=parsePipeRow(line);
  return cells.length>=2&&cells.every(c=>/^:?-{2,}:?$/.test(c));
}
function record(text){
  const el=$('brief');el.replaceChildren();
  const rawLines=String(text||'').replace(/\r\n/g,'\n').split('\n');
  while(rawLines.length&&(!rawLines.at(-1).trim()||/^Investigation Results:\s*$/i.test(rawLines.at(-1).trim())))rawLines.pop();
  const isEntryStart=l=>/^(?:Telephone\s+appt|Video\s+appt|Face[-\s]to[-\s]face|F2F\s+appt|GP\s+appt|Clinic\s+letter|Discharge\s+summary|Investigation\s+Results?:|Examination:|Results?:|Blood\s+results?:|ECG:|BP:|Observations?:|Dear\s+|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b|[-•*]\s+)/i.test(l);
  const isSubHead=l=>/^(?:Investigation\s+Results?|Examination|Blood\s+results?|Results?|Observations?)\s*:$/i.test(l);
  let section='',buf='',listMode=false,listEl=null;
  const closeList=()=>{listEl=null;};
  const flush=()=>{
    if(!buf)return;
    const clean=buf.replace(/([a-z0-9])\.([A-Z][a-z]+:)/g,'$1. $2').replace(/\s+/g,' ').trim();
    if(clean){
      const plain=clean.replace(/\*\*/g,'');
      const kv=/^([A-Za-z][A-Za-z /()-]{1,28}):\s+(.+)$/.exec(plain);
      if(!section&&kv){
        const p=node('p','');p.className='brief-kv';
        p.append(node('strong',kv[1]+': '),document.createTextNode(kv[2]));
        el.append(p);
      }else{
        const p=node('p','');
        appendBriefInline(p,clean);
        el.append(p);
      }
    }
    buf='';
  };
  for(let i=0;i<rawLines.length;i++){
    const rawTrim=rawLines[i].trim();
    const imgMatches=[...rawTrim.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)];
    if(imgMatches.length){
      flush();closeList();
      const figs=[];
      for(const m of imgMatches){
        const base=m[2].split('/').pop();
        if(base)figs.push(makeCasePhotoFigure(base,m[1]));
      }
      if(figs.length>1){
        const grid=document.createElement('div');
        grid.className='case-photo-grid';
        for(const f of figs)grid.append(f);
        el.append(grid);
      }else if(figs.length===1){
        el.append(figs[0]);
      }
      const leftover=rawTrim.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g,'').trim();
      if(!leftover)continue;
      buf=leftover;continue;
    }
    if(!rawTrim){flush();closeList();continue;}
    if(/^#{2,}/.test(rawTrim)){
      flush();closeList();
      section=rawTrim.replace(/^#{2,}\s*/,'').replace(/\*\*/g,'').trim();
      listMode=/past medical|medication|allerg|drug|immunis|social|family/i.test(section);
      el.append(node('h4',section));
      continue;
    }
    if(rawTrim.includes('|')&&i+1<rawLines.length&&isTableSeparator(rawLines[i+1])){
      flush();closeList();
      const headers=parsePipeRow(rawTrim);
      i+=1;
      const wrap=document.createElement('div');
      wrap.className='brief-table-wrap';
      const tbl=document.createElement('table');
      tbl.className='brief-table';
      const thead=document.createElement('thead');
      const htr=document.createElement('tr');
      for(const h of headers){
        const th=document.createElement('th');
        appendBriefInline(th,h.replace(/\*\*/g,''));
        htr.append(th);
      }
      thead.append(htr);tbl.append(thead);
      const tbody=document.createElement('tbody');
      while(i+1<rawLines.length){
        const rowLine=rawLines[i+1].trim();
        if(!rowLine||!rowLine.includes('|'))break;
        i+=1;
        const cells=parsePipeRow(rowLine);
        const tr=document.createElement('tr');
        for(let c=0;c<Math.max(headers.length,cells.length);c++){
          const td=document.createElement('td');
          appendBriefInline(td,cells[c]||'');
          tr.append(td);
        }
        tbody.append(tr);
      }
      tbl.append(tbody);wrap.append(tbl);el.append(wrap);
      continue;
    }
    const plain=rawTrim.replace(/\*\*/g,'');
    if(isSubHead(plain)){
      flush();closeList();
      el.append(node('h5',plain.replace(/:$/,'')));
      continue;
    }
    const bullet=/^[-•*]\s+(.+)$/.exec(rawTrim);
    if(bullet){
      flush();
      if(!listEl){listEl=document.createElement('ul');listEl.className='brief-list';el.append(listEl);}
      const li=document.createElement('li');
      appendBriefInline(li,bullet[1]);
      listEl.append(li);
      continue;
    }
    closeList();
    if(listMode){
      if(buf&&/^[a-z(]/.test(plain)&&!/[.!?]$/.test(buf.replace(/\*\*/g,''))){buf+=' '+rawTrim;}
      else{flush();buf=rawTrim;}
      continue;
    }
    if(!section){flush();buf=rawTrim;flush();continue;}
    if(!buf){buf=rawTrim;continue;}
    if(isEntryStart(plain)){flush();buf=rawTrim;continue;}
    const bufPlain=buf.replace(/\*\*/g,'');
    const prevEndsSentence=/[.!?]$/.test(bufPlain);
    const prevEndsColon=/:$/.test(bufPlain);
    const nextStartsLower=/^[a-z(]/.test(plain);
    if(nextStartsLower||prevEndsColon||!prevEndsSentence){
      buf+=' '+rawTrim;
    }else{
      flush();buf=rawTrim;
    }
  }
  flush();
}
let showTopics=false;
function stationLabel(c){
  if(c?.plan?.mock)return 'Reserved mock · Slot '+c.plan.mockOrder;
  const num=Number.isFinite(Number(c?.number))&&Number(c.number)>0
    ?'Station '+String(c.number).padStart(3,'0')
    :String(c?.file||'Station').replace(/\.md$/i,'').replace(/_/g,' ');
  return num+(c?.plan?' · Rank #'+c.plan.rank:'');
}
function setTopics(reveal){
  showTopics=reveal;
  const toggle=$('showTopics'),search=$('libsearch');
  toggle.setAttribute('aria-pressed',String(reveal));
  toggle.textContent=reveal?'Hide case titles':'Reveal case titles';
  if(!/^#?\d+$/.test(search.value)&&!['video','telephone'].includes(search.value.toLowerCase()))search.value='';
  search.placeholder=reveal?'Search by topic, patient or #plan rank':'Station number, modality or #plan rank';
  search.setAttribute('aria-label',search.placeholder);
  if(!reveal&&$('libSort').value==='az')$('libSort').value='auto';
  renderLibrary();
}
$('showTopics').onclick=()=>setTopics(!showTopics);
function matchesStationQuery(c,qRaw,reveal=false){
  const q=String(qRaw||'').trim().toLowerCase();
  if(!q)return true;
  if(/^#\d+$/.test(q)){
    const n=Number(q.slice(1));
    return c.plan?.rank===n||c.number===n;
  }
  if(String(c.number).padStart(3,'0').includes(q)||c.modality.includes(q))return true;
  return reveal&&!c.plan?.mock&&[c.title,c.plan?.focus,c.plan?.cegName,c.plan?.ceg?'ceg'+c.plan.ceg:''].some(t=>t?.toLowerCase().includes(q));
}

function feedbackPending(h){return h.hasDoctorTurns&&!h.hasDebrief;}

// The server owns repeat resolution and practiceOrder. Only a graded repeat can
// carry evidence. A newer unmarked attempt is never treated as a failure.
function practicePlan(data,exclude){
  const unique=new Map(data.allCatalog.map(c=>[c.file,c]));
  const training=[...unique.values()].filter(c=>c.plan&&!c.plan.mock)
    .sort((a,b)=>a.plan.practiceOrder-b.plan.practiceOrder||a.file.localeCompare(b.file));
  const attempts=new Map();
  for(const h of data.history){
    if(h.repeat&&!attempts.has(h.file))attempts.set(h.file,h);
  }
  const repeats=[...unique.values()].filter(c=>c.needsRepeat&&!c.plan?.mock);
  const eligible=c=>c.file!==exclude;
  const safety=repeats.filter(c=>eligible(c)&&attempts.get(c.file)?.safety)
    .sort((a,b)=>attempts.get(a.file).created-attempts.get(b.file).created||
      (a.plan?.rank??Infinity)-(b.plan?.rank??Infinity)||a.file.localeCompare(b.file));
  const pending=new Set(data.history.filter(feedbackPending).map(h=>h.file));
  const next=safety[0]||training.find(c=>eligible(c)&&(c.needsRepeat||(!c.plan.assessed&&!pending.has(c.file))))||
    repeats.find(eligible);
  const pausedBrief=!exclude&&data.current?.stage!=='brief'?data.pausedBrief:null;
  const resume=!exclude&&(data.current?.stage==='brief'||!!pausedBrief);
  const resumeFile=data.current?.stage==='brief'?data.current.file:pausedBrief?.file;
  const pick=resume?(unique.get(resumeFile)||data.current||pausedBrief):next;
  return {training,repeats,pick,resume,pausedBrief,pending,previous:pick?.needsRepeat?attempts.get(pick.file):null,
    mocks:[...unique.values()].filter(c=>c.plan?.mock)};
}
function best100Next(){
  return practicePlan(state,state.current?.file).pick;
}
function best100NextArgs(){
  const pick=best100Next();
  return pick?{file:pick.file}:undefined;
}
function syncPickLoadButton(){
  const sel=$('stationpick'),btn=$('pickload');
  if(!sel||!btn)return;
  const locked=['live','paused'].includes(state?.current?.stage);
  btn.disabled=locked||!sel.value||sel.value===state?.current?.file;
}
function renderCatalog(){
  const sel=$('stationpick');
  const pool=state?.catalog||(state?.stationMode==='telephone'?(state?.allCatalog||[]).filter(c=>c.modality==='telephone'):(state?.allCatalog||[]));
  if(!sel)return;
  const scope=$('stationPlanScope')?.value||'all';
  const q=($('stationfilter')?.value||'').trim().toLowerCase();
  const curId=state?.current?.id||'';
  const curFile=state?.current?.stage==='brief'?state.current.file:'';
  const stationChanged=sel.dataset.syncedStation!==curId;
  const prev=stationChanged?'':sel.value;
  sel.replaceChildren();
  let items=pool.filter(c=>{
    if(c.plan?.mock&&scope!=='plan_mock')return false;
    if((scope==='top100'||scope==='top100_active')&&(!c.plan||c.plan.mock))return false;
    if(scope==='plan_core'&&c.plan?.tier!=='core')return false;
    if(scope==='plan_ext'&&!['extended','updates'].includes(c.plan?.tier))return false;
    if(scope==='plan_mock'&&!c.plan?.mock)return false;
    return matchesStationQuery(c,q);
  });
  if(scope==='top100'||scope==='top100_active'||scope==='plan_core'||scope==='plan_ext')items.sort((a,b)=>(a.plan?.practiceOrder||9999)-(b.plan?.practiceOrder||9999));
  else if(scope==='plan_mock')items=[...items].sort((a,b)=>(a.plan?.mockOrder||99)-(b.plan?.mockOrder||99));
  if(!items.length){sel.append(new Option('No matching stations',''));syncPickLoadButton();return;}
  const hasCur=Boolean(curFile&&items.some(c=>c.file===curFile));
  if(!hasCur)sel.append(new Option('Select a station to switch…',''));
  for(const c of items){
    const tag=c.modality==='video'?'Video':'Tel';
    sel.append(new Option(stationLabel(c)+' · '+tag+(c.done?' · Done':''),c.file));
  }
  if(prev&&items.some(c=>c.file===prev))sel.value=prev;
  else if(hasCur)sel.value=curFile;
  else sel.value='';
  sel.dataset.syncedStation=curId;
  syncPickLoadButton();
}
// Next station follows the case-list filter currently selected (e.g. Week 1), not Best 100.
function nextInListArgs(){
  try{
    const list=(libFilteredCache||[]).filter(c=>!c.plan?.mock);
    if(!list.length)return undefined;
    const cur=state?.current?.file;
    const i=list.findIndex(c=>c.file===cur);
    const after=i>=0?list.slice(i+1):list;
    const pick=after.find(c=>!c.done&&c.file!==cur)||after[0]||list.find(c=>!c.done&&c.file!==cur);
    return pick?{file:pick.file}:undefined;
  }catch{return undefined;}
}
let libPlanChip='top100', libFacets=new Set(), libRenderLimit=40, libFilteredCache=[], libSearchTimer=null;
let histFilter='all', mockBreakTimer=null;
let activeInspectorTab='notes', activeMobileLiveTab='call';

function strictReadingPref(){
  try{return localStorage.getItem('sca_strict_reading')!=='0';}catch{return true;}
}
function setStrictReadingPref(on){
  try{localStorage.setItem('sca_strict_reading',on?'1':'0');}catch{}
}
function isReadingRevealed(id){
  if(!id)return false;
  try{
    const list=JSON.parse(sessionStorage.getItem('sca_reading_revealed')||'[]');
    return Array.isArray(list)&&list.includes(id);
  }catch{return false;}
}
function markReadingRevealed(id){
  if(!id)return;
  try{
    const list=JSON.parse(sessionStorage.getItem('sca_reading_revealed')||'[]');
    const next=Array.isArray(list)?list.filter(x=>x!==id):[];
    next.push(id);
    sessionStorage.setItem('sca_reading_revealed',JSON.stringify(next.slice(-30)));
  }catch{}
}
function clearReadingRevealed(id){
  if(!id)return;
  try{
    const list=JSON.parse(sessionStorage.getItem('sca_reading_revealed')||'[]');
    if(Array.isArray(list))sessionStorage.setItem('sca_reading_revealed',JSON.stringify(list.filter(x=>x!==id)));
  }catch{}
}
function isStrictReading(s){
  if(!s)return true;
  if(s.mockSlot)return true;
  if($('guided')?.checked)return false;
  return strictReadingPref();
}
function isReadingLocked(s){
  if(!s||s.stage!=='brief')return false;
  return isStrictReading(s)&&!prepDeadline&&!isReadingRevealed(s.id);
}
function topicAndPatient(item){
  return {
    topic:String(item?.displayTopic||item?.topic||item?.title||'').trim(),
    patient:String(item?.patientName||'').trim(),
  };
}
function syncBriefVisibility(s){
  if(!s)return;
  const locked=isReadingLocked(s);
  const briefEl=$('brief'),veil=$('briefVeil');
  if(locked){
    if(briefEl){briefEl.replaceChildren();briefEl.hidden=true;briefEl.dataset.renderedStation='';}
    if(veil)veil.hidden=false;
    if($('patientMeta'))$('patientMeta').textContent='Hidden until reading starts';
    if($('startTitle'))$('startTitle').textContent='Candidate brief ready';
    if($('liveCallerName'))$('liveCallerName').textContent='Live consultation';
    if($('liveAvatar')){$('liveAvatar').textContent='PT';$('liveAvatar').dataset.tone='0';}
    if($('startAvatar')){$('startAvatar').textContent='PT';$('startAvatar').dataset.tone='0';}
    if($('mobilePhotosTab'))$('mobilePhotosTab').hidden=true;
    if($('begin')){$('begin').textContent='Skip reading & begin call';$('begin').classList.add('quiet');$('begin').classList.remove('primary');}
  }else{
    if(veil)veil.hidden=true;
    if(briefEl){
      briefEl.hidden=false;
      if(briefEl.dataset.renderedStation!==s.id){
        record(s.brief);
        briefEl.dataset.renderedStation=s.id;
      }
    }
    const pt=parsePatientInfo(s.brief);
    const tone=String((pt.initials||'PT').split('').reduce((a,ch)=>a+ch.charCodeAt(0),0)%4);
    if($('patientMeta'))$('patientMeta').textContent=pt.name?(pt.age?`${pt.name}, ${pt.age}`:pt.name):'';
    if($('startAvatar')){$('startAvatar').textContent=pt.initials;$('startAvatar').dataset.tone=tone;}
    if($('startTitle'))$('startTitle').textContent=s.stage==='paused'?'Consultation paused':(pt.name?`${pt.name} is waiting`:'Your patient is waiting');
    const photoCount=briefEl?.querySelectorAll('.case-photo').length||0;
    if($('mobilePhotosTab'))$('mobilePhotosTab').hidden=photoCount===0;
    if($('mobilePhotosBadge'))$('mobilePhotosBadge').textContent=photoCount?String(photoCount):'';
    if($('begin')){$('begin').textContent=s.stage==='paused'?'Resume consultation':'Begin consultation';$('begin').classList.remove('quiet');}
  }
}

function applyGuidance(s){
  const mock=s.mockSlot||state.allCatalog.some(c=>c.file===s.file&&c.plan?.mock);
  const guided=!mock&&$('guided').checked;
  if($('prepModeSwitch'))$('prepModeSwitch').hidden=s.stage!=='brief'||!!mock;
  if($('prepModeExam')){$('prepModeExam').classList.toggle('selected',!guided);$('prepModeExam').setAttribute('aria-pressed',String(!guided));}
  if($('prepModeGuided')){$('prepModeGuided').classList.toggle('selected',guided);$('prepModeGuided').setAttribute('aria-pressed',String(guided));}
  if($('prepStatusRow'))$('prepStatusRow').hidden=s.stage!=='brief';
  if($('prepSummaryLine')){
    const mins=s.mockSlot?'12':($('minutes')?.value||'12');
    const rec=$('recordAudio')?.checked?'MP3 recording on':'MP3 recording off';
    $('prepSummaryLine').textContent=`${s.mockSlot?'Auto 3 min reading':'3 min reading'} · ${mins} min call · ${rec}`;
  }
  if($('roomCheckDetails'))$('roomCheckDetails').hidden=s.stage!=='brief';
  if($('strictOption'))$('strictOption').hidden=s.stage!=='brief'||!!mock;
  if($('strictReading')){
    $('strictReading').checked=!guided&&strictReadingPref();
    $('strictReading').disabled=guided;
  }
  $('roomCheck').hidden=s.stage!=='brief';
  $('beginNotice').textContent=(s.mockSlot?'Mock reading runs automatically. ':'Start reading gives you 3 minutes. ')+
    'Begin starts the '+(s.mockSlot?'12':$('minutes').value)+'-minute call, requests the microphone and may use AI credits (exact spend depends on provider and length; view Usage in Settings). '+
    'If Save MP3 is on in Options, audio is saved with this session under Attempt details → Consultation MP3.';
  $('paceOption').hidden=s.stage!=='brief'||!guided;
  if($('radarOption'))$('radarOption').hidden=s.stage!=='brief'||!guided||!!mock;
  if($('radarEnabled'))$('radarEnabled').checked=state?.coachEnabled===true;
  const canCoach=guided&&window.studio?.isWeb&&['live','paused'].includes(s.stage);
  document.querySelector('[data-mltab="guide"]').hidden=!guided;
  document.querySelector('[data-mltab="coach"]').hidden=!canCoach;
  if((activeMobileLiveTab==='guide'&&!guided)||(activeMobileLiveTab==='coach'&&!canCoach))setMobileLiveTab('call');
  if(s.stage!=='brief')stopInputCheck();
  $('guideOption').hidden=true;
  $('pacingStrip').hidden=!guided||!$('paceEnabled').checked;
  document.querySelector('[data-itab="handbook"]').hidden=!guided&&s.stage!=='ended';
  $('itabCoach').hidden=!guided||!window.studio?.isWeb||!['live','paused'].includes(s.stage);
  if((activeInspectorTab==='coach'&&$('itabCoach').hidden)||(activeInspectorTab==='handbook'&&!guided&&s.stage!=='ended'))setInspectorTab('notes');
  syncBriefVisibility(s);
  window.coachUI?.syncRadarVisibility?.(s,guided,!!mock);
  window.coachUI?.renderPreCaseCue?.(state);
}
$('paceEnabled').onchange=$('guided').onchange=()=>applyGuidance(state.current);
if($('strictReading'))$('strictReading').onchange=()=>{setStrictReadingPref($('strictReading').checked);if(state?.current)applyGuidance(state.current);};
if($('prepModeExam'))$('prepModeExam').onclick=()=>{
  if($('guided'))$('guided').checked=false;
  setStrictReadingPref(true);
  if(state?.current)applyGuidance(state.current);
};
if($('prepModeGuided'))$('prepModeGuided').onclick=()=>{
  if($('guided'))$('guided').checked=true;
  if(state?.current)applyGuidance(state.current);
};
if($('quickCheckMicBtn'))$('quickCheckMicBtn').onclick=()=>{
  if($('roomCheckDetails'))$('roomCheckDetails').open=true;
  $('checkInput')?.click();
};
function setInspectorTab(name){
  activeInspectorTab=name;
  document.querySelectorAll('#inspectorTabs button').forEach(b=>{b.classList.toggle('selected',b.dataset.itab===name);b.setAttribute('aria-pressed',String(b.dataset.itab===name));});
  const map={notes:'notes',scratchpad:'scratchpad',handbook:'handbookCard',coach:'coachCard'};
  for(const [k,id] of Object.entries(map)){
    const el=$(id);
    if(!el)continue;
    const show=k===name;
    el.hidden=!show;
    if(show&&el.tagName==='DETAILS')el.open=true;
  }
}
document.querySelectorAll('#inspectorTabs button').forEach(b=>{
  b.onclick=()=>setInspectorTab(b.dataset.itab);
});

function setMobileLiveTab(name){
  if((name==='guide'||name==='coach')&&document.querySelector('[data-mltab="'+name+'"]').hidden)return;
  activeMobileLiveTab=name;
  document.querySelectorAll('#mobileLiveTabs button').forEach(b=>{b.classList.toggle('selected',b.dataset.mltab===name);b.setAttribute('aria-pressed',String(b.dataset.mltab===name));});
  const isCall=name==='call';
  document.body.classList.toggle('mobile-view-call',isCall);
  document.body.classList.toggle('mobile-view-inspector',!isCall);
  if(name==='notes'||name==='photos')setInspectorTab('notes');
  else if(name==='pad')setInspectorTab('scratchpad');
  else if(name==='guide')setInspectorTab('handbook');
  else if(name==='coach')setInspectorTab('coach');
  if(name==='photos'){
    const firstPhoto=$('brief')?.querySelector('.case-photo');
    if(firstPhoto)firstPhoto.scrollIntoView({behavior:'smooth',block:'center'});
  }
}
document.querySelectorAll('#mobileLiveTabs button').forEach(b=>{
  b.onclick=()=>setMobileLiveTab(b.dataset.mltab);
});
if($('mobileBackToCallBtn'))$('mobileBackToCallBtn').onclick=()=>setMobileLiveTab('call');
if($('mobileEndSpeechBtn'))$('mobileEndSpeechBtn').onclick=()=>{if($('endspeech')&&!$('endspeech').disabled)$('endspeech').click();};

if($('insertPrimeBtn'))$('insertPrimeBtn').onclick=e=>{
  e.preventDefault();e.stopPropagation();
  const ta=$('jotting');if(!ta)return;
  const tpl='Likely problem: \nMust not miss: \nMain trap: \nPatient barrier: \nOpening question: ';
  ta.value=ta.value.trim()?ta.value.trim()+'\n\n'+tpl:tpl;
  savePrepNote();
  ta.focus();
};

const studioAccount=document.body.dataset.account;
const managedMember=!!studioAccount&&studioAccount!=='owner';
const examDateKey=studioAccount&&studioAccount!=='owner'?'sca_exam_date_'+studioAccount:'sca_exam_date';
let stopVoiceNote=null;

function setupVoiceNote(panel,form,submit){
  const box=form.querySelector('.voice-note');
  const record=box.querySelector('.record-note');
  const discard=box.querySelector('.discard-note');
  const preview=box.querySelector('audio');
  const label=box.querySelector('.note-state');
  let note=null;

  function clear(){
    preview.pause();
    preview.removeAttribute('src');
    preview.hidden=discard.hidden=true;
    note=null;
    record.hidden=false;
    label.textContent='Up to 60 seconds';
  }
  discard.onclick=clear;
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
    record.hidden=true;
    label.textContent='Voice notes are unavailable in this browser.';
    return {value:()=>null,clear:()=>{}};
  }
  record.onclick=async()=>{
    if(record.getAttribute('aria-pressed')==='true'){stopVoiceNote?.();return;}
    if(stopVoiceNote||state?.current?.stage==='live'||mic||testMic||tutorMic){
      label.textContent='Finish the current microphone session first.';
      return;
    }
    for(const audio of document.querySelectorAll('audio'))audio.pause();
    let stream,media,interval,timeout,stopped=false,failed=false;
    const chunks=[];
    const observer=new MutationObserver(()=>{
      if(!panel.open||!panel.isConnected||panel.closest('[hidden]'))stop();
    });
    function stop(){
      if(stopped)return;
      stopped=true;
      clearInterval(interval);
      clearTimeout(timeout);
      observer.disconnect();
      window.removeEventListener('pagehide',stop);
      document.removeEventListener('visibilitychange',onVisibility);
      if(media?.state==='recording')media.stop();
      stream?.getTracks().forEach(t=>t.stop());
      if(stopVoiceNote===stop)stopVoiceNote=null;
      record.setAttribute('aria-pressed','false');
      record.textContent='Record voice note';
      record.disabled=submit.disabled=!!media&&!failed;
      label.textContent=failed?'Could not record. Check microphone permission or type a comment.':'Up to 60 seconds';
    }
    function onVisibility(){if(document.hidden)stop();}
    stopVoiceNote=stop;
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden']});
    window.addEventListener('pagehide',stop);
    document.addEventListener('visibilitychange',onVisibility);
    record.disabled=submit.disabled=true;
    label.textContent='Waiting for microphone…';
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(stopped){stream.getTracks().forEach(t=>t.stop());return;}
      const mimeType=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));
      if(!mimeType)throw Error('Unsupported audio format');
      media=new MediaRecorder(stream,{mimeType,audioBitsPerSecond:64000});
      media.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      media.onerror=()=>{failed=true;stop();};
      media.onstop=()=>{
        stop();
        if(failed||!panel.isConnected)return;
        const blob=new Blob(chunks,{type:mimeType.split(';')[0]});
        if(blob.size<32||blob.size>2*1024*1024){
          record.disabled=submit.disabled=false;
          label.textContent='Recording empty or too large. Please record again.';
          return;
        }
        record.disabled=submit.disabled=true;
        const reader=new FileReader();
        reader.onload=()=>{
          note=reader.result;
          preview.src=note;
          record.hidden=true;
          preview.hidden=discard.hidden=false;
          label.textContent='Voice note attached';
        };
        reader.onerror=()=>{label.textContent='Please record again.';};
        reader.onloadend=()=>{record.disabled=submit.disabled=false;};
        reader.readAsDataURL(blob);
      };
      media.start();
      record.disabled=false;
      record.setAttribute('aria-pressed','true');
      record.textContent='Stop recording';
      const start=Date.now();
      const tick=()=>{label.textContent='Recording · '+Math.floor((Date.now()-start)/1000)+' / 60 s';};
      tick();
      interval=setInterval(tick,1000);
      timeout=setTimeout(stop,60000);
    }catch{failed=true;stop();}
  };
  return {value:()=>note,clear};
}

function mountContentReport(kind,sourceId){
  if(!studioAccount)return;
  const audio=kind==='audio';
  const host=$(audio?'audioReport':'stationReport');
  if(host.dataset.source===sourceId)return;
  host.dataset.source=sourceId;
  const panel=$('reportTemplate').content.firstElementChild.cloneNode(true);
  const form=panel.querySelector('form');
  const status=panel.querySelector('p[role=status]');
  const summary=panel.querySelector('summary');
  const {category,comment,position}=form.elements;
  summary.textContent=audio?'Give feedback on this audio':'Give feedback on this case';
  const options=audio
    ? ['Outdated guidance','Clinical inaccuracy','Audio quality','Other']
    : ['Gave too much information','Broke character','Inconsistent details','Feedback or marking','Other'];
  for(const label of options)category.append(node('option',label));
  comment.placeholder=audio?'What did you hear? Add a guideline or source if you know it.':'What did the role-player say or reveal too early?';
  category.required=false;
  category.options[0].textContent='Choose an issue (optional)';
  if(audio){
    position.closest('label').hidden=false;
    panel.addEventListener('toggle',()=>{
      const player=$('epPlayer');
      if(!panel.open||player.ended||position.value||!player.currentTime)return;
      const t=Math.floor(player.currentTime);
      position.value=Math.floor(t/60)+':'+String(t%60).padStart(2,'0');
    });
  }
  let requestId=crypto.randomUUID();
  const submit=form.querySelector('button[type=submit]');
  const voice=setupVoiceNote(panel,form,submit);
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    status.hidden=false;
    let seconds=null;
    if(audio&&position.value.trim()){
      const time=/^(\d{1,4}):([0-5]\d)$/.exec(position.value.trim());
      if(!time){
        status.textContent='Enter minutes and seconds, for example 4:35.';
        position.focus();
        return;
      }
      seconds=Number(time[1])*60+Number(time[2]);
    }
    if((!category.value||category.value==='Other')&&!comment.value.trim()&&!voice.value()){
      status.textContent='Choose an issue, record a voice note or write a comment.';
      return;
    }
    const payload={kind,sourceId,requestId,category:category.value||'Other',comment:comment.value,position:seconds,voice:voice.value()};
    submit.disabled=true;
    status.textContent='Sending…';
    try{
      await call('reportContent',payload);
      status.textContent='Thank you. Your feedback was sent for review.';
      form.reset();
      voice.clear();
      form.hidden=true;
      requestId=crypto.randomUUID();
      const again=node('button','Report another issue');
      again.type='button';
      again.className='quiet';
      again.onclick=()=>{
        status.hidden=true;
        form.hidden=false;
        again.remove();
        category.focus();
      };
      panel.append(again);
    }catch(error){status.textContent=error.message;}
    finally{submit.disabled=false;}
  };
  host.replaceChildren(panel);
}

function renderCharges(charges){
  if(!studioAccount || !charges)return;
  $('usagePanel').hidden=$('usageCounter').hidden=false;
  const limits=$('usageLimits'),rows=charges.allowances||[];
  const label=rows.map(a=>a.level+' '+a.text).join(' | ');
  if(limits.dataset.label!==label){
    limits.dataset.label=label;
    limits.replaceChildren(...rows.map(a=>Object.assign(node('div',a.text),{className:'budget'+a.level})));
  }
  limits.hidden=!rows.length;
  const w=charges.wallet;
  if($('usageCreditRow')){
    $('usageCreditRow').hidden=!w;
    if(w){
      const balNum=Number(w.balance||0);
      $('usageCreditBalance').textContent='£'+Math.max(0,balNum).toFixed(2);
      $('usageCreditBalance').className='credit-balance-num'+(balNum<=0?' danger':balNum<2?' warn':'');
      if($('usageCreditMeta'))$('usageCreditMeta').textContent=`Credited £${w.credited} · Used £${w.spent}`;
    }
  }
  if($('creditPill')){
    $('creditPill').hidden=!w;
    if(w){
      const balNum=Number(w.balance||0);
      $('creditPill').textContent='£'+Math.max(0,balNum).toFixed(2);
      $('creditPill').className='credit-pill'+(balNum<0.5?' danger':balNum<2?' warn':'');
      $('creditPill').onclick=()=>{showTab('setup');$('usageHeading')?.focus();};
    }
  }
  const warning=$('usageWarning'),level=Math.max(0,...rows.map(a=>a.level));
  warning.hidden=level<75;
  warning.textContent=(level>=100?(w?'Out of credit':'Usage limit reached'):(w?'Low credit':'Approaching a usage limit'))+' · View usage';
  warning.onclick=()=>{
    showTab('setup');$('usageCounter').open=true;$('usageHeading').focus();
  };
  $('usageMonth').textContent='£'+charges.month;
  $('usageToday').textContent='£'+charges.today;
  const since=charges.first ? new Date(charges.first).toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}) : '';
  $('usageSince').replaceChildren(since?'Since '+since:'All time',node('strong','£'+charges.total));
}
window.addEventListener('studio-charges',ev=>renderCharges(ev.detail));
function refreshCharges(){
  if(studioAccount && !document.hidden)call('usageCharges').then(renderCharges).catch(()=>{});
}
document.addEventListener('visibilitychange',refreshCharges);
if(studioAccount)setInterval(()=>{
  if(tab==='setup'||(tab==='practice' && !$('welcome').hidden))refreshCharges();
},60000);

let practiceDetailsReady=false;
function savedExamDate(){
  // Use a previously saved browser date until this account answers the question.
  if(studioAccount && typeof state?.examDate==='string')return state.examDate;
  try{return localStorage.getItem(examDateKey);}catch{return null;}
}
function showPracticeDetails(show){
  $('practiceDetails').hidden=!show;
  $('sprintCountdown').setAttribute('aria-expanded',String(show));
  $('practiceDetailsError').hidden=true;
  if(show){
    $('examDate').value=savedExamDate()||'';
    $('feedbackNameField').hidden=!studioAccount;
    $('feedbackName').value=state?.feedbackName||'';
  }
}
function renderExamDate(selection){
  if(!practiceDetailsReady){
    practiceDetailsReady=true;
    showPracticeDetails(false);
  }
  const value=savedExamDate();
  const now=new Date();
  const today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
  const days=Math.round((Date.parse(value)-today)/86400000);
  const date=Number.isFinite(days)?new Date(value+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'';
  const text=!date?'Set exam date':days>0?date+' · '+days+(days===1?' day':' days')+' to your SCA':days===0?'Your SCA is today':'Update exam date · '+date;
  const plan=(state?.allCatalog||[]).filter(c=>c.plan);
  const left=(selection?.training||plan).filter(c=>!c.plan.mock&&!c.plan.assessed).length;
  const mocks=plan.filter(c=>c.plan.mock);
  const pace=$('studyPace');
  const tips=[];
  if(days>0 && left){
    const perWeek=Math.min(left,Math.max(1,Math.ceil((left/days)*7)));
    let paceText=`About ${perWeek} per week`;
    if(perWeek>=7){
      const lo=Math.floor(perWeek/7), hi=Math.ceil(perWeek/7);
      paceText+=lo===hi?` (${lo}/day)`:` (${lo}–${hi}/day)`;
    }
    tips.push(left+' training '+(left===1?'station':'stations')+' left · '+paceText);
  }
  if(days>0 && days<=56 && mocks.length && !mocks.some(c=>c.done))tips.push('Set aside time for your first mock.');
  if(!tips.length&&left)tips.push(left+' training '+(left===1?'station':'stations')+' left');
  pace.hidden=!tips.length;
  pace.textContent=tips.join(' · ');
  $('sprintCountdown').textContent=text;
  $('sprintCountdown').setAttribute('aria-label',text+' — edit practice details');
}
$('sprintCountdown').onclick=()=>showPracticeDetails($('practiceDetails').hidden);
$('closePracticeDetails').onclick=()=>{showPracticeDetails(false);$('sprintCountdown').focus();};
$('practiceDetails').onsubmit=async e=>{
  e.preventDefault();
  const examDate=e.submitter===$('examUnbooked')?'':$('examDate').value;
  const buttons=e.currentTarget.querySelectorAll('button');
  buttons.forEach(b=>b.disabled=true);
  try{
    if(studioAccount){
      const saved=await call('settings',{examDate,feedbackName:$('feedbackName').value});
      render(saved);
    }else{
      localStorage.setItem(examDateKey,examDate);
      renderExamDate();
    }
    showPracticeDetails(false);
    $('sprintCountdown').focus();
  }catch(err){
    $('practiceDetailsError').textContent=err.message;
    $('practiceDetailsError').hidden=false;
  }finally{buttons.forEach(b=>b.disabled=false);}
};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&practiceDetailsReady)renderExamDate();});
let sittingTimer=0;
function learningButton(text,fn){
  const btn=node('button',text);
  btn.type='button';
  btn.onclick=async()=>{
    btn.disabled=true;
    try{warn('');await fn();}catch(e){warn(e.message);}finally{btn.disabled=false;}
  };
  return btn;
}
function renderLearning(plan=practicePlan(state)){
  const data=state.learning,box=$('dailyPractice'),progress=$('readinessBody');
  box.replaceChildren();progress.replaceChildren();
  box.hidden=true;$('readiness').hidden=!data?.analysed;
  if(!data)return;
  const today=new Date().toDateString();
  const completed=new Set(state.history.filter(s=>new Date(s.created).toDateString()===today&&s.hasDoctorTurns).map(s=>s.file));
  if(plan.pick)completed.add(plan.pick.file);
  for(const pick of data.picks){
    const c=state.allCatalog.find(c=>c.file===pick.file);
    if(!c||c.plan?.mock||completed.has(c.file)||plan.pending.has(c.file))continue;
    if(box.hidden){
      box.hidden=false;
      box.append(node('strong','More practice today'));
    }
    completed.add(c.file);
    const btn=learningButton('',()=>openBrief(c));
    btn.append(node('strong',stationLabel(c)),node('span',(c.modality==='video'?'Video':'Telephone')+(c.needsRepeat?' · Repeat':c.done?' · Previously attempted':' · Training')));
    box.append(btn);
    if(box.childElementCount===4)break;
  }
  const score=g=>g.n?g.passes+' of '+g.n:'—';
  const sample=data.analysed;
  $('readinessTitle').textContent='Readiness · '+(sample?'Last '+sample+' assessments':'Awaiting feedback');
  const activeSafetyNote=data.unresolvedActiveSafety?` · ${data.unresolvedActiveSafety} unresolved in plan`:'';
  progress.append(node('p',sample?'Overall passes: '+score(data.overall)+' · '+data.stations+' distinct stations · '+data.safety+' safety '+(data.safety===1?'flag':'flags')+' in sample'+activeSafetyNote:'Generate feedback after a consultation to see your domain trends.'));
  if(sample){
    for(const t of data.trends){
      const row=node('div','');row.className='learning-trend';
      const meter=document.createElement('progress');
      meter.max=t.now.n||1;meter.value=t.now.passes;meter.setAttribute('aria-label',t.name+' passes');
      const comparable=t.now.n>=3&&t.before.n>=3;
      const delta=comparable?Math.round(100*(t.now.passes/t.now.n-t.before.passes/t.before.n)):0;
      row.append(node('strong',t.name),meter,node('span',score(t.now)+' passed'+(t.before.n?' · Previously '+score(t.before):'')+(comparable?' · '+(delta>0?'+':'')+delta+' percentage points':'')));
      progress.append(row);
    }
    progress.append(learningButton('View progress and weekly coach',()=>showTab('insights')));
  }
  progress.append(node('p','AI practice ratings only. The most recent six assessed attempts are compared with the previous six. Repeats and case difficulty can affect results. These figures cannot predict an exam pass.'));
}
function renderSitting(){
  clearInterval(sittingTimer);
  const run=state.sitting,s=state.current,home=$('mockHome'),bar=$('mockHandoff');
  home.replaceChildren();bar.replaceChildren();bar.hidden=true;
  const count=state.allCatalog.filter(c=>c.plan?.mock).length;
  if(!run&&count!==12){home.append(node('p','Timed mock needs all 12 reserved stations. '+count+' available.'));return;}
  const launch=async action=>{
    if(action==='start'&&!await studioConfirm({title:'Start timed mock?',message:'Start a new 12-station mock? Reading starts now. Your earlier attempts stay in History.',confirmLabel:'Start mock',cancelLabel:'Cancel'}))return;
    if(s?.stage==='brief'&&(!run||s.sittingId!==run.id)&&!await studioConfirm({title:'Replace open briefing?',message:'Replace your open practice briefing with a mock station?',confirmLabel:'Replace briefing',cancelLabel:'Keep briefing'}))return;
    const next=await call('mockNext',{action,id:run?.id,slot:run?.next,replace:s?.stage==='brief'?s.id:null});
    render(next);showTab('practice');setMobileLiveTab('call');focusBrief();call('warm').catch(e=>warn(e.message));
  };
  home.append(node('strong','Timed mock'+(run?' · '+run.done+'/12 complete':'')),
    node('p','3 minutes to read, then press Begin for 12 minutes. Take a 10-minute break after station 6. Advance when ready. Feedback is optional.'));
  const places=[home];
  if(run&&s?.sittingId===run.id){
    if(s.stage==='ended'){
      bar.hidden=false;
      bar.append(node('strong','Mock station '+s.mockSlot+' saved'));
      if(run.complete)bar.append(learningButton('View sitting summary',()=>{openPlanHome();home.scrollIntoView({block:'center'});}));
      else places.push(bar);
    }else if(s.stage==='brief'){
      bar.hidden=false;bar.append(node('strong','Mock '+s.mockSlot+' of 12 · 3 minutes to read'),node('span','Press Begin when reading ends. The consultation lasts 12 minutes.'));
    }
  }
  if(!run||run.complete)home.append(learningButton(run?'Start another mock':'Start timed mock',()=>launch('start')));
  else{
    const waiting=run.breakUntil>Date.now();
    for(const place of places){
      const btn=learningButton('Continue to station '+run.next,()=>launch('next'));
      btn.disabled=waiting;place.append(btn);
      if(waiting){
        const skip=learningButton('Skip break',()=>launch('skip'));
        skip.dataset.skipMock='1';btn.dataset.waitMock='1';place.append(skip);
      }
    }
    if(waiting){
      const tick=()=>{
        const left=Math.max(0,Math.ceil((run.breakUntil-Date.now())/1000));
        for(const btn of document.querySelectorAll('[data-wait-mock]')){
          btn.textContent=left?'Break · '+fmtMMSS(left):'Continue to station 7';
          btn.disabled=left>0;
        }
        if(!left){clearInterval(sittingTimer);document.querySelectorAll('[data-skip-mock]').forEach(b=>b.hidden=true);}
      };
      sittingTimer=setInterval(tick,1000);tick();
    }
  }
  if(run?.done){
    const review=node('details','');review.open=run.complete;
    review.append(node('summary','Review this sitting · '+run.overall.n+' graded'));
    if(run.overall.n)review.append(node('p',run.domains.map(d=>d.name+' '+d.passes+'/'+d.n+' passed').join(' · ')));
    for(const a of run.slots.filter(Boolean))review.append(learningButton('Slot '+a.slot+(a.safety?' · Safety flag':a.assessed?' · View feedback':' · Review attempt'),async()=>{
      render(await call('review',{id:a.id}));showTab('practice');
    }));
    home.append(review);
  }
}

let openingBrief=false;
const focusBrief=()=> (isReadingLocked(state.current)&&!$('preptimer').hidden?$('preptimer'):$('begin')).focus();
async function openBrief(c,guided=false){
  if(openingBrief)return;
  openingBrief=true;
  try{
  prepDeadline=0;
  render(await call('sheet',{file:c.file}));
  if(guided&&!c.plan?.mock){$('guided').checked=true;applyGuidance(state.current);}
  showTab('practice');setMobileLiveTab('call');
  (state.current.mockSlot?$('begin'):$('preptimer')).focus();
  call('warm').catch(e=>warn(e.message));
  }finally{openingBrief=false;}
}
$('insightsHistory').onclick=()=>openHistory('all');
function openHistory(filter){
  historyPosition=null;
  historyQuery='';$('safetyonly').checked=false;histFilter=filter;
  showTab('history');
}
function renderSprintHome(plan){
  renderExamDate(plan);
  const {training,mocks,repeats,pick,resume,previous}=plan;
  const done=training.filter(c=>c.plan.assessed).length;
  const complete=training.length>0&&done===training.length;
  $('assessedProgress').max=training.length||1;
  $('assessedProgress').value=done;
  const pct=training.length?Math.round(done*100/training.length):0;
  $('sprintProgressCount').textContent=training.length?done+' of '+training.length+' assessed':'No training stations';
  $('sprintPacingLine').textContent=(training.length?pct+'% complete · ':'')+mocks.filter(c=>c.done).length+' of '+mocks.length+' reserved mocks attempted (kept separate)';
  const safety=previous?.safety;
  const mock=complete&&mocks.length===12;
  const heroStationName=pick?(pick.plan?.mock?'Reserved mock · Slot '+pick.plan.mockOrder:(Number.isFinite(Number(pick.number))&&Number(pick.number)>0?'Station '+String(pick.number).padStart(3,'0'):stationLabel(pick))):'';
  const title=resume?(heroStationName?`Resume ${heroStationName}`:'Continue your briefing'):!pick?(complete?'Training complete':'Choose your next station'):
    safety||pick.needsRepeat?`Repeat ${heroStationName}`:
    !state.history.length?`Start ${heroStationName}`:pick.done?`Practise ${heroStationName}`:`Continue with ${heroStationName}`;
  const reason=resume?'Return to the open station without starting a new attempt.':
    !pick?(mock?'Review the mock format and timings before you start.':'Browse the training library to choose a station at your own pace.'):
    safety?'Your last assessment flagged a safety concern. Try the station again before reviewing the feedback.':
    pick.needsRepeat?'This station is due for another attempt. Try it before checking the feedback.':
    pick.done?'You have attempted this station but it still needs an assessment.':
    'The next station in your plan. Read the candidate notes, then begin when you’re ready.';
  $('sprintWeekEyebrow').textContent=pick?(safety?'Priority repeat':pick.needsRepeat?'Repeat due':!pick.plan?'Outside training library':'Recommended next'):'Training library';
  $('sprintNextTitle').textContent=title;
  $('sprintNextFocus').textContent=reason;
  $('timeGuide').textContent=pick?(pick.modality==='video'?'Video':'Telephone')+' · 3 min reading · '+(resume?$('minutes').value:'12')+' min consultation':'';
  const btn=$('startNextPlanBtn');
  btn.textContent=resume?'Resume briefing':pick?'Open briefing':mock?'View timed mock':'Browse cases';
  btn.onclick=async()=>{
    if(resume){
      if(state.current?.stage==='brief'){showTab('practice');setMobileLiveTab('call');focusBrief();return;}
      if(state.pausedBrief){
        btn.disabled=true;
        try{
          const next=await call('resumeBrief',{id:state.pausedBrief.id});
          render(next);showTab('practice');setMobileLiveTab('call');focusBrief();
        }catch(e){warn(e.message);}finally{btn.disabled=false;}
        return;
      }
    }
    if(!pick){
      if(mock){$('mockHome').scrollIntoView({block:'center'});$('mockHome').querySelector('button')?.focus();}
      else $('welcomeCmdBtn').click();
      return;
    }
    btn.disabled=true;
    try{warn('');await openBrief(pick);}catch(e){warn(e.message);}finally{btn.disabled=false;}
  };
  const link=$('reviewEvidence'),turn=previous?.turnCount>=pick?.plan?.reviewTurn?pick.plan.reviewTurn:null;
  link.hidden=!previous||!!pick?.plan?.mock;
  link.textContent=turn?'Review the missed moment':'Review previous feedback';
  link.onclick=async()=>{
    try{
      await openAttemptReview(previous.id,'practice',{targetTurn:turn});
    }catch(e){warn(e.message);}
  };
  const latest=state.history.find(h=>h.hasDebrief);
  $('resumeLastBtn').hidden=!latest;
  if(latest){
    $('resumeLastMeta').textContent=new Date(latest.created).toLocaleDateString('en-GB')+' · Open debrief';
    $('resumeLastBtn').onclick=async()=>{
      try{render(await call('review',{id:latest.id}));showTab('practice');}catch(e){warn(e.message);}
    };
  }
  const ccBtn=$('openCrossCoachBtn');
  if(ccBtn){
    const cs=state.progress?.crossSession;
    const analysed=cs?.analysedCount||0;
    ccBtn.hidden=!analysed;
    if(analysed){
      const prio=(cs.findings||[]).filter(f=>f.severity==='priority').length;
      const meta=$('openCrossCoachMeta');
      if(meta)meta.textContent=prio
        ?`${prio} priority ${prio===1?'gap':'gaps'} · Drill across ${analysed} ${analysed===1?'debrief':'debriefs'}`
        :`Drill patterns across ${analysed} ${analysed===1?'debrief':'debriefs'}`;
      ccBtn.onclick=openCrossCoach;
    }
  }
  const countButton=(id,count,label,fn)=>{
    const b=$(id);b.hidden=!count;b.onclick=fn;
    b.replaceChildren(node('strong',String(count)),node('span',label));
  };
  countButton('welcomeRepeatBtn',repeats.length,repeats.length===1?'Repeat due':'Repeats due',()=>{
    clearCaseFilters('repeat');showTab('library');
  });
  countButton('pendingBtn',state.history.filter(feedbackPending).length,'Feedback pending',()=>openHistory('pending'));
  countButton('welcomeAudioBtn',state.history.filter(h=>state.episodeBySession?.[h.id]?.hasAudio).length,'Attempts with audio',()=>openHistory('audio'));
}
function renderPatterns(){
  const patterns=state.recurringStatements;
  const patternWrap=$('sprintPatterns');
  if(patternWrap){
    const list=patterns&&Array.isArray(patterns.statements)?patterns.statements:[];
    patternWrap.hidden=!list.length;
    if(list.length){
      if($('sprintPatternsWindow'))$('sprintPatternsWindow').textContent=String(patterns.analysed);
      const chips=$('sprintPatternChips');
      if(chips){
        chips.textContent='';
        for(const st of list){
          const chip=node('span');
          chip.className='sprint-pattern-chip';
          chip.title=`${st.label} — seen in ${st.count} of your last ${patterns.analysed} debriefed station${patterns.analysed===1?'':'s'}`;
          const count=node('span','×'+st.count);
          count.className='sprint-pattern-count';
          chip.append(node('b',st.source+' '+st.code),node('span',st.label),count);
          chips.append(chip);
        }
      }
    }
  }
}

function stopMockBreakInterval(){
  if(mockBreakTimer){clearInterval(mockBreakTimer);mockBreakTimer=null;}
}
function syncMockBreakBannerText(){
  const mb=state?.mockBreak;
  const breakBtn=$('mockBreakBtn'), subEl=$('mockRunnerSub');
  if(!mb||!mb.active||!breakBtn||!subEl){stopMockBreakInterval();return;}
  const rem=Math.max(0,Math.ceil((mb.deadline-Date.now())/1000));
  if(rem<=0){
    stopMockBreakInterval();
    playTwoMinChime();
    call('state').then(render).catch(()=>{});
    return;
  }
  breakBtn.textContent=`Break ${fmtMMSS(rem)}`;
  if(mb.required){
    subEl.textContent=`Part 1 (Slots 1–6) complete · Break in progress (${fmtMMSS(rem)} remaining before Slot 7 unlocks).`;
  }else{
    subEl.textContent=`Break timer running (${fmtMMSS(rem)} remaining).`;
  }
}
function renderMockBanner(){
  const banner=$('mockRunnerBanner');
  if(!banner)return;
  if(libPlanChip!=='plan_mock'){banner.hidden=true;stopMockBreakInterval();return;}
  banner.hidden=false;
  const sorted=state.allCatalog.filter(c=>c.plan?.mock).sort((a,b)=>a.plan.mockOrder-b.plan.mockOrder);
  const doneCount=sorted.filter(c=>c.done).length;
  const nextSlot=sorted.find(c=>!c.done);
  const videos=sorted.filter(c=>c.modality==='video').length;
  const subEl=$('mockRunnerSub');
  const breakBtn=$('mockBreakBtn');
  const skipBtn=$('mockSkipBreakBtn');
  const startBtn=$('mockStartNextBtn');
  const mb=state.mockBreak||{};
  const deadline=Number(mb.deadline)||0;
  const isRunning=!!(mb.active&&deadline>Date.now()&&!mb.skipped);
  const expired=deadline>0&&deadline<=Date.now();
  const gate=!!(nextSlot&&nextSlot.plan.mockOrder>=7&&mb.gatePart2);

  if(!nextSlot){
    subEl.textContent=`All ${sorted.length} mock stations finished. Open History to review your sitting.`;
  }else if(gate&&isRunning){
    const rem=Math.max(0,Math.ceil((deadline-Date.now())/1000));
    subEl.textContent=`Part 1 (Slots 1–6) complete · Break in progress (${fmtMMSS(rem)} remaining before Slot 7 unlocks).`;
  }else if(gate){
    subEl.textContent='Part 1 (Slots 1–6) complete. Start your 10-minute break before Slot 7, or choose Skip break to continue early.';
  }else if(mb.required&&mb.skipped){
    subEl.textContent='Break skipped — ready for Part 2 (Slots 7–12).';
  }else if(mb.required&&expired){
    subEl.textContent='10-minute break complete — ready for Part 2 (Slots 7–12).';
  }else if(doneCount>6){
    subEl.textContent=`Part 2 in progress (${doneCount - 6}/6 done) · ${videos} video and ${sorted.length-videos} telephone`;
  }else{
    subEl.textContent=`Part 1: Slots 1–6, 10-minute break, Part 2: Slots 7–12 · ${videos} video and ${sorted.length-videos} telephone`;
  }
  if($('mockRunnerTitle'))$('mockRunnerTitle').textContent=`Cold Mock Circuit (${doneCount} / ${sorted.length} done)`;

  if(breakBtn){
    breakBtn.hidden=!nextSlot;
    if(isRunning){
      const rem=Math.max(0,Math.ceil((deadline-Date.now())/1000));
      breakBtn.textContent=`Break ${fmtMMSS(rem)}`;
      breakBtn.disabled=true;
      breakBtn.classList.remove('primary');
    }else if(gate){
      breakBtn.textContent='Start 10:00 break';
      breakBtn.disabled=false;
      breakBtn.classList.add('primary');
    }else{
      breakBtn.textContent=expired&&mb.required?'Restart 10:00 break':'Start 10:00 break';
      breakBtn.disabled=false;
      breakBtn.classList.remove('primary');
    }
  }
  if(skipBtn){
    skipBtn.hidden=!gate;
    skipBtn.disabled=false;
  }
  if(isRunning){
    if(!mockBreakTimer)mockBreakTimer=setInterval(syncMockBreakBannerText,1000);
  }else{
    stopMockBreakInterval();
  }
  if(startBtn){
    startBtn.hidden=!nextSlot;
    const callBusy=['live','paused'].includes(state.current?.stage);
    startBtn.disabled=callBusy||gate;
    startBtn.classList.toggle('primary',!gate);
    if(nextSlot){
      startBtn.textContent=gate
        ? `Start Slot ${nextSlot.plan.mockOrder} (break first)`
        : `Start Slot ${nextSlot.plan.mockOrder} (${nextSlot.modality==='video'?'Video':'Audio'})`;
      startBtn.onclick=async()=>{
        warn('');
        try{prepDeadline=0;render(await call('sheet',{file:nextSlot.file}));showTab('practice');call('warm').catch(e=>warn(e.message));}
        catch(e){warn(e.message);}
      };
    }
  }
}
if($('mockBreakBtn'))$('mockBreakBtn').onclick=async()=>{
  warn('');
  try{render(await call('mockBreak',{action:'start'}));}catch(e){warn(e.message);}
};
if($('mockSkipBreakBtn'))$('mockSkipBreakBtn').onclick=async()=>{
  warn('');
  try{render(await call('mockBreak',{action:'skip'}));}catch(e){warn(e.message);}
};

let lastModalTrigger=null;
function closeModalWithFocus(modalId){
  const m=$(modalId);
  if(!m||m.hidden)return;
  m.hidden=true;
  if(lastModalTrigger&&typeof lastModalTrigger.focus==='function'&&document.contains(lastModalTrigger)){
    lastModalTrigger.focus();
  }
  lastModalTrigger=null;
}
async function openCribSheetModal(file){
  const modal=$('cribModal'), body=$('cribBody');
  if(!modal||!body)return;
  lastModalTrigger=document.activeElement;
  $('freshBrief').hidden=$('cribPracticeBtn').hidden=true;
  $('cribTitle').textContent='Study notes';$('cribMeta').textContent='';
  body.replaceChildren(node('p','Loading NICE / CKS crib sheet…'));
  modal.hidden=false;
  $('cribCloseBtn')?.focus();
  try{
    const res=await call('getCribSheet',{file});
    if($('cribTitle'))$('cribTitle').textContent=`Station ${String(res.number).padStart(3,'0')} · ${res.title}`;
    if($('cribMeta'))$('cribMeta').textContent=`${res.modality==='video'?'Video':'Telephone'}${res.plan?` · Plan #${res.plan.rank} (${res.plan.weekShort}${res.plan.cegName?` · ${res.plan.cegName}`:res.plan.ceg?` · CEG ${res.plan.ceg}`:''})`:''}`;
    $('cribPracticeBtn').hidden=false;
    const fresh=state.allCatalog.find(c=>!c.done&&!c.plan?.mock&&c.file!==file&&!state.history.some(h=>h.file===c.file));
    $('freshBrief').hidden=!fresh;
    $('freshBrief').onclick=async()=>{
      try{modal.hidden=true;await openBrief(fresh);}catch(e){warn(e.message);}
    };
    if($('cribPracticeBtn'))$('cribPracticeBtn').onclick=async()=>{
      modal.hidden=true;
      try{prepDeadline=0;render(await call('sheet',{file:res.file}));showTab('practice');call('warm').catch(e=>warn(e.message));}
      catch(e){warn(e.message);}
    };
    body.replaceChildren();
    if(res.isMock){
      const w=node('div','This is one of your 12 Reserved Mock stations (#89–100). Close this sheet if you want to keep it unseen.');
      w.className='safety-banner';body.append(w);
    }
    const cs=res.cribSheet;
    if(!cs){
      body.append(node('p','No crib sheet generated for this station yet. Complete the station or generate one from Full Case view.'));
      return;
    }
    if(cs.guidanceNotice)body.append(node('strong',cs.guidanceNotice));
    if(cs.summary)body.append(node('p',cs.summary));
    const addSec=(title,arr)=>{
      if(!Array.isArray(arr)||!arr.length)return;
      body.append(node('h4',title));
    if(items.some(item=>item.source==='studio-case'))body.append(Object.assign(node('p','Studio coaching criteria tailored to this case.'),{className:'meta'}));
    if(items.some(item=>item.source==='studio-general'))body.append(Object.assign(node('p','General Studio coaching criteria. The source rubric provides no case-specific criteria for this domain.'),{className:'meta'}));
      const ul=document.createElement('ul');
      for(const item of arr)ul.append(node('li',item));
      body.append(ul);
    };
    addSec('Red Flags & Urgent Escalation',cs.redFlags);
    addSec('NICE / CKS Management & Prescribing',cs.niceManagement);
    const mp=cs.modelPhrasing||{};
    const phrases=[['Opening & ICE',mp.openingAndIce],['Explanation',mp.explanation],['Shared Plan',mp.sharedPlan],['Safety-Netting',mp.safetyNet]].filter(([,v])=>v);
    if(phrases.length){
      body.append(node('h4','Model GP Phrasing'));
      const ul=document.createElement('ul');
      for(const [k,v] of phrases){
        const li=document.createElement('li');
        li.append(node('strong',k+': '),document.createTextNode(`“${v}”`));
        ul.append(li);
      }
      body.append(ul);
    }
    addSec('Common Examiner Pitfalls',cs.pitfalls);
  }catch(e){
    body.replaceChildren(node('p','Could not load crib sheet: '+e.message));
  }
}
if($('cribCloseBtn'))$('cribCloseBtn').onclick=()=>closeModalWithFocus('cribModal');
if($('cribModal'))$('cribModal').onclick=e=>{if(e.target===$('cribModal'))closeModalWithFocus('cribModal');};

function renderLibraryChunk(reset=true){
  const list=$('liblist'), moreBtn=$('libLoadMore');
  if(!list)return;
  if(reset)list.replaceChildren();
  const blocked=['live','paused'].includes(state?.current?.stage);
  const isPlanView=libPlanChip==='top100'||libPlanChip.startsWith('plan_');
  const start=reset?0:list.children.length;
  const slice=libFilteredCache.slice(start,libRenderLimit);
  const archivedList=(libPlanChip==='repeat'||libPlanChip==='repeat_outside')
    ? (state?.archivedRepeats||[]).filter(a=>{
        const q=($('libsearch')?.value||'').trim().toLowerCase();
        if(!q)return true;
        return String(a.number||'').includes(q)||(a.topic||'').toLowerCase().includes(q)||'archived'.includes(q);
      })
    : [];
  if(!libFilteredCache.length&&!archivedList.length){
    list.append(node('p','No stations match those filters.'));
    if(moreBtn)moreBtn.hidden=true;
    return;
  }
  const frag=document.createDocumentFragment();
  for(const c of slice){
    const card=document.createElement('div');
    card.className='case-card';
    const mainBtn=document.createElement('button');
    mainBtn.type='button';
    mainBtn.className='case-card-main';
    mainBtn.disabled=blocked;
    const top=document.createElement('div');
    top.className='case-card-top';
    const maskedMock=!!(c.plan?.mock&&!c.done);
    const tp=topicAndPatient(c);
    const visibleTopic=showTopics&&!c.plan?.mock&&tp.topic;
    const titleText=visibleTopic||stationLabel(c);
    const titleEl=node('span',titleText);
    titleEl.className='case-card-title';
    if(c.plan?.rank&&!c.plan?.mock)titleEl.title=`Training library priority rank #${c.plan.rank}`;
    top.append(titleEl);
    let statusLabel='';let statusCls='';
    if(c.needsRepeat){statusLabel='Repeat';statusCls='safety';}
    else if(c.plan?.mock){statusLabel=c.done?'Done':'Mock';statusCls=c.done?'done':'mock';}
    else if(c.done){statusLabel=c.plan&&!c.plan.assessed?'Attempted':'Done';statusCls='done';}
    if(statusLabel)top.append(Object.assign(node('span',statusLabel),{className:'pill '+statusCls}));
    mainBtn.append(top);
    const metaBits=[];
    if(showTopics&&!c.plan?.mock&&tp.patient)metaBits.push(tp.patient);
    if(visibleTopic)metaBits.push(stationLabel(c));
    metaBits.push(c.modality==='video'?'Video':'Tel');
    if(c.hasImages)metaBits.push('Photo');
    if(showTopics&&c.plan&&!c.plan.mock&&(isPlanView||libPlanChip==='repeat')&&c.plan.drill)metaBits.push(c.plan.drill);
    else if(!c.plan&&c.custom)metaBits.push('Custom');
    mainBtn.append(Object.assign(node('span',metaBits.join(' · ')),{className:'case-card-sub'}));
    mainBtn.onclick=async()=>{
      try{warn('');await openBrief(c);}catch(e){warn(e.message);}
    };

    const actions=document.createElement('div');
    actions.className='case-card-actions';
    const menu=document.createElement('details');
    menu.className='case-menu';
    const sum=document.createElement('summary');
    sum.textContent='···';
    sum.setAttribute('aria-label',`Actions for ${titleText}`);
    const listBox=document.createElement('div');
    listBox.className='case-menu-list';

    const addMenuItem=(label,onClick,disabled=false)=>{
      const btn=document.createElement('button');
      btn.type='button';btn.textContent=label;btn.disabled=disabled;
      btn.onclick=ev=>{ev.stopPropagation();menu.open=false;onClick();};
      listBox.append(btn);
    };
    addMenuItem(c.bookmarked?'Remove star':'Star for later',async()=>{
      try{render(await call('toggleBookmark',{file:c.file}));}catch(e){warn(e.message);}
    });
    if(c.hasCrib&&!maskedMock){
      addMenuItem('Read crib sheet',()=>openCribSheetModal(c.file));
    }
    const epInfo=state.episodeByFile?.[c.file];
    if(window.studio?.isWeb&&!maskedMock){
      addMenuItem(epInfo?.hasAudio?'Play audio':epInfo?'Open audio draft':'Create audio',()=>{warn('');window.studioEpisodes?.openForCase(c.file,epInfo);});
    }
    if(c.custom&&window.studio?.isWeb){
      if(studioAccount)addMenuItem('Submit for sharing',async()=>{
        if(!await studioConfirm({title:'Submit case for review?',message:'Send the full fictional case to the administrator for review and publication to all members?',confirmLabel:'Submit case',cancelLabel:'Cancel'}))return;
        try{
          const res=await fetch('/account/api',{method:'POST',headers:{'Content-Type':'application/json','X-Studio-Account':studioAccount},
            body:JSON.stringify({action:'submit',file:c.file})});
          const data=await res.json();
          if(!res.ok)throw Error(data.error);
          warn('Submitted for review. Check My account for the decision.');
        }catch(e){warn(e.message);}
      });
      addMenuItem('Delete case',async()=>{
        if(!await studioConfirm({title:'Delete custom case?',message:`Delete custom case “${c.title}”?`,confirmLabel:'Delete case',cancelLabel:'Cancel',danger:true}))return;
        try{render(await call('deleteCustomCase',{file:c.file}));}catch(e){warn(e.message);}
      },blocked);
    }
    menu.append(sum,listBox);
    menu.addEventListener('toggle',()=>{
      if(menu.open){
        document.querySelectorAll('.case-menu[open]').forEach(other=>{if(other!==menu)other.open=false;});
      }
    });
    if(!c.plan?.mock){
      const modes=node('button','Modes');modes.type='button';modes.onclick=()=>showStationModes(c);
      modes.className='choose-modes';
      modes.setAttribute('aria-label','Modes for '+stationLabel(c));
      modes.setAttribute('aria-haspopup','dialog');
      modes.disabled=blocked;actions.append(modes);
    }
    actions.append(menu);
    card.append(mainBtn,actions);
    frag.append(card);
  }
  list.append(frag);
  if(reset&&archivedList.length){
    const sec=document.createElement('section');
    sec.className='archived-repeats-section';
    const heading=node('h3',`Archived due stations (${archivedList.length})`);
    const note=node('p','These stations are outside the current 145-station training library, so they cannot be launched as active training cards. You can still review their historical reports.');
    note.className='meta';
    sec.append(heading,note);
    for(const a of archivedList){
      const card=document.createElement('div');
      card.className='case-card archived-repeat-card';
      const info=document.createElement('div');
      info.className='archived-repeat-info';
      const numTxt=Number.isFinite(Number(a.number))&&Number(a.number)>0?`Station ${String(a.number).padStart(3,'0')}`:'Archived station';
      const titleTxt=showTopics&&a.topic?`${numTxt} · ${a.topic}`:`${numTxt} · Archived`;
      const top=document.createElement('div');top.className='case-card-top';
      top.append(Object.assign(node('span',titleTxt),{className:'case-card-title'}));
      top.append(Object.assign(node('span','Archived'),{className:'pill'}));
      if(a.safety)top.append(Object.assign(node('span','Safety'),{className:'pill safety'}));
      const dt=a.created?new Date(a.created).toLocaleDateString('en-GB'):'';
      const sub=node('span',`${dt?dt+' · ':''}${a.reason||'Outside current training library'}`);
      sub.className='case-card-sub';
      info.append(top,sub);
      const repBtn=node('button','Open historical report');
      repBtn.type='button';repBtn.className='quiet';
      repBtn.disabled=blocked;
      repBtn.onclick=()=>openAttemptReview(a.sessionId,'library');
      card.append(info,repBtn);
      sec.append(card);
    }
    list.append(sec);
  }
  if(moreBtn){
    const rem=libFilteredCache.length-libRenderLimit;
    moreBtn.hidden=rem<=0;
    if(rem>0)moreBtn.textContent=`Load more (${rem} remaining)…`;
  }
}

let bankPosition=null;
function showStationModes(c){
  const dialog=$('stationModes'),options=$('modeOptions');
  const attempt=state.history.find(h=>h.file===c.file&&h.hasDebrief);
  $('modeHeading').textContent=stationLabel(c);
  $('modeMeta').textContent=(c.modality==='video'?'Video':'Telephone')+' · '+(c.done?'Previously attempted':'No completed attempt');
  options.replaceChildren();
  const mode=(name,description,run,available=true)=>{
    const b=learningButton('',async()=>{dialog.close();await run();});
    b.append(node('strong',name),node('span',description));
    b.disabled=!available;options.append(b);
  };
  const review=async drill=>{
    const next=await call('review',{id:attempt.id});
    if(next.current?.id!==attempt.id)throw Error('Attempt unavailable.');
    render(next);showTab('practice');setMobileLiveTab('call');
    if(drill){setWorkspaceTab('tutor');setTutorMode('drill');$('tutorInput').focus();}
    else{setWorkspaceTab('scheme');$('fullcase').open=true;$('wtabScheme').focus();}
  };
  mode('Exam','Candidate notes only. Open the briefing before starting.',()=>openBrief(c));
  mode('Guided practice','Optional pacing, handbook and coaching during practice.',()=>openBrief(c,true));
  mode('Learn',attempt?'Review the scheme and actor notes from your latest debrief.':c.hasCrib?'Reveal the teaching sheet.':'No teaching sheet yet. Complete a marked attempt first.',
    ()=>attempt?review(false):openCribSheetModal(c.file),!!attempt||c.hasCrib);
  const canDrill=!!attempt&&window.studio?.isWeb;
  mode('Focused drill',canDrill?'Open the tutor for your latest debrief. Sending a response may use credits.':'Requires a marked attempt and the web tutor.',()=>review(true),canDrill);
  dialog.showModal();
}
$('closeModes').onclick=()=>$('stationModes').close();
const bankFields=[
  ['groupFilter','Clinical group',c=>c.plan?.cegName?[c.plan.cegName]:[c.plan?.ceg].flat().filter(n=>Number.isInteger(n)&&n>0).map(n=>'Clinical Group '+n)],
  ['challengeFilter','Challenge',c=>[c.challenge]],
  ['difficultyFilter','Difficulty',c=>[c.difficulty]]
];
function fieldValues(c,get){
  const values=get(c).filter(v=>typeof v==='string'&&v.trim());
  return values.length?values:['Unknown'];
}
function bankFilters(){
  const host=$('activeFilters');host.replaceChildren();
  const chip=(label,remove)=>{
    const b=node('button',label+' ×');b.type='button';b.setAttribute('aria-label','Remove '+label);
    b.onclick=()=>{remove();renderLibrary();($('activeFilters').firstElementChild||$('libsearch')).focus();};
    host.append(b);
  };
  for(const [id,title,get] of bankFields){
    const select=$(id),prev=select.value;
    const values=new Set(state.allCatalog.filter(c=>!c.plan?.mock).flatMap(c=>fieldValues(c,get)));
    select.replaceChildren(new Option('All · '+title,''));
    for(const value of [...values].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})))select.add(new Option(title+' · '+value,value));
    if(values.has(prev))select.value=prev;
    if(libPlanChip==='plan_mock')select.value='';
    select.disabled=libPlanChip==='plan_mock';
    if(select.value)chip(title+' · '+select.value,()=>select.value='');
  }
  if($('libsearch').value.trim())chip('Search',()=>setGuardedValue($('libsearch'),''));
  if(/^plan_w/.test(libPlanChip))chip('Week '+libPlanChip.slice(-1),()=>libPlanChip='top100');
  else if(libPlanChip==='plan_core')chip('Core W1–7',()=>libPlanChip='top100');
  else if(libPlanChip==='plan_ext')chip('Next Best (#101–145)',()=>libPlanChip='top100');
  else if(libPlanChip==='plan_ext3')chip('2025–26 Updates',()=>libPlanChip='top100');
  for(const f of libFacets)chip(document.querySelector('[data-facet="'+f+'"]').textContent,()=>libFacets.delete(f));
  for(const id of ['libSort']){
    const el=$(id);
    if(el.selectedIndex>0)chip(el.selectedOptions[0].textContent,()=>el.selectedIndex=0);
  }
  return host.childElementCount;
}
action('randomMatch',async()=>{
  const pool=libFilteredCache.filter(c=>!c.plan?.mock);
  if(pool.length)await openBrief(pool[Math.floor(Math.random()*pool.length)]);
});
function clearCaseFilters(chip=libPlanChip){
  bankPosition=null;
  for(const [id] of bankFields)$(id).value='';
  libPlanChip=chip;
  libFacets.clear();setGuardedValue($('libsearch'),'');$('libSort').value='auto';
  renderLibrary();
  if(tab==='library')syncUrl(buildCasesUrl(),true);
}
$('clearCaseFilters').onclick=()=>{clearCaseFilters(/^plan_(?:w|core|ext)/.test(libPlanChip)?'top100':libPlanChip);$('libsearch').focus();};
$('browsePlan').onclick=()=>{clearCaseFilters('top100');showTab('library');$('libsearch').focus();};
$('backToPlan').onclick=()=>{
  if(state?.current?.stage==='ended'&&reviewReturnContext?.fromTab==='insights'){
    reviewReturnContext=null;showTab('insights');return;
  }
  if(state?.current?.stage==='ended'&&reviewReturnContext?.fromTab==='history'){
    reviewReturnContext=null;showTab('history');return;
  }
  openPlanHome();
};
if($('returnPausedBrief'))action('returnPausedBrief',async()=>{
  const pb=state?.pausedBrief;
  if(!pb)return;
  reviewReturnContext=null;
  const next=await call('resumeBrief',{id:pb.id});
  render(next);showTab('practice');setMobileLiveTab('call');
});

function renderLibrary(limit=40){
  const list=$('liblist'), count=$('libcount');
  if(!list||!state?.allCatalog)return;
  const total=state.allCatalog.length;
  const reserved=state.allCatalog.filter(c=>c.plan?.mock).length;
  const trainingCount=state.allCatalog.filter(c=>c.plan&&!c.plan.mock).length;
  const outsideRepeatCount=state.allCatalog.filter(c=>c.needsRepeat&&!c.plan).length+(state.archivedRepeats||[]).length;
  const topChip=document.querySelector('[data-plan-chip="top100"]');
  if(topChip)topChip.textContent='Training library ('+trainingCount+')';
  const outRepChip=document.querySelector('[data-plan-chip="repeat_outside"]');
  if(outRepChip){
    outRepChip.hidden=outsideRepeatCount===0&&libPlanChip!=='repeat_outside';
    outRepChip.textContent=outsideRepeatCount?`Repeats outside plan (${outsideRepeatCount})`:'Repeats outside plan';
  }
  const allPracticeChip=document.querySelector('[data-plan-chip="all"]');
  if(allPracticeChip){
    const allCount=total-reserved;
    allPracticeChip.textContent='All practice ('+allCount+')';
    allPracticeChip.hidden=allCount<=trainingCount&&libPlanChip!=='all';
  }
  document.querySelector('[data-plan-chip="plan_mock"]').textContent='Mock ('+reserved+')';
  document.querySelector('[data-nav="library"]').title='Station list ('+total+' cases)';
  const q=($('libsearch')?.value||'').trim().toLowerCase();
  if($('libSearchClear'))$('libSearchClear').hidden=!q;
  const sortMode=$('libSort')?.value||'auto';
  const isPlanView=libPlanChip==='top100'||libPlanChip.startsWith('plan_');

  const week=/^plan_w[1-7]$/.test(libPlanChip);
  $('libSort').querySelector('[value=az]').disabled=!showTopics;
  const countFilters=bankFilters();
  $('filterCaption').textContent='Filter and sort'+(countFilters?' ('+countFilters+')':'');
  $('clearCaseFilters').hidden=!countFilters;
  if(tab==='library')syncUrl(buildCasesUrl(),true);
  for(const b of document.querySelectorAll('[data-facet],[data-plan-chip]')){
    const active=b.dataset.facet?libFacets.has(b.dataset.facet):b.dataset.planChip===libPlanChip;
    b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));
  }
  let items=state.allCatalog.filter(c=>{
    if(c.plan?.mock&&libPlanChip!=='plan_mock')return false;
    if(libPlanChip==='top100'&&!c.plan)return false;
    if(libPlanChip==='repeat'&&!c.needsRepeat)return false;
    if(libPlanChip==='repeat_outside'&&(!c.needsRepeat||c.plan))return false;
    if(libPlanChip==='starred'&&!c.bookmarked)return false;
    if(libPlanChip==='plan_core'){if(c.plan?.tier!=='core')return false;}
    else if(libPlanChip==='plan_ext'){if(c.plan?.tier!=='extended')return false;}
    else if(libPlanChip==='plan_ext3'){if(c.plan?.tier!=='updates')return false;}
    else if(libPlanChip.startsWith('plan_')){
      const wk=libPlanChip.slice(5);
      if(c.plan?.week!==wk)return false;
    }
    if(bankFields.some(([id,,get])=>$(id).value&&!fieldValues(c,get).includes($(id).value)))return false;
    if(libFacets.has('unseen')&&c.done)return false;
    if(libFacets.has('done')&&!c.done)return false;
    if(libFacets.has('video')&&c.modality!=='video')return false;
    if(libFacets.has('telephone')&&c.modality!=='telephone')return false;
    if(libFacets.has('photo')&&!c.hasImages)return false;
    if(libFacets.has('has_audio')&&!state.episodeByFile?.[c.file]?.hasAudio)return false;
    if(libFacets.has('custom')&&!c.custom)return false;
    return matchesStationQuery(c,q,showTopics);
  });

  if(sortMode==='auto'&&(libPlanChip==='top100'||libPlanChip==='repeat')){
    items.sort((a,b)=>(a.plan?.practiceOrder||Infinity)-(b.plan?.practiceOrder||Infinity)||a.number-b.number);
  }else if(sortMode==='az'&&showTopics)items=[...items].sort((a,b)=>a.title.localeCompare(b.title));
  else if(sortMode==='number')items=[...items].sort((a,b)=>a.number-b.number);
  else if(sortMode==='plan'||(sortMode==='auto'&&isPlanView)){
    if(libPlanChip==='plan_mock')items=[...items].sort((a,b)=>(a.plan?.mockOrder||99)-(b.plan?.mockOrder||99));
    else items=[...items].sort((a,b)=>(a.plan?.rank||9999)-(b.plan?.rank||9999)||a.number-b.number);
  }

  libFilteredCache=items;
  libRenderLimit=Number.isInteger(limit)?limit:40;
  renderMockBanner();
  const blocked=['live','paused'].includes(state.current?.stage);
  $('randomMatch').hidden=libPlanChip==='plan_mock';
  $('randomMatch').disabled=blocked||!items.length;
  const doneInView=items.filter(c=>c.done).length;
  const archivedCount=(libPlanChip==='repeat'||libPlanChip==='repeat_outside')?(state.archivedRepeats||[]).length:0;
  if(count){
    if(archivedCount>0){
      count.textContent=`Showing ${items.length} active station${items.length===1?'':'s'} due (+ ${archivedCount} archived below · ${items.length+archivedCount} total accounted for)`+(blocked?' · End active call to switch stations':'');
    }else{
      count.textContent=`Showing ${items.length} station${items.length===1?'':'s'} (${doneInView} completed)`+(blocked?' · End active call to switch stations':'');
    }
  }
  renderLibraryChunk(true);
}

document.querySelectorAll('[data-plan-chip]').forEach(b=>{
  b.onclick=()=>{
    libPlanChip=b.dataset.planChip||'top100';
    document.querySelectorAll('[data-plan-chip]').forEach(x=>x.classList.toggle('active',x===b));
    renderLibrary();
    if(tab==='library')syncUrl(buildCasesUrl(),true);
  };
});
document.querySelectorAll('#libFacetChips button').forEach(b=>{
  b.onclick=()=>{
    const f=b.dataset.facet;
    if(libFacets.has(f))libFacets.delete(f);
    else {
      const opposite={done:'unseen',unseen:'done',video:'telephone',telephone:'video'};
      libFacets.delete(opposite[f]);libFacets.add(f);
    }
    b.classList.toggle('active',libFacets.has(f));
    renderLibrary();
  };
});
if($('libSearchClear'))$('libSearchClear').onclick=()=>{setGuardedValue($('libsearch'),'');renderLibrary();$('libsearch').focus();};
for(const [id] of bankFields)$(id).onchange=()=>renderLibrary();
if($('libSort'))$('libSort').onchange=renderLibrary;
if($('libLoadMore'))$('libLoadMore').onclick=()=>{libRenderLimit+=40;renderLibraryChunk(false);};
if($('libAddCaseBtn'))$('libAddCaseBtn').onclick=()=>showTab('ingest');
if($('libFabAdd'))$('libFabAdd').onclick=()=>showTab('ingest');
if('IntersectionObserver' in window&&$('libLoadMore')){
  new IntersectionObserver(entries=>{
    if(entries[0]?.isIntersecting&&!$('libLoadMore').hidden){
      libRenderLimit+=40;
      renderLibraryChunk(false);
    }
  },{rootMargin:'200px'}).observe($('libLoadMore'));
}

// Command Palette (Ctrl+K)
function openCmdPalette(){
  const m=$('cmdModal'), inp=$('cmdInput');
  if(!m||!inp)return;
  lastModalTrigger=document.activeElement;
  m.hidden=false;inp.value='';renderCmdList('');
  setTimeout(()=>inp.focus(),20);
}
function renderCmdList(qRaw){
  const box=$('cmdList');if(!box||!state?.allCatalog)return;
  const q=String(qRaw||'').trim().toLowerCase();
  const numMatch=/^#\d+$/.test(q)?Number(q.slice(1)):null;
  let matches=state.allCatalog.filter(c=>!c.plan?.mock&&matchesStationQuery(c,q));
  if(numMatch!==null){
    matches=[...matches].sort((a,b)=>(b.plan?.rank===numMatch?1:0)-(a.plan?.rank===numMatch?1:0));
  }
  matches=matches.slice(0,25);
  box.replaceChildren();
  if(!matches.length){box.append(node('p','No matching stations.'));return;}
  for(const c of matches){
    const b=document.createElement('button');
    b.type='button';b.className='cmd-item';
    const left=node('span',stationLabel(c));
    const right=node('span',`${c.modality==='video'?'Video':'Tel'}${c.plan?.mock?' · Mock':''}${c.done?' · Done':''}`);
    right.className='meta';
    b.append(left,right);
    b.onclick=async()=>{
      $('cmdModal').hidden=true;
      lastModalTrigger=null;
      try{prepDeadline=0;render(await call('sheet',{file:c.file}));showTab('practice');call('warm').catch(e=>warn(e.message));}
      catch(e){warn(e.message);}
    };
    box.append(b);
  }
}
if($('openCmdBtn'))$('openCmdBtn').onclick=openCmdPalette;
if($('mobileCmdBtn'))$('mobileCmdBtn').onclick=openCmdPalette;
if($('mobileBrandBtn'))$('mobileBrandBtn').onclick=openPlanHome;
if($('focusModeBtn'))$('focusModeBtn').onclick=()=>{
  const active=document.body.classList.toggle('focus-mode');
  $('focusModeBtn').setAttribute('aria-pressed',String(active));
  $('focusModeBtn').textContent=active?'Exit focus':'Focus';
};
$('welcomeCmdBtn').onclick=()=>{clearCaseFilters('all');showTab('library');$('libsearch').focus();};
if($('cmdCloseBtn'))$('cmdCloseBtn').onclick=()=>closeModalWithFocus('cmdModal');
if($('cmdModal'))$('cmdModal').onclick=e=>{if(e.target===$('cmdModal'))closeModalWithFocus('cmdModal');};
if($('cmdInput'))$('cmdInput').oninput=()=>renderCmdList($('cmdInput').value);
document.addEventListener('click',e=>{
  if(!e.target?.closest?.('.case-menu'))document.querySelectorAll('.case-menu[open]').forEach(m=>{m.open=false;});
});
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
    e.preventDefault();
    if($('cmdModal')?.hidden)openCmdPalette();
    else closeModalWithFocus('cmdModal');
  }else if(e.key==='Escape'&&$('cmdModal')&&!$('cmdModal').hidden){
    closeModalWithFocus('cmdModal');
  }else if(e.key==='Escape'&&$('cribModal')&&!$('cribModal').hidden){
    closeModalWithFocus('cribModal');
  }
});
function reviewedTurn(t){
  const raw=String(t.text||'');
  let text=raw.replace(/\{\s*\}/g,' ');
  if(t.role==='patient')text=text.replace(/\[(?:(?:mild|deep|long|soft|heavy)\s+)?sighs?(?: of tiredness)?\]/gi,' ');
  const uncertain=/[\u0900-\u097f\u0c00-\u0c7f]/u.test(text);
  if(text===raw&&!uncertain)return node('span',raw);
  text=text.replace(/\s+/g,' ').trim();
  const box=node('span',text||'[Unclear audio]');
  const details=node('details','');
  details.append(node('summary',uncertain?'Check transcription · Original':'Original transcription'),node('span',raw));
  box.append(details);
  return box;
}
function resetHistoryFilters({collapseDrawer=true,clearQuery=true,clearFilter=true,focusTarget=null}={}){
  if(clearFilter){
    histFilter='all';
    if($('safetyonly'))$('safetyonly').checked=false;
  }
  if(clearQuery){
    historyQuery='';
    if($('histSearch'))$('histSearch').value='';
  }
  if(collapseDrawer){
    const drawer=$('histFilterDrawer');
    if(drawer)drawer.classList.remove('is-open');
    if($('histFilterToggle'))$('histFilterToggle').setAttribute('aria-expanded','false');
  }
  renderHistory();
  if(tab==='history')syncUrl(buildTabUrl('history'),true);
  if(focusTarget&&typeof focusTarget.focus==='function'){
    const vis=focusTarget.offsetParent!==null&&!focusTarget.hidden;
    (vis?focusTarget:$('histSearch'))?.focus();
  }
}
function renderHistory(){
  renderPatterns();
  const prog=$('progress'), past=$('past');
  if(!past||!state)return;
  const total=state.remote||0;
  const hist=state.history||[];
  const bandLabels={clear_pass:'Clear Pass (CP)',pass:'Pass (P)',borderline_pass:'Pass (P)',borderline_fail:'Fail (F)',fail:'Fail (F)',clear_fail:'Clear Fail (CF)'};
  const verdict=h=>({pass:'Pass',bare_pass:'Bare Pass',bare_fail:'Bare Fail',fail:'Fail'})[h.globalJudgement]||bandLabels[h.overallBand]||h.overallBand;
  const safetyCount=hist.filter(h=>h.safety).length;
  const revisitCount=hist.filter(h=>h.repeat).length;
  const pendingCount=hist.filter(feedbackPending).length;
  const audioCount=hist.filter(h=>state.episodeBySession?.[h.id]?.hasAudio).length;
  const uniqueDone=new Set(hist.map(h=>h.file)).size;
  const recentCost=hist.slice(0,10).reduce((a,h)=>a+(Number(h.estCostGbp)||0),0);

  const chipLabels={
    all:`All (${hist.length})`,
    safety:`Safety (${safetyCount})`,
    repeat:`Previously flagged (${revisitCount})`,
    audio:`Audio ready (${audioCount})`,
    pending:`Feedback pending (${pendingCount})`,
  };
  document.querySelectorAll('#histChips button').forEach(b=>{
    const key=b.dataset.hfilter||'all';
    if(chipLabels[key])b.textContent=chipLabels[key];
    b.classList.toggle('active',key===histFilter);
  });
  const q=historyQuery.trim().toLowerCase();
  const safetyOnly=!!$('safetyonly')?.checked;
  const activeFilterCount=(histFilter!=='all'?1:0)+(q?1:0)+(safetyOnly?1:0);
  if($('histFilterToggle'))$('histFilterToggle').textContent=activeFilterCount?'Filters ('+activeFilterCount+')':'Filters';
  if($('histResetBtn'))$('histResetBtn').hidden=activeFilterCount===0;

  const byFile=new Map();
  for(const h of hist){
    if(!byFile.has(h.file))byFile.set(h.file,[]);
    byFile.get(h.file).push(h); // newest first
  }

  const rows=hist.filter(h=>{
    if(safetyOnly&&!h.safety)return false;
    if(histFilter==='safety'&&!h.safety)return false;
    if(histFilter==='repeat'&&!h.repeat)return false;
    if(histFilter==='pending'&&!feedbackPending(h))return false;
    if(histFilter==='audio'&&!state.episodeBySession?.[h.id]?.hasAudio)return false;
    if(!q)return true;
    return (h.topic||'').toLowerCase().includes(q)||(h.displayTopic||'').toLowerCase().includes(q)||(h.patientName||'').toLowerCase().includes(q)||(h.drill||'').toLowerCase().includes(q)||String(h.number||'').includes(q)||String(h.originalNumber||'').includes(q);
  });

  if($('histTotalMeta')){
    const unit=hist.length===1?'attempt':'attempts';
    $('histTotalMeta').textContent=activeFilterCount>0
      ? `${rows.length} of ${hist.length} ${unit}`
      : `${hist.length} ${unit}`;
  }

  if(prog){
    prog.replaceChildren();
    const metaRow=node('div','');metaRow.className='history-meta-row';
    const totalDue=(state.needsRepeatFiles||[]).length;
    const activeDue=(state.activeRepeatFiles||state.allCatalog.filter(c=>c.needsRepeat&&!c.plan?.mock)).length;
    const archivedDue=(state.archivedRepeats||[]).length;
    const dueLabel=archivedDue>0
      ? `${activeDue} ${activeDue===1?'repeat':'repeats'} due · ${archivedDue} archived →`
      : `${totalDue} ${totalDue===1?'repeat':'repeats'} due →`;
    const due=node('button',dueLabel);
    due.type='button';due.className='quiet hist-strip-pill';
    due.onclick=()=>{clearCaseFilters('repeat');showTab('library');};
    metaRow.append(due);
    const progLink=node('button','Full analytics →');
    progLink.type='button';progLink.className='quiet hist-strip-pill';
    progLink.onclick=()=>showTab('insights');
    metaRow.append(progLink);
    const extra=document.createElement('details');
    extra.className='history-spend-disclosure';
    extra.append(node('summary','Totals & spend'));
    const expMeta=node('p',`${uniqueDone} of ${total} unique stations attempted · ${hist.length} total sessions · ~£${recentCost.toFixed(2)} across last 10 sessions (call estimate plus feedback allowance).`);
    expMeta.className='meta';
    extra.append(expMeta);
    metaRow.append(extra);
    prog.append(metaRow);
  }
  past.replaceChildren();
  if(!rows.length){
    const box=node('div','');box.className='card hist-empty-state';
    const showAll=()=>resetHistoryFilters({collapseDrawer:true,clearQuery:true,clearFilter:true,focusTarget:$('histFilterToggle')});
    if(!hist.length){
      box.append(node('strong','No completed consultations yet.'));
      const p=node('p','Finish your first practice station to see feedback, transcripts and audio here.');p.className='meta';
      const btn=node('button','Start a station');btn.type='button';btn.className='primary';btn.onclick=()=>showTab('practice');
      box.append(p,btn);
    }else if(histFilter==='pending'&&!q){
      box.append(node('strong','You’re all caught up.'));
      const p=node('p','All completed consultations have feedback.');p.className='meta';
      const btn=node('button','Show all');btn.type='button';btn.className='quiet';btn.onclick=showAll;
      box.append(p,btn);
    }else if(!q){
      const msg=histFilter==='safety'?'No safety-flagged consultations in your history.'
        :histFilter==='repeat'?'No previously flagged consultations in your history.'
        :histFilter==='audio'?'No consultations with ready audio yet.'
        :'No matching consultations.';
      box.append(node('strong',msg));
      const btn=node('button','Show all');btn.type='button';btn.className='quiet';btn.onclick=showAll;
      box.append(btn);
    }else{
      box.append(node('strong',`No attempts match “${historyQuery.trim()}”.`));
      const rowBtns=node('div','');rowBtns.className='actions';
      const clearBtn=node('button','Clear search');clearBtn.type='button';clearBtn.className='primary';
      clearBtn.onclick=()=>resetHistoryFilters({collapseDrawer:false,clearFilter:false,clearQuery:true,focusTarget:$('histSearch')});
      rowBtns.append(clearBtn);
      if(histFilter!=='all'){
        const allBtn=node('button','Show all');allBtn.type='button';allBtn.className='quiet';allBtn.onclick=showAll;
        rowBtns.append(allBtn);
      }
      box.append(rowBtns);
    }
    past.append(box);
    return;
  }
  const todayStart=new Date().setHours(0,0,0,0);
  const weekStart=todayStart-6*86400000;
  const groups=[['Today',[]],['This Week',[]],['Earlier',[]]];
  for(const h of rows){
    if(h.created>=todayStart)groups[0][1].push(h);
    else if(h.created>=weekStart)groups[1][1].push(h);
    else groups[2][1].push(h);
  }
  const fmtShortDate=ts=>new Date(ts).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
  for(const [gTitle,gRows] of groups){
    if(!gRows.length)continue;
    past.append(Object.assign(node('div',gTitle),{className:'hist-group-head'}));
    const groupSurface=document.createElement('div');
    groupSurface.className='list-surface history-list-surface';
    for(const h of gRows){
      const tp=topicAndPatient(h);
      const numStr=String(h.number).padStart(3,'0');
      const card=document.createElement('div');
      card.className='case-card hist-row';
      const openDebrief=async()=>{try{await openAttemptReview(h.id,'history');}catch(e){warn(e.message);}};

      const main=document.createElement('div');
      main.className='case-card-main hist-row-main';
      const titleEl=Object.assign(node('span',tp.topic||`Station ${numStr}`),{className:'case-card-title hist-row-title'});
      titleEl.onclick=openDebrief;
      const metaBits=[
        `Station ${numStr}`,
        tp.patient,
        h.modality==='video'?'Video':'Telephone',
        fmtShortDate(h.created),
        `${h.turnCount||0} turns`,
      ].filter(Boolean);
      const metaEl=Object.assign(node('span',metaBits.join(' · ')),{className:'case-card-sub hist-row-meta'});
      const badges=document.createElement('div');badges.className='hist-row-badges';
      if(verdict(h)){
        const cls=(h.globalJudgement||h.overallBand).includes('fail')?'safety':'done';
        badges.append(Object.assign(node('span',verdict(h)),{className:'pill '+cls}));
      }else if(h.hasDoctorTurns&&!h.hasDebrief){
        badges.append(Object.assign(node('span','Feedback pending'),{className:'pill mock'}));
      }else if(!h.hasDoctorTurns){
        badges.append(Object.assign(node('span','No GP turns'),{className:'pill'}));
      }
      if(h.safety)badges.append(Object.assign(node('span','Safety flag'),{className:'pill safety'}));
      main.append(titleEl,metaEl,badges);

      const sameFile=byFile.get(h.file)||[];
      const idxInFile=sameFile.indexOf(h);
      const prevAttempt=idxInFile>=0&&idxInFile+1<sameFile.length?sameFile[idxInFile+1]:null;
      let cmpTxt='';
      if(prevAttempt){
        const prevBand=verdict(prevAttempt)||'Unmarked';
        const curBand=verdict(h)||'Feedback pending';
        cmpTxt=`Repeat #${sameFile.length - idxInFile} · Prev (${fmtShortDate(prevAttempt.created)}): ${prevBand} → ${curBand}${prevAttempt.drill?` · Target was: ${prevAttempt.drill}`:''}`;
      }
      if(h.drill||cmpTxt){
        const deskNote=Object.assign(node('span',cmpTxt||`Target: ${h.drill}`),{className:'hist-row-target'+(cmpTxt?' hist-compare':'')});
        main.append(deskNote);
      }

      const actions=document.createElement('div');actions.className='case-card-actions hist-row-actions';
      const debriefLabel=h.hasDebrief?'View feedback':feedbackPending(h)?'Generate feedback':'Open attempt';
      const debriefBtn=document.createElement('button');
      debriefBtn.type='button';
      debriefBtn.dataset.attempt=h.id;
      debriefBtn.className='quiet hist-debrief-btn';
      debriefBtn.textContent=debriefLabel;
      debriefBtn.setAttribute('aria-label',`${debriefLabel} for Station ${numStr}${tp.topic?' — '+tp.topic:''}`);
      debriefBtn.onclick=openDebrief;
      actions.append(debriefBtn);

      const epInfo=state.episodeBySession?.[h.id];
      if(window.studio?.isWeb&&epInfo?.hasAudio){
        const upBtn=document.createElement('button');
        upBtn.type='button';
        upBtn.className='quiet hist-audio-btn';
        upBtn.textContent='Audio';
        upBtn.setAttribute('aria-label',`Play audio for Station ${numStr}`);
        upBtn.title='Play personalised audio';
        upBtn.onclick=()=>{warn('');window.studioEpisodes?.openForAttempt(h.id,epInfo);};
        actions.append(upBtn);
      }
      const menu=document.createElement('details');
      menu.className='case-menu';
      const sum=document.createElement('summary');
      sum.textContent='···';
      sum.setAttribute('aria-label',`More actions for Station ${numStr}`);
      const listBox=document.createElement('div');
      listBox.className='case-menu-list';
      const addHistMenuItem=(label,onClick,cls='')=>{
        const btn=document.createElement('button');
        btn.type='button';btn.textContent=label;
        if(cls)btn.className=cls;
        btn.onclick=ev=>{ev.stopPropagation();menu.open=false;onClick();};
        listBox.append(btn);
      };
      if(window.studio?.isWeb){
        addHistMenuItem(epInfo?.hasAudio?'Open in Audio':'Create audio',()=>{warn('');window.studioEpisodes?.openForAttempt(h.id,epInfo);});
      }
      addHistMenuItem('Delete attempt…',async()=>{
        const label=`${numStr} · ${tp.topic||h.topic} (${new Date(h.created).toLocaleDateString('en-GB')}, ${h.turnCount||0} turns)`;
        if(!await studioConfirm({title:'Delete attempt?',message:`Delete “${label}” from your history? This removes the transcript and debrief permanently.`,confirmLabel:'Delete attempt',cancelLabel:'Cancel',danger:true}))return;
        warn('');
        try{render(await call('deleteSession',{id:h.id}));}catch(e){warn(e.message);}
      },'hist-del-item');
      menu.append(sum,listBox);
      menu.addEventListener('toggle',()=>{
        if(menu.open){
          document.querySelectorAll('.case-menu[open]').forEach(other=>{if(other!==menu)other.open=false;});
        }
      });
      actions.append(menu);
      card.append(main,actions);
      if(h.drill||cmpTxt){
        const fold=document.createElement('details');
        fold.className='hist-note-fold';
        fold.append(node('summary',cmpTxt?'Repeat & target note':'Learning target'));
        if(h.drill)fold.append(Object.assign(node('p',`Target: ${h.drill}`),{className:'meta'}));
        if(cmpTxt)fold.append(Object.assign(node('p',cmpTxt),{className:'meta hist-compare'}));
        card.append(fold);
      }
      groupSurface.append(card);
    }
    past.append(groupSurface);
  }
}
if($('histFilterToggle'))$('histFilterToggle').onclick=()=>{
  const drawer=$('histFilterDrawer');
  if(!drawer)return;
  const open=drawer.classList.toggle('is-open');
  $('histFilterToggle').setAttribute('aria-expanded',String(open));
};
if($('histResetBtn'))$('histResetBtn').onclick=()=>{
  resetHistoryFilters({collapseDrawer:true,clearQuery:true,clearFilter:true,focusTarget:$('histFilterToggle')});
};
document.querySelectorAll('#histChips button').forEach(b=>{
  b.onclick=()=>{
    histFilter=b.dataset.hfilter||'all';
    document.querySelectorAll('#histChips button').forEach(x=>x.classList.toggle('active',x===b));
    renderHistory();
  };
});
let historyQuery='';
const historySearch=$('histSearch');
// Keep the input read-only until focused so browsers skip it during page-load autofill.
historySearch.onfocus=()=>{
  if(historySearch.value!==historyQuery)historySearch.value=historyQuery;
  historySearch.readOnly=false;
};
historySearch.onblur=()=>{
  historySearch.readOnly=true;
  if(historySearch.value!==historyQuery)historySearch.value=historyQuery;
};
historySearch.oninput=()=>{
  if(historySearch.readOnly||historySearch.matches(':autofill')){
    historySearch.value=historyQuery;
    return;
  }
  historyQuery=historySearch.value;
  renderHistory();
};
function formatTranscriptText(s){
  const mode=s.modality==='video'?'Video':'Telephone';
  const dur=s.activeSec??null;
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
    if(cs.guidanceNotice)cribWrap.append(node('strong',cs.guidanceNotice));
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
  const micReady=!!mic||realtimeMicReady;
  const roomMic=$('roomMic');
  roomMic.hidden=state?.current?.stage!=='live';
  roomMic.dataset.connected=String(micReady);
  roomMic.textContent=micReady?'Mute':rt?'Stop mic':'Enable mic';
  roomMic.title=$('micstatus').textContent;
  roomMic.setAttribute('aria-label',roomMic.textContent+' · '+roomMic.title);
  const canEndSpeech=state?.current?.stage==='live'&&!ending&&micReady;
  if($('endspeech'))$('endspeech').disabled=!canEndSpeech;
  if($('mobileEndSpeechBtn'))$('mobileEndSpeechBtn').disabled=!canEndSpeech;
  if($('mobileMicStatus'))$('mobileMicStatus').textContent=canEndSpeech?'Microphone on':state?.current?.stage==='paused'?'Consultation paused':$('micstatus').textContent||'Microphone off';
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
let reviewId=null, moment=null, turnLink=null;
function resetReview(id){
  if(id===reviewId)return;
  reviewId=id;
  moment=turnLink=null;
  stopTutorVoice();
  $('tutorInput').value='';
  $('retryContext').replaceChildren();
  $('turnReturn').replaceChildren();
  $('retryContext').hidden=$('turnReturn').hidden=true;
  setTutorMode('discuss');
}
function validTurn(s,n,role){
  const turn=Number.isInteger(n)&&n>0?s.turns[n-1]:null;
  return turn?.role===role&&turn.text?.trim()?turn:null;
}
function focusReview(el){
  if(!el)return;
  let cur=el;
  while(cur){
    if(cur.tagName==='DETAILS')cur.open=true;
    cur=cur.parentElement;
  }
  el.tabIndex=-1;
  el.focus({preventScroll:true});
  el.scrollIntoView({block:'center'});
}
function backToFinding(link){
  if(link.id!==state.current?.id)return;
  setWorkspaceTab('debrief');
  const anchor=$(link.anchor)||$('report');
  if(anchor.tagName==='DETAILS')anchor.open=true;
  focusReview(anchor);
}
function showTurn(s,n,anchor){
  if(state.current?.id!==s.id)return;
  turnLink={id:s.id,anchor,n};
  setWorkspaceTab('transcript');
  $('transcript').open=true;
  const turnsEl=$('turns');
  turnsEl.querySelectorAll('.turn-match').forEach(el=>el.classList.remove('turn-match'));
  turnsEl.querySelectorAll('.turn-context').forEach(el=>el.classList.remove('turn-context'));
  turnsEl.querySelectorAll('.turn-match-label,.turn-context-label,.inline-return').forEach(el=>el.remove());
  const row=turnsEl.children[n-1];
  if(!row)return;
  const prevRow=n>1&&s.turns[n-2]?.role==='patient'?turnsEl.children[n-2]:null;
  if(prevRow){
    prevRow.classList.add('turn-context');
    prevRow.prepend(Object.assign(node('span','Patient cue'),{className:'turn-context-label'}));
  }
  row.classList.add('turn-match');
  row.id='transcript-turn-'+n;
  row.prepend(Object.assign(node('span','Highlighted exchange'),{className:'turn-match-label'}));
  const back=learningButton('Back to feedback',()=>backToFinding(turnLink));
  back.className='inline-return quiet';
  row.append(back);
  $('turnReturn').replaceChildren(learningButton('← Back to feedback summary · turn '+n,()=>backToFinding(turnLink)));
  $('turnReturn').hidden=false;
  focusReview(row);
  if(prevRow && row.getBoundingClientRect().bottom-prevRow.getBoundingClientRect().top<innerHeight-210)
    prevRow.scrollIntoView({block:'nearest'});
}
function startRetry(s,n,index,anchor){
  if(state.current?.id!==s.id||s.stage!=='ended'||!validTurn(s,n,'doctor')||$('wtabTutor').disabled)return;
  const f=s.report?.findings?.[index];
  stopTutorVoice();
  moment={id:s.id,anchor,n,index,skill:f?.text||'GP wording',cue:f?.patientTurn};
  setWorkspaceTab('tutor');
  setTutorMode('drill');
  renderTutor(s);
  $('tutorInput').focus();
  $('retryContext').scrollIntoView({block:'center'});
}
function renderMoment(s){
  const box=$('retryContext');
  box.replaceChildren();
  const m=moment;
  box.hidden=!m||s?.id!==m.id||tutorMode!=='drill';
  document.querySelector('.tutor-chips').hidden=!box.hidden;
  if(box.hidden)return;
  const original=validTurn(s,m.n,'doctor');
  if(!original){box.hidden=true;document.querySelector('.tutor-chips').hidden=false;return;}
  box.append(node('strong','Retry turn '+m.n+' · '+m.skill));
  const cue=validTurn(s,m.cue,'patient');
  if(cue&&m.cue<m.n)box.append(node('h4','Patient cue'),reviewedTurn(cue));
  const pair=node('div','');pair.className='retry-pair';
  const before=node('div',''),after=node('div','');
  before.append(node('h4','Original response'),reviewedTurn(original));
  const tries=(s.tutor||[]).filter(t=>t.role==='user'&&t.retry?.turn===m.n&&t.retry.index===m.index&&t.retry.skill===m.skill);
  after.append(node('h4',tries.length?'Saved retries · '+tries.length:'Your retry'),node('span',tries.length?`${tries.length} saved ${tries.length===1?'retry':'retries'} — compare in the coaching thread below.`:'Say or type how you would respond now.'));
  pair.append(before,after);
  box.append(pair,node('p','Tutor practice may use credits. Your assessment and safety flags stay unchanged.'),
    learningButton('Back to feedback',()=>backToFinding(m)),
    learningButton('Finish retry',()=>{moment=null;renderTutor(s);}));
}
function retryButton(s,n,index,anchor){
  const btn=learningButton('Retry this moment',()=>startRetry(s,n,index,anchor));
  btn.className='quiet';
  btn.disabled=!window.studio?.isWeb;
  if(btn.disabled)btn.textContent='Retry available on web';
  return btn;
}
function addEvidence(row,s,f,index){
  const evidence=node('details','');
  evidence.id='evidence-'+index;
  const valid=[];
  for(const [key,role,title] of [['patientTurn','patient','Patient'],['doctorTurn','doctor','Your response'],['outcomeTurn','patient','Patient follow-up']]){
    const n=f[key],turn=validTurn(s,n,role);
    if(!turn||valid.includes(n)||key==='outcomeTurn'&&n<=f.doctorTurn)continue;
    valid.push(n);
    evidence.append(node('h4',title+' · '+n),reviewedTurn(turn),
      learningButton('View turn '+n,()=>showTurn(s,n,evidence.id)));
  }
  if(!valid.length){row.append(node('p','No matching transcript turn was saved.'));return;}
  evidence.prepend(node('summary','Evidence · '+(valid.length>1?'turns ':'turn ')+valid.join(', ')));
  if(validTurn(s,f.doctorTurn,'doctor')){
    const rw=s.report.rewrites?.find(r=>r.turn===f.doctorTurn);
    if(rw?.better)evidence.append(node('h4','Suggested wording'),node('p',rw.better));
    evidence.append(retryButton(s,f.doctorTurn,index,evidence.id));
  }else evidence.append(node('p','No verified GP response for this finding.'));
  row.append(evidence);
}
function reviewNotice(panel,s){
  const box=node('div','');box.className='review-note';
  box.append(node('span','AI practice feedback — not an official RCGP exam judgement. Check clinical advice and doses against current UK guidance before use.'));
  const form=$('stationReport').querySelector('details');
  if(form&&$('stationReport').dataset.source===s.id)box.append(learningButton('Report an error',()=>{
    form.open=true;
    const category=form.querySelector('select');
    category.value='Feedback or marking';
    form.querySelector('textarea').placeholder='Describe the issue without identifying information.';
    form.querySelector('textarea').focus();
  }));
  panel.append(box);
  for(const old of [...(s.priorReports||[])].reverse()){
    const d=node('details','');
    d.append(node('summary','Earlier feedback · '+(old.version?'v'+old.version:'legacy')+' · archived'),
      node('p','Historical educational feedback. Verify clinical advice before use.'));
    for(const k of ['correction','safetyCap','globalJudgement','overallBand','strength','opportunity','drill','gathering','management','relating']){
      if(old[k])d.append(node('h4',k),node('p',old[k]));
    }
    for(const f of old.findings||[])d.append(node('strong',f.text),node('p',[f.status,f.note].filter(Boolean).join(' · ')));
    panel.append(d);
  }
}
function reviewSummary(panel,s,r){
  const focus=node('section','');focus.className='moment-box';focus.id='reviewFocus';
  const next=node('section','');next.className='next-skill';next.id='practiceTarget';
  if(r.strength)focus.append(node('h4','What worked'),node('p',r.strength));
  const gaps=r.findings.filter(f=>['absent','partial'].includes(f.status));
  gaps.sort((a,b)=>Number(b.id===r.safetyId)-Number(a.id===r.safetyId));
  if(gaps.length){
    focus.append(node('h4','Priorities to review'));
    for(const f of gaps.slice(0,3)){
      const i=r.findings.indexOf(f);
      const b=learningButton(f.text,()=>{
        const target=$('evidence-'+i);
        if(target){target.open=true;focusReview(target);}
        else focusReview($('finding-'+i));
      });
      b.className='priority-link';focus.append(b);
    }
  }
  const target=gaps.find(f=>validTurn(s,f.doctorTurn,'doctor'));
  const n=target?.doctorTurn||r.rewrites?.find(w=>validTurn(s,w.turn,'doctor'))?.turn;
  const skill=r.drill||target?.text||gaps[0]?.text;
  if(skill)next.append(node('h3','Next practice target'),node('p',skill));
  const actionBar=node('div','');actionBar.className='actions';
  if(n){
    const evBtn=learningButton('Review the missed moment',()=>showTurn(s,n,next.id));
    evBtn.className='primary';
    actionBar.append(evBtn);
    actionBar.append(retryButton(s,n,target?r.findings.indexOf(target):null,focus.id));
  }
  if(actionBar.childElementCount)next.append(actionBar);
  if(next.childElementCount)$('finishedDrillHost').append(next);
  const prevAttempt=(state?.history||[]).find(h=>h.file===s.file&&h.id!==s.id&&(h.created||0)<=(s.created||Infinity));
  if(prevAttempt){
    const cmp=node('div','');cmp.className='repeat-compare-box';
    const bandLabels={clear_pass:'Clear Pass',pass:'Pass',borderline_pass:'Pass',borderline_fail:'Fail',fail:'Fail',clear_fail:'Clear Fail'};
    const globalLabels={pass:'Pass',bare_pass:'Bare Pass',bare_fail:'Bare Fail',fail:'Fail'};
    const prevVerdict=globalLabels[prevAttempt.globalJudgement]||bandLabels[prevAttempt.overallBand]||'Unmarked';
    const curVerdict=r?(globalLabels[r.globalJudgement]||bandLabels[r.overallBand]||'Not assessed this time'):'Not assessed this time';
    const prevDate=new Date(prevAttempt.created).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
    cmp.append(node('strong',`Repeat comparison · Previous (${prevDate}): ${prevVerdict} → This attempt: ${curVerdict}`));
    if(prevAttempt.drill)cmp.append(Object.assign(node('p',`Previous target: ${prevAttempt.drill}`),{className:'meta'}));
    if(prevAttempt.safety){
      const allThreeGraded=!!(r?.bands?.d1&&r?.bands?.d2&&r?.bands?.d3);
      const curSafety=!!(r?.safetyCap||r?.safetyId!=null);
      const safetyNote=!allThreeGraded
        ?'Safety status: Not assessed this time.'
        :curSafety
        ?'Safety concern still flagged on this attempt.'
        :'No safety flag on this graded attempt — compare the evidence below.';
      cmp.append(Object.assign(node('p',safetyNote),{className:'meta'}));
    }
    const prevBtn=learningButton('View previous attempt',async()=>{try{await openAttemptReview(prevAttempt.id,reviewReturnContext?.fromTab||'practice');}catch(e){warn(e.message);}});
    prevBtn.className='quiet';
    cmp.append(prevBtn);
    focus.append(cmp);
  }
  if(focus.childElementCount)panel.append(focus);
  else if(next.childElementCount)next.id='reviewFocus';
  else panel.prepend(Object.assign(node('h3','Feedback summary'),{id:'reviewFocus'}));
}
function renderReport(s){
  const panel=$('report'),r=s.report?{...s.report,findings:Array.isArray(s.report.findings)?s.report.findings:[]}:null,drillHost=$('finishedDrillHost');
  panel.replaceChildren();
  if(drillHost)drillHost.replaceChildren();
  renderDebriefActions(s);
  $('copytranscript').disabled=!s.turns.length;
  $('copyreview').disabled=!s.turns.length;
  if(s.stage!=='ended')return;
  const outcome=node('div',r?'AI practice feedback':s.turns.some(t=>t.role==='doctor')?'AI practice feedback · Not assessed yet':'AI practice feedback · No doctor turns');outcome.className='review-outcome';
  drillHost.append(outcome);
  if(state.reportJob?.sessionId===s.id&&state.reportJob.status==='error')
    drillHost.append(Object.assign(node('p','Feedback generation failed. You can still review the transcript and retry when ready.'),{className:'safety-banner'}));
  if(!r){
    if(!s.turns.some(t=>t.role==='doctor')){
      const msg=node('p','No spoken or typed doctor turns were saved for this station, so feedback cannot be generated.');
      msg.className='meta';panel.append(msg);
    }else if(state?.activeDebriefProvider==='chatgpt'&&!state?.creditCheck){
      const tip=node('p','Tip: open Settings → Advanced settings and confirm your ChatGPT usage setting before clicking Generate feedback.');
      tip.className='meta';panel.append(tip);
    }
    return;
  }
  reviewNotice(panel,s);
  const jumpBar=node('nav','');jumpBar.className='report-jump-bar';jumpBar.setAttribute('aria-label','Report sections');
  const addJump=(lbl,targetId)=>{
    const jb=node('button',lbl);jb.type='button';jb.className='quiet';
    jb.onclick=()=>{const t=$(targetId);if(t)focusReview(t);};
    jumpBar.append(jb);
  };
  addJump('Summary','reviewFocus');
  if(r.rewrites?.length)addJump('Rewrites','reportRewrites');
  addJump('Data Gathering','domain-d1');
  addJump('Clinical Management','domain-d2');
  addJump('Relating','domain-d3');
  panel.append(jumpBar);
  if(r.version!==2&&r.version!==3&&r.version!==4){
    if(r.safetyCap||r.safetyId!=null){const alert=node('section',r.safetyCap||'Safety concern flagged in this report.');alert.className='safety-banner';drillHost.append(alert);}
    for(const [k,title] of Object.entries({gathering:'Data gathering',management:'Clinical management',relating:'Relating to others',quote:'Your words',strength:'What worked',opportunity:'Missed opportunity',drill:'Practise on replay'}))
      if(r[k])panel.append(node('h4',title),node('p',r[k]));
    return;
  }
  const bandLabels={clear_pass:'Clear Pass (CP)',pass:'Pass (P)',borderline_pass:'Pass (P)',borderline_fail:'Fail (F)',fail:'Fail (F)',clear_fail:'Clear Fail (CF)'};
  const globalLabels={pass:'Pass',bare_pass:'Bare Pass',bare_fail:'Bare Fail',fail:'Fail'};
  const topTarget=drillHost||panel;
  if(!r.globalJudgement&&!r.overallBand)outcome.append(node('strong','Not assessed this time'));
  if(r.correction){
    const correction=node('section','');correction.className='review-drill';
    const link=node('a','NICE NG136 · Assessing target organ damage');
    link.href='https://www.nice.org.uk/guidance/ng136/chapter/recommendations#assessing-cardiovascular-risk-and-target-organ-damage';
    correction.append(node('h3','Clinical correction'),node('p',r.correction),link);
    topTarget.append(correction);
  }
  const priority=r.safetyId!=null&&r.findings.find(f=>f.id===r.safetyId);
  if(r.safetyCap||priority||r.safetyId!=null){
    const box=node('section','');box.className='safety-banner';
    box.append(node('h3','Safety concern'),node('p',r.safetyCap||priority?.note||priority?.text||'Safety flagged in the saved report. Review the case before repeating.'));
    topTarget.append(box);
  }
  if(r.bands||r.globalJudgement||r.overallBand){
    const grid=node('div','');grid.className='bands';
    if(r.globalJudgement||r.overallBand){
      const ob=node('div','');
      const gKey=r.globalJudgement||'';
      const gCls=gKey==='pass'?'clear_pass':gKey==='bare_pass'?'borderline_pass':gKey==='bare_fail'?'borderline_fail':gKey==='fail'?'clear_fail':(r.overallBand||'');
      ob.className='band '+gCls;
      ob.append(node('span',r.globalJudgement?'Global Judgement':'Overall estimate'),node('strong',r.globalJudgement?(globalLabels[gKey]||gKey):(bandLabels[r.overallBand]||r.overallBand)));
      outcome.append(ob);
    }
    for(const [key,title] of [['d1','Data Gathering'],['d2','Clinical Management (Weighted)'],['d3','Relating to Others']]){
      const b=node('div','');
      const v=r.bands?.[key]||'Unrated';
      const cls=v==='pass'?'borderline_pass':v==='fail'?'borderline_fail':v;
      b.className='band '+cls;
      b.append(node('span',title),node('strong',bandLabels[v]||v));
      grid.append(b);
    }
    panel.append(grid);
  }
  if(r.globalJudgement&&r.overallBand&&r.globalJudgement.includes('fail')!==r.overallBand.includes('fail')){
    const mismatch=node('p','Saved results disagree. The overall estimate was '+(bandLabels[r.overallBand]||r.overallBand)+'. Review the evidence alongside the global judgement.');
    mismatch.className='safety-banner';topTarget.append(mismatch);
  }
  reviewSummary(panel,s,r);
  const relatingSource=r.findings.find(f=>f.domain===3&&f.source)?.source;
  if(relatingSource){
    const note=node('p',relatingSource==='studio-case'?'Relating to others includes Studio coaching criteria tailored to this case.':'Relating to others uses general Studio coaching criteria for this case.');
    note.className='meta';panel.append(note);
  }
  if(r.weightedIndicator){
    const wBox=node('section','');wBox.className='safety-banner';
    wBox.append(node('h3','Domain 2 Priority (Weighted Higher in SCA)'),node('p','Clinical Management & Medical Complexity carries higher weighting in the official SCA. Prioritise closing this Domain 2 gap first on replay.'));
    panel.append(wBox);
  }
  const auditPills=[];
  if(r.pacingAudit&&Number.isFinite(r.pacingAudit.percentBeforeManagement)){
    const pa=r.pacingAudit;
    auditPills.push({text:`Management started at ${pa.percentBeforeManagement}%${pa.firstManagementTurn?` (Turn ${pa.firstManagementTurn}/${pa.totalTurns})`:''}${pa.squeezedEnding?' · Squeezed ending':''}`,warn:!!pa.squeezedEnding});
  }
  if(typeof r.preReadNotesUsed==='boolean'){
    auditPills.push({text:r.preReadNotesUsed?'Pre-read notes anchored':'Pre-read notes underused'+(r.missedPreReadItems?.length?`: ${r.missedPreReadItems.join('; ')}`:''),warn:!r.preReadNotesUsed});
  }
  if(r.structureMetrics&&typeof r.structureMetrics==='object'){
    const sm=r.structureMetrics;
    if(sm.doctorQuestionTurns>0){
      auditPills.push({text:`Closed Qs: ${sm.closedQuestionPct}% (${sm.closedQuestionTurns}c/${sm.openQuestionTurns}o)`,warn:sm.doctorQuestionTurns>=4&&sm.closedQuestionPct>=75});
    }
    if(sm.earlyClosedJump){
      auditPills.push({text:'Early closed Q before open story',warn:true});
    }
    if(sm.doctorQuestionTurns>=4||sm.signpostedTransition){
      auditPills.push({text:sm.signpostedTransition?'Transition signposted':'No transition signpost',warn:!sm.signpostedTransition});
    }
    if(Array.isArray(sm.lateHistoryReturnTurns)&&sm.lateHistoryReturnTurns.length){
      const n=sm.lateHistoryReturnTurns.length;
      auditPills.push({text:`${n} late history return${n===1?'':'s'}`,warn:true});
    }
  }
  if(auditPills.length){
    const row=node('div','');row.className='concern-tags';row.style.margin='8px 0 12px';
    for(const ap of auditPills){
      const t=node('span',ap.text);
      t.className=ap.warn?'concern-tag':'pill done';
      row.append(t);
    }
    panel.append(row);
  }
  for(const [title,value] of [['Focus for replay',r.opportunity],['ICE & dilemma check',r.iceCheck],['Pacing & structure',r.pacingNote],['Remote / virtual examination',r.virtualExamNote],['A line to try',r.example]]){
    if(value)panel.append(node('h4',title),node('p',value));
  }
  if(r.structureAudit&&typeof r.structureAudit==='object'){
    const sa=r.structureAudit;
    const saHead=node('h3','Consultation structure & questioning audit');
    saHead.id='reportStructureAudit';
    panel.append(saHead);
    const box=node('div','');box.className='advice-structure-box';
    const sRow=node('div','');sRow.className='row';
    const rating=sa.overallStructureRating||'partial';
    const rPill=node('span',rating.toUpperCase());
    rPill.className='pill '+(rating==='strong'?'done':rating==='weak'?'safety':'warn-pill');
    sRow.append(node('strong','Master structure adherence (PATIENT → DOCTOR → HINGE → SHARE → COMPLETE)'),rPill);
    box.append(sRow);
    if(sa.adherenceSummary)box.append(node('p',sa.adherenceSummary));
    if(sa.questioningStyleDiagnosis){
      const qBox=node('div','');qBox.className='micro-quote cue';
      const qLbl=node('span','Questioning style (open vs closed & scattergun): ');qLbl.className='micro-lbl';
      qBox.append(qLbl,document.createTextNode(sa.questioningStyleDiagnosis));
      box.append(qBox);
    }
    panel.append(box);
    for(const b of (sa.structureBreakdowns||[])){
      const card=node('div','');card.className='micro-card sev-high';
      card.id='struct-break-'+sa.structureBreakdowns.indexOf(b);
      const bRow=node('div','');bRow.className='row';
      const ePill=node('span',b.errorType||'Prioritisation');ePill.className='pill video';
      bRow.append(node('strong',`${b.stage||'Structure'} · ${b.issue||''}`),ePill);
      card.append(bRow);
      if(b.turn&&validTurn(s,b.turn,'doctor')){
        card.append(learningButton('View turn '+b.turn,()=>showTurn(s,b.turn,card.id)));
      }
      if(b.whatHappens){const p=node('p',b.whatHappens);p.className='micro-crit';card.append(p);}
      if(b.simpleFix){
        const fixBox=node('div','');fixBox.className='micro-quote said';
        const fLbl=node('span','Simple fix: ');fLbl.className='micro-lbl';
        fixBox.append(fLbl,document.createTextNode(b.simpleFix));
        card.append(fixBox);
      }
      if(b.bridgePhrase){
        const phBox=node('div','');phBox.className='micro-quote upg';
        const pLbl=node('span','Reusable phrase: ');pLbl.className='micro-lbl';
        phBox.append(pLbl,document.createTextNode(`“${b.bridgePhrase}”`));
        card.append(phBox);
      }
      panel.append(card);
    }
    if(Array.isArray(sa.simpleNextCallBlueprint)&&sa.simpleNextCallBlueprint.length){
      const det=node('details','');det.open=true;det.style.marginTop='8px';
      det.append(node('summary','Simple 5-step blueprint for this station'));
      const bpGrid=node('div','');bpGrid.className='advice-blueprint-grid';bpGrid.style.marginTop='8px';
      for(const step of sa.simpleNextCallBlueprint){
        const row=node('div','');row.className='advice-blueprint-row';
        const st=node('strong',step.stage||'');st.className='advice-bp-stage';
        const aim=node('span',step.aim||'');aim.className='advice-bp-aim';
        const phr=node('span',step.phrase?`“${step.phrase}”`:'');phr.className='advice-bp-phrase';
        row.append(st,aim,phr);
        bpGrid.append(row);
      }
      det.append(bpGrid);
      panel.append(det);
    }
  }
  if(r.voiceAudit&&typeof r.voiceAudit==='object'){
    const va=r.voiceAudit;
    const vaHead=node('h3','Voice, tone & pacing audit');
    vaHead.id='reportVoiceAudit';
    panel.append(vaHead);
    const box=node('div','');box.className='advice-structure-box';
    const vRow=node('div','');vRow.className='row';
    const rating=va.overallToneRating||'partial';
    const rPill=node('span',rating.toUpperCase());
    rPill.className='pill '+(rating==='strong'?'done':rating==='weak'?'safety':'warn-pill');
    const aPill=node('span','AUDIO ANALYSED');
    aPill.className='pill video';
    const pills=node('div','');pills.style.display='flex';pills.style.gap='6px';pills.append(aPill,rPill);
    vRow.append(node('strong','Direct vocal delivery assessment (warmth, pace, pauses & listening)'),pills);
    box.append(vRow);
    for(const [lbl,val] of [['Warmth & empathy',va.warmthAndEmpathy],['Pacing & pauses',va.pacingAndPauses],['Listening & interruptions',va.interruptionsAndListening]]){
      if(!val)continue;
      const p=node('p','');
      p.append(node('strong',lbl+': '),document.createTextNode(val));
      box.append(p);
    }
    if(va.vocalStrength){
      const sBox=node('div','');sBox.className='micro-quote upg';
      const sLbl=node('span','Vocal strength: ');sLbl.className='micro-lbl';
      sBox.append(sLbl,document.createTextNode(va.vocalStrength));
      box.append(sBox);
    }
    if(va.vocalUpgrade){
      const uBox=node('div','');uBox.className='micro-quote said';
      const uLbl=node('span','Next-call vocal focus: ');uLbl.className='micro-lbl';
      uBox.append(uLbl,document.createTextNode(va.vocalUpgrade));
      box.append(uBox);
    }
    panel.append(box);
    for(const m of (va.notableAudioMoments||[])){
      const card=node('div','');card.className='micro-card';
      card.id='voice-moment-'+va.notableAudioMoments.indexOf(m);
      if(m.turn&&validTurn(s,m.turn,'doctor')){
        card.append(learningButton('View turn '+m.turn,()=>showTurn(s,m.turn,card.id)));
      }
      if(m.observation){const p=node('p',m.observation);p.className='micro-crit';card.append(p);}
      if(m.tip){
        const tBox=node('div','');tBox.className='micro-quote upg';
        const tLbl=node('span','Try next time: ');tLbl.className='micro-lbl';
        tBox.append(tLbl,document.createTextNode(m.tip));
        card.append(tBox);
      }
      panel.append(card);
    }
  }
  if(r.rewrites?.length){
    const rwHead=node('h3','Say this instead (targeted rewrites)');
    rwHead.id='reportRewrites';
    panel.append(rwHead);
    for(const rw of r.rewrites){
      const card=node('div','');card.className='rewrite';
      card.id='rewrite-'+r.rewrites.indexOf(rw);
      const gp=validTurn(s,rw.turn,'doctor');
      if(gp){
        card.append(node('b','Your saved response · turn '+rw.turn),reviewedTurn(gp),
          learningButton('View turn '+rw.turn,()=>showTurn(s,rw.turn,card.id)),
          retryButton(s,rw.turn,null,card.id));
      }else card.append(node('b','No matching GP turn'));
      if(rw.said&&rw.said!==gp?.text){
        const old=node('details','');
        old.append(node('summary','Unverified wording from the original feedback'),node('p',rw.said));card.append(old);
      }
      card.append(node('h4','Suggested wording'),node('p',rw.better),node('p',rw.why||''));
      panel.append(card);
    }
  }
  const noteText=r.version===4
    ?'Full-criteria AI practice coaching (band estimates are practice guides, not official RCGP scores). Expand a criterion to check its linked transcript turns when available.'
    :'AI practice coaching on selected criteria (band estimates are practice guides, not official RCGP scores).';
  const noteEl=node('p',noteText);noteEl.className='meta';panel.append(noteEl);
  const labels={met:'Met',partial:'Partly met',absent:'Not addressed',unclear:'Insufficient evidence'};
  const icons={met:'✓',partial:'◐',absent:'✗',unclear:'—'};
  const domains=[['d1',1,'Data Gathering & Diagnosis'],['d2',2,'Clinical Management & Complexity'],['d3',3,'Relating to Others']];
  for(const [key,num,title] of domains){
    const df=r.findings.filter(x=>x.domain===num);
    const dom=r.domains?.[key];
    const card=node('section','');card.className='domain-card';card.id='domain-'+key;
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
    if(dom?.rcgpStatementIds?.length||dom?.concerns?.length){
      const tags=node('div','');tags.className='concern-tags';
      for(const tag of (s.feedbackDomains?.[key]?.statements||[])){const t=node('span',tag.source+' '+tag.code+' · '+tag.label);t.className='pill safety';tags.append(t);}
      for(const c of (dom.concerns||[])){const t=node('span',c);t.className='concern-tag';tags.append(t);}
      card.append(tags);
    }
    const buildCritRow=f=>{
      const row=node('div','');row.className='crit-row';
      const ch=node('div','');ch.className='crit-head';
      const ic=node('span',icons[f.status]||'—');ic.className='crit-icon '+f.status;ic.title=labels[f.status];
      const ct=node('span',`${f.text} — ${(labels[f.status]||labels.unclear).toLowerCase()}`);ct.className='crit-text';
      ch.append(ic,ct);row.append(ch);
      if(f.note){const cn=node('p',f.note);cn.className='crit-note';row.append(cn);}
      const index=r.findings.indexOf(f);
      row.id='finding-'+index;
      addEvidence(row,s,f,index);
      return row;
    };
    const nonMet=df.filter(f=>f.status!=='met');
    const metOnly=df.filter(f=>f.status==='met');
    for(const f of nonMet)card.append(buildCritRow(f));
    if(metOnly.length){
      const metFold=document.createElement('details');
      metFold.className='met-criteria-fold';
      if(!nonMet.length)metFold.open=false;
      metFold.append(node('summary',nonMet.length?`Show ${metOnly.length} met ${metOnly.length===1?'criterion':'criteria'}`:`All ${metOnly.length} criteria met · expand to inspect`));
      for(const f of metOnly)metFold.append(buildCritRow(f));
      card.append(metFold);
    }
    if(dom){
      for(const [heading,items,cls,prefix] of [
        ['What was done well',dom.doneWell,'well','✓ '],
        ['What was missing',dom.missing,'miss','– '],
        ['How to improve',dom.improve,'tip','→ '],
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
function syncQualitySelectors(st){
  if(!st)return;
  const allowEcon=st.allowEconomy!==false && !!st.canUseDeepSeek;
  const allowPlat=st.allowPlatinum!==false && !!st.canUseOpenAI;
  const canOai=!!st.canUseOpenAI;
  if($('advancedSettings'))$('advancedSettings').hidden=managedMember;
  if($('qualityTierCard'))$('qualityTierCard').hidden=!managedMember;
  if(managedMember){
    if($('voiceTierSel')){
      $('voiceTierSel').value=st.voiceTier||'normal';
      const optEnh=$('voiceTierSel').querySelector('option[value="enhanced"]');
      const optPlat=$('voiceTierSel').querySelector('option[value="platinum"]');
      if(optEnh)optEnh.disabled=!canOai;
      if(optPlat)optPlat.disabled=!allowPlat;
    }
    if($('debriefTierSel')){
      $('debriefTierSel').value=st.debriefTier||'normal';
      const optEcon=$('debriefTierSel').querySelector('option[value="economy"]');
      const optPlat=$('debriefTierSel').querySelector('option[value="platinum"]');
      if(optEcon)optEcon.disabled=!allowEcon;
      if(optPlat)optPlat.disabled=!allowPlat;
    }
    if($('coachTierSel')){
      $('coachTierSel').value=st.coachTier||'normal';
      const optEcon=$('coachTierSel').querySelector('option[value="economy"]');
      const optPlat=$('coachTierSel').querySelector('option[value="platinum"]');
      if(optEcon)optEcon.disabled=!allowEcon;
      if(optPlat)optPlat.disabled=!allowPlat;
    }
  }
  const ccSel=$('crossCoachModel');
  if(ccSel){
    const opts=managedMember
      ? [
          {v:'economy',label:allowEcon?'Economy · DeepSeek (~0.02p)':'Economy · DeepSeek (Unavailable)',disabled:!allowEcon},
          {v:'normal',label:'Normal (~0.1p/turn)',disabled:false},
          {v:'enhanced',label:'Enhanced · Deep (~0.5p/turn)',disabled:false},
          {v:'platinum',label:allowPlat?'Platinum · OpenAI (~0.7p/turn)':'Platinum (Unavailable)',disabled:!allowPlat},
        ]
      : [
          {v:'auto',label:'Auto (default)',disabled:false},
          {v:'deepseek-flash',label:'DeepSeek Flash (Cheapest)',disabled:!st.hasDeepSeekKey},
          {v:'deepseek-v4-pro',label:'DeepSeek V4 Pro (Cheap & Deep)',disabled:!st.hasDeepSeekKey},
          {v:'vertex-flash',label:'Gemini 3.8 Flash (Fast)',disabled:!st.hasVertex},
          {v:'vertex-pro',label:'Gemini 3.1 Pro (Deep)',disabled:!st.hasVertex},
          {v:'openai-mini',label:'OpenAI GPT-5.4 Mini',disabled:!st.hasOpenAIKey},
          {v:'openai',label:'OpenAI GPT-5.4',disabled:!st.hasOpenAIKey},
          {v:'chatgpt',label:'ChatGPT Plan (£0)',disabled:!st.connected},
        ];
    const sig=opts.map(o=>o.v+':'+o.disabled).join('|');
    if(ccSel.dataset.sig!==sig){
      ccSel.dataset.sig=sig;
      ccSel.replaceChildren(...opts.map(o=>{
        const el=document.createElement('option');
        el.value=o.v;el.textContent=o.label;el.disabled=o.disabled;
        return el;
      }));
    }
    ccSel.value=managedMember?(st.coachTier||'normal'):(st.coachModel||'auto');
  }
}

function render(next){
  renderCharges(next.charges);
  state=next;resetReview(state.current?.id);const s=state.current, live=s?.stage==='live',ended=s?.stage==='ended';
  syncQualitySelectors(state);
  if(state.notice)warn(state.notice);
  $('pool').textContent=state.allCatalog.filter(c=>!c.plan?.mock).length;
  if($('poollabel'))$('poollabel').textContent='practice stations · mocks separate';
  if($('stationMode'))$('stationMode').value=state.stationMode||'remote';
  renderCatalog();
  const plan=practicePlan(state);
  renderSprintHome(plan);
  renderLearning(plan);renderSitting();
  if(!s)document.body.classList.remove('is-live-call');
  if(!live&&(mic||window.studioRealtime?.isActive()))stopMic();
  if($('navIngest'))$('navIngest').hidden=!window.studio?.isWeb;
  if(s&&s.stage!=='ended')practiceOverview=false;
  updatePracticeView();
  $('account').textContent=state.connected?'Connected':state.session==='connected'?'Plan permission needed':'Disconnected';
  $('connect').textContent=state.connected?'Disconnect ChatGPT':'Sign in with ChatGPT';
  const ds=state.dsTasks||[];
  if($('dsNote')){
    $('dsNote').hidden=!ds.length;
    $('dsNote').textContent='DeepSeek overrides selected tasks in Administration · '+ds.join(', ');
  }
  const sel=$('model');
  sel.replaceChildren();
  sel.disabled=!state.models.length;
  if(sel.disabled)sel.append(new Option(state.connected?'No models loaded · refresh connection':'Connect ChatGPT to load models',''));
  for(const m of state.models)sel.append(new Option(m.displayName||m.slug,m.slug));
  if(!sel.disabled)sel.value=state.model;
  $('cap').checked=state.creditCheck;
  $('voice').value=state.voiceChoice||'auto';
  $('protectPlayback').checked=state.protectPlayback;
  $('recogniser').value=state.recogniser;
  $('captions').checked=state.liveCaptions;
  window.studioRealtime?.renderSetup(state);
  if($('readySummaryPill')&&$('readySummaryText')){
    const ok=!!state.canBegin;
    $('readySummaryPill').textContent=ok?'Ready':'Setup needed';
    $('readySummaryPill').className='pill '+(ok?'done':'safety');
    const engNames={'vertex-live':'Vertex AI Live','openai-realtime':'OpenAI Realtime','gemini-live':'Gemini Live','local':'Local speech'};
    const dbNames={vertex:'Vertex AI',openai:'OpenAI',gemini:'Gemini',chatgpt:'ChatGPT'};
    $('readySummaryText').textContent=ok
      ? `Voice: ${engNames[state.voiceEngine]||state.voiceEngine} · Debrief: ${dbNames[state.activeDebriefProvider]||state.activeDebriefProvider}. Test your mic and speaker below anytime.`
      : 'Open Advanced settings below to connect an AI provider or API key before starting a station.';
  }
  if($('releaseInfo')){
    const bi=state.buildInfo||{};
    const built=bi.builtAt?` · Built ${new Date(bi.builtAt).toLocaleString('en-GB')}`:'';
    $('releaseInfo').textContent=`SCA Studio v${bi.version||state.appVersion||'0.9.5'} · Revision ${bi.revision||'dev'}${built}`;
  }
  if(s){
    const modeLabel=s.modality==='video'?'Video':'Telephone';
    $('stationlabel').textContent=stationLabel(state.allCatalog.find(c=>c.file===s.file)||s)+' · '+modeLabel;

    const pt=s.stage==='brief'?{initials:'PT'}:parsePatientInfo(s.brief);
    if($('patientMeta'))$('patientMeta').textContent=pt.name?(pt.age?`${pt.name}, ${pt.age}`:pt.name):'';
    const tone=String((pt.initials||'PT').split('').reduce((a,ch)=>a+ch.charCodeAt(0),0)%4);
    if($('startAvatar')){$('startAvatar').textContent=pt.initials;$('startAvatar').dataset.tone=tone;}
    if($('liveAvatar')){$('liveAvatar').textContent=pt.initials;$('liveAvatar').dataset.tone=tone;}
    if($('liveCallerName'))$('liveCallerName').textContent=pt.name?`${pt.name}${pt.age?' · '+pt.age:''}`:'Live consultation';
    if($('startTitle'))$('startTitle').textContent=s.stage==='paused'?'Consultation paused':(pt.name?`${pt.name} is waiting`:'Your patient is waiting');
    if($('startEyebrow'))$('startEyebrow').textContent=s.stage==='paused'?'Paused · Timer frozen':'Step 1 · Read brief & prepare';
    if($('stagePill')){
      const pill=$('stagePill');
      pill.className='stage-pill '+(s.stage==='live'?'live':s.stage==='paused'?'paused':s.stage==='ended'?'ended':'ready');
      pill.textContent=s.stage==='live'?'LIVE':s.stage==='paused'?'PAUSED':s.stage==='ended'?'DEBRIEF':'READY';
    }
    if($('enginePill'))$('enginePill').hidden=true;
    if($('focusModeBtn')){
      const canFocus=s.stage==='brief'||s.stage==='live';
      $('focusModeBtn').hidden=!canFocus;
      if(!canFocus){
        document.body.classList.remove('focus-mode');
        $('focusModeBtn').setAttribute('aria-pressed','false');
        $('focusModeBtn').textContent='Focus';
      }
    }
    if($('quickPause')){
      $('quickPause').hidden=!['live','paused'].includes(s.stage);
      $('quickPause').textContent=s.stage==='paused'?'Resume':'Pause';
    }
    if($('quickEnd'))$('quickEnd').hidden=!['live','paused'].includes(s.stage);
    if($('quickNext'))$('quickNext').hidden=s.stage!=='ended'||!!s.mockSlot;
    if($('brief').dataset.station!==s.id){
      stopInputCheck();
      $('inputResult').textContent='Local level check only. No recording or transcription.';
      $('soundRoute').textContent='Audio uses your device defaults.';
      $('connectionNote').hidden=true;
      $('paceEnabled').checked=true;
      $('guided').checked=false;
      $('brief').dataset.station=s.id;
      $('brief').dataset.renderedStation='';
      $('notes').open=true;
      let savedNote='';
      try{
        if(studioAccount)savedNote=s.prepNote||'';
        if(!studioAccount||studioAccount==='owner'&&!s.prepNote)savedNote=localStorage.getItem('sca_notes_'+s.id)||'';
      }catch{}
      if($('jotting'))$('jotting').value=savedNote;
      if($('coachHint')){$('coachHint').textContent='';$('coachHint').hidden=true;}
      turnSeqStation=null;$('minutes').value='12';
      if($('briefOptionsDetails'))$('briefOptionsDetails').open=false;
      setInspectorTab('notes');
      setMobileLiveTab('call');
    }
    document.body.classList.toggle('is-live-call',s.stage==='live'||s.stage==='paused');
    if(s.stage==='brief')document.body.classList.remove('mobile-view-inspector');
    prepDeadline=s.stage==='brief'?(s.mockSlot?(s.readingUntil>Date.now()?s.readingUntil:0):readPrepDeadline(s.id)):0;
    applyGuidance(s);
    if($('scratchpad'))$('scratchpad').hidden=ended||activeInspectorTab!=='scratchpad';
    if($('coachCard')){
      $('coachCard').hidden=ended||s.stage==='brief'||!window.studio?.isWeb||activeInspectorTab!=='coach';
      if($('coachToggle'))$('coachToggle').checked=state.coachEnabled===true;
      if($('coachBody'))$('coachBody').hidden=!state.coachEnabled;
      if($('coachBtn'))$('coachBtn').disabled=!['live','paused'].includes(s.stage);
    }
    $('startbox').hidden=!['brief','paused'].includes(s.stage);$('livebox').hidden=!live;
    const readyToBegin=typeof state.canBegin==='boolean'?state.canBegin:(state.connected&&state.creditCheck&&!!state.models.length);
    const startHero=$('startbox')?.querySelector('.start-hero');
    if(startHero)startHero.classList.toggle('needs-setup',!readyToBegin);
    const engLabel=state.voiceEngine==='openai-realtime'?'OpenAI Realtime Voice (WebRTC)':state.voiceEngine==='vertex-live'?'Vertex AI Gemini Live (GCP Credits)':state.voiceEngine==='gemini-live'?'Google Gemini Live Voice':'Local speech';
    if($('ready')){
      $('ready').hidden=readyToBegin&&s.stage==='brief';
      $('ready').textContent=readyToBegin?'':'Open Settings → Advanced settings to connect an AI provider before starting.';
    }
    if($('optionsEngineMeta')){
      $('optionsEngineMeta').hidden=managedMember;
      $('optionsEngineMeta').textContent=managedMember?'':`Voice engine: ${engLabel}`;
    }
    const canRestart=!s.mockSlot&&!state.allCatalog?.some(c=>c.file===s.file&&c.plan?.mock)&&['brief','live','paused'].includes(s.stage);
    if($('restartBriefBtn'))$('restartBriefBtn').hidden=!canRestart||!['brief','paused'].includes(s.stage);
    if($('restartLiveBtn'))$('restartLiveBtn').hidden=!canRestart||!['live','paused'].includes(s.stage);
    if($('briefOptionsDetails'))$('briefOptionsDetails').hidden=s.stage!=='brief';
    if($('briefOptionsSummary'))$('briefOptionsSummary').textContent=`Options · ${$('minutes').value} min · ${$('recordAudio').checked?'Save MP3':'No MP3'} · Switch station`;
    $('stationlength').hidden=s.stage!=='brief';
    $('minutes').disabled=!!s.mockSlot;
    if(s.mockSlot)$('minutes').value='12';
    if($('picker'))$('picker').hidden=s.stage!=='brief';
    $('begin').disabled=!readyToBegin||startingCall;
    $('begin').classList.toggle('primary',s.stage==='paused'||!!prepDeadline);
    $('random').hidden=s.stage!=='brief';
    if($('preptimer')){
      $('preptimer').hidden=s.stage!=='brief'||!!s.mockSlot;
      $('preptimer').textContent=prepDeadline?'Stop reading timer':'Start reading · 3 min';
      $('preptimer').classList.toggle('primary',s.stage==='brief'&&!prepDeadline);
    }
    $('endpaused').hidden=s.stage!=='paused';
    if(ended)updateAudioButton(s);
    if(s.stage==='paused'){if(mic||window.studioRealtime?.isActive())stopMic();closeRecording();if($('ready')){$('ready').hidden=false;$('ready').textContent=s.waiting?'Your question is saved and the timer is paused. Resume when ready.':'Consultation paused. Resume whenever you are ready.';}}
    if($('turnBadge'))$('turnBadge').textContent=String(s.turns.length);
    $('turns').replaceChildren();
    for(const [idx,t] of s.turns.entries()){
      const div=node('div','');
      div.className='turn '+(t.role==='doctor'?'gp':'pt');
      div.append(node('b',`${t.role==='doctor'?'You · GP':'Patient'} · #${idx+1}`),ended?reviewedTurn(t):node('span',t.text));
      $('turns').append(div);
    }
    if(live&&$('turns'))$('turns').scrollTop=$('turns').scrollHeight;
    const techBits=[];
    if(ended){
      const engName=s.usage?.model||s.voiceEngine;
      if(!managedMember&&engName)techBits.push(`Engine: ${engName}`);
      if(s.originalNumber&&s.originalNumber!==s.number)techBits.push(`At time of practice: station ${s.originalNumber}`);
      if(s.estimate)techBits.push(`Estimated spend: £${s.estimate.gbp.toFixed(2)} (${s.estimate.measured?'recorded usage':'estimated call'} plus feedback allowance)`);
      if(!managedMember&&typeof s.report?.searched==='boolean')techBits.push(s.report.searched?'Web search detected':'No web search detected');
      if(!managedMember&&s.report?.model)techBits.push(`Feedback: ${s.report.provider?s.report.provider+' · ':''}${s.report.model}`);
    }
    if(!ended){
      $('finishedTitle').textContent='';$('finishedMeta').textContent='';
    }
    if($('finishedHeader'))$('finishedHeader').hidden=!ended;
    if(ended)mountContentReport('station',s.id);
    if(ended){
      const bestNext=best100Next();
      const filterNext=nextInListArgs();
      const tp=topicAndPatient(s);
      if($('finishedMeta'))$('finishedMeta').textContent=$('stationlabel').textContent;
      if($('finishedTitle'))$('finishedTitle').textContent=tp.topic||s.topic||'Station review';
      if($('nextPlan')){
        $('nextPlan').hidden=!bestNext;
        if(bestNext)$('nextPlan').textContent=(bestNext.plan?'Next in plan · ':'Next repeat · ')+stationLabel(bestNext);
      }
      if($('next'))$('next').hidden=!filterNext||(bestNext&&filterNext.file===bestNext.file);
    }
    const endedTp=ended?topicAndPatient(s):null;
    $('finishedPatient').textContent=endedTp?.patient||'';
    $('topic').textContent=ended?[s.modality==='video'?'Video consultation':'Telephone consultation',new Date(s.created||Date.now()).toLocaleDateString('en-GB'),`${s.turns.length} turns`].filter(Boolean).join(' · '):'';
    if($('attemptTechMeta')){
      $('attemptTechMeta').hidden=!ended||!techBits.length;
      $('attemptTechMeta').textContent=techBits.join(' · ');
    }
    if(!ended||(tab==='practice'&&!$('station').hidden)){
      renderReport(s);renderFullCase(s);renderTutor(s);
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
        if(ended)setMobileLiveTab('call');
      }
      if(!ended&&activeWorkspaceTab!=='transcript')activeWorkspaceTab='transcript';
      setWorkspaceTab(activeWorkspaceTab);
    }else{
      $('debrief').hidden=!ended;
      $('transcript').hidden=!s.turns.length;
    }
    $('speed').textContent=formatSpeed(s);
    if(live&&phase==='idle'&&!window.studioRealtime?.isActive()){
      $('phase').textContent=s.waiting
        ?'Question saved — waiting for patient reply. Choose Retry patient reply, Edit, or Skip below.'
        :heldText()
        ?'Spoken question held below — click Send saved question, keep speaking, or Clear.'
        :mic
        ?'Microphone on — listening for your next turn…'
        :'Microphone off — click Enable microphone above or type below.';
    }
    if(live&&!mic&&!window.studioRealtime?.isActive()&&$('micstatus'))$('micstatus').textContent=s.waiting?'Question saved (no reply yet)':'Microphone off';
  }
  if(tab==='insights'){renderProgress();renderCrossCoach();window.adviceUI?.onStateChange?.();}
  if(tab==='history')renderHistory();
  if(tab==='library'&&!openingBrief)renderLibrary(libRenderLimit);
  buttons();clock();
  syncActiveRoom();
  syncReviewContent();
  window.studioEpisodes?.syncMiniPlayer?.();
  if(tab==='episodes')window.studioEpisodes?.onStateChange(state);
  window.coachUI?.onRender?.(state);
  window.explainUI?.onRender?.(state);
}
function updatePacing(s,sec){
  if(!$('dgBar')||!$('cmBar'))return;
  const totalSec=s.stage==='brief'?Number($('minutes').value)*60:Math.round((s.durationMs??720000)/1000);
  if(!Number.isFinite(sec)||!totalSec)return;
  const elapsed=s.stage==='brief'?0:Math.max(0,Math.min(totalSec,totalSec-sec));
  $('dgTime').textContent=fmtMMSS(elapsed);
  $('cmTime').textContent=fmtMMSS(totalSec-elapsed);
  $('dgBar').style.width=(elapsed/totalSec*100)+'%';
  $('cmBar').style.width=((totalSec-elapsed)/totalSec*100)+'%';
  $('pacingHint').textContent=s.stage==='paused'?'Paused':sec<=120?'Final 2 minutes':'Follow the patient’s priorities';
}
function clock(){
  const s=state?.current;if(!s)return;
  const el=$('timer'),pill=$('stagePill');
  const mins=s.mockSlot?'12':($('minutes')?.value||'12');
  if(s.stage==='brief'&&prepDeadline){
    const rem=Math.max(0,Math.ceil((prepDeadline-Date.now())/1000));
    if(pill){pill.className='stage-pill reading';pill.textContent='READING';}
    el.classList.remove('timer-schedule');
    el.textContent='Reading · '+fmtMMSS(rem);
    el.classList.toggle('timer-warn',rem<=60&&rem>20);
    el.classList.toggle('timer-danger',rem<=20);
    announcePhase('reading-'+s.id,'Reading phase started — 3 minutes.');
    updatePacing(s,Number(mins)*60);
    if(rem===0){
      savePrepDeadline(s.id,0);
      if($('preptimer')){$('preptimer').textContent='Start reading · 3 min';$('preptimer').classList.remove('primary');}
      if($('begin'))$('begin').classList.add('primary');
      announcePhase('reading-done-'+s.id,'Reading time complete. Ready to begin consultation.');
      playTwoMinChime();
    }
    return;
  }
  if(s.stage==='brief'){
    if(pill){pill.className='stage-pill ready';pill.textContent='READY';}
    el.classList.add('timer-schedule');
    el.classList.remove('timer-warn','timer-danger');
    if(s.mockSlot||isReadingRevealed(s.id)){
      el.textContent=`Consultation · ${mins} min`;
      announcePhase('brief-ready-begin-'+s.id,`Ready to begin ${mins}-minute consultation.`);
    }else{
      el.textContent=`Reading · 3 min · Consultation · ${mins} min`;
      announcePhase('brief-ready-'+s.id,`Briefing ready. 3 minutes reading, ${mins} minutes consultation.`);
    }
    updatePacing(s,Number(mins)*60);
    return;
  }
  el.classList.remove('timer-schedule');
  const sec=s.stage==='paused'?Math.ceil(s.remaining/1000)
    :s.stage==='live'?Math.max(0,Math.ceil((s.deadline-Date.now())/1000))
    :s.stage==='ended'?(Number.isFinite(s.remaining)?Math.ceil(s.remaining/1000):Math.max(0,Math.ceil((s.deadline-s.ended)/1000)))
    :Number(mins)*60;
  if(pill){
    pill.className='stage-pill '+(s.stage==='live'?'live':s.stage==='paused'?'paused':'ended');
    pill.textContent=s.stage==='live'?'CONSULTATION':s.stage==='paused'?'PAUSED':'REVIEW';
  }
  if(s.stage==='live')announcePhase('live-'+s.id,`Consultation started — ${mins} minutes.`);
  else if(s.stage==='paused')announcePhase('paused-'+s.id,'Consultation paused.');
  else if(s.stage==='ended')announcePhase('ended-'+s.id,'Consultation ended. Feedback view ready.');
  el.textContent=fmtMMSS(sec);
  el.classList.toggle('timer-warn',s.stage==='live'&&sec<=180&&sec>60);
  el.classList.toggle('timer-danger',s.stage==='live'&&sec<=60);
  updatePacing(s,sec);
  if(s.stage==='live'&&!s.mockSlot){
    const totalSec=Number(s.minutes||$('minutes')?.value||12)*60;
    window.coachUI?.onLiveTick?.(s,Math.max(0,totalSec-sec));
  }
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
function stopMic(){
  micOpening=false;
  $('microphone').disabled=$('roomMic').disabled=false;
  realtimeMicReady=false;caption();recorder?.attachMic(null);recorder?.attachRemote?.(null);clearFlush();micRequest++;mic?.close();mic=null;window.studioRealtime?.stop();$('microphone').textContent='Enable microphone';$('micstatus').textContent='Microphone off';$('signal').style.setProperty('--level',0);if(phase==='recognising')setPhase('idle','Microphone off');buttons();}
// The pre-call check never invokes speech recognition, recording or a provider.
let inputCheck=null,inputTimer=0;
function stopInputCheck(){
  clearTimeout(inputTimer);
  if(inputCheck){
    inputCheck.close();inputCheck=null;
    $('inputResult').textContent='Microphone check stopped.';
  }
  $('checkInput').textContent='Check microphone';$('inputLevel').value=0;
}
action('checkInput',async()=>{
  if(inputCheck){stopInputCheck();return;}
  if(state.current?.stage!=='brief')return;
  const device=new LaptopMic(()=>false,()=>false,()=>{},()=>{},level=>{
    if(inputCheck===device)$('inputLevel').value=Math.min(1,level*10);
  });
  inputCheck=device;$('checkInput').textContent='Stop check';
  $('inputResult').textContent='Waiting for microphone permission…';
  try{
    await device.open();
    if(inputCheck!==device){device.close();return;}
    $('inputResult').textContent='Speak to check the level. Stops automatically after 8 seconds.';
    inputTimer=setTimeout(stopInputCheck,8000);
    const micName=device.stream?.getAudioTracks()[0]?.label||'Default microphone';
    const devices=await navigator.mediaDevices.enumerateDevices?.().catch(()=>[])||[];
    const output=devices.find(d=>d.kind==='audiooutput'&&d.deviceId==='default')?.label;
    if(inputCheck===device)$('soundRoute').textContent=micName+' · '+(output||'System audio output');
  }catch(e){
    if(inputCheck!==device)return;
    stopInputCheck();
    $('inputResult').textContent=e.name==='NotAllowedError'?'Permission denied. Allow your microphone and try again.':e.name==='NotFoundError'?'No microphone found. Connect one and try again.':'Unable to check the microphone. Check your device settings.';
  }
});
window.addEventListener('pagehide',()=>{stopInputCheck();stopTest();stopTutorVoice();stopCrossCoachVoice();stopMic();});
function stopTest(){testRequest++;testMic?.close();testMic=null;$('testmic').textContent='Test microphone';}
let preview;
function stopPreview(){preview?.pause();preview=null;}
function unfinishedAcknowledgement(text){
  const phrase=text.toLowerCase().replace(/[^a-z\s]/g,' ').replace(/\s+/g,' ').trim();
  return /^(?:(?:okay|ok|right|mm|hm|mhm|yeah|um|uh|well|yes) )*(?:and|but|so)$/.test(phrase);
}
let micOpening=false;
async function startMic(){
  if(micOpening||tab!=='practice'||state?.current?.stage!=='live'||ending)return;
  const ticket=micOpening=Symbol();
  $('microphone').disabled=$('roomMic').disabled=true;
  $('connectionNote').hidden=true;
  try{await switchMic();}
  catch(e){
    if(micOpening!==ticket)return;
    if(e.name==='AbortError'&& (tab!=='practice'||state?.current?.stage!=='live'))return;
    stopMic();
    const detail=typeof e?.message==='string'&&e.message.trim()?e.message.trim().slice(0,220):'';
    const reason=e.name==='NotAllowedError'?'Microphone permission denied. Allow microphone access in your browser.':
      e.name==='NotFoundError'?'No microphone found. Connect a device and retry.':(detail?'Voice setup failed: '+detail:'Voice setup failed. Check your connection and microphone.');
    $('connectionNote').textContent=reason+' The timer continues. Pause or select Enable mic to retry.';
    $('connectionNote').hidden=false;
    $('phase').textContent='Voice unavailable';
    warn(reason);
   }finally{
    if(micOpening===ticket){
      micOpening=false;
      $('microphone').disabled=$('roomMic').disabled=false;
      buttons();
    }
  }
}
$('roomMic').onclick=()=>startMic();
async function switchMic(){
  if(window.studioRealtime?.isRealtimeMode(state)){
    if(window.studioRealtime.isActive()){stopMic();return;}
    micStoppedByTab=false;
    const req=++micRequest;
    const s=state.current;
    const eng=s.voiceEngine||state.voiceEngine;
    await window.studioRealtime.start(s,eng,{
      setStatus(phaseText,statusText){
        if(req!==micRequest)return;
        realtimeMicReady=statusText.startsWith('Live ·');
        const lost=statusText==='Disconnected'||statusText==='Microphone off';
        $('connectionNote').hidden=!lost;
        if(lost){
          $('connectionNote').textContent='Voice disconnected. The timer continues. Pause or enable the microphone again.';
          queueMicrotask(()=>{if(req===micRequest)stopMic();});
        }
        $('phase').textContent=phaseText;$('micstatus').textContent=statusText;buttons();
      },
      setPhase(phaseText){if(req===micRequest)$('phase').textContent=phaseText;},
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
      onError(msg){if(req===micRequest)warn(msg);},
      getRecorder(){return recorder;},
      attachMic(stream){
        if(req!==micRequest||!s.recordAudio||!stream)return;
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
  for(const track of device.stream?.getAudioTracks()||[]){
    track.addEventListener('ended',()=>{if(mic===device)stopMic();});
  }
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
async function openingGreet(id){
  if(busy||ending||window.studioRealtime?.isRealtimeMode(state)||state?.autoGreet===false)return;
  const s=state.current;
  if(!s||s.id!==id||s.stage!=='live'||s.turns?.length)return;
  const stamp=++token;busy=true;
  try{
    const r=await call('greet',{id:s.id});
    if(!r||stamp!==token||ending)return;
    reply={...r,station:s.id};completed=0;
    if(!mic){await call('heard',{id:s.id,reply:r.id,count:r.chunks.length});reply=null;$('transcript').open=true;}
    else{
      const prepare=chunk=>call('speak',{text:chunk,voice:s.voice,reply:r.id}).then(wav=>({wav}),error=>({error}));
      let next=prepare(r.chunks[0]);
      for(let i=0;i<r.chunks.length;i++){
        setPhase('preparing','Preparing the patient’s voice…');
        const {wav,error}=await next;
        if(stamp!==token)return;
        if(error)throw error;
        if(i+1<r.chunks.length)next=prepare(r.chunks[i+1]);
        if(!wav){completed=i+1;await call('heard',{id:s.id,reply:r.id,count:completed});continue;}
        const audio=new Audio('data:audio/wav;base64,'+wav);playing=audio;
        setPhase('playing',state.protectPlayback?'Patient speaking · use Interrupt patient to take the floor':'Patient speaking · short acknowledgements let them continue');
        let detach;
        try{detach=recorder?.playback(audio);}catch(e){if(recorder)recorder.error=e;}
        try{if(!await play(audio,stamp)||stamp!==token)return;}finally{detach?.();}
        lastPlayback={station:s.id,id:r.id,text:r.chunks.slice(0,i+1).join(' '),at:performance.now()};
        playing=null;completed=i+1;await call('heard',{id:s.id,reply:r.id,count:completed});
      }
      reply=null;
    }
  }catch(e){
    if(reply&&stamp===token){
      await call('heard',{id:s.id,reply:reply.id,count:reply.chunks.length}).catch(()=>{});
      reply=null;playing=null;$('transcript').open=true;
    }
    if(!ending)warn(e.message);
  }finally{if(stamp===token){busy=false;setPhase('idle','');}render(await call('state'));}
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
if($('stationpick'))$('stationpick').onchange=syncPickLoadButton;
async function restartCurrentStation(){
  const s=state?.current;
  if(!s||!['brief','live','paused'].includes(s.stage))return;
  if(!await studioConfirm({title:'Restart station?',message:'Restart this station from the beginning? Your current timer, notes for this attempt, and any conversation turns will be discarded.',confirmLabel:'Restart station',cancelLabel:'Keep current attempt',danger:true}))return;
  if(mic||window.studioRealtime?.isActive())stopMic();
  await closeRecording();
  savePrepDeadline(s.id,0);
  clearReadingRevealed(s.id);
  const next=await call('restart',{id:s.id});
  render(next);showTab('practice');setMobileLiveTab('call');
}
if($('restartBriefBtn'))action('restartBriefBtn',restartCurrentStation);
if($('restartLiveBtn'))action('restartLiveBtn',restartCurrentStation);
let savedPrepId=null,savedPrepDeadline=0;
function readPrepDeadline(id){
  if(savedPrepId===id)return savedPrepDeadline;
  try{return Number(sessionStorage.getItem('sca_prep_deadline_'+id))||0;}catch{return 0;}
}
function savePrepDeadline(id,deadline){
  savedPrepId=id;savedPrepDeadline=prepDeadline=deadline;
  try{
    if(deadline)sessionStorage.setItem('sca_prep_deadline_'+id,String(deadline));
    else sessionStorage.removeItem('sca_prep_deadline_'+id);
  }catch{}
}
function togglePrepTimer(){
  const s=state?.current;
  if(s?.stage!=='brief')return;
  const starting=!prepDeadline;
  if(starting)markReadingRevealed(s.id);
  savePrepDeadline(s.id,starting?Date.now()+180000:0);
  $('preptimer').textContent=prepDeadline?'Stop reading timer':'Start reading · 3 min';
  $('preptimer').classList.toggle('primary',!prepDeadline);
  $('begin').classList.toggle('primary',!!prepDeadline);
  syncBriefVisibility(s);
  if(prepDeadline){
    setInspectorTab('notes');
    $('notes').open=true;$('brief').focus();
  }
  clock();
}
action('preptimer',togglePrepTimer);
if($('veilStartReading'))action('veilStartReading',togglePrepTimer);
const syncBriefOptSummary=()=>{
  if($('briefOptionsSummary'))$('briefOptionsSummary').textContent=`Options · ${$('minutes').value} min · ${$('recordAudio').checked?'Save MP3':'No MP3'} · Switch station`;
  if(state?.current)applyGuidance(state.current);
  clock();
};
if($('minutes'))$('minutes').onchange=syncBriefOptSummary;
if($('recordAudio'))$('recordAudio').onchange=syncBriefOptSummary;
action('next',async()=>{prepDeadline=0;render(await call('sheet',nextInListArgs()));call('warm').catch(e=>warn(e.message));});
if($('nextPlan'))action('nextPlan',async()=>{const args=best100NextArgs();if(!args)return;prepDeadline=0;render(await call('sheet',args));call('warm').catch(e=>warn(e.message));});
let noteWrite=Promise.resolve();
function savePrepNote(){
  const id=state?.current?.id;
  if(!id)return;
  try{
    const val=$('jotting').value;
    if(studioAccount){
      noteWrite=noteWrite.then(()=>call('prepNote',{id,value:val})).catch(e=>warn(e.message));
      if(studioAccount==='owner')localStorage.removeItem('sca_notes_'+id);
      return;
    }
    if(val)localStorage.setItem('sca_notes_'+id,val);
    else localStorage.removeItem('sca_notes_'+id);
  }catch{}
}
if($('jotting'))$('jotting').addEventListener('input',savePrepNote);
action('replay',async()=>{prepDeadline=0;render(await call('sheet',{replay:state.current.id}));call('warm').catch(e=>warn(e.message));});
action('tosetup',async()=>showTab('setup'));
async function pauseStation(){
  const s=state?.current;if(!s||s.stage!=='live'||ending)return;
  stopMic();await cut();await startingRecording;await closeRecording();
  render(await call('pause',{id:s.id}));
}
let startingCall=false;
action('begin',async()=>{
  const current=state?.current;
  if(startingCall||ending||!['brief','paused'].includes(current?.stage))return;
  const beginTicket=startingCall=Symbol();$('begin').disabled=true;
  stopInputCheck();stopTest();stopPreview();
  const id=current.id;
  try{
    let next;
    try{
      next=await call('begin',{id,minutes:Number($('minutes').value),recordAudio:$('recordAudio').checked});
    }catch(e){
      // A lost response may follow a successful Begin. Never replay it automatically.
      const actual=await call('state').catch(()=>null);
      if(actual)render(actual);
      if(actual?.current?.id===id&&actual.current.stage==='live'){
        warn('Consultation started. The timer is running. Enable the microphone or pause.');
        return;
      }
      throw e;
    }
    if(next.current?.id!==id||next.current.stage!=='live')throw Error('Station changed. Refresh to see your active station.');
    savePrepDeadline(id,0);
    render(next);
    if(tab!=='practice'){micStoppedByTab=true;return;}
    if(window.innerWidth<=1100)$('notes').open=false;
    call('warm').catch(e=>warn(e.message));
    startingCall=false;
    await startMic();
    if(state.current?.id===id&&current.waiting&&state.current?.waiting&&state.current.stage==='live'&&tab==='practice')doctorTurn('',false).catch(e=>warn(e.message));
    else if(state.current?.id===id&&!window.studioRealtime?.isRealtimeMode(state)&&state.autoGreet!==false&&!state.current.turns?.length&&state.current.stage==='live'&&tab==='practice')openingGreet(id).catch(e=>warn(e.message));
  }finally{
    if(startingCall===beginTicket)startingCall=false;
    $('begin').disabled=!!startingCall||state?.canBegin===false;
  }
});
action('microphone',startMic);if($('endspeech'))action('endspeech',endMySpeech);action('interrupt',async()=>{diagnostic('manual-interrupt');await cut();});
if($('pausebtn'))action('pausebtn',pauseStation);
if($('quickPause'))action('quickPause',async()=>{
  if(state?.current?.stage==='live')await pauseStation();
  else if(state?.current?.stage==='paused')$('begin').click();
});
if($('quickEnd'))action('quickEnd',async()=>{if(await studioConfirm({title:'End consultation?',message:'Finish this consultation and open the debrief?',confirmLabel:'End consultation',cancelLabel:'Continue consultation',danger:true}))await ended();});
if($('quickNext'))action('quickNext',async()=>{prepDeadline=0;render(await call('sheet',nextInListArgs()));call('warm').catch(e=>warn(e.message));});
if($('end'))action('end',async()=>{if(await studioConfirm({title:'End consultation?',message:'Finish this consultation and open the debrief?',confirmLabel:'End consultation',cancelLabel:'Continue consultation',danger:true}))await ended();});
action('endpaused',async()=>{if(await studioConfirm({title:'Finish saved consultation?',message:'End this paused consultation and open the debrief?',confirmLabel:'Finish consultation',cancelLabel:'Keep paused',danger:true}))await ended();});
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
if($('tutorVoice'))$('tutorVoice').onchange=async()=>{
  stopTutorAudio();
  try{render(await call('settings',{tutorVoice:$('tutorVoice').value}));}
  catch(e){$('tutorVoice').value=state.tutorVoice;warn(e.message);}
};
if($('previewTutorVoice'))$('previewTutorVoice').onclick=async()=>{
  if(tutorBusy||tutorMic)return warn('Finish speaking with the tutor first.');
  const button=$('previewTutorVoice');
  button.disabled=true;
  $('tutorStatus').textContent='Preparing voice preview…';
  try{
    await playTutorChunks(['Let’s practise that again. What would you say to the patient next?'],null,$('tutorVoice').value);
  }catch(e){warn(e.message);$('tutorStatus').textContent=e.message;}
  finally{button.disabled=false;}
};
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
      const sttLabel=stt==='groq'?'Groq Whisper Turbo':stt==='google'?'Google Cloud STT':stt==='deepgram'?'Deepgram STT':stt==='local'?'local Whisper':(state?.activeSpeechBackend==='groq'?'Groq Whisper Turbo':state?.activeSpeechBackend==='google-tts'?'Google Cloud STT':state?.activeSpeechBackend==='deepgram'?'Deepgram STT':'local Whisper');
      if($('tutorStatus'))$('tutorStatus').textContent=`Transcribing your speech (${sttLabel})…`;
      try{
        const heard=await call('listen',{data,backend:stt,source:'tutor'});
        if(tutorMic!==device||activeWorkspaceTab!=='tutor')return;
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
document.querySelectorAll('#crossCoachPanel .tutor-mode-group [data-ccmode]').forEach(btn=>{
  btn.onclick=()=>setCrossCoachMode(btn.dataset.ccmode);
});
document.querySelectorAll('[data-ccprompt]').forEach(btn=>{
  btn.onclick=()=>sendCrossCoachMessage(btn.dataset.ccprompt,btn.dataset.ccmode);
});
if($('crossCoachClear'))action('crossCoachClear',async()=>{
  stopCrossCoachAudio();
  render(await call('crossCoachClear'));
});
if($('crossCoachStopAudio'))$('crossCoachStopAudio').onclick=stopCrossCoachAudio;
if($('crossCoachForm'))$('crossCoachForm').onsubmit=async e=>{
  e.preventDefault();
  const inp=$('crossCoachInput');const txt=inp.value.trim();if(!txt)return;
  inp.value='';
  await sendCrossCoachMessage(txt);
};
if($('crossCoachMicBtn'))action('crossCoachMicBtn',async()=>{
  if(crossCoachMic){stopCrossCoachVoice();if($('crossCoachStatus'))$('crossCoachStatus').textContent='Microphone off';return;}
  if(!(state?.progress?.crossSession?.analysedCount>0))return;
  stopCrossCoachAudio();
  call('warm',{force:true}).catch(()=>{});
  const device=new LaptopMic(
    ()=>!crossCoachBusy&&!crossCoachAudio&&tab==='insights',
    ()=>false,
    ()=>{if($('crossCoachStatus'))$('crossCoachStatus').textContent='Listening…';},
    async(data)=>{
      if(crossCoachBusy||!crossCoachMic)return;
      const stt=$('tutorStt')?.value||'google';
      const sttLabel=stt==='groq'?'Groq Whisper Turbo':stt==='google'?'Google Cloud STT':stt==='deepgram'?'Deepgram STT':stt==='local'?'local Whisper':(state?.activeSpeechBackend==='groq'?'Groq Whisper Turbo':state?.activeSpeechBackend==='google-tts'?'Google Cloud STT':state?.activeSpeechBackend==='deepgram'?'Deepgram STT':'local Whisper');
      if($('crossCoachStatus'))$('crossCoachStatus').textContent=`Transcribing your speech (${sttLabel})…`;
      try{
        const heard=await call('listen',{data,backend:stt,source:'tutor'});
        if(crossCoachMic!==device||tab!=='insights')return;
        if(heard&&heard.trim())await sendCrossCoachMessage(heard.trim());
        else if($('crossCoachStatus'))$('crossCoachStatus').textContent='Listening — speak your next response…';
      }catch(e){warn(e.message);}
    },
    ()=>{}
  );
  await device.open();
  crossCoachMic=device;
  $('crossCoachMicBtn').textContent='Stop Coach mic';
  if($('crossCoachStatus'))$('crossCoachStatus').textContent='Listening — speak your response to the Coach…';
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
    renderIngestValidation(res.validation,managedMember?'Converted':`Converted via ${res.provider} (${res.model})`);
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
function guardNoAutofill(el,onUserInput){
  if(!el)return;
  el._userValue=el.value||'';
  el.onfocus=()=>{
    if(el.value!==el._userValue)el.value=el._userValue;
    el.readOnly=false;
  };
  el.onblur=()=>{
    el.readOnly=true;
    if(el.value!==el._userValue)el.value=el._userValue;
  };
  el.oninput=()=>{
    if(el.readOnly||el.matches(':autofill')){
      el.value=el._userValue;
      return;
    }
    el._userValue=el.value;
    onUserInput?.();
  };
}
function setGuardedValue(el,val){
  if(!el)return;
  const v=String(val??'');
  el._userValue=v;
  el.value=v;
}
window.guardNoAutofill=guardNoAutofill;
window.setGuardedValue=setGuardedValue;
guardNoAutofill($('stationfilter'),renderCatalog);
guardNoAutofill($('libsearch'),renderLibrary);
if($('libfilter'))$('libfilter').onchange=renderLibrary;
if($('safetyonly'))$('safetyonly').onchange=renderHistory;
if($('stationMode'))$('stationMode').onchange=async()=>render(await call('settings',{stationMode:$('stationMode').value}));
let submittingAttemptAudio=null;
let submittingFeedback=null;

function renderDebriefActions(s){
  const {id, report, turns, stage}=s;
  const hasDoctor=stage==='ended'&&turns.some(t=>t.role==='doctor');
  const hasFullFeedback=report?.version===4;
  const web=window.studio?.isWeb;
  const audio=state.episodeBySession?.[id];
  const job=state.attemptAudioJob?.sessionId===id?state.attemptAudioJob:null;
  const jobActive=['queued','running'].includes(job?.status);
  const marking=submittingFeedback===id||(state.reportJob?.sessionId===id&&state.reportJob.status==='running');
  const sending=submittingAttemptAudio===id;
  const mark=$('mark'), combine=$('feedbackAndAudio'), audioButton=$('debriefEpisode'), status=$('attemptAudioStatus');

  mark.hidden=!hasDoctor||hasFullFeedback;
  mark.disabled=marking||sending||jobActive;
  mark.classList.toggle('primary',!web||!!audio?.hasAudio);
  mark.textContent=marking?'Generating feedback…':report?'Upgrade feedback':'Generate feedback';

  combine.hidden=!web||!hasDoctor||hasFullFeedback||!!audio?.hasAudio;
  combine.disabled=jobActive||sending||marking;
  audioButton.hidden=!web||(!hasDoctor&&!audio?.hasAudio);
  audioButton.disabled=sending||jobActive||(!audio?.hasAudio&&marking);
  audioButton.textContent=audio?.hasAudio?'Play revision audio':jobActive?'Revision audio in progress':job?.status==='error'?'Retry revision audio':'Generate revision audio';
  if(s.audioCorrection&&!audio?.hasAudio&&!jobActive&&job?.status!=='error')audioButton.textContent='Generate corrected revision audio';
  $('audioCorrection').hidden=!s.audioCorrection||!!audio?.hasAudio;
  $('audioCorrection').textContent='Earlier audio was withdrawn after a clinical correction. Generate a new episode to revise this attempt.';
  audioButton.classList.toggle('ready',!!audio?.hasAudio);
  audioButton.classList.toggle('primary',hasFullFeedback&&!audio?.hasAudio);

  let message='';
  if(sending)message='Adding this attempt to the audio queue…';
  else if(jobActive){
    if(state.attemptAudioPaused&&job.status==='queued')message='Audio queue paused. Resume it from Audio → Batch Queue.';
    else if(!hasFullFeedback)message=job.status==='queued'?'Feedback and audio queued. Feedback runs first.':'Generating feedback first, then audio…';
    else message=job.message||'Audio queued.';
  }else if(audio?.hasAudio)message='Your personalised audio is ready.';
  else if(job?.status==='error')message='Audio generation stopped. '+(job.error||job.message||'Select Retry audio to try again.');
  else if(job?.status==='cancelled')message='Audio generation was cancelled.';
  else if(!combine.hidden)message='Personalised audio uses your feedback. The app generates it first if needed.';
  if(status.textContent!==message)status.textContent=message;
  status.hidden=!message;
}
action('mark',async()=>{
  const box=$('reportLoading'), titleEl=$('reportLoadingTitle'), detailEl=$('reportLoadingDetail');
  const targetId=state.current.id;
  submittingFeedback=targetId;
  renderDebriefActions(state.current);
  const provMap={deepseek:'DeepSeek',vertex:'Vertex AI',openai:'OpenAI',gemini:'Google AI Studio Gemini',chatgpt:'ChatGPT'};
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
    submittingFeedback=null;
    if(state?.current)renderDebriefActions(state.current);
  }
});
action('connect',async()=>{const b=$('connect');b.disabled=true;
  try{if(state.connected){render(await call('disconnect'));}else{$('cancel').hidden=false;render(await call('connect'));}}finally{b.disabled=false;$('cancel').hidden=true;}});
action('cancel',()=>call('cancelLogin'));
action('refresh',async()=>render(await call('refresh')));action('usage',()=>call('usage'));
$('cap').onchange=async()=>render(await call('settings',{creditCheck:$('cap').checked}));
$('model').onchange=async()=>{
  try{render(await call('settings',{model:$('model').value}));}
  catch(e){render(state);warn(e.message);}
};
$('voice').onchange=async()=>render(await call('settings',{voiceChoice:$('voice').value}));
$('recogniser').onchange=async()=>{render(await call('settings',{recogniser:$('recogniser').value}));call('warm').catch(e=>warn(e.message));};
$('minutes').onchange=()=>{syncBriefOptSummary();applyGuidance(state.current);clock();};
$('captions').onchange=async()=>{if($('caption').textContent.startsWith('Draft'))caption();render(await call('settings',{liveCaptions:$('captions').checked}));};
$('protectPlayback').onchange=async()=>{const on=$('protectPlayback').checked;render(await call('settings',{protectPlayback:on}));window.studioRealtime?.setProtectPlayback?.(on);};
if($('voiceTierSel'))$('voiceTierSel').onchange=async()=>{try{render(await call('settings',{voiceTier:$('voiceTierSel').value}));}catch(e){warn(e.message);}};
if($('debriefTierSel'))$('debriefTierSel').onchange=async()=>{try{render(await call('settings',{debriefTier:$('debriefTierSel').value}));}catch(e){warn(e.message);}};
if($('coachTierSel'))$('coachTierSel').onchange=async()=>{try{render(await call('settings',{coachTier:$('coachTierSel').value}));}catch(e){warn(e.message);}};
if($('crossCoachModel'))$('crossCoachModel').onchange=async()=>{
  try{
    const patch=managedMember?{coachTier:$('crossCoachModel').value}:{coachModel:$('crossCoachModel').value};
    render(await call('settings',patch));
  }catch(e){warn(e.message);}
};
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
async function generateAttemptAudio(){
  const s=state?.current;
  if(s?.stage!=='ended'||submittingAttemptAudio)return;
  const audio=state.episodeBySession?.[s.id];
  if(audio?.hasAudio){
    await window.studioEpisodes.openForAttempt(s.id,audio);
    return;
  }
  submittingAttemptAudio=s.id;
  renderDebriefActions(s);
  try{
    await window.studioEpisodes.queueForAttempt(s.id,true);
    if(state.current?.id===s.id)await window.studioUI.refreshState();
  }finally{
    submittingAttemptAudio=null;
    if(state.current?.id===s.id)renderDebriefActions(state.current);
  }
}
action('debriefEpisode',generateAttemptAudio);
action('feedbackAndAudio',generateAttemptAudio);

window.studioUI={
  mountContentReport,
  showTab,
  syncUrl,
  getState:()=>state,
  openAttempt:async id=>{
    if(!id)return;
    warn('');
    try{render(await call('review',{id}));showTab('practice');}catch(e){warn(e.message);}
  },
  onEpisodeQueue(queue){
    const s=state?.current;
    if(s?.stage!=='ended')return;
    const jobs=queue.items.filter(job=>job.sessionId===s.id&&job.action!=='upgrade_only');
    state.attemptAudioJob=jobs.find(job=>['running','queued'].includes(job.status))||jobs.at(-1);
    state.attemptAudioPaused=queue.paused;
    renderDebriefActions(s);
  },
  warn,
  refreshState:async()=>{try{render(await call('state'));}catch{}},
};
window.studio.onExpired(()=>ended(true).catch(e=>warn(e.message)));
(async()=>{
  try{
    // Audio routes depend on episodes-ui.js, loaded after this script.
    if(document.readyState==='loading')await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
    render(await call('state'));
    await applyRouteFromLocation();
    if(state.connected)render(await call('refresh'));
  }catch(e){warn(e.message);}
})();
