'use strict';
const content=document.getElementById('content');
const notice=document.getElementById('notice');
const links=document.getElementById('links');
const channel=new BroadcastChannel('sca-studio-account');
let active;
const params=new URLSearchParams(location.hash.slice(1));
const purpose=['owner','invite','reset','verify'].find(key=>params.has(key));
if(purpose)history.replaceState(null,'','/account');
channel.onmessage=()=>location.reload();
window.addEventListener('hashchange',()=>{if(location.hash)location.reload();});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
if(localStorage.getItem('sca-theme-v2')==='dark')document.documentElement.dataset.theme='dark';

function el(tag,text='',className=''){
  const item=document.createElement(tag);
  if(text)item.textContent=text;
  if(className)item.className=className;
  return item;
}
function message(text,error=false){
  notice.className=error?'error':'';
  notice.hidden=false;
  notice.replaceChildren(document.createTextNode(text));
}
function showError(error){message(error.message,true);}
async function request(body){
  const response=await fetch('/account/api',body?{
    method:'POST',
    headers:{'Content-Type':'application/json','X-Studio-Account':active?.id||''},
    body:JSON.stringify(body)
  }:{cache:'no-store'});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Please sign in again.');
  return result;
}
function button(label,fn,style='quiet'){
  const node=el('button',label,style);
  node.type='button';
  node.onclick=async()=>{
    node.disabled=true;
    try{await fn();}catch(error){showError(error);}
    finally{node.disabled=false;}
  };
  return node;
}
function field(form,label,name,type,complete,value=''){
  const wrap=el('label',label);
  const input=el('input');
  input.type=type;
  input.name=name;
  input.autocomplete=complete;
  input.required=true;
  input.value=value;
  if(complete==='new-password'){input.minLength=12;input.maxLength=256;}
  wrap.append(input);
  form.append(wrap);
  return input;
}
function select(form,label,choices,current){
  const wrap=el('label',label);
  const input=el('select');
  for(const [key,text] of Object.entries(choices))input.add(new Option(text,key));
  input.value=current;
  wrap.append(input);
  form.append(wrap);
  return input;
}
function submit(form,label,fn){
  const save=el('button',label,'primary');
  save.type='submit';
  form.append(save);
  form.onsubmit=async event=>{
    event.preventDefault();
    save.disabled=true;
    try{await fn(Object.fromEntries(new FormData(form)));}
    catch(error){showError(error);}
    finally{save.disabled=false;}
  };
}
function card(title,entry=false){
  const box=el('section','',entry?'card entry':'card');
  box.append(el(entry?'h1':'h2',title));
  content.append(box);
  return box;
}
function switchAccount(url){
  try{
    for(const k of Object.keys(localStorage)){
      if(k.startsWith('sca_audio_pos_v1:'))localStorage.removeItem(k);
    }
  }catch{}
  channel.postMessage('changed');
  location.replace(url);
}
function entryPage(mode,mail){
  content.replaceChildren();
  const heading={owner:'Set up your administrator account',invite:'Accept invitation',reset:'Choose a new password',
    forgot:'Reset your password',signin:'Sign in',verify:'Verify your email'};
  const box=card(heading[mode],true);
  const form=el('form');
  if(mode==='verify'){
    box.append(button('Verify email',async()=>{
      await request({action:'verify',token:params.get(mode)});
      location.replace('/account');
    },'primary'));
    return;
  }
  if(mode==='signin')box.append(
    el('p','Practise SCA consultations, review your feedback and revisit difficult moments.','entry-intro'),
    el('p','Joining for the first time? Use the invitation from your administrator.','meta')
  );
  if(mode==='forgot'&&!mail){
    box.append(el('p','Email recovery is awaiting setup. Contact the administrator for help.','meta'));
  }else{
    if(mode==='owner'||mode==='forgot')field(form,'Email address','email','email','email');
    if(mode==='owner'||mode==='invite')field(form,'Choose a username','username','text','username');
    if(mode==='signin')field(form,'Username or email','login','text','username');
    if(mode!=='forgot'){
      const existing=mode==='signin';
      field(form,existing?'Password':'Password · at least 12 characters','password','password',existing?'current-password':'new-password');
    }
    submit(form,mode==='owner'?'Create administrator account':mode==='forgot'?'Email reset link':heading[mode],async values=>{
      if(mode==='forgot'){
        await request({action:'forgot',...values});
        message('If your account is active, check your email for a reset link.');
        form.reset();
        return;
      }
      await request({action:mode==='signin'?'signin':'redeem',purpose:mode,token:params.get(mode),...values});
      switchAccount('/');
    });
    box.append(form);
  }
  if(mode==='signin')box.append(button('Forgot password?',()=>entryPage('forgot',mail)));
  else box.append(button('Back to sign in',()=>entryPage('signin',mail)));
}
function reportRow(report){
  const row=el('details');
  const at=report.position===null?'':' · '+Math.floor(report.position/60)+':'+String(report.position%60).padStart(2,'0');
  const kind=report.kind==='audio'?'Audio':'Case';
  row.append(el('summary',kind+' · '+report.category+at+' — '+report.title),
    el('p',report.username+' · '+new Date(report.created).toLocaleString('en-GB'),'meta'));
  if(report.comment)row.append(el('pre',report.comment));
  if(report.voiceType){
    const listen=button('Listen to voice note',async()=>{
      const {audio}=await request({action:'reportVoice',id:report.id});
      const player=el('audio');
      player.controls=true;
      player.src=audio;
      player.setAttribute('aria-label','Feedback voice note');
      listen.replaceWith(player);
      player.play().catch(()=>{});
    });
    row.append(listen);
  }
  row.append(el('p',[report.caseFile,report.sourceId].filter(Boolean).join(' · '),'meta'));
  if(report.resolved)row.append(el('p','Resolved '+new Date(report.resolved).toLocaleString('en-GB'),'meta'));
  row.append(button(report.resolved?'Reopen':'Mark resolved',async()=>{
    await request({action:'reviewReport',id:report.id,resolved:!report.resolved});
    await openPage();
    document.getElementById('reports')?.scrollIntoView();
  }));
  return row;
}
async function dsCall(op,args={}){
  const res=await fetch('/api/studio',{method:'POST',headers:{'Content-Type':'application/json','X-Studio-Account':'owner'},body:JSON.stringify({op,args})});
  const out=await res.json();
  if(!res.ok||!out.ok)throw Error(out.error||'Administrator session unavailable.');
  return out.value;
}
function deepseekPanel(){
  const box=card('DeepSeek and feedback comparison');
  box.id='deepseek';
  const panel=el('details'),body=el('div');
  panel.append(el('summary','Manage DeepSeek or compare a case'),body);
  box.append(panel);
  let loaded=false;
  panel.ontoggle=async()=>{
    if(!panel.open||loaded)return;
    loaded=true;
    body.textContent='Loading…';
    try{draw(await dsCall('dsInfo'));}catch(e){loaded=false;body.textContent=e.message;}
  };
  function draw(info){
    body.replaceChildren();
    const c=info.settings;
    const form=el('form');
    const status=el('p',info.hasKey?'Key saved · Administrator only':'No key saved · Administrator only','meta');
    body.append(status,form);
    const key=field(form,'DeepSeek API key','deepseekKey','password','off');
    key.required=false;
    key.placeholder=info.hasKey?'Leave blank to keep existing key':'sk-…';
    const models={'deepseek-flash':'DeepSeek Flash','deepseek-v4-pro':'DeepSeek V4 Pro'};
    const model=select(form,'Model',models,c.model);
    const effort=select(form,'Reasoning',{auto:'Automatic by task',none:'Off',low:'Low',high:'High',max:'Maximum'},c.effort);
    const fallback=select(form,'On service failure or insufficient balance',{off:'Stop and show error',vertex:'Use Vertex Gemini 3.8 Flash'},c.fallback);
    form.append(el('p','Automatic uses high for reviews, scripts and cases, low for tutoring and off for quick patient replies and coaching. Clinical feedback requests enable web search. Check guidance independently.','meta'));
    const check=(target,label,on)=>{
      const wrap=el('label',label,'ds-check'),n=el('input');
      n.type='checkbox';n.checked=on;wrap.prepend(n);target.append(wrap);return n;
    };
    const features={feedback:'Written feedback',script:'Episode scripts and repairs',forensic:'Forensic analysis and scripts',tutor:'Tutor',coach:'Live coaching hints',patient:'Text role-player',ingest:'Case conversion',assets:'Case optimisation · persona and crib sheet'};
    const group=el('div','', 'ds-grid');
    form.append(el('strong','Use DeepSeek for selected tasks'),el('p','Checked tasks override your usual provider. These send the existing prompt, including relevant case, transcript and personal details, to DeepSeek. Use fictional cases only. Live voice and audio synthesis stay unchanged.','meta'),group);
    const switches=Object.entries(features).map(([id,label])=>[id,check(group,label,c.tasks.includes(id))]);
    const limits=el('div','','ds-grid');
    form.append(limits);
    function cap(k,label){
      const n=field(limits,label,k,'number','off',c[k]??'');
      n.required=false;n.step='0.01';n.min=0;n.max=10000;n.placeholder='Unlimited';return n;
    }
    const daily=cap('daily','Daily limit (USD)'),monthly=cap('monthly','Monthly limit (USD)');
    form.append(el('p','Estimated spend resets at UTC boundaries. Zero stops new requests. Blank means unlimited. In-flight calls can exceed limits. Vertex fallback is billed separately.','meta'));
    const value=n=>n.value===''?null:Number(n.value);
    submit(form,'Save DeepSeek settings',async()=>{
      const settings={model:model.value,effort:effort.value,fallback:fallback.value,daily:value(daily),monthly:value(monthly),tasks:switches.filter(([,n])=>n.checked).map(([id])=>id)};
      const next=await dsCall('dsSave',{key:key.value.trim(),settings});
      key.value='';draw(next);message('DeepSeek settings saved.');
    });
    if(info.hasKey){
      body.append(button('Check balance',async()=>{
        const rows=await dsCall('dsBalance');
        status.textContent='Balance · '+rows.map(r=>r.currency+' '+r.total).join(' · ');
      }),button('Remove key',async()=>{
        if(confirm('Remove the DeepSeek key and turn off all DeepSeek tasks?'))draw(await dsCall('dsSave',{settings:c,clear:true}));
      }));
    }
    const stats=el('div');
    body.append(stats);
    function meter(data){
      stats.replaceChildren(el('h3','DeepSeek usage this month'));
      if(!data.usage.length)stats.append(el('p','No recorded requests.'));
      for(const r of data.usage){
        const voice=r.model.startsWith('deepseek:');
        const label=voice?'Tutor voice · '+r.model.split(':')[1]:models[r.model];
        const amount=voice?r.input+' characters':r.input+' input ('+r.cached+' cached) · '+r.output+' output tokens';
        stats.append(el('p',label+' · '+r.calls+' calls · '+amount+' · estimated $'+r.today.toFixed(4)+' today / $'+r.usd.toFixed(4)+' this month'));
      }
      if(data.lastFallback)stats.append(el('p','Last Vertex fallback this session · '+data.lastFallback));
    }
    meter(info);
    body.append(el('h3','Compare feedback'),el('p','Runs the same completed case once per selected model using saved settings. This uses provider allowances. No automatic fallback or changes to history.','meta'));
    if(!info.sessions.length){body.append(el('p','Complete a consultation to compare feedback.'));return;}
    const pick=select(body,'Completed consultation',Object.fromEntries(info.sessions.map(s=>[s.id,new Date(s.started).toLocaleString('en-GB')+' · '+s.file.replace(/_/g,' ').replace(/\.md$/,'')])),info.sessions[0].id);
    const choices=el('div','','ds-grid'),results=el('div','','ds-results');
    body.append(choices);
    const targets={saved:'Saved feedback',...(info.hasKey?models:{}),...(info.vertex?{vertex:'Vertex Flash'}:{}),...(info.chatgpt?{chatgpt:'ChatGPT plan'}:{})};
    const options=Object.entries(targets).map(([id,label])=>[id,check(choices,label,id==='saved')]);
    pick.onchange=()=>results.replaceChildren();
    body.append(button('Run comparison',async()=>{
      const selected=options.filter(([,n])=>n.checked);
      if(selected.length<2)throw Error('Select at least two results to compare.');
      const id=pick.value;
      pick.disabled=true;
      results.replaceChildren();
      try{
        for(const [target] of selected){
          const col=el('section','','card');
          results.append(col);col.append(el('strong',targets[target]));
          const line=el('p','Reviewing…','meta');col.append(line);
          try{
            const r=await dsCall('dsCompare',{id,target});
            line.textContent=[r.model,r.elapsed!=null?(r.elapsed/1000).toFixed(1)+' s':'',r.usd!=null?'~$'+r.usd.toFixed(4):target==='chatgpt'?'Plan usage · cost unavailable':'',r.effort?'Effort '+r.effort:'',r.searched===true?'Search detected':r.searched===false?'No search detected':''].filter(Boolean).join(' · ');
            const f=r.report;
            if(!f){col.append(el('p',r.invalid?'Failed feedback validation.':'No saved feedback.'));continue;}
            for(const [label,text] of [['Overall',f.overallBand],['Strength',f.strength],['Opportunity',f.opportunity],['Example',f.example],['Drill',f.drill]])if(text)col.append(el('h4',label),el('p',String(text).replaceAll('_',' ')));
            const more=el('details');more.append(el('summary','Full assessment'),el('pre',JSON.stringify(f,null,2)));col.append(more);
          }catch(e){line.textContent=e.message;}
        }
        meter(await dsCall('dsInfo'));
      }finally{pick.disabled=false;}
    },'primary'),results);
  }
}
function adminPage(data){
  const op=data.operations;
  const monitoring=card('Service health and releases');
  monitoring.id='operations';
  const failures=op.incidents.filter(i=>i.kind==='Job failed'||i.kind==='Unexpected exit');
  const total=rows=>rows.reduce((s,i)=>s+i.n,0);
  const alert=el('p',total(failures)+' background failures · '+(total(op.incidents)-total(failures))+' provider errors · current and previous 23 UTC hours');
  if(failures.length)alert.setAttribute('role','alert');
  monitoring.append(alert);
  const date=n=>new Date(n).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'});
  for(const item of op.incidents){
    monitoring.append(el('p',item.source+' · '+item.kind+' × '+item.n+' · Last seen '+date(item.last),'meta'));
  }
  monitoring.append(el('p','Provider errors include retries. Check the affected service or job before retrying. Counts start with monitoring activation.','meta'));
  const versions=el('details');
  versions.append(el('summary','Release history · '+op.releases[0].revision+' active'));
  for(const r of op.releases)versions.append(el('p',r.revision+' · v'+r.version+' · '+date(r.started),'meta'));
  monitoring.append(versions,el('p',op.workers+' account workers loaded. Refresh to update these figures.','meta'));
  deepseekPanel();
  const clinical=card('Clinical guidance review');
  clinical.id='guidance';
  const updates=data.clinical.filter(r=>r.change);
  const due=Date.now()>=Date.parse('2027-01-13T00:00:00Z');
  clinical.append(el('p','13 Dec 2026 · '+updates.length+' targeted updates · '+(data.clinical.length-updates.length)+' shared stations awaiting review. Automated findings need clinical verification.'),
    el(due?'strong':'p',due?'Monthly guidance review due. Check for new guidance and recheck unresolved stations.':'Next monthly review due 13 Jan 2027.','meta'));
  for(const [key,label] of [['reviewed','Change history'],['PRIORITY','Priority'],['UPDATE','Suggested changes'],['UNCERTAIN','Uncertain findings']]){
    const rows=key==='reviewed'?updates:data.clinical.filter(r=>!r.change&&r.status===key);
    const fold=el('details');
    fold.append(el('summary',label+' · '+rows.length));
    for(const r of rows){
      const title=el('p','Station '+r.number+' · '+r.file.replace(/\.md$/,'').replaceAll('_',' ')+(r.rank?' · Best 100 #'+r.rank:'')+' · Review '+String(r.id).padStart(4,'0'));
      fold.append(title);
      if(r.change){
        const link=el('a','Guidance');
        link.href=r.source;link.target='_blank';link.rel='noopener noreferrer';
        fold.append(el('p',r.change,'meta'),link);
      }
    }
    clinical.append(fold);
  }
  const inbox=card('Case and audio reports · '+data.reports.length+' open');
  inbox.id='reports';
  for(const report of data.reports)inbox.append(reportRow(report));
  if(!data.reports.length)inbox.append(el('p','All caught up.','meta'));
  if(data.resolvedReports.length){
    const archive=el('details');
    archive.append(el('summary','Recently resolved'));
    for(const report of data.resolvedReports)archive.append(reportRow(report));
    inbox.append(archive);
  }
  if(data.mailbox){
    const box=card('Email delivery');
    box.id='mailbox';
    const {address,host}=data.mailbox;
    box.append(el('p',(data.mail?'Connected · ':'')+address+' · '+host+' · TLS on port 465','meta'));
    const panel=el('details');
    panel.open=!data.mail;
    panel.append(el('summary',data.mail?'Update mailbox password':'Connect MXroute'));
    const settings=el('form');
    settings.append(el('p','Use the password for '+address+'. Studio checks the login before saving it. No email is sent during this check.','meta'));
    const input=field(settings,'Mailbox password','mailboxPassword','password','off');
    input.maxLength=512;
    const status=el('p');
    status.setAttribute('role','status');
    submit(settings,'Test and save',async values=>{
      input.value='';
      status.textContent='Checking the connection…';
      try {
        await request({action:'connectMailbox',...values});
      } catch(error) { status.textContent=error.message; return; }
      await openPage();
      message('MXroute connected. Use Verify my email to test delivery.');
      window.scrollTo(0,0);
    });
    settings.append(status);
    panel.append(settings);
    box.append(panel);
    if(location.hash==='#mailbox')requestAnimationFrame(()=>box.scrollIntoView());
  }
  const invite=card('Invite a member');
  if(data.access){
    const {pending,checked}=data.access;
    invite.append(el('p','Cloudflare access is managed automatically for invitations and active members. Original and manually added addresses are preserved.','meta'));
    const status=pending?'Cloudflare sync pending. Studio will retry automatically.':
      checked?'Cloudflare checked '+new Date(checked).toLocaleString('en-GB'):'Checking Cloudflare access…';
    invite.append(el('p',status,pending?'error':'meta'),button('Sync Cloudflare now',async()=>{
      const result=await request({action:'syncAccess'});
      await openPage();
      message(result.pending?'Cloudflare sync pending. Studio will retry automatically.':'Cloudflare membership verified.',result.pending);
    }));
  }
  const form=el('form');
  field(form,'Email address','email','email','off');
  submit(form,data.mail?'Send invitation':'Create private invitation link',async values=>{
    const response=await request({action:'invite',...values});
    await openPage();
    if(response.link){
      message('Send this link privately to '+values.email+'. It expires in 72 hours.');
      const input=el('input');
      input.readOnly=true;
      input.value=response.link;
      input.setAttribute('aria-label','Private invitation link');
      input.onfocus=()=>input.select();
      notice.append(input,button('Copy link',async()=>{
        await navigator.clipboard.writeText(response.link);
        message('Invitation link copied.');
      }),button('Dismiss',()=>{notice.hidden=true;notice.replaceChildren();}));
    }else message('Invitation sent.');
  });
  invite.append(form);
  for(const pending of data.pending){
    const row=el('div','','person');
    row.append(el('span',pending.email+' · expires '+new Date(pending.expires).toLocaleDateString('en-GB'),'profile'),
      button('Revoke',async()=>{
        const result=await request({action:'cancelInvite',email:pending.email});
        await openPage();
        message(result.pending?'Invitation revoked. Cloudflare removal pending.':'Invitation revoked.',result.pending);
      }));
    invite.append(row);
  }
  const policy=card('Member AI & credit settings');
  const controls=el('form');
  policy.append(el('p','These settings apply to members only. Members can choose Economy (DeepSeek), Normal, Enhanced, or Platinum per feature using their £ credit balance. Your own advanced settings are separate.','meta'),controls);
  const paused=select(controls,'Member AI requests',{active:'Allow new requests',paused:'Pause new requests'},data.ai.paused?'paused':'active');
  const allowEcon=select(controls,'Economy (DeepSeek) tier',{enabled:'Enabled for members (requires DeepSeek key)',disabled:'Disabled'},data.ai.allowEconomy!==false?'enabled':'disabled');
  const allowPlat=select(controls,'Platinum (OpenAI) tier',{enabled:'Enabled for members',disabled:'Disabled (Normal & Enhanced only)'},data.ai.allowPlatinum!==false?'enabled':'disabled');
  const starterCap=field(controls,'New member starter credit (£)','starterPence','number','off',String((data.ai.starterPence??1000)/100));
  Object.assign(starterCap,{min:'0',max:'10000',step:'0.01',required:true});
  controls.append(el('p','New members automatically receive this £ credit balance on sign-up, with no daily request cap unless you set one below.','meta'));
  const quality=select(controls,'Default fallback quality',{standard:'Normal',enhanced:'Enhanced'},data.ai.quality);
  function preset(key,title,allowOpenAI=false){
    const box=el('details');
    box.append(el('summary',title+' models'));
    const fbModels=allowOpenAI
      ? {'gpt-5.4':'OpenAI GPT-5.4','gemini-3.1-pro-preview':'Gemini 3.1 Pro (preview)','gemini-3.8-flash':'Gemini 3.8 Flash','deepseek-v4-pro':'DeepSeek V4 Pro (Cheap & Deep)','deepseek-flash':'DeepSeek Flash (Cheapest)'}
      : {'deepseek-flash':'DeepSeek Flash (Cheapest)','deepseek-v4-pro':'DeepSeek V4 Pro (Cheap & Deep)','gemini-3.8-flash':'Gemini 3.8 Flash','gemini-3.1-pro-preview':'Gemini 3.1 Pro (preview)'};
    const scModels={'deepseek-flash':'DeepSeek Flash (Cheapest)','deepseek-v4-pro':'DeepSeek V4 Pro (Cheap & Deep)','gemini-3.8-flash':'Gemini 3.8 Flash','gemini-3.1-pro-preview':'Gemini 3.1 Pro (preview)'};
    const feedback=select(box,'Written feedback',fbModels,data.ai[key]?.feedback||(allowOpenAI?'gpt-5.4':key==='economy'?'deepseek-v4-pro':'gemini-3.8-flash'));
    const script=select(box,'Audio scripts',scModels,data.ai[key]?.script||(key==='economy'?'deepseek-v4-pro':'gemini-3.8-flash'));
    const coach=select(box,'Practice coach',fbModels,data.ai[key]?.coach||data.ai[key]?.feedback||(allowOpenAI?'gpt-5.4':key==='economy'?'deepseek-flash':'gemini-3.8-flash'));
    const voice=select(box,'Episode voices',{gemini_flash:'Flash',gemini_pro:'Pro',chirp_hd:'Chirp 3 HD'},data.ai[key]?.voice||'gemini_flash');
    controls.append(box);
    return ()=>({feedback:feedback.value,script:script.value,coach:coach.value,voice:voice.value});
  }
  const economy=preset('economy','Economy (DeepSeek)');
  const standard=preset('standard','Normal');
  const enhanced=preset('enhanced','Enhanced');
  const platinum=preset('platinum','Platinum',true);
  submit(controls,'Save AI settings',async()=>{
    await request({action:'aiDefaults',config:{starterPence:Math.round(Number(starterCap.value)*100),allowEconomy:allowEcon.value==='enabled',allowPlatinum:allowPlat.value==='enabled',paused:paused.value==='paused',quality:quality.value,economy:economy(),standard:standard(),enhanced:enhanced(),platinum:platinum()}});
    await openPage();
    message('Member AI settings saved.');
  });
  const people=card('Members and usage');
  const totals=new Map();
  for(const person of data.people)for(const r of person.providers)totals.set(r.provider,(totals.get(r.provider)||0)+r.units);
  const providerLine=rows=>rows.map(r=>r.provider+' £'+(r.units/1e9).toFixed(2)).join(' · ');
  people.append(el('strong','Estimated charges this month · £'+([...totals.values()].reduce((s,n)=>s+n,0)/1e9).toFixed(2)),
    el('p',providerLine([...totals].map(([provider,units])=>({provider,units})))||'No tracked usage yet.','meta'),
    el('p','Provider tracking covers metered Studio requests. Plan subscriptions and separate background audits are excluded. DeepSeek limits use USD.','meta'));
  people.append(el('p','Daily limits count AI requests, including live connections. Each episode render using new audio counts once. Script generation counts separately. Limits reset at midnight UTC. Cached playback is free.','meta'));
  people.append(el('p','Monthly limits use the estimated usage charge and reset on the first day of each month (UTC). Blank member overrides follow the tier limit. Requests already running can exceed the limit.','meta'));
  for(const person of data.people){
    const row=el('form','','person');
    const intro=el('div','','profile');
    intro.append(el('strong',person.username+(person.id==='owner'?' · Administrator':'')),
      el('div',person.email+(person.verified?' · Verified':' · Unverified'),'meta'),
      el('div',(person.journalError?'Station history unavailable':person.completed+' stations')+' · '+person.used+' requests today','meta'),
      el('div','Estimated usage charge · £'+person.charges.month+' this month · £'+person.charges.total+' since tracking began','meta'),
      el('div',person.id==='owner'?'Administrator (unlimited)':person.wallet?`Credit balance: £${person.wallet.balance} left · Credited £${person.wallet.credited} · Used £${person.wallet.spent}`:'No wallet','meta'));
    if(person.providers.length)intro.append(el('div',providerLine(person.providers),'meta'));
    for(const a of person.allowances)intro.append(el(a.level?'strong':'div',a.text,a.level?'':'meta'));
    if(person.id!=='owner'&&person.wallet){
      const creditBox=el('div','','credit-topup-box');
      const amt=field(creditBox,'Top up / Adjust credit (£)','creditAmt','number','off','10.00');
      Object.assign(amt,{required:false,min:'-10000',max:'10000',step:'0.01',placeholder:'e.g. 10.00 or -2.00'});
      const note=field(creditBox,'Note (optional)','creditNote','text','off','');
      Object.assign(note,{required:false,maxLength:160,placeholder:'e.g. Bank transfer, Bonus'});
      const quickRow=el('div','','actions');
      for(const pounds of [5,10,20]){
        quickRow.append(button('+£'+pounds,()=>{amt.value=pounds.toFixed(2);}));
      }
      quickRow.append(button('Apply credit',async()=>{
        const pence=Math.round(Number(amt.value)*100);
        if(!Number.isSafeInteger(pence)||pence===0){message('Enter a non-zero £ amount.',true);return;}
        await request({action:'credit',id:person.id,pence,kind:pence>0?'topup':'adjustment',note:note.value});
        await openPage();
        message(`Applied ${pence>0?'+':''}£${(pence/100).toFixed(2)} credit for ${person.username}.`);
      }));
      creditBox.append(quickRow);
      if(person.wallet.ledger?.length){
        const hist=el('details');
        hist.append(el('summary',`Credit ledger (${person.wallet.ledger.length})`));
        for(const item of person.wallet.ledger){
          const dt=new Date(item.created).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
          const sign=item.units>=0?'+':'';
          hist.append(el('div',`${dt} · ${sign}£${(item.units/1e9).toFixed(2)} (${item.kind})${item.note?' · '+item.note:''}`,'meta'));
        }
        creditBox.append(hist);
      }
      intro.append(creditBox);
    }
    row.append(intro);
    if(person.id!=='owner'){
      const plan=select(row,'Plan',{free:'Free',premium:'Premium'},person.plan);
      const limit=field(row,'Daily limit (optional)','daily','number','off',person.daily==null?'':String(person.daily));
      limit.required=false;
      limit.placeholder='Unlimited';
      limit.min=0;
      limit.max=10000;
      const access=select(row,'Access',{active:'Active',suspended:'Suspended'},person.disabled?'suspended':'active');
      submit(row,'Save',async()=>{
        const dailyVal=limit.value.trim()===''?null:Number(limit.value);
        const result=await request({action:'manage',id:person.id,daily:dailyVal,plan:plan.value,disabled:access.value==='suspended'});
        await openPage();
        message('Saved changes for '+person.username+'.'+(result.pending?' Cloudflare sync pending.':''),result.pending);
      });
    }
    people.append(row);
  }
  if(data.review.length){
    const review=card('Cases awaiting review');
    for(const item of data.review){
      const details=el('details');
      details.append(el('summary',item.filename+' · '+item.username),el('pre',item.content));
      for(const [decision,label] of [['approved','Approve and publish'],['declined','Decline']]){
        details.append(button(label,async()=>{
          await request({action:'moderate',id:item.id,content:item.content,decision});
          await openPage();
          message(decision==='approved'?'Case published.':'Submission declined.');
        }));
      }
      review.append(details);
    }
  }
}
async function openPage(){
  const data=await request();
  active=data.info;
  content.replaceChildren();
  links.replaceChildren();
  if(purpose||!active)return entryPage(purpose||'signin',data.mail);
  const back=el('a','Back to Studio');
  back.href='/';
  links.append(back,button('Sign out',async()=>{
    await request({action:'logout'});
    switchAccount('/account');
  }));
  const profile=card(active.username);
  profile.append(el('p',active.email+' · '+(active.id==='owner'?'Administrator':active.plan==='premium'?'Premium':'Free')),
    el('p',active.used+(active.daily===null?'':' of '+active.daily)+' AI requests today','meta'));
  if(active.wallet){
    profile.append(
      el('p',`Credit balance: £${active.wallet.balance} left (Credited £${active.wallet.credited} · Used £${active.wallet.spent})`),
      ...(active.ai?.paused?[el('p','AI requests are currently paused by the administrator.','meta')]:[])
    );
    if(active.wallet.ledger?.length){
      const hist=el('details');
      hist.append(el('summary','Recent credits'));
      for(const item of active.wallet.ledger){
        const dt=new Date(item.created).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
        const sign=item.units>=0?'+':'';
        hist.append(el('div',`${dt} · ${sign}£${(item.units/1e9).toFixed(2)} (${item.kind})${item.note?' · '+item.note:''}`,'meta'));
      }
      profile.append(hist);
    }
  }else if(active.ai){
    const {effective,paused,monthlyPence}=active.ai;
    profile.append(el('p',(effective==='enhanced'?'Enhanced':'Standard')+' quality'+(paused?' · AI requests paused':'')+
      (monthlyPence===null?'':' · Monthly limit £'+(monthlyPence/100).toFixed(2)),'meta'));
  }
  if(!active.verified&&data.mail)profile.append(button('Verify my email',async()=>{
    await request({action:'verifyRequest'});
    message('Check your inbox for the verification link.');
  }));
  const change=el('details');
  const form=el('form');
  field(form,'Current password','current','password','current-password');
  field(form,'New password · at least 12 characters','password','password','new-password');
  submit(form,'Save password',async values=>{
    await request({action:'changePassword',...values});
    channel.postMessage('changed');
    form.reset();
    change.open=false;
    message('Password updated. Other sessions have been signed out.');
  });
  change.append(el('summary','Change password'),form);
  profile.append(change);
  if(data.people)adminPage(data);
  if(data.submissions.length){
    const box=card('My case submissions');
    for(const item of data.submissions)box.append(el('p',item.filename+' · '+item.status));
  }
}
openPage().catch(showError);
