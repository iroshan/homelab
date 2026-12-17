// Classic script loaded after ui.js and coach-ui.js.
// Voice-first SCA Explanation Tutor inside the top-level Drills tab (/drills).

(function(){
  let subTab = 'explanations'; // 'explanations' | 'prescribing'
  let mode = 'spoken'; // 'spoken' | 'sprint' | 'phrasebook' | 'import'
  let catalogLoaded = false;
  let catalogLoading = false;
  let cards = [];
  let categories = [];
  let deck = {};
  let stats = { total: 0, due: 0, solid: 0, shaky: 0, unseen: 0 };
  let hasCustom = false;

  let activeCard = null;
  let activeCue = '';
  let activePushback = '';
  let activeRound = 1;
  let lastGrade = null;

  let sprintQueue = [];
  let sprintIndex = 0;
  let sprintResults = [];

  let busy = false;
  let expMic = null;
  let expAudio = null;
  let audioVersion = 0;
  let timerHandle = null;
  let elapsedSec = 0;
  let pendingStt = 0;
  let gradeAfterStt = false;
  let micSegments = [];
  let expSearchQuery = '';

  function masteryOf(cardId){
    const e = deck?.[cardId];
    if (!e || !e.reviews) return 'unseen';
    if ((e.dueAt || 0) <= Date.now()) return 'due';
    if ((e.streak || 0) >= 1) return 'solid';
    return 'shaky';
  }

  function filteredCards(){
    const cat = $('expCategory')?.value || 'all';
    const filt = $('expFilter')?.value || 'all';
    const q = expSearchQuery.trim().toLowerCase();
    const list = cards.filter(c => {
      if (cat !== 'all' && c.category !== cat) return false;
      const st = masteryOf(c.id);
      if (filt !== 'all' && st !== filt) return false;
      if (q) {
        const hay = `${c.title} ${c.category} ${c.explanation} ${c.managementLine || ''} ${(c.exactPhrases || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const prio = c => {
      const e = deck?.[c.id];
      const st = masteryOf(c.id);
      if (st === 'due' && (e?.misses || 0) > 0) return 0;
      if (st === 'due') return 1;
      if (st === 'unseen') return 2;
      if (st === 'shaky') return 3;
      return 4;
    };
    const idxMap = new Map(cards.map((c, i) => [c.id, i]));
    list.sort((a, b) => {
      const pa = prio(a), pb = prio(b);
      if (pa !== pb) return pa - pb;
      const ta = deck?.[a.id]?.lastReviewedAt || 0;
      const tb = deck?.[b.id]?.lastReviewedAt || 0;
      if (ta !== tb) return ta - tb;
      return (idxMap.get(a.id) ?? 0) - (idxMap.get(b.id) ?? 0);
    });
    return list;
  }

  function drillableCards(){
    const list = filteredCards();
    const filt = $('expFilter')?.value || 'all';
    if (filt !== 'all' || expSearchQuery.trim()) return list;
    return list.filter(c => {
      const st = masteryOf(c.id);
      return st === 'due' || st === 'unseen';
    });
  }

  function preferredVoice(){
    const v = $('sampleVoice')?.value || state?.voiceChoice || 'bf_emma';
    return v && v !== 'auto' ? v : 'bf_emma';
  }

  function stopAudio(){
    audioVersion++;
    if (expAudio) {
      try { expAudio.pause(); expAudio.src = ''; } catch {}
      expAudio = null;
    }
    if ($('expStopAudioBtn')) $('expStopAudioBtn').hidden = true;
  }

  function stopTimer(){
    if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
  }

  function resetTimerUI(){
    stopTimer();
    elapsedSec = 0;
    const t = $('expTimer');
    const bar = $('expTimerBar');
    if (t) { t.textContent = '00:45'; t.classList.remove('warn', 'over'); }
    if (bar) { bar.style.width = '0%'; bar.classList.remove('warn', 'over'); }
  }

  function startTimer(){
    resetTimerUI();
    const t = $('expTimer');
    const bar = $('expTimerBar');
    timerHandle = setInterval(() => {
      elapsedSec++;
      const rem = Math.max(0, 45 - elapsedSec);
      if (t) {
        t.textContent = elapsedSec <= 45
          ? '00:' + String(rem).padStart(2, '0')
          : '+' + String(elapsedSec - 45).padStart(2, '0') + 's';
        t.classList.toggle('warn', elapsedSec >= 35 && elapsedSec <= 45);
        t.classList.toggle('over', elapsedSec > 45);
      }
      if (bar) {
        bar.style.width = Math.min(100, Math.round((elapsedSec / 45) * 100)) + '%';
        bar.classList.toggle('warn', elapsedSec >= 35 && elapsedSec <= 45);
        bar.classList.toggle('over', elapsedSec > 45);
      }
    }, 1000);
  }

  function stopMicOnly(){
    if (expMic) {
      try { expMic.close(); } catch {}
      expMic = null;
    }
    if (directRec) {
      const r = directRec;
      directRec = null;
      try { if (r.recorder && r.recorder.state !== 'inactive') r.recorder.stop(); } catch {}
      try { r.stream?.getTracks?.().forEach(t => t.stop()); } catch {}
      try { if (r.raf) cancelAnimationFrame(r.raf); } catch {}
      try { r.ctx?.close?.(); } catch {}
    }
    stopTimer();
    if ($('expMicMeter')) $('expMicMeter').style.width = '0%';
    if ($('expMicBtn')) {
      $('expMicBtn').textContent = 'Speak explanation';
      $('expMicBtn').classList.remove('ctrl-warn');
      $('expMicBtn').classList.add('primary');
    }
  }

  function stopVoice(){
    gradeAfterStt = false;
    stopAudio();
    stopMicOnly();
  }

  async function speakText(text, onDone){
    const clean = String(text || '').trim();
    if (!clean) { onDone?.(); return; }
    stopAudio();
    const myVer = audioVersion;
    if ($('expStopAudioBtn')) $('expStopAudioBtn').hidden = false;
    try {
      const wav = await call('speak', { text: clean, voice: preferredVoice(), preview: true });
      if (myVer !== audioVersion || !wav) {
        if (myVer === audioVersion && $('expStopAudioBtn')) $('expStopAudioBtn').hidden = true;
        onDone?.();
        return;
      }
      const audio = new Audio(wav.startsWith('data:') ? wav : 'data:audio/wav;base64,' + wav);
      expAudio = audio;
      audio.onended = () => {
        if (expAudio === audio) expAudio = null;
        if (myVer === audioVersion) {
          if ($('expStopAudioBtn')) $('expStopAudioBtn').hidden = true;
          onDone?.();
        }
      };
      audio.onerror = () => {
        if (expAudio === audio) expAudio = null;
        if (myVer === audioVersion && $('expStopAudioBtn')) $('expStopAudioBtn').hidden = true;
      };
      await audio.play();
    } catch {
      if (myVer === audioVersion && $('expStopAudioBtn')) $('expStopAudioBtn').hidden = true;
    }
  }

  function renderStats(st){
    const total = st ? Number(st.explainBankCount || stats.total || 0) : stats.total;
    const due = st ? Number(st.explainDueCount || 0) : stats.due;
    const solid = st ? Number(st.explainSolidCount || 0) : stats.solid;

    const badge = $('explainTabBadge');
    if (badge) {
      badge.hidden = !due;
      badge.textContent = String(due);
    }
    const quickMeta = $('openExplainDrillMeta');
    if (quickMeta) {
      quickMeta.textContent = due
        ? `${due} due · ${solid}/${total} solid · Spoken 45s drills`
        : `${total || 85} topics · Spoken plain-English drills`;
    }
    if ($('expStatBank')) $('expStatBank').textContent = `${total} topics`;
    if ($('expStatDue')) {
      $('expStatDue').hidden = !due;
      $('expStatDue').textContent = `${due} due`;
    }
    if ($('expStatSolid')) {
      $('expStatSolid').hidden = !solid;
      $('expStatSolid').textContent = `${solid} solid`;
    }
    if ($('expImportDeleteBtn')) $('expImportDeleteBtn').hidden = !hasCustom;
  }

  function renderCategorySelect(){
    const sel = $('expCategory');
    if (!sel) return;
    const prev = sel.value || 'all';
    sel.replaceChildren();
    const allOpt = node('option', `All specialties (${cards.length})`);
    allOpt.value = 'all';
    sel.append(allOpt);
    for (const cat of categories) {
      const n = cards.filter(c => c.category === cat).length;
      const o = node('option', `${cat} (${n})`);
      o.value = cat;
      sel.append(o);
    }
    sel.value = categories.includes(prev) ? prev : 'all';
  }

  function applyCatalog(res){
    cards = Array.isArray(res?.cards) ? res.cards : [];
    categories = Array.isArray(res?.categories) ? res.categories : [];
    deck = res?.deck && typeof res.deck === 'object' ? res.deck : {};
    stats = res?.stats || { total: cards.length, due: 0, solid: 0, shaky: 0, unseen: cards.length };
    hasCustom = Boolean(res?.hasCustom);
    catalogLoaded = true;
    renderCategorySelect();
    renderStats({ explainBankCount: stats.total, explainDueCount: stats.due, explainSolidCount: stats.solid });
    if (mode === 'phrasebook') renderPhrasebook();
    else if ((mode === 'spoken' || mode === 'sprint') && !activeCard && cards.length) {
      loadCard(drillableCards()[0] || filteredCards()[0] || cards[0], { autoSpeak: false });
    }
  }

  async function ensureCatalog(force = false){
    if ((catalogLoaded && !force) || catalogLoading) return;
    catalogLoading = true;
    try {
      const res = await call('explainCatalog', {});
      applyCatalog(res);
    } catch (e) {
      warn(e.message || 'Could not load explanation bank.');
    } finally {
      catalogLoading = false;
    }
  }

  function renderModelBox(card){
    if (!card) return;
    $('expModelText').textContent = card.explanation || '';
    const mgmtRow = $('expMgmtRow');
    if (mgmtRow) {
      mgmtRow.hidden = !card.managementLine;
      $('expMgmtText').textContent = card.managementLine || '';
    }
    const wrap = $('expPhrasesWrap');
    const list = $('expPhrasesList');
    if (wrap && list) {
      list.replaceChildren();
      const phrases = Array.isArray(card.exactPhrases) ? card.exactPhrases : [];
      wrap.hidden = !phrases.length;
      for (const phrase of phrases) {
        const row = node('div', '');
        row.className = 'exp-phrase-item';
        const span = node('span', '“' + phrase + '”');
        const playBtn = node('button', '▶ Hear');
        playBtn.type = 'button';
        playBtn.className = 'quiet exp-hear-btn';
        playBtn.onclick = () => speakText(phrase);
        row.append(span, playBtn);
        list.append(row);
      }
    }
  }

  function loadCard(card, { autoSpeak = true, round = 1, customCue = null } = {}){
    if (!card) return;
    stopVoice();
    activeCard = card;
    activeRound = round;
    activeCue = customCue || (round === 2 ? (card.pushbackCue || '') : (card.patientCue || ''));
    if (round === 1) activePushback = card.pushbackCue || '';
    lastGrade = null;
    micSegments = [];
    pendingStt = 0;
    gradeAfterStt = false;
    resetTimerUI();

    $('expStage').hidden = false;
    $('expSprintSummary').hidden = true;
    $('expTopicTitle').textContent = card.title;
    $('expCategoryPill').textContent = card.category;

    const srcPill = $('expSourcePill');
    if (srcPill) {
      srcPill.textContent = card.source === 'custom' ? 'Custom' : card.source === 'generated' ? 'Case bank' : 'Curated';
      srcPill.className = 'pill ' + (card.source === 'custom' ? 'warn' : 'video');
    }
    const m = masteryOf(card.id);
    const mPill = $('expMasteryPill');
    if (mPill) {
      mPill.textContent = m === 'due' ? 'Due' : m === 'solid' ? 'Solid' : m === 'shaky' ? 'Shaky' : 'New';
      mPill.className = 'pill ' + (m === 'due' ? 'safety' : m === 'solid' ? 'done' : m === 'shaky' ? 'warn' : '');
    }
    $('expRoundPill').textContent = round === 2 ? 'Round 2 · Pushback' : 'Round 1 · Explain';
    const sc = $('expSprintCounter');
    if (sc) {
      sc.hidden = mode !== 'sprint' || !sprintQueue.length;
      if (!sc.hidden) sc.textContent = `Sprint ${sprintIndex + 1} of ${sprintQueue.length}`;
    }

    if ($('expContextText')) $('expContextText').textContent = card.context || '';
    if ($('expContextBox')) $('expContextBox').hidden = !card.context;
    $('expCueText').textContent = '“' + activeCue + '”';
    $('expInput').value = '';
    $('expResult').hidden = true;
    $('expRevealBox').hidden = true;
    $('expPushbackBtn').hidden = true;
    $('expVoiceStatus').textContent = 'Tap “Speak explanation” — pauses won’t cut you off until you tap Finish & Grade.';
    renderModelBox(card);

    if (autoSpeak && $('expSpeakCue')?.checked) {
      speakText(activeCue, () => {
        if ($('expHandsFree')?.checked && tab === 'drills' && subTab === 'explanations' && !expMic && !directRec && !busy) {
          startSpeaking();
        }
      });
    }
  }

  let directRec = null;

  function useDirectVoiceMode(){
    return Boolean($('expDirectVoice')?.checked && typeof MediaRecorder === 'function' && (state?.hasVertex || state?.hasGeminiKey));
  }

  async function startSpeaking(){
    if (busy || !activeCard) return;
    stopAudio();
    if (useDirectVoiceMode()) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(m => MediaRecorder.isTypeSupported?.(m)) || '';
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
        const chunks = [];
        recorder.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const dataArr = new Uint8Array(analyser.frequencyBinCount);
        const stateObj = { recorder, stream, chunks, ctx, raf: 0, mimeType: recorder.mimeType || mimeType || 'audio/webm' };
        const tickMeter = () => {
          if (directRec !== stateObj) return;
          analyser.getByteTimeDomainData(dataArr);
          let sum = 0;
          for (let i = 0; i < dataArr.length; i++) { const v = (dataArr[i] - 128) / 128; sum += v * v; }
          const rms = Math.sqrt(sum / dataArr.length);
          const meter = $('expMicMeter');
          if (meter) meter.style.width = Math.min(100, Math.round(rms * 650)) + '%';
          stateObj.raf = requestAnimationFrame(tickMeter);
        };
        directRec = stateObj;
        recorder.start(250);
        tickMeter();
        startTimer();
        $('expMicBtn').textContent = 'Finish & Grade';
        $('expMicBtn').classList.remove('primary');
        $('expMicBtn').classList.add('ctrl-warn');
        $('expVoiceStatus').textContent = 'Recording directly for Gemini tone + content grading — tap “Finish & Grade” when done.';
        return;
      } catch (e) {
        warn(e.message || 'Could not open microphone.');
        return;
      }
    }
    if (typeof LaptopMic !== 'function') {
      warn('Microphone capture is not available in this browser.');
      return;
    }
    micSegments = [];
    const existing = ($('expInput')?.value || '').trim();
    if (existing) micSegments.push(existing);
    pendingStt = 0;
    gradeAfterStt = false;
    const stt = $('tutorStt')?.value || 'google';

    const device = new LaptopMic(
      () => !busy && tab === 'drills' && subTab === 'explanations' && !$('expStage')?.hidden,
      () => Boolean(expAudio),
      () => {
        if ($('expVoiceStatus')) $('expVoiceStatus').textContent = 'Listening — speak your plain-English explanation…';
      },
      async data => {
        if (!data) return;
        pendingStt++;
        if ($('expVoiceStatus')) $('expVoiceStatus').textContent = 'Transcribing…';
        try {
          const heard = await call('listen', { data, backend: stt, source: 'tutor' });
          if (heard && heard.trim()) {
            micSegments.push(heard.trim());
            $('expInput').value = micSegments.join(' ').trim();
          }
        } catch (e) {
          warn(e.message || 'Could not transcribe speech.');
        } finally {
          pendingStt = Math.max(0, pendingStt - 1);
          const autoGrade = Boolean($('expAutoGrade')?.checked);
          if ((gradeAfterStt || autoGrade) && pendingStt === 0) {
            gradeAfterStt = false;
            stopMicOnly();
            const text = ($('expInput')?.value || '').trim();
            if (text) await gradeCurrent(text);
          } else if (expMic === device && $('expVoiceStatus')) {
            $('expVoiceStatus').textContent = 'Listening — tap “Finish & Grade” when done.';
          }
        }
      },
      rms => {
        const meter = $('expMicMeter');
        if (meter) meter.style.width = Math.min(100, Math.round(rms * 650)) + '%';
      }
    );

    try {
      await device.open();
      expMic = device;
      startTimer();
      $('expMicBtn').textContent = 'Finish & Grade';
      $('expMicBtn').classList.remove('primary');
      $('expMicBtn').classList.add('ctrl-warn');
      $('expVoiceStatus').textContent = 'Listening — speak naturally, then tap “Finish & Grade”.';
    } catch (e) {
      warn(e.message || 'Could not open microphone.');
    }
  }

  async function finishSpeakingAndGrade(){
    if (directRec) {
      const rec = directRec;
      const capturedDuration = elapsedSec;
      directRec = null;
      try { if (rec.raf) cancelAnimationFrame(rec.raf); } catch {}
      try { rec.ctx?.close?.(); } catch {}
      const blob = await new Promise(resolve => {
        const done = () => resolve(new Blob(rec.chunks, { type: rec.mimeType || 'audio/webm' }));
        if (rec.recorder.state === 'inactive') return done();
        rec.recorder.onstop = done;
        try { rec.recorder.stop(); } catch { done(); }
      });
      try { rec.stream?.getTracks?.().forEach(t => t.stop()); } catch {}
      stopMicOnly();
      elapsedSec = capturedDuration;
      if (!blob || blob.size < 500) {
        $('expVoiceStatus').textContent = 'No speech captured — try speaking again or type below.';
        return;
      }
      const audioBase64 = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || '').split(',')[1] || '');
        fr.onerror = () => reject(Error('Could not read recorded audio.'));
        fr.readAsDataURL(blob);
      });
      await gradeDirectAudio(audioBase64, rec.mimeType || 'audio/webm', capturedDuration);
      return;
    }
    const flushed = expMic?.flushNow?.();
    const capturedDuration = elapsedSec;
    stopMicOnly();
    elapsedSec = capturedDuration;
    if (flushed || pendingStt > 0) {
      gradeAfterStt = true;
      $('expVoiceStatus').textContent = 'Finishing transcription…';
      return;
    }
    const text = ($('expInput')?.value || '').trim();
    if (text) await gradeCurrent(text);
    else $('expVoiceStatus').textContent = 'No speech captured — try speaking again or type below.';
  }

  async function gradeDirectAudio(audioBase64, audioMimeType, capturedDuration){
    if (!activeCard || !audioBase64 || busy) return;
    stopVoice();
    busy = true;
    const btn = $('expGradeBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Grading voice…'; }
    $('expVoiceStatus').textContent = 'Gemini is listening to your explanation (tone + content)…';
    try {
      const durationSec = capturedDuration > 0 ? capturedDuration : null;
      const res = await call('explainGrade', {
        card: activeCard,
        patientCue: activeCue,
        audioBase64,
        audioMimeType,
        round: activeRound,
        durationSec,
      });
      const g = res?.result;
      if (!g) throw Error('No feedback returned.');
      if (g.transcript && $('expInput')) $('expInput').value = g.transcript;
      lastGrade = { ...g, durationSec };
      renderGradeResult(g, durationSec);
      if ($('expSpeakFeedback')?.checked && g.spokenSummary) {
        speakText(g.spokenSummary);
      }
    } catch (e) {
      warn(e.message || 'Could not grade spoken explanation.');
      revealModelOnly();
    } finally {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Grade explanation'; }
      $('expVoiceStatus').textContent = 'Review feedback below, try Round 2 pushback, or rate to move on.';
    }
  }

  async function gradeCurrent(rawText){
    const text = String(rawText || '').trim();
    if (!activeCard || !text || busy) return;
    stopVoice();
    busy = true;
    const btn = $('expGradeBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Grading…'; }
    $('expVoiceStatus').textContent = 'Grading your explanation…';
    try {
      const durationSec = elapsedSec > 0 ? elapsedSec : null;
      const res = await call('explainGrade', {
        card: activeCard,
        patientCue: activeCue,
        response: text,
        round: activeRound,
        durationSec,
      });
      const g = res?.result;
      if (!g) throw Error('No feedback returned.');
      lastGrade = { ...g, durationSec };
      renderGradeResult(g, durationSec);
      if ($('expSpeakFeedback')?.checked && g.spokenSummary) {
        speakText(g.spokenSummary);
      }
    } catch (e) {
      warn(e.message || 'Could not grade explanation.');
      revealModelOnly();
    } finally {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Grade explanation'; }
      $('expVoiceStatus').textContent = 'Review feedback below, try Round 2 pushback, or rate to move on.';
    }
  }

  function renderGradeResult(g, durationSec){
    const resBox = $('expResult');
    resBox.hidden = false;
    $('expRevealBox').hidden = false;

    const vLabel = g.verdict === 'nailed' ? 'Nailed it' : g.verdict === 'retry' ? 'Needs another pass' : 'Almost there';
    const vPill = $('expVerdict');
    vPill.textContent = vLabel;
    vPill.className = 'pill ' + (g.verdict === 'nailed' ? 'done' : g.verdict === 'retry' ? 'safety' : 'warn');

    const words = ($('expInput')?.value || '').trim().split(/\s+/).filter(Boolean).length;
    const paceBits = [];
    if (durationSec) paceBits.push(`${durationSec}s`);
    if (words) paceBits.push(`${words} words`);
    if (g.paceNote) paceBits.push(g.paceNote);
    $('expPaceNote').textContent = paceBits.join(' · ');

    $('expCoachNote').textContent = g.coachNote || '';
    const dBox = $('expDeliveryNote');
    if (dBox) {
      dBox.replaceChildren();
      if (g.deliveryNote) {
        dBox.hidden = false;
        const lbl = node('span', 'Voice & delivery: ');
        lbl.className = 'micro-lbl';
        dBox.append(lbl, document.createTextNode(g.deliveryNote));
      } else {
        dBox.hidden = true;
      }
    }

    const ul = $('expChecklist');
    ul.replaceChildren();
    for (const row of g.checklist || []) {
      const li = node('li', (row.hit ? '✓ ' : '○ ') + row.item);
      li.className = row.hit ? 'hit' : 'miss';
      ul.append(li);
    }

    const jBox = $('expJargonBox');
    jBox.replaceChildren();
    if (Array.isArray(g.jargonFound) && g.jargonFound.length) {
      jBox.hidden = false;
      jBox.append(node('strong', 'Jargon spotted: '));
      for (const j of g.jargonFound) {
        const chip = node('span', j.plainSwap ? `${j.term} → ${j.plainSwap}` : j.term);
        chip.className = 'pill warn';
        jBox.append(chip);
      }
    } else {
      jBox.hidden = true;
    }

    const pbBtn = $('expPushbackBtn');
    const nextPb = g.followUpCue || activePushback;
    if (pbBtn) {
      pbBtn.hidden = !(activeRound === 1 && nextPb);
      pbBtn.onclick = () => {
        loadCard(activeCard, { autoSpeak: true, round: 2, customCue: nextPb });
      };
    }
  }

  function revealModelOnly(){
    if (!activeCard) return;
    $('expResult').hidden = false;
    $('expVerdict').textContent = 'Self-check (£0)';
    $('expVerdict').className = 'pill video';
    $('expPaceNote').textContent = '';
    $('expCoachNote').textContent = 'Compare what you said out loud with the curated plain-English phrasing below.';
    $('expChecklist').replaceChildren();
    $('expJargonBox').hidden = true;
    $('expRevealBox').hidden = false;
    const pbBtn = $('expPushbackBtn');
    if (pbBtn) {
      pbBtn.hidden = !(activeRound === 1 && activePushback);
      pbBtn.onclick = () => loadCard(activeCard, { autoSpeak: true, round: 2, customCue: activePushback });
    }
  }

  async function recordOutcome(cardId, outcome, advance = true){
    if (!cardId) return;
    try {
      const res = await call('explainRecord', {
        cardId,
        outcome,
        meta: lastGrade ? { verdict: lastGrade.verdict, durationSec: lastGrade.durationSec, jargonFound: lastGrade.jargonFound } : {},
      });
      if (res?.entry) deck[cardId] = res.entry;
      if (res?.stats) {
        stats = res.stats;
        if (state) {
          state.explainBankCount = stats.total;
          state.explainDueCount = stats.due;
          state.explainSolidCount = stats.solid;
        }
        renderStats({ explainBankCount: stats.total, explainDueCount: stats.due, explainSolidCount: stats.solid });
      }
    } catch (e) {
      warn(e.message || 'Could not save review progress.');
    }

    if (!advance) {
      if (mode === 'phrasebook') renderPhrasebook();
      return;
    }

    if (mode === 'sprint') {
      sprintResults.push({ card: activeCard, outcome });
      sprintIndex++;
      if (sprintIndex < sprintQueue.length) {
        loadCard(sprintQueue[sprintIndex], { autoSpeak: true });
      } else {
        renderSprintSummary();
      }
      return;
    }

    const pool = drillableCards();
    const next = pool.find(c => c.id !== cardId) || pool[0];
    if (next) {
      loadCard(next, { autoSpeak: true });
    } else {
      const msg = 'All matching topics are scheduled for tomorrow or later. Switch specialty or select Shaky/Solid in Mastery to review early.';
      if ($('expVoiceStatus')) $('expVoiceStatus').textContent = msg;
      warn(msg);
    }
  }

  function renderSprintSummary(){
    stopVoice();
    $('expStage').hidden = true;
    const box = $('expSprintSummary');
    box.hidden = false;
    box.replaceChildren();
    const solidN = sprintResults.filter(r => r.outcome === 'solid').length;
    const shakyN = sprintResults.filter(r => r.outcome === 'shaky').length;
    const missedCards = sprintResults.filter(r => r.outcome === 'missed').map(r => r.card).filter(Boolean);
    box.append(node('strong', `5-Topic Sprint complete · ${solidN}/${sprintResults.length} solid`));
    let summaryText = 'Every topic rated solid — spaced repetition updated.';
    if (missedCards.length && shakyN) {
      summaryText = `${shakyN} shaky (back tomorrow) · ${missedCards.length} missed (re-queued now).`;
    } else if (missedCards.length) {
      summaryText = `${missedCards.length} missed topic${missedCards.length === 1 ? '' : 's'} re-queued for immediate retry.`;
    } else if (shakyN) {
      summaryText = `${shakyN} shaky topic${shakyN === 1 ? '' : 's'} scheduled for tomorrow — spaced repetition updated.`;
    }
    const p = node('p', summaryText);
    p.className = 'meta';
    box.append(p);
    const acts = node('div', '');
    acts.className = 'actions';
    if (missedCards.length) {
      const retryBtn = node('button', `Re-drill ${missedCards.length} missed`);
      retryBtn.type = 'button';
      retryBtn.className = 'primary';
      retryBtn.onclick = () => {
        sprintQueue = missedCards;
        sprintIndex = 0;
        sprintResults = [];
        loadCard(sprintQueue[0], { autoSpeak: true });
      };
      acts.append(retryBtn);
    }
    const newBtn = node('button', 'Start new 5-topic sprint');
    newBtn.type = 'button';
    newBtn.className = missedCards.length ? 'quiet' : 'primary';
    newBtn.onclick = startSprint;
    acts.append(newBtn);
    box.append(acts);
  }

  function startSprint(){
    const q = drillableCards().slice(0, 5);
    if (!q.length) {
      if (filteredCards().length) {
        warn('All matching topics are scheduled for tomorrow or later. Switch specialty or select Shaky/Solid in Mastery to review early.');
      } else {
        warn('No matching explanation topics found for the current filters.');
      }
      return;
    }
    sprintQueue = q;
    sprintIndex = 0;
    sprintResults = [];
    loadCard(sprintQueue[0], { autoSpeak: true });
  }

  function renderPhrasebook(){
    const list = filteredCards();
    $('expBookCount').textContent = `${list.length} of ${cards.length} topics shown · £0 self-drill mode`;
    const host = $('expBookList');
    host.replaceChildren();
    if (!list.length) {
      const empty = node('p', 'No matching explanation topics.');
      empty.className = 'meta';
      host.append(empty);
      return;
    }
    for (const c of list.slice(0, 120)) {
      const det = document.createElement('details');
      det.className = 'card exp-book-card';
      const sum = document.createElement('summary');
      sum.className = 'exp-book-summary';
      const title = node('strong', c.title);
      const meta = node('span', c.category);
      meta.className = 'meta';
      const st = masteryOf(c.id);
      const pill = node('span', st === 'due' ? 'Due' : st === 'solid' ? 'Solid' : st === 'shaky' ? 'Shaky' : 'New');
      pill.className = 'pill ' + (st === 'due' ? 'safety' : st === 'solid' ? 'done' : st === 'shaky' ? 'warn' : '');
      sum.append(title, meta, pill);

      const body = node('div', '');
      body.className = 'exp-book-body';
      if (c.context) {
        const ctxP = node('p', 'Context: ' + c.context);
        ctxP.className = 'meta';
        body.append(ctxP);
      }
      body.append(node('p', c.explanation));
      if (c.managementLine) {
        const ml = node('p', 'Key line: ' + c.managementLine);
        ml.className = 'meta';
        body.append(ml);
      }
      if (c.exactPhrases?.length) {
        const pl = node('div', '');
        pl.className = 'exp-phrases-list';
        for (const phrase of c.exactPhrases) {
          const r = node('div', '');
          r.className = 'exp-phrase-item';
          const s = node('span', '“' + phrase + '”');
          const b = node('button', '▶ Hear');
          b.type = 'button';
          b.className = 'quiet exp-hear-btn';
          b.onclick = () => speakText(phrase);
          r.append(s, b);
          pl.append(r);
        }
        body.append(pl);
      }
      const acts = node('div', '');
      acts.className = 'actions';
      const drillBtn = node('button', 'Drill aloud');
      drillBtn.type = 'button';
      drillBtn.className = 'primary';
      drillBtn.onclick = () => {
        setMode('spoken');
        loadCard(c, { autoSpeak: true });
      };
      const solidBtn = node('button', 'Solid (3d+)');
      solidBtn.type = 'button';
      solidBtn.className = 'quiet';
      solidBtn.onclick = () => recordOutcome(c.id, 'solid', false);
      const shakyBtn = node('button', 'Shaky (1d)');
      shakyBtn.type = 'button';
      shakyBtn.className = 'ctrl-warn';
      shakyBtn.onclick = () => recordOutcome(c.id, 'shaky', false);
      acts.append(drillBtn, solidBtn, shakyBtn);
      body.append(acts);
      det.append(sum, body);
      host.append(det);
    }
  }

  function setMode(next){
    stopVoice();
    mode = next;
    document.querySelectorAll('[data-expmode]').forEach(b => {
      b.classList.toggle('selected', b.dataset.expmode === mode);
    });
    const isImport = mode === 'import';
    const isBook = mode === 'phrasebook';
    if ($('expFilterBar')) $('expFilterBar').hidden = isImport;
    if (isImport) {
      if ($('expSearchWrap')) $('expSearchWrap').hidden = true;
      if ($('expSearchToggle')) $('expSearchToggle').setAttribute('aria-expanded', 'false');
      if ($('expSearch')) $('expSearch').readOnly = true;
    }
    if ($('expVoiceOpts')) $('expVoiceOpts').hidden = isImport || isBook;
    if ($('expStage')) $('expStage').hidden = isImport || isBook || !activeCard;
    if ($('expSprintSummary')) $('expSprintSummary').hidden = true;
    if ($('expPhrasebook')) $('expPhrasebook').hidden = !isBook;
    if ($('expImportPane')) $('expImportPane').hidden = !isImport;

    if (mode === 'sprint') startSprint();
    else if (mode === 'phrasebook') renderPhrasebook();
    else if (mode === 'spoken' && !activeCard && cards.length) {
      loadCard(drillableCards()[0] || filteredCards()[0] || cards[0], { autoSpeak: false });
    }
  }

  function setSubTab(next, opts = {}){
    subTab = next === 'prescribing' ? 'prescribing' : 'explanations';
    if (subTab !== 'explanations') stopVoice();
    const isExp = subTab === 'explanations';
    if ($('drillPaneExplain')) $('drillPaneExplain').hidden = !isExp;
    if ($('drillPaneRx')) $('drillPaneRx').hidden = isExp;
    if ($('drillTabExplain')) {
      $('drillTabExplain').classList.toggle('selected', isExp);
      $('drillTabExplain').setAttribute('aria-selected', isExp ? 'true' : 'false');
    }
    if ($('drillTabRx')) {
      $('drillTabRx').classList.toggle('selected', !isExp);
      $('drillTabRx').setAttribute('aria-selected', !isExp ? 'true' : 'false');
    }
    if (!opts.fromRoute && tab === 'drills') {
      syncUrl(currentUrl(), false);
    }
    if (isExp) ensureCatalog();
  }

  function currentUrl(){
    return subTab === 'prescribing' ? '/drills/prescribing' : '/drills';
  }

  function openExplainDrill(){
    showTab('drills');
    setSubTab('explanations');
  }

  // ---------- Event Wiring ----------
  if ($('openExplainDrillBtn')) $('openExplainDrillBtn').onclick = openExplainDrill;
  if ($('drillTabExplain')) $('drillTabExplain').onclick = () => setSubTab('explanations');
  if ($('drillTabRx')) $('drillTabRx').onclick = () => setSubTab('prescribing');
  document.querySelectorAll('[data-expmode]').forEach(b => {
    b.onclick = () => setMode(b.dataset.expmode);
  });

  if ($('expCategory')) $('expCategory').onchange = () => {
    if (mode === 'phrasebook') renderPhrasebook();
    else if (mode === 'spoken') {
      const next = drillableCards()[0];
      if (next) loadCard(next, { autoSpeak: false });
      else if (filteredCards().length) warn('All topics in this specialty are scheduled for tomorrow or later. Select Shaky or Solid in Mastery to review early.');
      else warn('No matching explanation topics.');
    }
  };
  if ($('expFilter')) $('expFilter').onchange = () => {
    if (mode === 'phrasebook') renderPhrasebook();
    else if (mode === 'spoken') {
      const next = drillableCards()[0];
      if (next) loadCard(next, { autoSpeak: false });
      else if (filteredCards().length) warn('All matching topics are scheduled for tomorrow or later. Select Shaky or Solid in Mastery to review early.');
      else warn('No matching explanation topics.');
    }
  };
  function openExpSearch(){
    const wrap = $('expSearchWrap');
    const input = $('expSearch');
    const toggle = $('expSearchToggle');
    if (!wrap || !input) return;
    wrap.hidden = false;
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    if (input.value !== expSearchQuery) input.value = expSearchQuery;
    input.readOnly = false;
    input.focus();
  }

  function closeExpSearch({ clear = true, restoreFocus = false } = {}){
    const wrap = $('expSearchWrap');
    const input = $('expSearch');
    const toggle = $('expSearchToggle');
    const hadQuery = Boolean(expSearchQuery);
    if (clear) {
      expSearchQuery = '';
      if (input) input.value = '';
    }
    if (input) input.readOnly = true;
    if (wrap) wrap.hidden = true;
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    if (hadQuery && mode === 'phrasebook') renderPhrasebook();
    if (restoreFocus && toggle) toggle.focus();
  }

  if ($('expSearchToggle')) {
    $('expSearchToggle').onclick = () => {
      if ($('expSearchWrap')?.hidden) openExpSearch();
      else closeExpSearch({ clear: true, restoreFocus: false });
    };
  }
  if ($('expSearchClose')) {
    $('expSearchClose').onclick = () => closeExpSearch({ clear: true, restoreFocus: true });
  }
  const expSearchEl = $('expSearch');
  if (expSearchEl) {
    expSearchEl.onfocus = () => {
      if (expSearchEl.value !== expSearchQuery) expSearchEl.value = expSearchQuery;
      expSearchEl.readOnly = false;
    };
    expSearchEl.onblur = () => {
      expSearchEl.readOnly = true;
      if (expSearchEl.value !== expSearchQuery) expSearchEl.value = expSearchQuery;
    };
    expSearchEl.oninput = () => {
      if (expSearchEl.readOnly || expSearchEl.matches(':autofill')) {
        expSearchEl.value = expSearchQuery;
        return;
      }
      expSearchQuery = expSearchEl.value;
      if (mode === 'phrasebook') renderPhrasebook();
    };
    expSearchEl.onkeydown = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeExpSearch({ clear: true, restoreFocus: true });
      } else if (e.key === 'Enter' && mode === 'spoken') {
        e.preventDefault();
        const next = filteredCards()[0];
        if (next) loadCard(next, { autoSpeak: false });
        else warn('No matching explanation topics.');
      }
    };
  }
  if ($('expNextBtn')) $('expNextBtn').onclick = () => {
    if (mode === 'sprint') { startSprint(); return; }
    const list = drillableCards();
    if (!list.length) {
      if (filteredCards().length) warn('All matching topics are scheduled for tomorrow or later. Select Shaky or Solid in Mastery to review early.');
      else warn('No matching explanation topics.');
      return;
    }
    const idx = activeCard ? list.findIndex(c => c.id === activeCard.id) : -1;
    const next = list[(idx + 1) % list.length];
    loadCard(next, { autoSpeak: true });
  };
  if ($('expSkipBtn')) $('expSkipBtn').onclick = () => $('expNextBtn')?.click();
  if ($('expReplayCueBtn')) $('expReplayCueBtn').onclick = () => speakText(activeCue);
  if ($('expStopAudioBtn')) $('expStopAudioBtn').onclick = stopAudio;

  if ($('expTwistBtn')) {
    $('expTwistBtn').onclick = async () => {
      if (!activeCard || busy) return;
      busy = true;
      const btn = $('expTwistBtn');
      btn.disabled = true;
      btn.textContent = 'Generating…';
      try {
        const persona = $('expTwistPersona')?.value || 'anxious';
        const res = await call('explainTwist', { card: activeCard, persona });
        if (res?.twist?.patientCue) {
          activeCue = res.twist.patientCue;
          activePushback = res.twist.pushbackCue || activePushback;
          $('expCueText').textContent = '“' + activeCue + '”';
          if ($('expSpeakCue')?.checked) speakText(activeCue);
        }
      } catch (e) {
        warn(e.message || 'Could not generate patient twist.');
      } finally {
        busy = false;
        btn.disabled = false;
        btn.textContent = 'New patient twist';
      }
    };
  }

  if ($('expMicBtn')) {
    $('expMicBtn').onclick = () => {
      if (expMic || directRec) finishSpeakingAndGrade();
      else startSpeaking();
    };
  }
  if ($('expForm')) {
    $('expForm').onsubmit = e => {
      e.preventDefault();
      gradeCurrent($('expInput')?.value || '');
    };
  }
  if ($('expRevealBtn')) $('expRevealBtn').onclick = revealModelOnly;
  document.querySelectorAll('[data-exp-rate]').forEach(b => {
    b.onclick = () => recordOutcome(activeCard?.id, b.dataset.expRate, true);
  });

  if ($('expImportFile')) {
    $('expImportFile').onchange = async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        $('expImportText').value = await f.text();
        $('expImportStatus').textContent = `Loaded ${f.name} — click Save custom pack to import.`;
      } catch {
        warn('Could not read file.');
      }
    };
  }
  if ($('expImportSaveBtn')) {
    $('expImportSaveBtn').onclick = async () => {
      const md = ($('expImportText')?.value || '').trim();
      if (!md) { warn('Paste or upload Markdown first.'); return; }
      const btn = $('expImportSaveBtn');
      btn.disabled = true;
      btn.textContent = 'Importing…';
      try {
        const res = await call('explainImport', { markdown: md, mode: $('expImportMode')?.value || 'append' });
        applyCatalog(res);
        $('expImportStatus').textContent = `Imported ${res.importedCount} explanation topic${res.importedCount === 1 ? '' : 's'}.`;
      } catch (e) {
        warn(e.message || 'Import failed.');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save custom pack';
      }
    };
  }
  if ($('expImportDeleteBtn')) {
    $('expImportDeleteBtn').onclick = async () => {
      try {
        const res = await call('explainDeleteCustom', {});
        applyCatalog(res);
        $('expImportStatus').textContent = 'Custom pack removed.';
      } catch (e) {
        warn(e.message || 'Could not remove custom pack.');
      }
    };
  }

  function onRender(st){
    if (!st) return;
    renderStats(st);
  }

  function onOpen(){
    setSubTab(subTab, { fromRoute: true });
    if (subTab === 'explanations') ensureCatalog();
  }

  window.explainUI = {
    onRender,
    onOpen,
    stopVoice,
    setSubTab,
    currentUrl,
    openExplainDrill,
  };
})();
