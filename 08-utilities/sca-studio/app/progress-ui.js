// Classic script like ui.js. Rendering holds no cache outside the active view.
let progressWindow=8;
function renderProgress(){
  const host=$('progressContent');
  host.replaceChildren();
  const data=state?.progress;
  if(!data){
    host.append(node('p','Progress is unavailable in this build. Your attempts are in History.'));
    return;
  }
  const plan=practicePlan(state), byId=new Map(state.history.map(h=>[h.id,h]));
  const byFile=new Map(state.allCatalog.map(c=>[c.file,c]));
  const {coach,rates,recent,recurring,pairs}=data;
  const element=(tag,cls,text='')=>Object.assign(node(tag,text),{className:cls});
  const meta=text=>element('p','meta',text);
  const card=(title,cls='')=>{
    const box=element('section','progress-card '+cls);
    box.append(node('h2',title));
    return box;
  };
  const date=(id,time=false)=>{
    const stamp=byId.get(id)?.created;
    if(!Number.isFinite(stamp))return 'Date unavailable';
    return new Date(stamp).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',
      ...(time?{hour:'2-digit',minute:'2-digit'}:{})});
  };
  const range=ids=>{
    if(!ids.length)return 'No attempts yet';
    const a=date(ids[0]), b=date(ids.at(-1));
    return a===b?a:a+' – '+b;
  };
  const label=h=>stationLabel(byFile.get(h.file)||h);
  const locked=['live','paused'].includes(state.current?.stage);
  const review=(id,caption)=>{
    const h=byId.get(id);
    if(!h)return node('span','Attempt unavailable');
    const btn=learningButton(caption||label(h)+' · '+date(id,true),async()=>{
      await openAttemptReview(id,'insights');
    });
    btn.disabled=locked;
    return btn;
  };
  const fold=(title,fill)=>{
    const d=node('details','');
    d.append(node('summary',title));
    // Long histories and the wider bank are expanded only on demand.
    d.ontoggle=()=>{if(d.open&&d.childElementCount===1)fill(d);};
    return d;
  };
  const evidence=(title,ids)=>!ids.length?meta(title):fold(title,d=>{
    for(const id of [...ids].reverse())d.append(review(id));
  });
  const practise=(c,caption)=>{
    const btn=learningButton(caption,async()=>{
      if(plan.resume&&plan.pick.file===c.file){showTab('practice');$('begin').focus();return;}
      if(plan.resume&&!(await (window.studioConfirm?window.studioConfirm({title:'Replace open briefing?',message:'Replace your open briefing with this station?',confirmLabel:'Replace briefing',cancelLabel:'Keep briefing'}):Promise.resolve(confirm('Replace your open briefing?')))))return;
      await openBrief(c);
    });
    btn.disabled=locked;
    return btn;
  };
  if(locked)host.append(meta('Finish your consultation before opening another station or reviewing an attempt.'));
  const today=new Date(),start=new Date(today.getFullYear(),today.getMonth(),today.getDate()-6);
  const week=state.history.filter(h=>h.hasDoctorTurns&&h.created>=start.getTime()&&h.created<=today.getTime()).map(h=>h.id).reverse();
  const hero=element('section','coach-overview');
  const notes=element('div','coach-copy'),picks=element('div','coach-set');
  notes.append(element('span','case-kicker','Weekly coach'),node('h2',coach.ids.length<coach.minimum?'Build your practice baseline':'Your focus this week'));
  const safety=plan.repeats.filter(c=>byId.get(c.assessmentId)?.safety);
  const outsideSafetyIds=data.crossSession?.safetyScope?.outsidePlanIds||[];
  const count=r=>r.passed.length+' of '+r.ids.length;
  if(safety.length)notes.append(evidence('Safety first · '+safety.length+' unresolved in this plan',safety.map(c=>c.assessmentId)));
  if(outsideSafetyIds.length)notes.append(evidence('Earlier cases outside this plan · '+outsideSafetyIds.length,outsideSafetyIds));
  if(coach.ids.length<coach.minimum){
    notes.append(node('p',coach.ids.length+' of '+coach.minimum+' comparable assessments. Complete three graded domains per attempt to unlock a coaching summary.'));
  }else{
    const strength=coach.strength,priority=coach.priority;
    if(strength)notes.append(evidence('Strength · '+strength.name+' passed in '+count(strength),strength.passed));
    else notes.append(node('p','No domain passed in a majority of these attempts yet.'));
    if(priority){
      const missed=priority.ids.filter(id=>!priority.passed.includes(id));
      const prompts={
        d1:'Review one missed cue. What single question would have changed your understanding?',
        d2:'Rehearse the close. Can you agree who will do what, by when, and what happens if the plan changes?',
        d3:'Replay one exchange. How could you acknowledge the patient’s concern before moving on?'
      };
      notes.append(evidence('Practise · '+priority.name+' below pass in '+missed.length+' of '+priority.ids.length,missed),element('p','coach-prompt',prompts[priority.key]));
    }else notes.append(node('p','All three domains passed throughout this sample. Try a different clinical group.'));
  }
  if(coach.ids.length)notes.append(evidence('Coaching sample · '+coach.ids.length+' comparable attempts',coach.ids),node('small',range(coach.ids)));
  notes.append(node('h3','Practice volume'));
  if(week.length)notes.append(evidence(week.length+(week.length===1?' consultation':' consultations')+' in the last 7 days',week));
  else notes.append(node('p','No consultations in the last 7 days.'));
  picks.append(node('h3','Your practice set'));
  const selected=new Set(),groups=new Set();
  function add(c,reason){
    if(!c||c.plan?.mock||selected.has(c.file)||selected.size>=3||(plan.resume&&plan.pick.plan?.mock))return;
    selected.add(c.file);
    if(c.plan?.ceg)groups.add(c.plan.ceg);
    const b=practise(c,'');
    b.append(node('strong',stationLabel(c)),node('span',reason));
    picks.append(b);
  }
  if(plan.resume&&plan.pick.plan?.mock)picks.append(learningButton('Return to mock briefing',()=>showTab('practice')));
  add(plan.pick,plan.resume?'Resume your open briefing':safety.includes(plan.pick)?'Unresolved safety flag':plan.pick?.needsRepeat?'Repeat due':'Next in your training plan');
  for(const c of safety)add(c,'Unresolved safety flag');
  for(const c of [...plan.repeats].sort((a,b)=>(a.plan?.practiceOrder??Infinity)-(b.plan?.practiceOrder??Infinity)))add(c,'Repeat due');
  if(coach.priority){
    const r=coach.priority;
    for(const id of [...r.ids].reverse()){
      const c=byFile.get(byId.get(id)?.file);
      if(!c||c.plan?.mock||selected.has(c.file)||r.passed.includes(id)||c.assessmentId!==id||plan.pending.has(c.file))continue;
      add(c,'Rehearse '+r.name.toLowerCase());
      break;
    }
  }
  const fresh=plan.training.filter(c=>!c.done&&!c.plan.assessed&&!plan.pending.has(c.file));
  const lastGroup=byFile.get(state.history[0]?.file)?.plan?.ceg;
  if(lastGroup)groups.add(lastGroup);
  for(const c of fresh)if(c.plan.ceg&&!groups.has(c.plan.ceg))add(c,'Vary your clinical experience');
  for(const c of fresh)add(c,'Continue your training plan');
  if(!picks.querySelector('button'))picks.append(learningButton('View practice options',openPlanHome));
  picks.append(node('small','Opens a briefing. Your plan stays unchanged.'));
  hero.append(notes,picks);
  const perfGrid=element('div','progress-grid');host.append(perfGrid);
  const domain=card('Domain performance');
  const trend=card('Recent attempts');
  perfGrid.append(domain,trend);host.append(hero);
  const allMarked=Array.isArray(data.allMarked)?data.allMarked:[];
  const domainBody=element('div',''),trendBody=element('div','');
  if(allMarked.length>8){
    const winBar=element('div','cs-filter-row');
    winBar.setAttribute('aria-label','Progress window');
    const opts=[[8,'Last 8'],...(allMarked.length>8?[[20,'Last 20']]:[]),[0,`All (${allMarked.length})`]];
    for(const [val,lbl] of opts){
      const b=element('button','cs-filter-btn'+(progressWindow===val?' selected':''),lbl);
      b.type='button';
      b.onclick=()=>{progressWindow=val;renderProgress();};
      winBar.append(b);
    }
    domain.append(winBar);
  }
  domain.append(domainBody);
  trend.append(trendBody);
  const sliceRows=allMarked.length
    ?(progressWindow>0?allMarked.slice(-progressWindow):allMarked)
    :null;
  const viewIds=sliceRows?sliceRows.map(r=>r.id):recent;
  const viewRates=sliceRows
    ?[['d1','Data gathering'],['d2','Clinical management'],['d3','Relating to others']].map(([key,name])=>{
        const valid=sliceRows.filter(r=>r[key]==='pass'||r[key]==='fail');
        return {key,name,ids:valid.map(r=>r.id),passed:valid.filter(r=>r[key]==='pass').map(r=>r.id)};
      })
    :rates;
  domainBody.append(meta((progressWindow>0&&allMarked.length>progressWindow?'Last '+viewIds.length:'All '+viewIds.length)+' marked attempts · '+range(viewIds)));
  for(const r of viewRates){
    const row=element('div','domain-frequency');
    const title=r.name+' · '+(r.ids.length?count(r)+' passed':'No grades');
    if(!r.ids.length){row.append(node('strong',title));domainBody.append(row);continue;}
    row.append(fold(title,d=>{
      for(const id of [...r.ids].reverse()){
        const h=byId.get(id);
        if(h)d.append(review(id,label(h)+' · '+date(id,true)+' · '+h.bands[r.key].replaceAll('_',' ')));
      }
    }));
    const bar=node('progress','');bar.setAttribute('aria-label',title);bar.max=r.ids.length;bar.value=r.passed.length;
    bar.setAttribute('aria-label',title);row.append(bar);domainBody.append(row);
  }
  if(data.longitudinal){
    const lg=data.longitudinal;
    const parts=[];
    if(lg.earlierDomainPct!==null&&lg.recentDomainPct!==null)parts.push(`Domain pass rate: ${lg.earlierDomainPct}% → ${lg.recentDomainPct}%`);
    if(lg.earlierSafetyPct!==null&&lg.recentSafetyPct!==null)parts.push(`Safety flags: ${lg.earlierSafetyPct}% → ${lg.recentSafetyPct}%`);
    if(lg.earlierPacingPct!==null&&lg.recentPacingPct!==null)parts.push(`Late management (≥60%): ${lg.earlierPacingPct}% → ${lg.recentPacingPct}%`);
    if(parts.length){
      const strip=element('p','meta longitudinal-strip',`Trajectory (first ${lg.earlierCount} vs latest ${lg.recentCount} marked): `+parts.join(' · '));
      domainBody.append(strip);
    }
  }
  if(allMarked.length>0&&allMarked.length<3){
    domainBody.append(meta(`Small sample (${allMarked.length} marked) — treat domain trends cautiously until you have at least 6–8 marked stations.`));
  }
  domainBody.append(meta('Only recognised grades count. AI practice ratings only — not an exam score prediction.'));
  if(viewIds.length){
    trendBody.append(meta('Domains passed per attempt · oldest to newest'));
    const chart=element('div','attempt-chart');chart.setAttribute('aria-hidden','true');
    const table=node('table',''),header=node('tr','');
    for(const name of ['Attempt','Date','Passed / graded'])header.append(node('th',name));
    table.append(header);
    const chartIds=viewIds.slice(-16);
    const graded=chartIds.reduce((total,id)=>total+viewRates.filter(r=>r.ids.includes(id)).length,0);
    const passes=chartIds.reduce((total,id)=>total+viewRates.filter(r=>r.passed.includes(id)).length,0);
    trendBody.append(meta('Showing '+chartIds.length+' of '+viewIds.length+' attempts · '+range(chartIds)+'. '+(graded?passes+' of '+graded+' graded domains passed.':'No graded domains in this selection.')));
    table.createCaption().textContent='Domain results for all '+viewIds.length+' selected attempts';
    for(const [i,id] of chartIds.entries()){
      const n=viewRates.filter(r=>r.ids.includes(id)).length;
      const passed=viewRates.filter(r=>r.passed.includes(id)).length;
      const value=n?passed+'/'+n:'—';
      const col=element('div','attempt-column');
      col.append(node('b',value));
      for(let j=3;j>=1;j--)col.append(element('span',j>n?'ungraded':j<=passed?'passed':'graded'));
      col.append(node('small',String(viewIds.length-chartIds.length+i+1)));chart.append(col);
    }
    for(const [i,id] of viewIds.entries()){
      const n=viewRates.filter(r=>r.ids.includes(id)).length;
      const passed=viewRates.filter(r=>r.passed.includes(id)).length;
      const value=n?passed+'/'+n:'—';
      const row=node('tr',''),cell=node('td','');
      cell.append(review(id,String(i+1)+' · '+label(byId.get(id))));
      row.append(cell,node('td',date(id)),node('td',value));table.append(row);
    }
    trendBody.append(chart,fold('Attempt table and debriefs',d=>d.append(table)));
  }else trendBody.append(meta('Your first marked consultation will appear here.'));
  if(data.crossSession){
    const cs=data.crossSession;
    const csCard=card('Cross-session coaching','cross-session-card');
    csCard.append(meta(`Local summary from ${cs.analysedCount} recent ${cs.analysedCount===1?'debrief':'debriefs'} on this account · £0 · No data sent to external AI.`));
    const findings=Array.isArray(cs.findings)?cs.findings:[];
    if(!findings.length){
      csCard.append(node('p',cs.analysedCount?'No recurring cross-session gaps detected in this window yet.':'Complete and debrief a few stations to unlock cross-session patterns.'));
    }else{
      let activeCat='all';
      const filters=element('div','cs-filter-row');
      const listHost=element('div','cs-findings');
      const cats=[['all','All'],['safety','Safety'],['pacing','Pacing'],['patterns','Patterns'],['domains','Domains']];
      const drawFindings=()=>{
        filters.replaceChildren();
        for(const [catKey,catLabel] of cats){
          const countInCat=catKey==='all'?findings.length:findings.filter(f=>f.category===catKey).length;
          if(catKey!=='all'&&countInCat===0)continue;
          const b=element('button','cs-filter-btn'+(activeCat===catKey?' selected':''),`${catLabel} (${countInCat})`);
          b.type='button';
          b.onclick=()=>{activeCat=catKey;drawFindings();};
          filters.append(b);
        }
        listHost.replaceChildren();
        const visible=activeCat==='all'?findings:findings.filter(f=>f.category===activeCat);
        for(const f of visible){
          const box=element('div','cs-finding sev-'+(f.severity||'info'));
          const head=element('div','cs-finding-head');
          const badgeText=f.severity==='priority'?'Priority':f.severity==='positive'?'Positive':'Pattern';
          const badgeCls=f.severity==='priority'?'pill safety':f.severity==='positive'?'pill done':'pill video';
          head.append(node('strong',f.title),element('span',badgeCls,badgeText));
          box.append(head,meta(f.detail));
          if(Array.isArray(f.ids)&&f.ids.length){
            box.append(evidence(`Supporting attempts · ${f.ids.length}`,f.ids));
          }
          listHost.append(box);
        }
      };
      csCard.append(filters,listHost);
      drawFindings();
    }
    if(outsideSafetyIds.length){
      const earlier=fold(`Earlier cases outside this plan · ${outsideSafetyIds.length} (archived)`,d=>{
        d.append(meta('Completed on older stations outside the current training library. Open any attempt to review the evidence.'));
        for(const id of [...outsideSafetyIds].reverse())d.append(review(id));
      });
      earlier.className='earlier-safety-fold';
      csCard.append(earlier);
    }
    if(cs.analysedCount>0){
      const jump=learningButton('Open Practice coach ↓',()=>{
        const panel=document.getElementById('crossCoachPanel');
        if(panel){panel.scrollIntoView({behavior:'smooth',block:'start'});document.getElementById('crossCoachHeading')?.focus({preventScroll:true});}
      });
      jump.className='primary';
      jump.style.marginTop='10px';
      csCard.append(jump);
    }
    host.append(csCard);
  }
  const grid=element('div','progress-grid');host.append(grid);
  const flags=card('Repeat queue'),patterns=card('Recurring feedback');
  grid.append(flags,patterns);
  flags.append(meta('Latest assessed result per practice station · mocks separate'));
  if(plan.repeats.length)flags.append(evidence(plan.repeats.length+' due · '+safety.length+' safety',plan.repeats.map(c=>c.assessmentId)),
    learningButton('Practise from the queue',()=>{clearCaseFilters('repeat');showTab('library');}));
  else flags.append(node('p','No repeats due.'));
  const historical=state.history.filter(h=>h.repeat);
  if(historical.length)flags.append(evidence('All previously flagged attempts · '+historical.length,historical.map(h=>h.id).reverse()));
  patterns.append(meta('Last '+data.debriefs.length+' debriefs · counted once per attempt. A mention may be positive or negative.'));
  for(const t of recurring)patterns.append(evidence(t.label+' · mentioned '+t.ids.length+' times · '+t.source+' '+t.code,t.ids));
  if(!recurring.length)patterns.append(meta('No descriptor has appeared twice in this window.'));
  const change=card('Improvement on repeat');
  const coverage=card('Training coverage');grid.append(change,coverage);
  change.append(meta('First and latest comparable attempts · '+pairs.length+(pairs.length===1?' station pair.':' station pairs.')+' Compared by number of domains passed out of three.'));
  for(const [name,sign] of [['Improved',1],['Unchanged',0],['Declined',-1]]){
    const group=pairs.filter(p=>Math.sign(p.to-p.from)===sign);
    if(!group.length){change.append(meta(name+' · 0'));continue;}
    change.append(fold(name+' · '+group.length,d=>{
      for(const p of group){
        d.append(node('strong',label(byId.get(p.last))),review(p.first,'First · '+date(p.first,true)+' · '+p.from+'/3'),review(p.last,'Latest · '+date(p.last,true)+' · '+p.to+'/3'));
      }
    }));
  }
  change.append(meta('Requires three graded domains and matching report versions. This is not a change in exam score.'));
  const done=plan.training.filter(c=>c.plan.assessed),mocks=plan.mocks.filter(c=>c.done);
  coverage.append(evidence(done.length+' of '+plan.training.length+' training stations assessed',done.map(c=>c.assessmentId)),
    evidence(mocks.length+' of '+plan.mocks.length+' reserved mocks attempted',mocks.map(c=>state.history.find(h=>h.file===c.file)?.id)));
  coverage.append(meta('Each station counts once. Open the latest assessment or mock attempt.'));
  const topics=card('Clinical experience groups','topic-coverage');
  grid.append(topics);
  const scope=node('select','');scope.setAttribute('aria-label','Topic coverage scope');
  scope.append(new Option('Training library','plan'),new Option('All practice stations','all'));
  const list=element('div','topic-list');
  topics.append(scope,meta('Grouped by RCGP Clinical Experience Group. Reserved mocks are excluded.'),list);
  function drawTopics(){
    list.replaceChildren();
    const rows=scope.value==='plan'?plan.training:[...byFile.values()].filter(c=>!c.plan?.mock);
    const tags=new Map(),untagged=[];
    for(const c of rows){
      const values=new Set([c.plan?.ceg].flat().filter(v=>Number.isInteger(v)&&v>0));
      if(!values.size)untagged.push(c);
      for(const value of values){
        if(!tags.has(value))tags.set(value,[]);
        tags.get(value).push(c);
      }
    }
    const covered=[...tags.values()].filter(cs=>cs.some(c=>c.assessmentId)).length;
    list.append(node('strong',tags.size?covered+' of '+tags.size+' groups covered':'No groups mapped in this selection'));
    function showGroup(title,cs){
      const assessed=cs.filter(c=>c.assessmentId);
      list.append(fold(title+' · '+assessed.length+' of '+cs.length+' assessed',d=>{
        for(const c of assessed)d.append(review(c.assessmentId));
        for(const c of cs.filter(c=>!c.assessmentId))d.append(practise(c,'Open briefing · '+stationLabel(c)));
      }));
    }
    for(const [tag,cs] of [...tags].sort(([a],[b])=>a-b))showGroup(cs[0]?.plan?.cegName||('Clinical Group '+tag),cs);
    if(untagged.length)showGroup('Untagged',untagged);
    else list.append(meta('No untagged stations.'));
  }
  scope.onchange=drawTopics;drawTopics();
}
