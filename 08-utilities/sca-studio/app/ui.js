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
  activeWorkspaceTab=name;
  for(const [k,id] of [['transcript','wtabTranscript'],['debrief','wtabDebrief'],['scheme','wtabScheme']]){
    $(id)?.classList.toggle('selected',k===name);
  }
  const s=state?.current;
  if(!s)return;
  const ended=s.stage==='ended';
  $('transcript').hidden=name!=='transcript'||(!ended&&!s.turns.length&&s.stage==='brief');
  $('debrief').hidden=!ended||name!=='debrief';
  $('fullcase').hidden=!ended||name!=='scheme';
}
for(const [k,id] of [['transcript','wtabTranscript'],['debrief','wtabDebrief'],['scheme','wtabScheme']]){
  if($(id))$(id).onclick=()=>{if(!$(id).disabled)setWorkspaceTab(k);};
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
  if(name!=='practice'&&tab==='practice'&&state?.current?.stage==='live'&&(mic||window.studioRealtime?.isActive())){stopMic();micStoppedByTab=true;}
  tab=name;for(const s of ['practice','library','history','setup'])$(s).hidden=s!==name;
  document.querySelectorAll('[data-nav]').forEach(b=>b.classList.toggle('selected',b.dataset.nav===name));
  if(name==='library')renderLibrary();
  if(name==='history')renderHistory();
  if(name==='practice'&&micStoppedByTab&&state?.current?.stage==='live'&&!mic){
    micStoppedByTab=false;
    warn('Microphone was muted while you left the Practice room. Click Enable microphone to resume speaking.');
  }
}
document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>showTab(b.dataset.nav));
function record(text){
  const el=$('brief');el.replaceChildren();
  const lines=text.split('\n').filter(l=>l.trim());
  while(lines.length && /^Investigation Results:\s*$/i.test(lines.at(-1).trim()))lines.pop();
  for(const line of lines){
    const heading=/^#{2,}/.test(line);
    el.append(node(heading?'h4':'p',line.replace(/^#{2,}\s*/,'').replace(/\*\*/g,'')));
  }
}
function renderCatalog(){
  const sel=$('stationpick');if(!sel||!state?.catalog)return;
  const q=($('stationfilter')?.value||'').trim().toLowerCase();
  const prev=sel.value;
  sel.replaceChildren();
  const items=state.catalog.filter(c=>!q||c.title.toLowerCase().includes(q)||String(c.number).includes(q)||c.modality.includes(q));
  if(!items.length){sel.append(new Option('No matching stations',''));$('pickload').disabled=true;return;}
  for(const c of items){
    const tag=c.modality==='video'?'Video':'Tel';
    sel.append(new Option(`${String(c.number).padStart(3,'0')} · ${c.title} [${tag}]${c.done?' ✓':''}`,c.file));
  }
  if(items.some(c=>c.file===prev))sel.value=prev;
  $('pickload').disabled=false;
}
function renderLibrary(){
  const list=$('liblist'), count=$('libcount');
  if(!list||!state?.allCatalog)return;
  const q=($('libsearch')?.value||'').trim().toLowerCase();
  const filter=$('libfilter')?.value||'all';
  const items=state.allCatalog.filter(c=>{
    if(filter==='unseen'&&c.done)return false;
    if(filter==='done'&&!c.done)return false;
    if(filter==='telephone'&&c.modality!=='telephone')return false;
    if(filter==='video'&&c.modality!=='video')return false;
    if(!q)return true;
    return c.title.toLowerCase().includes(q)||String(c.number).includes(q)||c.modality.includes(q);
  });
  const blocked=['live','paused'].includes(state.current?.stage);
  if(count)count.textContent=`Showing ${items.length} of ${state.allCatalog.length} stations`+(blocked?' · Finish or end your active consultation before switching stations.':'');
  list.replaceChildren();
  if(!items.length){list.append(node('p','No stations match that filter.'));return;}
  for(const c of items){
    const b=document.createElement('button');
    b.type='button';
    b.disabled=blocked;
    const label=node('span',`Station ${String(c.number).padStart(3,'0')} · ${c.title}`);
    const tags=node('span','');tags.className='tags';
    const mod=node('span',c.modality==='video'?'Video':'Telephone');mod.className='pill '+(c.modality==='video'?'video':'');
    tags.append(mod);
    if(c.done){const d=node('span','Done');d.className='pill done';tags.append(d);}
    if(c.safety){const sf=node('span','Safety');sf.className='pill safety';tags.append(sf);}
    b.append(label,tags);
    b.onclick=async()=>{
      warn('');
      try{prepDeadline=0;render(await call('sheet',{file:c.file}));showTab('practice');call('warm').catch(e=>warn(e.message));}
      catch(e){warn(e.message);}
    };
    list.append(b);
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
    past.append(b);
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
}
function buttons(){
  const rt=!!window.studioRealtime?.isActive();
  const wait=!rt&&(busy||phase!=='idle'||!!state?.current?.waiting);
  $('doctor').disabled=wait;$('form').querySelector('button').disabled=wait;
  $('interrupt').disabled=!reply&&!rt;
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
  $('mark').hidden=r?.version===3;
  $('mark').textContent=r?(r.version===2?'Upgrade to targeted coaching':'Generate detailed feedback'):'Generate feedback';
  $('mark').disabled=!s.turns.some(t=>t.role==='doctor');
  $('copytranscript').disabled=!s.turns.length;
  $('copyreview').disabled=!s.turns.length;
  if(!r)return;
  if(r.version!==2&&r.version!==3){
    for(const [k,title] of Object.entries({gathering:'Data gathering',management:'Clinical management',relating:'Relating to others',quote:'Your words',strength:'What worked',opportunity:'Missed opportunity',drill:'Practise on replay'}))
      panel.append(node('h4',title),node('p',r[k]));
    return;
  }
  if(r.bands){
    const bandLabels={clear_pass:'Clear Pass',borderline_pass:'Borderline Pass',borderline_fail:'Borderline Fail',clear_fail:'Clear Fail'};
    const grid=node('div','');grid.className='bands';
    for(const [key,title] of [['d1','Data gathering'],['d2','Clinical management'],['d3','Relating to others']]){
      const b=node('div','');b.className='band '+(r.bands[key]||'');
      b.append(node('span',title),node('strong',bandLabels[r.bands[key]]||r.bands[key]));
      grid.append(b);
    }
    panel.append(grid);
  }
  const priority=r.findings.find(f=>f.id===r.safetyId);
  if(priority){
    const box=node('section','');box.className='pending';
    box.append(node('h3','Safety priority to review'),node('p',priority.note));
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
  panel.append(node('p','AI practice coaching on selected criteria (band estimates are practice guides, not official RCGP scores). Check reasoning against the full marking scheme below and current guidance.'));
  const labels={met:'Met',partial:'Partly met',absent:'Not heard',unclear:'Insufficient evidence'};
  const domains=['Data gathering & diagnosis','Clinical management & medical complexity','Relating to others'];
  for(const [i,title] of domains.entries()){
    panel.append(node('h3',title));
    for(const f of r.findings.filter(x=>x.domain===i+1)){
      const row=node('section','');row.className='finding';
      row.append(node('strong',labels[f.status]),node('p',f.note));
      const evidence=node('details','');
      evidence.append(node('summary','Case criterion & transcript'),node('h4','Practice case criterion'),node('p',f.text));
      const turns=[...new Set([f.doctorTurn,f.patientTurn,f.outcomeTurn].filter(Boolean))].sort((a,b)=>a-b);
      if(!turns.length)evidence.append(node('p','No specific turn cited.'));
      for(const n of turns){
        const turn=s.turns[n-1];
        if(turn)evidence.append(node('h4',(turn.role==='doctor'?'You':'Caller')+' · turn '+n),node('p',turn.text));
      }
      row.append(evidence);panel.append(row);
    }
  }
}
function render(next){
  state=next;const s=state.current, live=s?.stage==='live',ended=s?.stage==='ended';
  if(state.notice)warn(state.notice);
  $('pool').textContent=state.stationMode==='telephone'?state.telephone:state.remote;
  if($('poollabel'))$('poollabel').textContent=state.stationMode==='telephone'?'Telephone stations':'Remote stations (Tel + Video)';
  if($('stationMode'))$('stationMode').value=state.stationMode||'remote';
  renderCatalog();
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
      const engMap={'openai-realtime':'OpenAI Realtime','gemini-live':'Gemini Live','local':'Local speech'};
      if(eng&&engMap[eng]){$('enginePill').textContent=engMap[eng];$('enginePill').hidden=false;}
      else $('enginePill').hidden=true;
    }
    if($('quickPause')){
      $('quickPause').hidden=!['live','paused'].includes(s.stage);
      $('quickPause').textContent=s.stage==='paused'?'Resume':'Pause';
    }
    if($('quickEnd'))$('quickEnd').hidden=!['live','paused'].includes(s.stage);
    if($('quickNext'))$('quickNext').hidden=s.stage!=='ended';
    if($('brief').dataset.station!==s.id){record(s.brief);$('brief').dataset.station=s.id;$('notes').open=true;if($('jotting'))$('jotting').value='';turnSeqStation=null;prepDeadline=0;$('minutes').value='12';}
    if($('scratchpad'))$('scratchpad').hidden=ended;
    $('startbox').hidden=!['brief','paused'].includes(s.stage);$('livebox').hidden=!live;
    const readyToBegin=typeof state.canBegin==='boolean'?state.canBegin:(state.connected&&state.creditCheck&&!!state.models.length);
    const engLabel=state.voiceEngine==='openai-realtime'?'OpenAI Realtime Voice (WebRTC)':state.voiceEngine==='gemini-live'?'Google Gemini Live Voice':'Local speech';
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
    $('topic').textContent=s.topic||'';renderReport(s);renderFullCase(s);
    if($('workspaceBar')){
      const showBar=live||s.stage==='paused'||ended||s.turns.length>0;
      $('workspaceBar').hidden=!showBar;
      if($('wtabDebrief'))$('wtabDebrief').disabled=!ended;
      if($('wtabScheme'))$('wtabScheme').disabled=!ended;
      if(lastWorkspaceStation!==s.id||lastWorkspaceStage!==s.stage){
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
  try{stopMic();await cut();await startingRecording;await closeRecording();const id=state?.current?.id;render(expired?await call('state'):await call('end',{id}));$('notes').open=false;
    if(state.current?.audioStatus==='pending')exportAudio(state.current,false).catch(e=>warn(e.message));
    if(expired)warn('Time is up. Your consultation has been saved.'+(hadPending?' Your unsent pending question was not delivered.':''));}
  finally{ending=false;}
}
action('new',async()=>{prepDeadline=0;render(await call('sheet'));call('warm').catch(e=>warn(e.message));});
action('random',async()=>{prepDeadline=0;render(await call('sheet'));call('warm').catch(e=>warn(e.message));});
action('pickload',async()=>{const file=$('stationpick')?.value;if(!file)return;prepDeadline=0;render(await call('sheet',{file}));call('warm').catch(e=>warn(e.message));});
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
action('microphone',startMic);action('interrupt',async()=>{diagnostic('manual-interrupt');await cut();});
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
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&tab==='practice'&&(reply||window.studioRealtime?.isActive())&&state?.current?.stage==='live'){e.preventDefault();diagnostic('manual-interrupt');cut().catch(err=>warn(err.message));}});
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
if($('stationfilter'))$('stationfilter').oninput=renderCatalog;
if($('libsearch'))$('libsearch').oninput=renderLibrary;
if($('libfilter'))$('libfilter').onchange=renderLibrary;
if($('safetyonly'))$('safetyonly').onchange=renderHistory;
if($('stationMode'))$('stationMode').onchange=async()=>render(await call('settings',{stationMode:$('stationMode').value}));
action('mark',async()=>{const b=$('mark');b.disabled=true;b.textContent='Reviewing transcript…';try{render(await call('report',{upgrade:true}));}finally{if(state.current)renderReport(state.current);}});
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
window.studio.onExpired(()=>ended(true).catch(e=>warn(e.message)));
(async()=>{try{render(await call('state'));if(state.connected)render(await call('refresh'));}catch(e){warn(e.message);}})();
