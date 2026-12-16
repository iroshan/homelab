// Classic script loaded after explain-ui.js.
// Implements Customised Multi-Consult Advice (Last 5–10 Consults) on the Progress tab.
(function () {
  let scope = 'last5';
  let customSelected = new Set();
  let reports = [];
  let activeReport = null;
  let activeAudio = null;
  let activeJob = null;
  let pollTimer = null;
  let loadedOnce = false;

  const el = (tag, text = '', cls = '') => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };

  function fmtDate(ms, withTime = false) {
    if (!Number.isFinite(Number(ms))) return '';
    return new Date(Number(ms)).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    });
  }

  function eligibleHistory() {
    const hist = Array.isArray(state?.history) ? state.history : [];
    const includeUnmarked = Boolean($('adviceIncludeUnmarked')?.checked);
    return hist.filter(h => {
      if (!h?.id || !h.hasDoctorTurns) return false;
      if (includeUnmarked) return true;
      return Boolean(h.hasDebrief || h.overallBand || h.globalJudgement || h.bands);
    });
  }

  function selectedTargetItems() {
    const elig = eligibleHistory(); // newest-first in state.history
    if (scope === 'custom') {
      return elig.filter(h => customSelected.has(h.id)).slice(0, 10);
    }
    const n = scope === 'last10' ? 10 : 5;
    return elig.slice(0, n);
  }

  function renderScopeControls() {
    document.querySelectorAll('[data-advice-scope]').forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.adviceScope === scope);
    });
    const picker = $('adviceCustomPicker');
    if (picker) picker.hidden = scope !== 'custom';
    renderCustomPicker();
    renderScopePreview();
  }

  function renderCustomPicker() {
    const list = $('advicePickerList');
    const countEl = $('advicePickerCount');
    if (!list) return;
    const elig = eligibleHistory();
    // Prune any IDs no longer eligible
    const eligSet = new Set(elig.map(h => h.id));
    for (const id of [...customSelected]) {
      if (!eligSet.has(id)) customSelected.delete(id);
    }
    if (countEl) countEl.textContent = `Selected ${customSelected.size} of 10`;
    list.replaceChildren();
    if (!elig.length) {
      list.append(el('p', 'No eligible consultations found. Complete a station or tick "Include unmarked attempts".', 'meta'));
      return;
    }
    for (const h of elig.slice(0, 40)) {
      const row = el('label', '', 'advice-picker-row' + (customSelected.has(h.id) ? ' checked' : ''));
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = customSelected.has(h.id);
      cb.disabled = !cb.checked && customSelected.size >= 10;
      cb.onchange = () => {
        if (cb.checked) {
          if (customSelected.size >= 10) { cb.checked = false; return; }
          customSelected.add(h.id);
        } else {
          customSelected.delete(h.id);
        }
        renderCustomPicker();
        renderScopePreview();
      };
      const num = h.number ? `S${String(h.number).padStart(3, '0')}` : 'Case';
      const title = el('span', `${num} · ${h.displayTopic || h.topic || 'Station'}`, 'advice-picker-title');
      const meta = el('span', fmtDate(h.created), 'meta');
      row.append(cb, title, meta);
      if (h.safety) row.append(el('span', 'Safety', 'pill safety'));
      else if (h.overallBand || h.globalJudgement) {
        const b = String(h.globalJudgement || h.overallBand).replace(/_/g, ' ');
        row.append(el('span', b, 'pill'));
      }
      list.append(row);
    }
  }

  function renderScopePreview() {
    const preview = $('adviceScopePreview');
    const btn = $('adviceGenerateBtn');
    const running = activeJob?.status === 'running';
    const picked = selectedTargetItems();
    const includeUnmarked = Boolean($('adviceIncludeUnmarked')?.checked);
    if (preview) {
      if (!picked.length) {
        preview.textContent = scope === 'custom'
          ? 'Tick 1–10 consultations above to analyse.'
          : (includeUnmarked ? 'Complete at least 1 consultation to generate advice.' : 'No marked consultations yet — tick "Include unmarked attempts" or debrief a station.');
      } else {
        const nums = picked.map(h => h.number ? `S${String(h.number).padStart(3, '0')}` : 'Case').slice(0, 6);
        const tail = picked.length > 6 ? ` +${picked.length - 6} more` : '';
        preview.textContent = `Will analyse ${picked.length} ${picked.length === 1 ? 'consultation' : 'consultations'} (${nums.join(', ')}${tail})`;
      }
    }
    if (btn) {
      btn.disabled = running || !picked.length;
      btn.textContent = running ? 'Generating deep review…' : 'Generate customised advice';
    }
  }

  function setStatus(msg) {
    const s = $('adviceStatus');
    if (s) s.textContent = msg || '';
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(async () => {
      try {
        const res = await call('adviceList');
        reports = Array.isArray(res?.reports) ? res.reports : [];
        activeJob = res?.job || null;
        renderSavedBar();
        renderScopePreview();
        if (activeJob?.status === 'running') {
          const secs = Math.max(1, Math.round((Date.now() - (activeJob.startedAt || Date.now())) / 1000));
          setStatus(`${activeJob.phase || 'Analysing consultations…'} (${secs}s)`);
        } else {
          stopPolling();
          if (activeJob?.status === 'done' && activeJob.reportId) {
            setStatus('Customised coaching review ready.');
            await loadReport(activeJob.reportId);
          } else if (activeJob?.status === 'error') {
            setStatus(activeJob.error || 'Coaching review generation failed.');
          }
        }
      } catch {}
    }, 2500);
  }

  function renderSavedBar() {
    const bar = $('adviceSavedBar');
    const sel = $('adviceSavedSelect');
    if (!bar || !sel) return;
    if (!reports.length) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const prev = activeReport?.id || sel.value;
    sel.replaceChildren();
    for (const r of reports) {
      const opt = document.createElement('option');
      opt.value = r.id;
      const audioTag = r.audio?.status === 'ready' ? ' · Audio ready' : (r.audio?.status === 'running' || r.audio?.status === 'queued' ? ' · Rendering audio' : '');
      opt.textContent = `${fmtDate(r.createdAt)} · ${r.sessionCount} consults · ${r.title}${audioTag}`;
      sel.append(opt);
    }
    if (prev && reports.some(r => r.id === prev)) sel.value = prev;
  }

  function toMarkdown(report) {
    const lines = [];
    lines.push(`# ${report.title || 'Custom Coaching Review'}`);
    lines.push(`*Generated ${fmtDate(report.createdAt, true)} · ${report.sessionIds?.length || 0} consultations${report.model ? ` · ${report.model}` : ''}*`);
    lines.push('');
    if (report.customFocus) { lines.push(`**Custom focus:** ${report.customFocus}`, ''); }
    lines.push('## Executive Summary', report.executiveSummary || '', '');
    if (report.customFocusAnswer) { lines.push('## Direct Answer to Your Focus', report.customFocusAnswer, ''); }
    if (report.structureAudit) {
      const sa = report.structureAudit;
      lines.push(`## Consultation Structure & Questioning Audit (${String(sa.overallStructureRating || 'partial').toUpperCase()})`);
      if (sa.adherenceSummary) lines.push(sa.adherenceSummary);
      if (sa.questioningStyleDiagnosis) lines.push('', `**Questioning style:** ${sa.questioningStyleDiagnosis}`);
      for (const b of sa.structureBreakdowns || []) {
        lines.push(`- **${b.stage} — ${b.issue}** (${b.errorType} · ${b.frequency || ''}): ${b.whatHappens} Fix: ${b.simpleFix}${b.bridgePhrase ? ` Say: "${b.bridgePhrase}"` : ''}`);
      }
      if (sa.simpleNextCallBlueprint?.length) {
        lines.push('', '### Simple 5-Step Blueprint for Your Next Call', '| Stage | Your Aim | Natural Phrase |', '| --- | --- | --- |');
        for (const step of sa.simpleNextCallBlueprint) lines.push(`| ${step.stage} | ${step.aim} | "${step.phrase}" |`);
      }
      lines.push('');
    }
    if (report.handbookScorecard?.length) {
      lines.push('## Master Handbook Phase Scorecard', '| Phase | Rating | Consistency | Verdict |', '| --- | --- | --- | --- |');
      for (const p of report.handbookScorecard) {
        lines.push(`| ${p.phase} | ${String(p.rating || '').toUpperCase()} | ${p.consistency || ''} | ${p.verdict || ''} |`);
      }
      lines.push('');
    }
    if (report.priorityPatterns?.length) {
      lines.push('## Priority Cross-Station Patterns');
      for (const p of report.priorityPatterns) {
        lines.push(`### ${p.rank}. ${p.title} (${String(p.severity || '').toUpperCase()} · ${p.domain} · ${p.frequency || ''})`);
        if (p.rootCause) lines.push(`- **Root cause:** ${p.rootCause}`);
        if (p.exactRule) lines.push(`- **Rule:** ${p.exactRule}`);
        for (const ev of p.evidence || []) {
          const ref = ev.stationNumber ? `Station ${String(ev.stationNumber).padStart(3, '0')}` : (ev.stationTitle || 'Consult');
          lines.push(`  - **${ref}${ev.turn ? ` · Turn ${ev.turn}` : ''}**`);
          if (ev.patientCue) lines.push(`    - *Patient cue:* "${ev.patientCue}"`);
          if (ev.whatYouSaid) lines.push(`    - *What you said:* "${ev.whatYouSaid}"`);
          if (ev.upgradedLine) lines.push(`    - *Say this instead:* "${ev.upgradedLine}"`);
        }
        lines.push('');
      }
    }
    if (report.phrasingUpgrades?.length) {
      lines.push('## UK GP Phrasing Upgrades');
      for (const u of report.phrasingUpgrades) {
        lines.push(`- **${u.habitLabel}**: "${u.whatYouSaid}" → "${u.sayThisInstead}"${u.whyBetter ? ` (${u.whyBetter})` : ''}`);
      }
      lines.push('');
    }
    if (report.strengthsToKeep?.length) {
      lines.push('## Strengths to Keep Doing');
      for (const k of report.strengthsToKeep) {
        lines.push(`- **${k.habit}**: "${k.quote}" — ${k.whyItWorks}`);
      }
      lines.push('');
    }
    if (report.clinicalAndSafetyGaps?.length) {
      lines.push('## Targeted Clinical & Safety Gaps');
      for (const g of report.clinicalAndSafetyGaps) {
        lines.push(`- **${g.topic}**: ${g.gap} **UK standard:** ${g.ukStandard}`);
      }
      lines.push('');
    }
    if (report.actionPlan) {
      lines.push('## Action Plan for Your Next 3 Consults');
      if (report.actionPlan.singleHabitForNext3Calls) lines.push(`- **Single habit:** ${report.actionPlan.singleHabitForNext3Calls}`);
      if (report.actionPlan.nextConsultFocus) lines.push(`- **Next consult focus:** ${report.actionPlan.nextConsultFocus}`);
      for (const d of report.actionPlan.microDrills || []) lines.push(`- Drill: ${d}`);
      lines.push('');
    }
    return lines.join('\n');
  }

  function evidenceButton(sessionId, stationNumber, turn, labelPrefix = '') {
    if (!sessionId) return null;
    const locked = ['live', 'paused'].includes(state?.current?.stage);
    const st = stationNumber ? `Station ${String(stationNumber).padStart(3, '0')}` : 'Open consult';
    const caption = `${labelPrefix}${st}${turn ? ` · Turn ${turn}` : ''} →`;
    const btn = el('button', caption, 'quiet advice-evidence-btn');
    btn.type = 'button';
    btn.disabled = locked;
    btn.onclick = async () => {
      try {
        await openAttemptReview(sessionId, 'insights', turn ? { targetTurn: turn } : {});
      } catch (e) {
        warn(e.message || 'Could not open that consultation.');
      }
    };
    return btn;
  }

  function renderReport() {
    const host = $('adviceReportView');
    if (!host) return;
    host.replaceChildren();
    if (!activeReport) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const r = activeReport;
    const audio = activeAudio || { status: 'none', pct: 0, episodeId: r.episodeId || null };

    // Header + actions
    const head = el('div', '', 'advice-report-head');
    const headCopy = el('div', '', 'advice-report-title-wrap');
    headCopy.append(el('h3', r.title || 'Custom Coaching Review'));
    const subParts = [
      fmtDate(r.createdAt, true),
      `${r.sessionIds?.length || 0} consultations`,
      r.model || '',
    ].filter(Boolean);
    headCopy.append(el('p', subParts.join(' · '), 'meta'));
    head.append(headCopy);

    const actions = el('div', '', 'advice-report-actions');
    const audioBtn = el('button', '', 'primary');
    audioBtn.type = 'button';
    if (audio.status === 'ready' && audio.episodeId) {
      audioBtn.textContent = '▶ Listen in My audio';
      audioBtn.onclick = () => window.studioEpisodes?.openEpisode?.(audio.episodeId);
    } else if (audio.status === 'running' || audio.status === 'queued') {
      audioBtn.textContent = audio.status === 'running' ? `Rendering audio (${audio.pct || 0}%)…` : 'Audio queued…';
      audioBtn.disabled = true;
    } else {
      audioBtn.textContent = 'Render as audio episode';
      audioBtn.onclick = async () => {
        audioBtn.disabled = true;
        audioBtn.textContent = 'Queueing audio…';
        try {
          await call('adviceRenderAudio', {
            id: r.id,
            provider: $('adviceProvider')?.value || 'vertex',
            engine: $('epTtsEngine')?.value || 'gemini_flash',
            formats: ($('epFormats')?.value || 'm4b,mp3').split(','),
          });
          activeAudio = { status: 'queued', pct: 0, episodeId: r.episodeId || null, message: 'Queued' };
          setStatus('Personalised coaching audio queued — renders in the background and saves to My audio.');
          renderReport();
        } catch (e) {
          warn(e.message || 'Could not queue audio episode.');
          renderReport();
        }
      };
    }

    const copyBtn = el('button', 'Copy Markdown', 'quiet');
    copyBtn.type = 'button';
    copyBtn.onclick = () => {
      navigator.clipboard?.writeText(toMarkdown(r)).then(() => {
        copyBtn.textContent = 'Copied!';
        setTimeout(() => { copyBtn.textContent = 'Copy Markdown'; }, 1600);
      }).catch(() => {});
    };

    const dlBtn = el('button', 'Download .md', 'quiet');
    dlBtn.type = 'button';
    dlBtn.onclick = () => {
      const blob = new Blob([toMarkdown(r)], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(r.id || 'coaching-review').replace(/[^a-z0-9_-]/gi, '-')}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    actions.append(audioBtn, copyBtn, dlBtn);
    head.append(actions);
    host.append(head);

    // Executive summary + Telemetry pills
    const verdictBox = el('div', '', 'autopsy-verdict');
    verdictBox.append(el('div', 'Executive summary', 'eyebrow'), el('p', r.executiveSummary || ''));
    const t = r.telemetry;
    if (t) {
      const telBar = el('div', '', 'tags');
      telBar.append(el('span', `${t.consultCount} consults`, 'pill'));
      if (t.avgDoctorTalkPct != null) telBar.append(el('span', `Avg GP talk: ${t.avgDoctorTalkPct}%`, 'pill ' + (t.avgDoctorTalkPct > 65 ? 'warn-pill' : '')));
      if (t.avgPivotPct != null) telBar.append(el('span', `Avg mgmt pivot: ${t.avgPivotPct}%`, 'pill ' + (t.avgPivotPct >= 60 ? 'warn-pill' : 'done')));
      if (t.latePivotCount) telBar.append(el('span', `Late pivots: ${t.latePivotCount}/${t.consultCount}`, 'pill warn-pill'));
      if (t.overallClosedQuestionPct != null) telBar.append(el('span', `Closed Qs: ${t.overallClosedQuestionPct}%`, 'pill ' + (t.overallClosedQuestionPct >= 75 ? 'warn-pill' : 'done')));
      if (t.totalClosedPingPongRuns) telBar.append(el('span', `Closed ping-pong: ${t.totalClosedPingPongRuns}`, 'pill ' + (t.totalClosedPingPongRuns >= 2 ? 'safety' : 'warn-pill')));
      if (t.earlyClosedJumpCount) telBar.append(el('span', `Early closed jumps: ${t.earlyClosedJumpCount}/${t.consultCount}`, 'pill ' + (t.earlyClosedJumpCount >= 2 ? 'safety' : 'warn-pill')));
      if (t.signpostedTransitionCount != null) telBar.append(el('span', `Signposted transitions: ${t.signpostedTransitionCount}/${t.consultCount}`, 'pill ' + (t.signpostedTransitionCount >= Math.ceil(t.consultCount / 2) ? 'done' : 'warn-pill')));
      if (t.totalLateHistoryReturns) telBar.append(el('span', `Late history loops: ${t.totalLateHistoryReturns}`, 'pill warn-pill'));
      if (t.totalStackedQuestionTurns) telBar.append(el('span', `Stacked ? turns: ${t.totalStackedQuestionTurns}`, 'pill safety'));
      telBar.append(el('span', `Teach-back: ${t.teachBackCount}/${t.consultCount}`, 'pill ' + (t.teachBackCount >= Math.ceil(t.consultCount / 2) ? 'done' : 'warn-pill')));
      if (t.safetyFlagCount) telBar.append(el('span', `Safety flags: ${t.safetyFlagCount}`, 'pill safety'));
      verdictBox.append(telBar);
      if (Array.isArray(t.topFillers) && t.topFillers.length) {
        const fillTxt = 'Recurring fillers: ' + t.topFillers.map(f => `“${f.phrase}” (${f.totalCount}× across ${f.sessionCount}/${t.consultCount})`).join(' · ');
        verdictBox.append(el('p', fillTxt, 'meta'));
      }
    }
    host.append(verdictBox);

    if (r.customFocusAnswer) {
      const cf = el('div', '', 'keep-card');
      cf.append(el('div', r.customFocus ? `Your focus: ${r.customFocus}` : 'Custom focus answer', 'eyebrow'), el('p', r.customFocusAnswer));
      host.append(cf);
    }

    // Consultation Structure & Questioning Audit (Master Handbook)
    if (r.structureAudit && typeof r.structureAudit === 'object') {
      const sa = r.structureAudit;
      host.append(el('h4', 'Consultation structure & questioning audit', 'autopsy-h4'));
      const box = el('div', '', 'advice-structure-box');
      const sRow = el('div', '', 'row');
      const rating = sa.overallStructureRating || 'partial';
      sRow.append(
        el('strong', 'Master structure adherence (PATIENT → DOCTOR → HINGE → SHARE → COMPLETE)'),
        el('span', rating.toUpperCase(), 'pill ' + (rating === 'strong' ? 'done' : rating === 'weak' ? 'safety' : 'warn-pill'))
      );
      box.append(sRow);
      if (sa.adherenceSummary) box.append(el('p', sa.adherenceSummary));
      if (sa.questioningStyleDiagnosis) {
        const qBox = el('div', '', 'micro-quote cue');
        qBox.append(el('span', 'Questioning style (open vs closed & scattergun): ', 'micro-lbl'), document.createTextNode(sa.questioningStyleDiagnosis));
        box.append(qBox);
      }
      host.append(box);

      for (const b of sa.structureBreakdowns || []) {
        const card = el('div', '', 'micro-card sev-high');
        const bRow = el('div', '', 'row');
        bRow.append(
          el('strong', `${b.stage || 'Structure'} · ${b.issue || ''}`),
          el('span', b.errorType || 'Prioritisation', 'pill video')
        );
        card.append(bRow);
        const metaRow = el('div', '', 'advice-evidence-head');
        if (b.frequency) metaRow.append(el('span', b.frequency, 'meta'));
        const btn = evidenceButton(b.sessionId, b.stationNumber, b.turn);
        if (btn) metaRow.append(btn);
        if (metaRow.childNodes.length) card.append(metaRow);
        if (b.whatHappens) card.append(el('p', b.whatHappens, 'micro-crit'));
        if (b.simpleFix) {
          const fixBox = el('div', '', 'micro-quote said');
          fixBox.append(el('span', 'Simple fix: ', 'micro-lbl'), document.createTextNode(b.simpleFix));
          card.append(fixBox);
        }
        if (b.bridgePhrase) {
          const phBox = el('div', '', 'micro-quote upg');
          phBox.append(el('span', 'Reusable phrase: ', 'micro-lbl'), document.createTextNode(`“${b.bridgePhrase}”`));
          card.append(phBox);
        }
        host.append(card);
      }

      if (Array.isArray(sa.simpleNextCallBlueprint) && sa.simpleNextCallBlueprint.length) {
        host.append(el('h4', 'Your simple 5-step blueprint for the next call', 'autopsy-h4'));
        const bpGrid = el('div', '', 'advice-blueprint-grid');
        for (const step of sa.simpleNextCallBlueprint) {
          const row = el('div', '', 'advice-blueprint-row');
          row.append(
            el('strong', step.stage || '', 'advice-bp-stage'),
            el('span', step.aim || '', 'advice-bp-aim'),
            el('span', step.phrase ? `“${step.phrase}”` : '', 'advice-bp-phrase')
          );
          bpGrid.append(row);
        }
        host.append(bpGrid);
      }
    }

    // Master Handbook Phase Scorecard
    if (Array.isArray(r.handbookScorecard) && r.handbookScorecard.length) {
      host.append(el('h4', 'Master Handbook Phase Scorecard', 'autopsy-h4'));
      const grid = el('div', '', 'autopsy-grid');
      for (const p of r.handbookScorecard) {
        const card = el('div', '', 'score-card');
        const row = el('div', '', 'row');
        row.append(
          el('strong', p.phase || ''),
          el('span', (p.rating || 'partial').toUpperCase(), 'pill ' + (p.rating === 'strong' ? 'done' : p.rating === 'weak' ? 'safety' : 'warn-pill'))
        );
        card.append(row);
        if (p.consistency) card.append(el('span', p.consistency, 'meta'));
        card.append(el('p', p.verdict || ''));
        grid.append(card);
      }
      host.append(grid);
    }

    // Priority Cross-Station Patterns
    if (Array.isArray(r.priorityPatterns) && r.priorityPatterns.length) {
      host.append(el('h4', `Priority cross-station patterns (${r.priorityPatterns.length})`, 'autopsy-h4'));
      for (const p of r.priorityPatterns) {
        const sev = p.severity === 'critical' ? 'critical' : p.severity === 'polish' ? 'polish' : 'high';
        const card = el('div', '', `micro-card sev-${sev}`);
        const row = el('div', '', 'row');
        row.append(
          el('strong', `#${p.rank || ''} · ${p.title || ''}`),
          el('span', sev.toUpperCase(), 'pill ' + (sev === 'critical' ? 'safety' : sev === 'high' ? 'warn-pill' : 'video'))
        );
        card.append(row);
        const subMeta = [p.domain, p.frequency].filter(Boolean).join(' · ');
        if (subMeta) card.append(el('div', subMeta, 'meta'));
        if (p.rootCause) card.append(el('p', p.rootCause, 'micro-crit'));
        if (p.exactRule) {
          const ruleBox = el('div', '', 'micro-quote upg');
          ruleBox.append(el('span', 'Rule to apply: ', 'micro-lbl'), document.createTextNode(p.exactRule));
          card.append(ruleBox);
        }
        for (const ev of p.evidence || []) {
          const evWrap = el('div', '', 'advice-evidence-item');
          const evHead = el('div', '', 'advice-evidence-head');
          const stLbl = ev.stationNumber ? `Station ${String(ev.stationNumber).padStart(3, '0')}${ev.stationTitle ? ` · ${ev.stationTitle}` : ''}` : (ev.stationTitle || 'Consult');
          evHead.append(el('strong', stLbl));
          const btn = evidenceButton(ev.sessionId, ev.stationNumber, ev.turn);
          if (btn) evHead.append(btn);
          evWrap.append(evHead);
          if (ev.patientCue) {
            const cueBox = el('div', '', 'micro-quote cue');
            cueBox.append(el('span', 'Patient cue: ', 'micro-lbl'), document.createTextNode(`“${ev.patientCue}”`));
            evWrap.append(cueBox);
          }
          if (ev.whatYouSaid) {
            const saidBox = el('div', '', 'micro-quote said');
            saidBox.append(el('span', `What you said${ev.turn ? ` (Turn ${ev.turn})` : ''}: `, 'micro-lbl'), document.createTextNode(ev.whatYouSaid));
            evWrap.append(saidBox);
          }
          if (ev.upgradedLine) {
            const upgBox = el('div', '', 'micro-quote upg');
            upgBox.append(el('span', 'Say this instead: ', 'micro-lbl'), document.createTextNode(`“${ev.upgradedLine}”`));
            evWrap.append(upgBox);
          }
          card.append(evWrap);
        }
        host.append(card);
      }
    }

    // UK GP Phrasing Upgrades
    if (Array.isArray(r.phrasingUpgrades) && r.phrasingUpgrades.length) {
      host.append(el('h4', 'UK GP phrasing upgrades', 'autopsy-h4'));
      for (const u of r.phrasingUpgrades) {
        const card = el('div', '', 'micro-card sev-polish');
        const row = el('div', '', 'row');
        row.append(el('strong', u.habitLabel || 'Phrasing upgrade'));
        const btn = evidenceButton(u.sessionId, u.stationNumber, u.turn);
        if (btn) row.append(btn);
        card.append(row);
        const saidBox = el('div', '', 'micro-quote said');
        saidBox.append(el('span', 'What you said: ', 'micro-lbl'), document.createTextNode(`“${u.whatYouSaid}”`));
        const natBox = el('div', '', 'micro-quote upg');
        natBox.append(el('span', 'Say this instead: ', 'micro-lbl'), document.createTextNode(`“${u.sayThisInstead}”`));
        if (u.whyBetter) natBox.append(el('div', u.whyBetter, 'meta'));
        card.append(saidBox, natBox);
        host.append(card);
      }
    }

    // Strengths to Keep Doing
    if (Array.isArray(r.strengthsToKeep) && r.strengthsToKeep.length) {
      host.append(el('h4', 'What you nailed (keep doing)', 'autopsy-h4'));
      for (const k of r.strengthsToKeep) {
        const box = el('div', '', 'keep-card');
        const row = el('div', '', 'row');
        row.append(el('strong', k.habit || ''));
        const btn = evidenceButton(k.sessionId, k.stationNumber, k.turn);
        if (btn) row.append(btn);
        box.append(row);
        if (k.quote) box.append(el('p', `“${k.quote}”`));
        if (k.whyItWorks) box.append(el('p', k.whyItWorks, 'meta'));
        host.append(box);
      }
    }

    // Clinical & Safety Gaps
    if (Array.isArray(r.clinicalAndSafetyGaps) && r.clinicalAndSafetyGaps.length) {
      host.append(el('h4', 'Targeted UK clinical & safety gaps', 'autopsy-h4'));
      for (const g of r.clinicalAndSafetyGaps) {
        const box = el('div', '', 'keep-card');
        const row = el('div', '', 'row');
        row.append(el('strong', g.topic || ''));
        const btn = evidenceButton(g.sessionId, g.stationNumber, null);
        if (btn) row.append(btn);
        box.append(row);
        if (g.gap) box.append(el('p', g.gap));
        if (g.ukStandard) box.append(el('p', 'UK standard: ' + g.ukStandard, 'meta'));
        host.append(box);
      }
    }

    // Action Plan
    if (r.actionPlan) {
      host.append(el('h4', 'Action plan for your next 3 consults', 'autopsy-h4'));
      const box = el('div', '', 'advice-action-box');
      if (r.actionPlan.singleHabitForNext3Calls) {
        box.append(el('div', 'Single habit for your next 3 calls', 'eyebrow'), el('p', r.actionPlan.singleHabitForNext3Calls));
      }
      if (r.actionPlan.nextConsultFocus) {
        box.append(el('div', 'Next consultation focus', 'eyebrow'), el('p', r.actionPlan.nextConsultFocus));
      }
      if (r.actionPlan.microDrills?.length) {
        box.append(el('div', 'Micro-drills', 'eyebrow'));
        const ul = document.createElement('ul');
        for (const d of r.actionPlan.microDrills) ul.append(el('li', d));
        box.append(ul);
      }
      if (r.actionPlan.suggestedFocusAreas?.length) {
        const tags = el('div', '', 'tags');
        for (const a of r.actionPlan.suggestedFocusAreas) tags.append(el('span', a, 'pill video'));
        box.append(tags);
      }
      host.append(box);
    }
  }

  async function loadReport(id) {
    if (!id) return;
    try {
      const res = await call('adviceGet', { id });
      activeReport = res?.report || null;
      activeAudio = res?.audio || null;
      renderSavedBar();
      renderReport();
    } catch (e) {
      warn(e.message || 'Could not load coaching report.');
    }
  }

  async function refreshList(autoOpenLatest = false) {
    try {
      const res = await call('adviceList');
      reports = Array.isArray(res?.reports) ? res.reports : [];
      activeJob = res?.job || null;
      renderSavedBar();
      renderScopePreview();
      if (activeJob?.status === 'running') {
        setStatus(activeJob.phase || 'Analysing consultations…');
        startPolling();
      } else {
        stopPolling();
      }
      if (autoOpenLatest && !activeReport && reports.length) {
        await loadReport(reports[0].id);
      } else if (activeReport) {
        const summary = reports.find(r => r.id === activeReport.id);
        if (summary?.audio) {
          activeAudio = summary.audio;
          renderReport();
        }
      }
    } catch {}
  }

  async function startGenerate() {
    if (activeJob?.status === 'running') return;
    const picked = selectedTargetItems();
    if (!picked.length) return;
    setStatus(`Starting deep review across ${picked.length} ${picked.length === 1 ? 'consultation' : 'consultations'}…`);
    try {
      const res = await call('adviceGenerate', {
        scope,
        sessionIds: scope === 'custom' ? picked.map(h => h.id) : [],
        includeUnmarked: Boolean($('adviceIncludeUnmarked')?.checked),
        customFocus: ($('adviceCustomFocus')?.value || '').trim(),
        provider: $('adviceProvider')?.value || 'vertex',
      });
      activeJob = res?.job || { status: 'running', startedAt: Date.now() };
      renderScopePreview();
      setStatus(activeJob.phase || 'Analysing full transcripts… (usually 30–75s)');
      startPolling();
    } catch (e) {
      setStatus(e.message || 'Could not start coaching review.');
      warn(e.message || 'Could not start coaching review.');
      renderScopePreview();
    }
  }

  // Bind controls
  document.querySelectorAll('[data-advice-scope]').forEach(btn => {
    btn.onclick = () => {
      scope = btn.dataset.adviceScope || 'last5';
      renderScopeControls();
    };
  });
  document.querySelectorAll('[data-advice-chip]').forEach(btn => {
    btn.onclick = () => {
      const inp = $('adviceCustomFocus');
      if (inp) {
        inp.value = btn.dataset.adviceChip || '';
        inp.focus();
      }
    };
  });
  if ($('adviceIncludeUnmarked')) {
    $('adviceIncludeUnmarked').onchange = () => renderScopeControls();
  }
  if ($('advicePickerClear')) {
    $('advicePickerClear').onclick = () => {
      customSelected.clear();
      renderScopeControls();
    };
  }
  if ($('adviceGenerateBtn')) {
    $('adviceGenerateBtn').onclick = startGenerate;
  }
  if ($('adviceSavedSelect')) {
    $('adviceSavedSelect').onchange = () => loadReport($('adviceSavedSelect').value);
  }
  if ($('adviceDeleteBtn')) {
    $('adviceDeleteBtn').onclick = async () => {
      const id = $('adviceSavedSelect')?.value || activeReport?.id;
      if (!id) return;
      const ok = window.studioConfirm
        ? await window.studioConfirm({ title: 'Delete coaching review?', message: 'Delete this saved multi-consult coaching review? Your consultations and any rendered audio in My audio stay intact.', confirmLabel: 'Delete', cancelLabel: 'Cancel', danger: true })
        : confirm('Delete this saved coaching review?');
      if (!ok) return;
      try {
        const res = await call('adviceDelete', { id });
        reports = Array.isArray(res?.reports) ? res.reports : [];
        if (activeReport?.id === id) {
          activeReport = null;
          activeAudio = null;
          if (reports.length) await loadReport(reports[0].id);
          else renderReport();
        }
        renderSavedBar();
      } catch (e) {
        warn(e.message || 'Could not delete coaching review.');
      }
    };
  }

  // Live SSE updates for advice generation & audio rendering
  window.studio?.onAdviceEvent?.(async info => {
    if (!info) return;
    if (info.job) activeJob = info.job;
    if (Array.isArray(info.reports)) reports = info.reports;
    renderSavedBar();
    renderScopePreview();
    if (info.type === 'done' && info.reportId) {
      stopPolling();
      setStatus('Customised coaching review ready.');
      await loadReport(info.reportId);
    } else if (info.type === 'error') {
      stopPolling();
      setStatus(info.error || 'Coaching review generation failed.');
    } else if (activeReport && info.reportId === activeReport.id) {
      const summary = reports.find(r => r.id === activeReport.id);
      if (summary?.audio) { activeAudio = summary.audio; renderReport(); }
    }
  });

  window.studio?.onEpisodeEvent?.(info => {
    if (!activeReport || !info) return;
    const job = info.job;
    if (job && (job.adviceId === activeReport.id || (activeReport.episodeId && job.episodeId === activeReport.episodeId))) {
      activeAudio = {
        episodeId: job.episodeId || activeReport.episodeId || null,
        status: job.status === 'done' ? 'ready' : job.status,
        pct: Number(job.pct || 0),
        message: job.message || '',
      };
      if (job.episodeId) activeReport.episodeId = job.episodeId;
      renderReport();
      if (job.status === 'done') refreshList(false);
    }
  });

  window.adviceUI = {
    onTabOpen() {
      renderScopeControls();
      refreshList(!loadedOnce);
      loadedOnce = true;
    },
    onTabLeave() {
      stopPolling();
    },
    onStateChange() {
      renderScopeControls();
    },
  };
})();
