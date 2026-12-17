// Classic script loaded after ui.js.
// Implements SCA Studio's 4 low-cost Gemini Flash / Flash-Lite learning tools:
// 1. Calm Structure & 6-Min Hinge Radar (Guided / Learning mode only, non-spoiler)
// 2. 3-Minute Closed-Book Prescribing & NICE/MHRA Active-Recall Drill (No-BNF defence)
// 3. 45-Second "Say It Better" Micro-Drill (Finished case review)
// 4A. Spoiler-Free Pre-Case 1-Habit Focus Cue (Last-5 debriefs only)
// 4B. Plain-English Spoiler-Free AI Case Finder (Excludes reserved mocks)

(function(){
  const RADAR_CHECKPOINTS = [150, 300, 360, 510, 630];
  let radarStationId = null;
  let radarFired = new Set();
  let radarInFlight = false;
  let radarData = null;

  // ---------- 1. Calm Structure & 6-Min Hinge Radar ----------
  function applyRadarData(data){
    radarData = data || null;
    const pillars = data?.pillars || {};
    for (const containerId of ['liveRadarPills', 'coachRadarPills']) {
      const box = $(containerId);
      if (!box) continue;
      box.querySelectorAll('[data-pillar]').forEach(el => {
        const key = el.dataset.pillar;
        const st = pillars[key] || 'pending';
        el.classList.remove('pending', 'partial', 'covered');
        el.classList.add(st);
      });
    }
    const hingeEl = $('radarHingeBanner');
    if (hingeEl) {
      const msg = String(data?.hingeAlert || '').trim();
      hingeEl.textContent = msg;
      hingeEl.hidden = !msg;
    }
    const focusEl = $('coachRadarFocus');
    if (focusEl) {
      const f = String(data?.nextFocus || '').trim();
      focusEl.textContent = f ? 'Focus: ' + f : '';
      focusEl.hidden = !f;
    }
  }

  function syncRadarVisibility(s, guided, isMock){
    const strip = $('liveRadarStrip');
    if (!strip) return;
    const show = Boolean(s && s.stage === 'live' && guided && !isMock && state?.coachEnabled && window.studio?.isWeb);
    strip.hidden = !show;
    if (!show && $('radarHingeBanner')) $('radarHingeBanner').hidden = true;
    const refBtn = $('coachRadarRefresh');
    if (refBtn) refBtn.disabled = radarInFlight || !s || !['live', 'paused'].includes(s.stage) || isMock;
  }

  async function runRadarCheck(s, manual = false){
    if (!s || radarInFlight || !['live', 'paused'].includes(s.stage) || s.mockSlot) return;
    radarInFlight = true;
    const refBtn = $('coachRadarRefresh');
    if (refBtn) { refBtn.disabled = true; if (manual) refBtn.textContent = 'Updating radar…'; }
    try {
      const res = await call('coachRadar', { id: s.id });
      if (state?.current?.id === s.id && res?.radar) applyRadarData(res.radar);
    } catch (e) {
      if (manual) warn(e.message || 'Could not update structure radar.');
    } finally {
      radarInFlight = false;
      if (refBtn) {
        refBtn.disabled = !['live', 'paused'].includes(state?.current?.stage) || Boolean(state?.current?.mockSlot);
        refBtn.textContent = 'Refresh structure radar';
      }
    }
  }

  function onLiveTick(s, elapsedSec){
    if (!s || s.stage !== 'live' || s.mockSlot || !window.studio?.isWeb) return;
    if (!$('guided')?.checked || !state?.coachEnabled) return;
    if (radarInFlight) return;
    if (!Array.isArray(s.turns) || !s.turns.some(t => t.role === 'doctor')) return;
    if (s.id !== radarStationId) {
      radarStationId = s.id;
      radarFired = new Set();
      applyRadarData(state?.liveRadar || null);
    }
    const nextCp = RADAR_CHECKPOINTS.find(cp => elapsedSec >= cp && !radarFired.has(cp));
    if (nextCp != null) {
      for (const cp of RADAR_CHECKPOINTS) if (cp <= elapsedSec) radarFired.add(cp);
      runRadarCheck(s, false);
    }
  }

  if ($('radarEnabled')) {
    $('radarEnabled').onchange = async () => {
      try {
        render(await call('settings', { coachEnabled: $('radarEnabled').checked }));
      } catch (e) {
        $('radarEnabled').checked = state?.coachEnabled === true;
        warn(e.message);
      }
    };
  }
  if ($('coachRadarRefresh')) {
    $('coachRadarRefresh').onclick = () => runRadarCheck(state?.current, true);
  }

  // ---------- 2. 3-Min Closed-Book Prescribing Drill ----------
  let rxCards = [];
  let rxIndex = 0;
  let rxScores = { got: 0, shaky: 0, missed: 0 };
  let rxBusy = false;

  function renderRxMeta(st){
    const due = Number(st?.rxDueCount || 0);
    const total = Number(st?.rxDeckCount || 0);
    const badge = $('rxDueBadge');
    if (badge) {
      badge.hidden = !due && !total;
      badge.textContent = due ? `${due} missed ${due === 1 ? 'card' : 'cards'} due` : `${total} in recall deck`;
      badge.className = 'pill ' + (due ? 'safety' : 'done');
    }
    const rxTabBadge = $('rxTabBadge');
    if (rxTabBadge) {
      rxTabBadge.hidden = !due;
      rxTabBadge.textContent = String(due);
    }
    const quickMeta = $('openRxDrillMeta');
    if (quickMeta) {
      quickMeta.textContent = due
        ? `${due} missed ${due === 1 ? 'card' : 'cards'} due · 2025–26 NICE/MHRA recall`
        : 'Closed-book NICE & MHRA active recall (no-BNF)';
    }
  }

  function renderRxCard(){
    const stage = $('rxStage');
    const summary = $('rxSummary');
    if (!stage || !summary) return;
    if (!rxCards.length) {
      stage.hidden = true;
      summary.hidden = true;
      return;
    }
    if (rxIndex >= rxCards.length) {
      stage.hidden = true;
      summary.hidden = false;
      summary.replaceChildren();
      const strong = node('strong', `Drill complete · ${rxScores.got}/${rxCards.length} solid`);
      const detail = node('p', `${rxScores.shaky} shaky (back in 1 day) · ${rxScores.missed} missed (re-queued for next drill).`);
      detail.className = 'meta';
      const again = node('button', 'Run another 5 cards');
      again.type = 'button';
      again.className = 'primary';
      again.onclick = startRxDrill;
      summary.append(strong, detail, again);
      return;
    }
    const card = rxCards[rxIndex];
    summary.hidden = true;
    stage.hidden = false;
    $('rxCounter').textContent = `Card ${rxIndex + 1} of ${rxCards.length}`;
    $('rxSourceTag').textContent = card.sourceTag || '2025–26 NICE/MHRA';
    $('rxSourceTag').className = 'pill ' + (card.dueRepeat ? 'safety' : 'video');
    $('rxCategory').textContent = card.category || '';
    $('rxStem').textContent = card.stem || '';
    $('rxQuestion').textContent = card.question || '';
    $('rxAnswerInput').value = '';
    $('rxCheckResult').hidden = true;
    $('rxCheckResult').replaceChildren();
    $('rxRevealBox').hidden = true;
    $('rxModelAnswer').textContent = card.modelAnswer || '';
    $('rxExamTrap').textContent = card.examTrap || 'Check UK NICE/MHRA criteria carefully.';
    $('rxPatientPhrase').textContent = card.patientPhrase || '';
    $('rxGuidelineRef').textContent = card.guidelineRef || '';
  }

  async function startRxDrill(){
    if (rxBusy) return;
    const btn = $('rxStartBtn');
    rxBusy = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Building 5 closed-book cards…'; }
    try {
      const focus = $('rxFocusSelect')?.value || 'mixed';
      const res = await call('rxDrillGenerate', { focus });
      rxCards = Array.isArray(res?.cards) ? res.cards : [];
      rxIndex = 0;
      rxScores = { got: 0, shaky: 0, missed: 0 };
      if (!rxCards.length) throw Error('No prescribing cards returned. Please try again.');
      renderRxCard();
    } catch (e) {
      warn(e.message || 'Could not generate prescribing drill.');
    } finally {
      rxBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Start 3-min drill (5 cards)'; }
    }
  }

  async function checkRxAnswer(){
    const card = rxCards[rxIndex];
    const ans = ($('rxAnswerInput')?.value || '').trim();
    if (!card) return;
    if (!ans) {
      $('rxRevealBox').hidden = false;
      return;
    }
    const btn = $('rxCheckBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    try {
      const res = await call('rxDrillCheck', { card, answer: ans });
      const box = $('rxCheckResult');
      box.replaceChildren();
      const label = res.verdict === 'pass' ? 'Safe & on target' : res.verdict === 'miss' ? 'Missed key UK standard' : 'Partially right';
      const pill = node('span', label);
      pill.className = 'pill ' + (res.verdict === 'pass' ? 'done' : res.verdict === 'miss' ? 'safety' : 'warn');
      box.append(pill, node('p', res.feedback || ''));
      if (res.missingCritical) {
        const miss = node('p', 'Key missing point: ' + res.missingCritical);
        miss.className = 'meta';
        box.append(miss);
      }
      box.hidden = false;
      $('rxRevealBox').hidden = false;
    } catch (e) {
      warn(e.message || 'Could not check answer.');
      $('rxRevealBox').hidden = false;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Check my answer'; }
    }
  }

  async function rateRxCard(outcome){
    const card = rxCards[rxIndex];
    if (!card) return;
    rxScores[outcome] = (rxScores[outcome] || 0) + 1;
    rxIndex++;
    renderRxCard();
    try {
      const r = await call('rxDrillRecord', { card, outcome });
      if (state && r) {
        state.rxDeckCount = r.rxDeckCount;
        state.rxDueCount = r.rxDueCount;
        renderRxMeta(state);
      }
    } catch {}
  }

  function openRxDrill(){
    showTab('drills');
    window.explainUI?.setSubTab?.('prescribing');
    setTimeout(() => {
      $('rxDrillHeading')?.focus?.();
    }, 60);
  }

  if ($('openRxDrillBtn')) $('openRxDrillBtn').onclick = openRxDrill;
  if ($('rxStartBtn')) $('rxStartBtn').onclick = startRxDrill;
  if ($('rxCheckBtn')) $('rxCheckBtn').onclick = checkRxAnswer;
  if ($('rxRevealBtn')) $('rxRevealBtn').onclick = () => { if ($('rxRevealBox')) $('rxRevealBox').hidden = false; };
  document.querySelectorAll('[data-rx-rate]').forEach(btn => {
    btn.onclick = () => rateRxCard(btn.dataset.rxRate);
  });

  // ---------- 3. 45-Second "Say It Better" Micro-Drill ----------
  let microStationId = null;
  let microDrill = null;
  let microRound = 1;
  let microBusy = false;
  let microTimerHandle = null;
  let microSecondsLeft = 45;
  let microMic = null;

  function stopMicroTimer(){
    if (microTimerHandle) { clearInterval(microTimerHandle); microTimerHandle = null; }
  }
  function stopMicroMic(){
    if (microMic) { try { microMic.close(); } catch {} microMic = null; }
    if ($('microDrillMicBtn')) $('microDrillMicBtn').textContent = 'Speak 45-sec reply';
  }
  function startMicroTimer(){
    stopMicroTimer();
    microSecondsLeft = 45;
    const el = $('microDrillTimer');
    if (el) { el.textContent = '00:45'; el.classList.remove('warn'); }
    microTimerHandle = setInterval(() => {
      microSecondsLeft = Math.max(0, microSecondsLeft - 1);
      if (el) {
        el.textContent = '00:' + String(microSecondsLeft).padStart(2, '0');
        el.classList.toggle('warn', microSecondsLeft <= 10);
      }
      if (microSecondsLeft === 0) stopMicroTimer();
    }, 1000);
  }
  function closeMicroDrill(){
    stopMicroTimer();
    stopMicroMic();
    microDrill = null;
    microRound = 1;
    if ($('microDrillBox')) $('microDrillBox').hidden = true;
  }

  function renderMicroDrillPrompt(){
    if (!microDrill) return;
    $('microDrillDomain').textContent = `45-sec Say It Better · ${microDrill.domain} · Round ${microRound}`;
    $('microDrillTitle').textContent = microDrill.momentTitle;
    $('microDrillWhy').textContent = microDrill.whyItMatters;
    if ($('microDrillPrev')) {
      $('microDrillPrev').textContent = microDrill.whatYouSaid ? 'In your consult: ' + microDrill.whatYouSaid : '';
      $('microDrillPrev').hidden = !microDrill.whatYouSaid;
    }
    $('microDrillCue').textContent = 'Patient: “' + microDrill.patientCue + '”';
    $('microDrillCue').hidden = false;
    const ul = $('microDrillMustHit');
    ul.replaceChildren();
    for (const item of microDrill.mustHit || []) ul.append(node('li', item));
    ul.hidden = !(microDrill.mustHit || []).length;
    $('microDrillControls').hidden = false;
    $('microDrillInput').value = '';
    $('microDrillResult').hidden = true;
    $('microDrillResult').replaceChildren();
    startMicroTimer();
  }

  async function startMicroDrill(){
    const s = state?.current;
    if (!s || s.stage !== 'ended' || microBusy) return;
    microBusy = true;
    microStationId = s.id;
    microRound = 1;
    stopMicroMic();
    stopMicroTimer();
    const box = $('microDrillBox');
    if (box) box.hidden = false;
    $('microDrillDomain').textContent = '45-sec Say It Better';
    $('microDrillTitle').textContent = 'Picking your highest-mark 45-second moment…';
    $('microDrillWhy').textContent = '';
    if ($('microDrillPrev')) $('microDrillPrev').hidden = true;
    $('microDrillCue').hidden = true;
    $('microDrillMustHit').hidden = true;
    $('microDrillControls').hidden = true;
    $('microDrillResult').hidden = true;
    try {
      const res = await call('microDrillStart', { id: s.id });
      microDrill = res?.drill || null;
      if (!microDrill) throw Error('Could not build micro-drill.');
      renderMicroDrillPrompt();
    } catch (e) {
      warn(e.message || 'Could not start 45-second drill.');
      closeMicroDrill();
    } finally {
      microBusy = false;
    }
  }

  async function gradeMicroDrill(text){
    const s = state?.current;
    const clean = String(text || '').trim();
    if (!s || !microDrill || !clean || microBusy) return;
    stopMicroTimer();
    stopMicroMic();
    microBusy = true;
    const btn = $('microDrillSend');
    if (btn) { btn.disabled = true; btn.textContent = 'Grading…'; }
    try {
      const res = await call('microDrillGrade', { id: s.id, drill: microDrill, response: clean, round: microRound });
      const g = res?.result;
      const host = $('microDrillResult');
      host.replaceChildren();
      if (!g) return;
      const vLabel = g.verdict === 'nailed' ? 'Nailed it' : g.verdict === 'retry' ? 'Needs another pass' : 'Getting closer';
      const pill = node('span', vLabel);
      pill.className = 'pill ' + (g.verdict === 'nailed' ? 'done' : g.verdict === 'retry' ? 'safety' : 'warn');
      host.append(pill, node('p', g.coachNote || ''));
      if (Array.isArray(g.checklist) && g.checklist.length) {
        const cl = node('ul', '');
        cl.className = 'micro-checklist';
        for (const row of g.checklist) {
          const li = node('li', (row.hit ? '✓ ' : '○ ') + row.item);
          li.className = row.hit ? 'hit' : 'miss';
          cl.append(li);
        }
        host.append(cl);
      }
      if (g.modelWording) {
        const mod = node('div', '');
        mod.className = 'micro-model';
        mod.append(node('strong', 'Model UK GP phrasing: '), node('span', '“' + g.modelWording + '”'));
        host.append(mod);
      }
      const actions = node('div', '');
      actions.className = 'actions';
      if (g.followUpCue && microRound < 2) {
        const r2 = node('button', 'Try Round 2 pushback');
        r2.type = 'button';
        r2.className = 'primary';
        r2.onclick = () => {
          microRound = 2;
          microDrill = { ...microDrill, patientCue: g.followUpCue };
          renderMicroDrillPrompt();
        };
        actions.append(r2);
      }
      const doneBtn = node('button', 'Done');
      doneBtn.type = 'button';
      doneBtn.className = 'quiet';
      doneBtn.onclick = closeMicroDrill;
      actions.append(doneBtn);
      host.append(actions);
      host.hidden = false;
    } catch (e) {
      warn(e.message || 'Could not grade 45-second retry.');
    } finally {
      microBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Grade retry'; }
    }
  }

  if ($('sayItBetterBtn')) $('sayItBetterBtn').onclick = startMicroDrill;
  if ($('microDrillClose')) $('microDrillClose').onclick = closeMicroDrill;
  if ($('microDrillForm')) {
    $('microDrillForm').onsubmit = e => {
      e.preventDefault();
      gradeMicroDrill($('microDrillInput')?.value || '');
    };
  }
  let microMicPending = false;
  if ($('microDrillMicBtn')) {
    $('microDrillMicBtn').onclick = async () => {
      if (microMic || microMicPending) {
        microMicPending = false;
        stopMicroMic();
        if ($('microDrillStatus')) $('microDrillStatus').textContent = 'Microphone off';
        return;
      }
      if (microBusy || !microDrill || typeof LaptopMic !== 'function') return;
      const isMicroVisible = () =>
        !microBusy &&
        !document.hidden &&
        !$('practice')?.hidden &&
        Boolean($('microDrillBox')?.isConnected) &&
        !$('microDrillBox')?.hidden;
      if (!isMicroVisible()) return;
      const stt = $('tutorStt')?.value || 'google';
      const device = new LaptopMic(
        isMicroVisible,
        () => false,
        () => { if ($('microDrillStatus')) $('microDrillStatus').textContent = 'Listening — speak your 45-second GP reply…'; },
        async data => {
          if (microBusy || microMic !== device || !isMicroVisible()) return;
          if ($('microDrillStatus')) $('microDrillStatus').textContent = 'Transcribing…';
          try {
            const heard = await call('listen', { data, backend: stt, source: 'tutor' });
            if (microMic !== device || !isMicroVisible()) return;
            if (heard && heard.trim()) {
              $('microDrillInput').value = heard.trim();
              await gradeMicroDrill(heard.trim());
            }
          } catch (e) {
            warn(e.message || 'Could not transcribe speech.');
          }
        },
        () => {}
      );
      microMicPending = true;
      try {
        await device.open();
        if (!microMicPending || !isMicroVisible()) {
          try { device.close(); } catch {}
          microMicPending = false;
          return;
        }
        microMicPending = false;
        microMic = device;
        $('microDrillMicBtn').textContent = 'Stop mic';
      } catch (e) {
        microMicPending = false;
        try { device.close(); } catch {}
        warn(e.message || 'Could not open microphone.');
      }
    };
  }
  window.stopMicroDrillMic = () => {
    microMicPending = false;
    stopMicroMic();
  };

  // ---------- 4A. Spoiler-Free Pre-Case 1-Habit Focus Cue ----------
  let preCueRequestedFp = '';
  let preCueBusy = false;

  function renderPreCaseCue(st){
    const box = $('preCaseCue');
    if (!box) return;
    const s = st?.current;
    const guided = Boolean($('guided')?.checked);
    const showContext = Boolean(s && s.stage === 'brief' && !s.mockSlot && guided && window.studio?.isWeb);
    if (!showContext) {
      box.hidden = true;
      return;
    }
    const cue = st.preCaseCue;
    if (cue && cue.headline) {
      $('preCaseCueTag').textContent = `1-Habit Focus Cue · ${cue.focusTag || 'Pacing'}`;
      $('preCaseCueHeadline').textContent = cue.headline;
      $('preCaseCueTarget').textContent = cue.target || '';
      $('preCaseCueMeta').textContent = cue.analysedCount ? `Spoiler-free · based on your last ${cue.analysedCount} ${cue.analysedCount === 1 ? 'debrief' : 'debriefs'}` : 'Spoiler-free habit target';
      box.hidden = false;
    } else {
      box.hidden = true;
    }
    const staleKey = st.preCaseCueStale ? (cue?.fingerprint || 'init') : '';
    if (st.preCaseCueStale && !preCueBusy && preCueRequestedFp !== staleKey) {
      preCueRequestedFp = staleKey;
      fetchPreCaseCue(false);
    }
  }

  async function fetchPreCaseCue(force = false){
    if (preCueBusy) return;
    preCueBusy = true;
    const btn = $('preCaseCueRefresh');
    if (btn) btn.disabled = true;
    try {
      const res = await call('preCaseCue', { force });
      if (state && res?.cue) {
        state.preCaseCue = res.cue;
        state.preCaseCueStale = false;
        renderPreCaseCue(state);
      }
    } catch (e) {
      if (force) warn(e.message || 'Could not refresh focus cue.');
    } finally {
      preCueBusy = false;
      if (btn) btn.disabled = false;
    }
  }

  if ($('preCaseCueRefresh')) $('preCaseCueRefresh').onclick = () => fetchPreCaseCue(true);
  if ($('preCaseCuePin')) {
    $('preCaseCuePin').onclick = async () => {
      const cue = state?.preCaseCue;
      const s = state?.current;
      const pad = $('jotting');
      if (!cue || !pad) return;
      const line = `FOCUS CUE (${cue.focusTag || 'Habit'}): ${cue.headline} — ${cue.target}`;
      if (!pad.value.includes(cue.headline)) {
        pad.value = pad.value.trim() ? `${line}\n\n${pad.value}` : line + '\n\n';
        if (s?.id) call('prepNote', { id: s.id, value: pad.value }).catch(() => {});
      }
      const btn = $('preCaseCuePin');
      if (btn) { btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = 'Copy to My notes'; }, 1600); }
    };
  }

  // ---------- 4B. Plain-English Spoiler-Free AI Case Finder ----------
  let aiFindBusy = false;

  async function runAiCaseFinder(){
    const q = ($('libsearch')?.value || '').trim();
    const panel = $('libAiResults');
    if (!panel) return;
    if (q.length < 3) {
      panel.replaceChildren();
      panel.append(node('p', 'Type what you want to practise in the search box first — e.g. “angry telephone case testing safety-netting”.'));
      panel.hidden = false;
      $('libsearch')?.focus();
      return;
    }
    if (aiFindBusy) return;
    aiFindBusy = true;
    const btn = $('libAiFindBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Matching…'; }
    try {
      const res = await call('aiFindCases', { query: q });
      const matches = Array.isArray(res?.matches) ? res.matches : [];
      const byFile = new Map((state?.allCatalog || []).map(c => [c.file, c]));
      panel.replaceChildren();
      const head = node('div', '');
      head.className = 'ai-match-head';
      head.append(node('strong', `AI matches for “${q}” (spoiler-free · mocks excluded)`));
      const closeBtn = node('button', '×');
      closeBtn.type = 'button';
      closeBtn.className = 'quiet';
      closeBtn.setAttribute('aria-label', 'Dismiss AI matches');
      closeBtn.onclick = () => { panel.hidden = true; };
      head.append(closeBtn);
      panel.append(head);
      if (!matches.length) {
        const empty = node('p', 'No matching non-mock training stations found. Try broadening your description.');
        empty.className = 'meta';
        panel.append(empty);
      } else {
        const blocked = ['live', 'paused'].includes(state?.current?.stage);
        for (const m of matches) {
          const c = byFile.get(m.file);
          if (!c || c.plan?.mock) continue;
          const row = node('div', '');
          row.className = 'ai-match-row';
          const info = node('div', '');
          const title = node('strong', showTopics ? (c.topic || stationLabel(c)) : stationLabel(c));
          const meta = node('p', `${c.telephone ? 'Telephone' : 'Video'}${c.group ? ' · ' + c.group : ''} — ${m.reason}`);
          meta.className = 'meta';
          info.append(title, meta);
          const openBtn = node('button', 'Open brief');
          openBtn.type = 'button';
          openBtn.className = 'primary';
          openBtn.disabled = blocked;
          openBtn.onclick = async () => {
            if (state?.current?.stage === 'brief' && state.current.file !== c.file && !confirm('Replace your open briefing?')) return;
            await openBrief(c);
          };
          row.append(info, openBtn);
          panel.append(row);
        }
      }
      panel.hidden = false;
    } catch (e) {
      warn(e.message || 'Could not match stations with AI.');
    } finally {
      aiFindBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'AI match'; }
    }
  }

  if ($('libAiFindBtn')) $('libAiFindBtn').onclick = runAiCaseFinder;

  // ---------- Unified Render Hook ----------
  function onRender(st){
    if (!st) return;
    renderRxMeta(st);
    renderPreCaseCue(st);
    const s = st.current;
    if (s?.id !== radarStationId) {
      radarStationId = s?.id || null;
      radarFired = new Set();
      applyRadarData(st.liveRadar || null);
    } else if (st.liveRadar && (!radarData || st.liveRadar.updatedAt > (radarData.updatedAt || 0))) {
      applyRadarData(st.liveRadar);
    }
    const sayBtn = $('sayItBetterBtn');
    if (sayBtn) {
      sayBtn.hidden = !(s && s.stage === 'ended' && window.studio?.isWeb && Array.isArray(s.turns) && s.turns.some(t => t.role === 'doctor'));
    }
    if (microStationId && s?.id !== microStationId) closeMicroDrill();
    if (tab !== 'practice' && microMic) stopMicroMic();
  }

  window.coachUI = {
    onRender,
    syncRadarVisibility,
    renderPreCaseCue,
    onLiveTick,
    openRxDrill,
  };
})();
