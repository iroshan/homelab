/** Debrief view, evidence navigation and retry state. This classic script
 * shares ui.js helpers. Define functions here and render only after boot.
 * Keep patient and doctor turn indices aligned with the saved transcript. */
let reviewId = null,
  moment = null,
  turnLink = null;
function resetReview(id) {
  if (id === reviewId) return;
  reviewId = id;
  moment = turnLink = null;
  stopTutorVoice();
  $('tutorInput').value = '';
  $('retryContext').replaceChildren();
  $('turnReturn').replaceChildren();
  $('retryContext').hidden = $('turnReturn').hidden = true;
  setTutorMode('discuss');
}
function validTurn(s, n, role) {
  const turn = Number.isInteger(n) && n > 0 ? s.turns[n - 1] : null;
  return turn?.role === role && turn.text?.trim() ? turn : null;
}
function focusReview(el) {
  if (!el) return;
  let cur = el;
  while (cur) {
    if (cur.tagName === 'DETAILS') cur.open = true;
    cur = cur.parentElement;
  }
  el.tabIndex = -1;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'center' });
}
function backToFinding(link) {
  if (link.id !== state.current?.id) return;
  setWorkspaceTab('debrief');
  const anchor = $(link.anchor) || $('report');
  if (anchor.tagName === 'DETAILS') anchor.open = true;
  focusReview(anchor);
}
function showTurn(s, n, anchor) {
  if (state.current?.id !== s.id) return;
  turnLink = { id: s.id, anchor, n };
  setWorkspaceTab('transcript');
  $('transcript').open = true;
  const turnsEl = $('turns');
  turnsEl.querySelectorAll('.turn-match').forEach((el) => el.classList.remove('turn-match'));
  turnsEl.querySelectorAll('.turn-context').forEach((el) => el.classList.remove('turn-context'));
  turnsEl
    .querySelectorAll('.turn-match-label,.turn-context-label,.inline-return')
    .forEach((el) => el.remove());
  const row = turnsEl.children[n - 1];
  if (!row) return;
  const prevRow = n > 1 && s.turns[n - 2]?.role === 'patient' ? turnsEl.children[n - 2] : null;
  if (prevRow) {
    prevRow.classList.add('turn-context');
    prevRow.prepend(
      Object.assign(node('span', 'Patient cue'), { className: 'turn-context-label' }),
    );
  }
  row.classList.add('turn-match');
  row.id = 'transcript-turn-' + n;
  row.prepend(
    Object.assign(node('span', 'Highlighted exchange'), { className: 'turn-match-label' }),
  );
  const back = learningButton('Back to feedback', () => backToFinding(turnLink));
  back.className = 'inline-return quiet';
  row.append(back);
  $('turnReturn').replaceChildren(
    learningButton('← Back to feedback summary · turn ' + n, () => backToFinding(turnLink)),
  );
  $('turnReturn').hidden = false;
  focusReview(row);
  if (
    prevRow &&
    row.getBoundingClientRect().bottom - prevRow.getBoundingClientRect().top < innerHeight - 210
  )
    prevRow.scrollIntoView({ block: 'nearest' });
}
function startRetry(s, n, index, anchor) {
  if (
    state.current?.id !== s.id ||
    s.stage !== 'ended' ||
    !validTurn(s, n, 'doctor') ||
    $('wtabTutor').disabled
  )
    return;
  const f = s.report?.findings?.[index];
  stopTutorVoice();
  moment = { id: s.id, anchor, n, index, skill: f?.text || 'GP wording', cue: f?.patientTurn };
  setWorkspaceTab('tutor');
  setTutorMode('drill');
  renderTutor(s);
  $('tutorInput').focus();
  $('retryContext').scrollIntoView({ block: 'center' });
}
function renderMoment(s) {
  const box = $('retryContext');
  box.replaceChildren();
  const m = moment;
  box.hidden = !m || s?.id !== m.id || tutorMode !== 'drill';
  document.querySelector('.tutor-chips').hidden = !box.hidden;
  if (box.hidden) return;
  const original = validTurn(s, m.n, 'doctor');
  if (!original) {
    box.hidden = true;
    document.querySelector('.tutor-chips').hidden = false;
    return;
  }
  box.append(node('strong', 'Retry turn ' + m.n + ' · ' + m.skill));
  const cue = validTurn(s, m.cue, 'patient');
  if (cue && m.cue < m.n) box.append(node('h4', 'Patient cue'), reviewedTurn(cue));
  const pair = node('div', '');
  pair.className = 'retry-pair';
  const before = node('div', ''),
    after = node('div', '');
  before.append(node('h4', 'Original response'), reviewedTurn(original));
  const tries = (s.tutor || []).filter(
    (t) =>
      t.role === 'user' &&
      t.retry?.turn === m.n &&
      t.retry.index === m.index &&
      t.retry.skill === m.skill,
  );
  after.append(
    node('h4', tries.length ? 'Saved retries · ' + tries.length : 'Your retry'),
    node(
      'span',
      tries.length
        ? `${tries.length} saved ${tries.length === 1 ? 'retry' : 'retries'} — compare in the coaching thread below.`
        : 'Say or type how you would respond now.',
    ),
  );
  pair.append(before, after);
  box.append(
    pair,
    node('p', 'Tutor practice may use credits. Your assessment and safety flags stay unchanged.'),
    learningButton('Back to feedback', () => backToFinding(m)),
    learningButton('Finish retry', () => {
      moment = null;
      renderTutor(s);
    }),
  );
}
function retryButton(s, n, index, anchor) {
  const btn = learningButton('Retry this moment', () => startRetry(s, n, index, anchor));
  btn.className = 'quiet';
  btn.disabled = !window.studio?.isWeb;
  if (btn.disabled) btn.textContent = 'Retry available on web';
  return btn;
}
function addEvidence(row, s, f, index) {
  const evidence = node('details', '');
  evidence.id = 'evidence-' + index;
  const valid = [];
  for (const [key, role, title] of [
    ['patientTurn', 'patient', 'Patient'],
    ['doctorTurn', 'doctor', 'Your response'],
    ['outcomeTurn', 'patient', 'Patient follow-up'],
  ]) {
    const n = f[key],
      turn = validTurn(s, n, role);
    if (!turn || valid.includes(n) || (key === 'outcomeTurn' && n <= f.doctorTurn)) continue;
    valid.push(n);
    evidence.append(
      node('h4', title + ' · ' + n),
      reviewedTurn(turn),
      learningButton('View turn ' + n, () => showTurn(s, n, evidence.id)),
    );
  }
  if (!valid.length) {
    row.append(node('p', 'No matching transcript turn was saved.'));
    return;
  }
  evidence.prepend(
    node('summary', 'Evidence · ' + (valid.length > 1 ? 'turns ' : 'turn ') + valid.join(', ')),
  );
  if (validTurn(s, f.doctorTurn, 'doctor')) {
    const rw = s.report.rewrites?.find((r) => r.turn === f.doctorTurn);
    if (rw?.better) evidence.append(node('h4', 'Suggested wording'), node('p', rw.better));
    evidence.append(retryButton(s, f.doctorTurn, index, evidence.id));
  } else evidence.append(node('p', 'No verified GP response for this finding.'));
  row.append(evidence);
}
function reviewNotice(panel, s) {
  const box = node('div', '');
  box.className = 'review-note';
  box.append(
    node(
      'span',
      'AI practice feedback — not an official RCGP exam judgement. Check clinical advice and doses against current UK guidance before use.',
    ),
  );
  const form = $('stationReport').querySelector('details');
  if (form && $('stationReport').dataset.source === s.id)
    box.append(
      learningButton('Report an error', () => {
        form.open = true;
        const category = form.querySelector('select');
        category.value = 'Feedback or marking';
        form.querySelector('textarea').placeholder =
          'Describe the issue without identifying information.';
        form.querySelector('textarea').focus();
      }),
    );
  panel.append(box);
  for (const old of [...(s.priorReports || [])].reverse()) {
    const d = node('details', '');
    d.append(
      node(
        'summary',
        'Earlier feedback · ' + (old.version ? 'v' + old.version : 'legacy') + ' · archived',
      ),
      node('p', 'Historical educational feedback. Verify clinical advice before use.'),
    );
    for (const k of [
      'correction',
      'safetyCap',
      'globalJudgement',
      'overallBand',
      'strength',
      'opportunity',
      'drill',
      'gathering',
      'management',
      'relating',
    ]) {
      if (old[k]) d.append(node('h4', k), node('p', old[k]));
    }
    for (const f of old.findings || [])
      d.append(node('strong', f.text), node('p', [f.status, f.note].filter(Boolean).join(' · ')));
    panel.append(d);
  }
}
function reviewSummary(panel, s, r) {
  const focus = node('section', '');
  focus.className = 'moment-box';
  focus.id = 'reviewFocus';
  const next = node('section', '');
  next.className = 'next-skill';
  next.id = 'practiceTarget';
  if (r.strength) focus.append(node('h4', 'What worked'), node('p', r.strength));
  const gaps = r.findings.filter((f) => ['absent', 'partial'].includes(f.status));
  gaps.sort((a, b) => Number(b.id === r.safetyId) - Number(a.id === r.safetyId));
  if (gaps.length) {
    focus.append(node('h4', 'Priorities to review'));
    for (const f of gaps.slice(0, 3)) {
      const i = r.findings.indexOf(f);
      const b = learningButton(f.text, () => {
        const target = $('evidence-' + i);
        if (target) {
          target.open = true;
          focusReview(target);
        } else focusReview($('finding-' + i));
      });
      b.className = 'priority-link';
      focus.append(b);
    }
  }
  const target = gaps.find((f) => validTurn(s, f.doctorTurn, 'doctor'));
  const n = target?.doctorTurn || r.rewrites?.find((w) => validTurn(s, w.turn, 'doctor'))?.turn;
  const skill = r.drill || target?.text || gaps[0]?.text;
  if (skill) next.append(node('h3', 'Next practice target'), node('p', skill));
  const actionBar = node('div', '');
  actionBar.className = 'actions';
  if (n) {
    const evBtn = learningButton('Review the missed moment', () => showTurn(s, n, next.id));
    evBtn.className = 'primary';
    actionBar.append(evBtn);
    actionBar.append(retryButton(s, n, target ? r.findings.indexOf(target) : null, focus.id));
  }
  if (actionBar.childElementCount) next.append(actionBar);
  if (next.childElementCount) $('finishedDrillHost').append(next);
  const prevAttempt = (state?.history || []).find(
    (h) => h.file === s.file && h.id !== s.id && (h.created || 0) <= (s.created || Infinity),
  );
  if (prevAttempt) {
    const cmp = node('div', '');
    cmp.className = 'repeat-compare-box';
    const bandLabels = {
      clear_pass: 'Clear Pass',
      pass: 'Pass',
      borderline_pass: 'Pass',
      borderline_fail: 'Fail',
      fail: 'Fail',
      clear_fail: 'Clear Fail',
    };
    const globalLabels = {
      pass: 'Pass',
      bare_pass: 'Bare Pass',
      bare_fail: 'Bare Fail',
      fail: 'Fail',
    };
    const prevVerdict =
      globalLabels[prevAttempt.globalJudgement] ||
      bandLabels[prevAttempt.overallBand] ||
      'Unmarked';
    const curVerdict = r
      ? globalLabels[r.globalJudgement] || bandLabels[r.overallBand] || 'Not assessed this time'
      : 'Not assessed this time';
    const prevDate = new Date(prevAttempt.created).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
    });
    cmp.append(
      node(
        'strong',
        `Repeat comparison · Previous (${prevDate}): ${prevVerdict} → This attempt: ${curVerdict}`,
      ),
    );
    if (prevAttempt.drill)
      cmp.append(
        Object.assign(node('p', `Previous target: ${prevAttempt.drill}`), { className: 'meta' }),
      );
    if (prevAttempt.safety) {
      const allThreeGraded = !!(r?.bands?.d1 && r?.bands?.d2 && r?.bands?.d3);
      const curSafety = !!(r?.safetyCap || r?.safetyId != null);
      const safetyNote = !allThreeGraded
        ? 'Safety status: Not assessed this time.'
        : curSafety
          ? 'Safety concern still flagged on this attempt.'
          : 'No safety flag on this graded attempt — compare the evidence below.';
      cmp.append(Object.assign(node('p', safetyNote), { className: 'meta' }));
    }
    const prevBtn = learningButton('View previous attempt', async () => {
      try {
        await openAttemptReview(prevAttempt.id, reviewReturnContext?.fromTab || 'practice');
      } catch (e) {
        warn(e.message);
      }
    });
    prevBtn.className = 'quiet';
    cmp.append(prevBtn);
    focus.append(cmp);
  }
  if (focus.childElementCount) panel.append(focus);
  else if (next.childElementCount) next.id = 'reviewFocus';
  else panel.prepend(Object.assign(node('h3', 'Feedback summary'), { id: 'reviewFocus' }));
}
function renderReport(s) {
  const panel = $('report'),
    r = s.report
      ? { ...s.report, findings: Array.isArray(s.report.findings) ? s.report.findings : [] }
      : null,
    drillHost = $('finishedDrillHost');
  panel.replaceChildren();
  if (drillHost) drillHost.replaceChildren();
  renderDebriefActions(s);
  $('copytranscript').disabled = !s.turns.length;
  $('copyreview').disabled = !s.turns.length;
  if (s.stage !== 'ended') return;
  const outcome = node(
    'div',
    r
      ? 'AI practice feedback'
      : s.turns.some((t) => t.role === 'doctor')
        ? 'AI practice feedback · Not assessed yet'
        : 'AI practice feedback · No doctor turns',
  );
  outcome.className = 'review-outcome';
  drillHost.append(outcome);
  if (state.reportJob?.sessionId === s.id && state.reportJob.status === 'error')
    drillHost.append(
      Object.assign(
        node(
          'p',
          'Feedback generation failed. You can still review the transcript and retry when ready.',
        ),
        { className: 'safety-banner' },
      ),
    );
  if (!r) {
    if (!s.turns.some((t) => t.role === 'doctor')) {
      const msg = node(
        'p',
        'No spoken or typed doctor turns were saved for this station, so feedback cannot be generated.',
      );
      msg.className = 'meta';
      panel.append(msg);
    } else if (state?.activeDebriefProvider === 'chatgpt' && !state?.creditCheck) {
      const tip = node(
        'p',
        'Tip: open Settings → Advanced settings and confirm your ChatGPT usage setting before clicking Generate feedback.',
      );
      tip.className = 'meta';
      panel.append(tip);
    }
    return;
  }
  reviewNotice(panel, s);
  const jumpBar = node('nav', '');
  jumpBar.className = 'report-jump-bar';
  jumpBar.setAttribute('aria-label', 'Report sections');
  const addJump = (lbl, targetId) => {
    const jb = node('button', lbl);
    jb.type = 'button';
    jb.className = 'quiet';
    jb.onclick = () => {
      const t = $(targetId);
      if (t) focusReview(t);
    };
    jumpBar.append(jb);
  };
  addJump('Summary', 'reviewFocus');
  if (r.rewrites?.length) addJump('Rewrites', 'reportRewrites');
  addJump('Data Gathering', 'domain-d1');
  addJump('Clinical Management', 'domain-d2');
  addJump('Relating', 'domain-d3');
  panel.append(jumpBar);
  if (r.version !== 2 && r.version !== 3 && r.version !== 4) {
    if (r.safetyCap || r.safetyId != null) {
      const alert = node('section', r.safetyCap || 'Safety concern flagged in this report.');
      alert.className = 'safety-banner';
      drillHost.append(alert);
    }
    for (const [k, title] of Object.entries({
      gathering: 'Data gathering',
      management: 'Clinical management',
      relating: 'Relating to others',
      quote: 'Your words',
      strength: 'What worked',
      opportunity: 'Missed opportunity',
      drill: 'Practise on replay',
    }))
      if (r[k]) panel.append(node('h4', title), node('p', r[k]));
    return;
  }
  const bandLabels = {
    clear_pass: 'Clear Pass (CP)',
    pass: 'Pass (P)',
    borderline_pass: 'Pass (P)',
    borderline_fail: 'Fail (F)',
    fail: 'Fail (F)',
    clear_fail: 'Clear Fail (CF)',
  };
  const globalLabels = {
    pass: 'Pass',
    bare_pass: 'Bare Pass',
    bare_fail: 'Bare Fail',
    fail: 'Fail',
  };
  const topTarget = drillHost || panel;
  if (!r.globalJudgement && !r.overallBand)
    outcome.append(node('strong', 'Not assessed this time'));
  if (r.correction) {
    const correction = node('section', '');
    correction.className = 'review-drill';
    const link = node('a', 'NICE NG136 · Assessing target organ damage');
    link.href =
      'https://www.nice.org.uk/guidance/ng136/chapter/recommendations#assessing-cardiovascular-risk-and-target-organ-damage';
    correction.append(node('h3', 'Clinical correction'), node('p', r.correction), link);
    topTarget.append(correction);
  }
  const priority = r.safetyId != null && r.findings.find((f) => f.id === r.safetyId);
  if (r.safetyCap || priority || r.safetyId != null) {
    const box = node('section', '');
    box.className = 'safety-banner';
    box.append(
      node('h3', 'Safety concern'),
      node(
        'p',
        r.safetyCap ||
          priority?.note ||
          priority?.text ||
          'Safety flagged in the saved report. Review the case before repeating.',
      ),
    );
    topTarget.append(box);
  }
  if (r.bands || r.globalJudgement || r.overallBand) {
    const grid = node('div', '');
    grid.className = 'bands';
    if (r.globalJudgement || r.overallBand) {
      const ob = node('div', '');
      const gKey = r.globalJudgement || '';
      const gCls =
        gKey === 'pass'
          ? 'clear_pass'
          : gKey === 'bare_pass'
            ? 'borderline_pass'
            : gKey === 'bare_fail'
              ? 'borderline_fail'
              : gKey === 'fail'
                ? 'clear_fail'
                : r.overallBand || '';
      ob.className = 'band ' + gCls;
      ob.append(
        node('span', r.globalJudgement ? 'Global Judgement' : 'Overall estimate'),
        node(
          'strong',
          r.globalJudgement
            ? globalLabels[gKey] || gKey
            : bandLabels[r.overallBand] || r.overallBand,
        ),
      );
      outcome.append(ob);
    }
    for (const [key, title] of [
      ['d1', 'Data Gathering'],
      ['d2', 'Clinical Management (Weighted)'],
      ['d3', 'Relating to Others'],
    ]) {
      const b = node('div', '');
      const v = r.bands?.[key] || 'Unrated';
      const cls = v === 'pass' ? 'borderline_pass' : v === 'fail' ? 'borderline_fail' : v;
      b.className = 'band ' + cls;
      b.append(node('span', title), node('strong', bandLabels[v] || v));
      grid.append(b);
    }
    panel.append(grid);
  }
  if (
    r.globalJudgement &&
    r.overallBand &&
    r.globalJudgement.includes('fail') !== r.overallBand.includes('fail')
  ) {
    const mismatch = node(
      'p',
      'Saved results disagree. The overall estimate was ' +
        (bandLabels[r.overallBand] || r.overallBand) +
        '. Review the evidence alongside the global judgement.',
    );
    mismatch.className = 'safety-banner';
    topTarget.append(mismatch);
  }
  reviewSummary(panel, s, r);
  const relatingSource = r.findings.find((f) => f.domain === 3 && f.source)?.source;
  if (relatingSource) {
    const note = node(
      'p',
      relatingSource === 'studio-case'
        ? 'Relating to others includes Studio coaching criteria tailored to this case.'
        : 'Relating to others uses general Studio coaching criteria for this case.',
    );
    note.className = 'meta';
    panel.append(note);
  }
  if (r.weightedIndicator) {
    const wBox = node('section', '');
    wBox.className = 'safety-banner';
    wBox.append(
      node('h3', 'Domain 2 Priority (Weighted Higher in SCA)'),
      node(
        'p',
        'Clinical Management & Medical Complexity carries higher weighting in the official SCA. Prioritise closing this Domain 2 gap first on replay.',
      ),
    );
    panel.append(wBox);
  }
  const auditPills = [];
  if (r.pacingAudit && Number.isFinite(r.pacingAudit.percentBeforeManagement)) {
    const pa = r.pacingAudit;
    auditPills.push({
      text: `Management started at ${pa.percentBeforeManagement}%${pa.firstManagementTurn ? ` (Turn ${pa.firstManagementTurn}/${pa.totalTurns})` : ''}${pa.squeezedEnding ? ' · Squeezed ending' : ''}`,
      warn: !!pa.squeezedEnding,
    });
  }
  if (typeof r.preReadNotesUsed === 'boolean') {
    auditPills.push({
      text: r.preReadNotesUsed
        ? 'Pre-read notes anchored'
        : 'Pre-read notes underused' +
          (r.missedPreReadItems?.length ? `: ${r.missedPreReadItems.join('; ')}` : ''),
      warn: !r.preReadNotesUsed,
    });
  }
  if (r.structureMetrics && typeof r.structureMetrics === 'object') {
    const sm = r.structureMetrics;
    if (sm.doctorQuestionTurns > 0) {
      auditPills.push({
        text: `Closed Qs: ${sm.closedQuestionPct}% (${sm.closedQuestionTurns}c/${sm.openQuestionTurns}o)`,
        warn: sm.doctorQuestionTurns >= 4 && sm.closedQuestionPct >= 75,
      });
    }
    if (sm.earlyClosedJump) {
      auditPills.push({ text: 'Early closed Q before open story', warn: true });
    }
    if (sm.doctorQuestionTurns >= 4 || sm.signpostedTransition) {
      auditPills.push({
        text: sm.signpostedTransition ? 'Transition signposted' : 'No transition signpost',
        warn: !sm.signpostedTransition,
      });
    }
    if (Array.isArray(sm.lateHistoryReturnTurns) && sm.lateHistoryReturnTurns.length) {
      const n = sm.lateHistoryReturnTurns.length;
      auditPills.push({ text: `${n} late history return${n === 1 ? '' : 's'}`, warn: true });
    }
  }
  if (auditPills.length) {
    const row = node('div', '');
    row.className = 'concern-tags';
    row.style.margin = '8px 0 12px';
    for (const ap of auditPills) {
      const t = node('span', ap.text);
      t.className = ap.warn ? 'concern-tag' : 'pill done';
      row.append(t);
    }
    panel.append(row);
  }
  for (const [title, value] of [
    ['Focus for replay', r.opportunity],
    ['ICE & dilemma check', r.iceCheck],
    ['Pacing & structure', r.pacingNote],
    ['Remote / virtual examination', r.virtualExamNote],
    ['A line to try', r.example],
  ]) {
    if (value) panel.append(node('h4', title), node('p', value));
  }
  if (r.structureAudit && typeof r.structureAudit === 'object') {
    const sa = r.structureAudit;
    const saHead = node('h3', 'Consultation structure & questioning audit');
    saHead.id = 'reportStructureAudit';
    panel.append(saHead);
    const box = node('div', '');
    box.className = 'advice-structure-box';
    const sRow = node('div', '');
    sRow.className = 'row';
    const rating = sa.overallStructureRating || 'partial';
    const rPill = node('span', rating.toUpperCase());
    rPill.className =
      'pill ' + (rating === 'strong' ? 'done' : rating === 'weak' ? 'safety' : 'warn-pill');
    sRow.append(
      node('strong', 'Master structure adherence (PATIENT → DOCTOR → HINGE → SHARE → COMPLETE)'),
      rPill,
    );
    box.append(sRow);
    if (sa.adherenceSummary) box.append(node('p', sa.adherenceSummary));
    if (sa.questioningStyleDiagnosis) {
      const qBox = node('div', '');
      qBox.className = 'micro-quote cue';
      const qLbl = node('span', 'Questioning style (open vs closed & scattergun): ');
      qLbl.className = 'micro-lbl';
      qBox.append(qLbl, document.createTextNode(sa.questioningStyleDiagnosis));
      box.append(qBox);
    }
    panel.append(box);
    for (const b of sa.structureBreakdowns || []) {
      const card = node('div', '');
      card.className = 'micro-card sev-high';
      card.id = 'struct-break-' + sa.structureBreakdowns.indexOf(b);
      const bRow = node('div', '');
      bRow.className = 'row';
      const ePill = node('span', b.errorType || 'Prioritisation');
      ePill.className = 'pill video';
      bRow.append(node('strong', `${b.stage || 'Structure'} · ${b.issue || ''}`), ePill);
      card.append(bRow);
      if (b.turn && validTurn(s, b.turn, 'doctor')) {
        card.append(learningButton('View turn ' + b.turn, () => showTurn(s, b.turn, card.id)));
      }
      if (b.whatHappens) {
        const p = node('p', b.whatHappens);
        p.className = 'micro-crit';
        card.append(p);
      }
      if (b.simpleFix) {
        const fixBox = node('div', '');
        fixBox.className = 'micro-quote said';
        const fLbl = node('span', 'Simple fix: ');
        fLbl.className = 'micro-lbl';
        fixBox.append(fLbl, document.createTextNode(b.simpleFix));
        card.append(fixBox);
      }
      if (b.bridgePhrase) {
        const phBox = node('div', '');
        phBox.className = 'micro-quote upg';
        const pLbl = node('span', 'Reusable phrase: ');
        pLbl.className = 'micro-lbl';
        phBox.append(pLbl, document.createTextNode(`“${b.bridgePhrase}”`));
        card.append(phBox);
      }
      panel.append(card);
    }
    if (Array.isArray(sa.simpleNextCallBlueprint) && sa.simpleNextCallBlueprint.length) {
      const det = node('details', '');
      det.open = true;
      det.style.marginTop = '8px';
      det.append(node('summary', 'Simple 5-step blueprint for this station'));
      const bpGrid = node('div', '');
      bpGrid.className = 'advice-blueprint-grid';
      bpGrid.style.marginTop = '8px';
      for (const step of sa.simpleNextCallBlueprint) {
        const row = node('div', '');
        row.className = 'advice-blueprint-row';
        const st = node('strong', step.stage || '');
        st.className = 'advice-bp-stage';
        const aim = node('span', step.aim || '');
        aim.className = 'advice-bp-aim';
        const phr = node('span', step.phrase ? `“${step.phrase}”` : '');
        phr.className = 'advice-bp-phrase';
        row.append(st, aim, phr);
        bpGrid.append(row);
      }
      det.append(bpGrid);
      panel.append(det);
    }
  }
  if (r.audioAnalysed === true && r.voiceAudit && typeof r.voiceAudit === 'object') {
    const va = r.voiceAudit;
    const vaHead = node('h3', 'Voice, tone & pacing audit');
    vaHead.id = 'reportVoiceAudit';
    panel.append(vaHead);
    const box = node('div', '');
    box.className = 'advice-structure-box';
    const vRow = node('div', '');
    vRow.className = 'row';
    const rating = va.overallToneRating || 'partial';
    const rPill = node('span', rating.toUpperCase());
    rPill.className =
      'pill ' + (rating === 'strong' ? 'done' : rating === 'weak' ? 'safety' : 'warn-pill');
    const aPill = node('span', 'AUDIO ANALYSED');
    aPill.className = 'pill video';
    const pills = node('div', '');
    pills.style.display = 'flex';
    pills.style.gap = '6px';
    pills.append(aPill, rPill);
    vRow.append(
      node('strong', 'Direct vocal delivery assessment (warmth, pace, pauses & listening)'),
      pills,
    );
    box.append(vRow);
    for (const [lbl, val] of [
      ['Warmth & empathy', va.warmthAndEmpathy],
      ['Pacing & pauses', va.pacingAndPauses],
      ['Listening & interruptions', va.interruptionsAndListening],
    ]) {
      if (!val) continue;
      const p = node('p', '');
      p.append(node('strong', lbl + ': '), document.createTextNode(val));
      box.append(p);
    }
    if (va.vocalStrength) {
      const sBox = node('div', '');
      sBox.className = 'micro-quote upg';
      const sLbl = node('span', 'Vocal strength: ');
      sLbl.className = 'micro-lbl';
      sBox.append(sLbl, document.createTextNode(va.vocalStrength));
      box.append(sBox);
    }
    if (va.vocalUpgrade) {
      const uBox = node('div', '');
      uBox.className = 'micro-quote said';
      const uLbl = node('span', 'Next-call vocal focus: ');
      uLbl.className = 'micro-lbl';
      uBox.append(uLbl, document.createTextNode(va.vocalUpgrade));
      box.append(uBox);
    }
    panel.append(box);
    for (const m of va.notableAudioMoments || []) {
      const card = node('div', '');
      card.className = 'micro-card';
      card.id = 'voice-moment-' + va.notableAudioMoments.indexOf(m);
      if (m.turn && validTurn(s, m.turn, 'doctor')) {
        card.append(learningButton('View turn ' + m.turn, () => showTurn(s, m.turn, card.id)));
      }
      if (m.observation) {
        const p = node('p', m.observation);
        p.className = 'micro-crit';
        card.append(p);
      }
      if (m.tip) {
        const tBox = node('div', '');
        tBox.className = 'micro-quote upg';
        const tLbl = node('span', 'Try next time: ');
        tLbl.className = 'micro-lbl';
        tBox.append(tLbl, document.createTextNode(m.tip));
        card.append(tBox);
      }
      panel.append(card);
    }
  }
  if (r.rewrites?.length) {
    const rwHead = node('h3', 'Say this instead (targeted rewrites)');
    rwHead.id = 'reportRewrites';
    panel.append(rwHead);
    for (const rw of r.rewrites) {
      const card = node('div', '');
      card.className = 'rewrite';
      card.id = 'rewrite-' + r.rewrites.indexOf(rw);
      const gp = validTurn(s, rw.turn, 'doctor');
      if (gp) {
        card.append(
          node('b', 'Your saved response · turn ' + rw.turn),
          reviewedTurn(gp),
          learningButton('View turn ' + rw.turn, () => showTurn(s, rw.turn, card.id)),
          retryButton(s, rw.turn, null, card.id),
        );
      } else card.append(node('b', 'No matching GP turn'));
      if (rw.said && rw.said !== gp?.text) {
        const old = node('details', '');
        old.append(
          node('summary', 'Unverified wording from the original feedback'),
          node('p', rw.said),
        );
        card.append(old);
      }
      card.append(node('h4', 'Suggested wording'), node('p', rw.better), node('p', rw.why || ''));
      panel.append(card);
    }
  }
  const noteText =
    r.version === 4
      ? 'Full-criteria AI practice coaching (band estimates are practice guides, not official RCGP scores). Expand a criterion to check its linked transcript turns when available.'
      : 'AI practice coaching on selected criteria (band estimates are practice guides, not official RCGP scores).';
  const noteEl = node('p', noteText);
  noteEl.className = 'meta';
  panel.append(noteEl);
  const labels = {
    met: 'Met',
    partial: 'Partly met',
    absent: 'Not addressed',
    unclear: 'Insufficient evidence',
  };
  const icons = { met: '✓', partial: '◐', absent: '✗', unclear: '—' };
  const domains = [
    ['d1', 1, 'Data Gathering & Diagnosis'],
    ['d2', 2, 'Clinical Management & Complexity'],
    ['d3', 3, 'Relating to Others'],
  ];
  for (const [key, num, title] of domains) {
    const df = r.findings.filter((x) => x.domain === num);
    const dom = r.domains?.[key];
    const card = node('section', '');
    card.className = 'domain-card';
    card.id = 'domain-' + key;
    const head = node('div', '');
    head.className = 'domain-card-head';
    head.append(node('h3', title));
    const stats = node('div', '');
    stats.className = 'domain-stats';
    const metCount = df.filter((x) => x.status === 'met').length;
    const partCount = df.filter((x) => x.status === 'partial').length;
    const scorePill = node(
      'span',
      `${metCount}/${df.length} met${partCount ? ` · ${partCount} partial` : ''}`,
    );
    scorePill.className = 'pill';
    stats.append(scorePill);
    if (r.bands?.[key]) {
      const bp = node('span', bandLabels[r.bands[key]] || r.bands[key]);
      bp.className = 'pill ' + (r.bands[key].includes('fail') ? 'safety' : 'done');
      stats.append(bp);
    }
    head.append(stats);
    card.append(head);
    if (dom?.rcgpStatementIds?.length || dom?.concerns?.length) {
      const tags = node('div', '');
      tags.className = 'concern-tags';
      for (const tag of s.feedbackDomains?.[key]?.statements || []) {
        const t = node('span', tag.source + ' ' + tag.code + ' · ' + tag.label);
        t.className = 'pill safety';
        tags.append(t);
      }
      for (const c of dom.concerns || []) {
        const t = node('span', c);
        t.className = 'concern-tag';
        tags.append(t);
      }
      card.append(tags);
    }
    const buildCritRow = (f) => {
      const row = node('div', '');
      row.className = 'crit-row';
      const ch = node('div', '');
      ch.className = 'crit-head';
      const ic = node('span', icons[f.status] || '—');
      ic.className = 'crit-icon ' + f.status;
      ic.title = labels[f.status];
      const ct = node('span', `${f.text} — ${(labels[f.status] || labels.unclear).toLowerCase()}`);
      ct.className = 'crit-text';
      ch.append(ic, ct);
      row.append(ch);
      if (f.note) {
        const cn = node('p', f.note);
        cn.className = 'crit-note';
        row.append(cn);
      }
      const index = r.findings.indexOf(f);
      row.id = 'finding-' + index;
      addEvidence(row, s, f, index);
      return row;
    };
    const nonMet = df.filter((f) => f.status !== 'met');
    const metOnly = df.filter((f) => f.status === 'met');
    for (const f of nonMet) card.append(buildCritRow(f));
    if (metOnly.length) {
      const metFold = document.createElement('details');
      metFold.className = 'met-criteria-fold';
      if (!nonMet.length) metFold.open = false;
      metFold.append(
        node(
          'summary',
          nonMet.length
            ? `Show ${metOnly.length} met ${metOnly.length === 1 ? 'criterion' : 'criteria'}`
            : `All ${metOnly.length} criteria met · expand to inspect`,
        ),
      );
      for (const f of metOnly) metFold.append(buildCritRow(f));
      card.append(metFold);
    }
    if (dom) {
      for (const [heading, items, cls, prefix] of [
        ['What was done well', dom.doneWell, 'well', '✓ '],
        ['What was missing', dom.missing, 'miss', '– '],
        ['How to improve', dom.improve, 'tip', '→ '],
      ]) {
        if (!items?.length) continue;
        const blk = node('div', '');
        blk.className = 'coach-block';
        blk.append(node('h4', heading));
        const ul = document.createElement('ul');
        ul.className = 'coach-list ' + cls;
        for (const txt of items) ul.append(node('li', prefix + txt));
        blk.append(ul);
        card.append(blk);
      }
    }
    panel.append(card);
  }
}
