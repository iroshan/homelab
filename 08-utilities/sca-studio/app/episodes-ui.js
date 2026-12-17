(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };

  let epSubTab = 'library';
  let sourceMode = 'station'; // 'station' | 'paste' | 'raw'
  let episodes = [];
  let playlists = [];
  let selectedPlaylistId = 'unresolved';
  let activePlaylist = null;
  let activePlaylistIndex = -1;
  let lastSavedPosAt = 0;
  let pendingResumeSec = 0;
  let queue = { paused: false, running: false, items: [], logs: [] };
  let activeEpisode = null; // { meta, script, producerNotes, audit }
  let playingEpisode = null;
  let loadedOnce = false;
  let libraryReady = false, libraryFailed = false, playerRequest = 0;
  const voiceLabel = engine => ({gemini_flash:'Gemini 2.5 Flash',gemini_pro:'Gemini 2.5 Pro',chirp_hd:'Chirp 3 HD UK'}[engine] || 'Revision audio');
  let batchSelected = new Set();

  function accountPosScope() {
    const acc = document.body?.dataset?.account || window.studioUI?.getState?.()?.account?.id || 'local';
    return `sca_audio_pos_v1:${acc}:`;
  }

  function readSavedPos(episodeId) {
    if (!episodeId) return null;
    try {
      const raw = localStorage.getItem(accountPosScope() + episodeId);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!Number.isFinite(parsed?.timeSec) || parsed.timeSec < 5) return null;
      if (Number.isFinite(parsed.durationSec) && parsed.durationSec > 0 && parsed.timeSec >= parsed.durationSec - 5) return null;
      return parsed;
    } catch { return null; }
  }

  function writeSavedPos(episodeId, timeSec, durationSec) {
    if (!episodeId || !Number.isFinite(timeSec)) return;
    try {
      if (timeSec < 5 || (Number.isFinite(durationSec) && durationSec > 0 && timeSec >= durationSec - 5)) {
        localStorage.removeItem(accountPosScope() + episodeId);
        return;
      }
      localStorage.setItem(accountPosScope() + episodeId, JSON.stringify({
        timeSec: Math.floor(timeSec),
        durationSec: Number.isFinite(durationSec) && durationSec > 0 ? Math.floor(durationSec) : 0,
        updatedAt: Date.now(),
      }));
    } catch {}
  }

  function clearSavedPos(episodeId) {
    if (!episodeId) return;
    try { localStorage.removeItem(accountPosScope() + episodeId); } catch {}
  }

  async function api(op, args = {}) {
    const res = await window.studio.call(op, args);
    if (!res?.ok) throw Error(res?.error || 'Request failed.');
    return res.value;
  }

  function warn(msg) {
    window.studioUI?.warn?.(msg || '');
  }

  function fmtDuration(ms) {
    const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function fmtBrowseDuration(ms) {
    const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    if (sec >= 3600) {
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      return m > 0 ? `${h}h ${m}m` : `${h}h`;
    }
    return fmtDuration(ms);
  }

  function fmtSize(bytes) {
    const b = Number(bytes) || 0;
    if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(b / 1024)) + ' KB';
  }

  function setStatus(msg) {
    const s = $('epStatusMsg');
    if (s) s.textContent = msg || '';
  }

  function showSubTab(name, silentUrl = false) {
    epSubTab = name;
    for (const [k, btnId, paneId] of [
      ['workbench', 'epTabWorkbench', 'epPaneWorkbench'],
      ['library', 'epTabLibrary', 'epPaneLibrary'],
      ['batch', 'epTabBatch', 'epPaneBatch'],
    ]) {
      $(btnId)?.classList.toggle('selected', k === name);
      if ($(paneId)) $(paneId).hidden = k !== name;
    }
    if (name === 'library') renderLibraryList();
    if (name === 'batch') { renderBatchPicker(); renderQueue(); }
    if (!silentUrl && !$('episodes')?.hidden) {
      const targetUrl = name === 'library' && playingEpisode?.id
        ? `/episodes/play/${encodeURIComponent(playingEpisode.id)}`
        : name === 'library' ? '/episodes' : `/episodes/${name}`;
      window.studioUI?.syncUrl?.(targetUrl, false);
    }
    syncMiniPlayer();
  }

  function setSourceMode(mode) {
    sourceMode = mode;
    $('epSrcStation')?.classList.toggle('selected', mode === 'station');
    $('epSrcAttempt')?.classList.toggle('selected', mode === 'attempt');
    $('epSrcPaste')?.classList.toggle('selected', mode === 'paste');
    $('epSrcRawCase')?.classList.toggle('selected', mode === 'raw');

    if ($('epStationPicker')) $('epStationPicker').hidden = mode !== 'station';
    if ($('epAttemptPicker')) $('epAttemptPicker').hidden = mode !== 'attempt';
    if ($('epRawCaseBox')) $('epRawCaseBox').hidden = mode !== 'raw';
    if ($('epModeWrap')) $('epModeWrap').hidden = mode === 'attempt';
    if ($('epGenScriptBtn')) {
      $('epGenScriptBtn').hidden = mode === 'paste';
      $('epGenScriptBtn').textContent = mode === 'attempt' ? 'Generate Upgraded Script' : 'Generate Script';
    }
    if ($('epOneClickUpgradeBtn')) $('epOneClickUpgradeBtn').hidden = mode !== 'attempt';
    if ($('epImportBtn')) $('epImportBtn').hidden = mode !== 'paste';
    if ($('epUploadLabel')) $('epUploadLabel').hidden = mode !== 'paste';

    if (mode === 'attempt') populateAttemptSelect();
    if (mode === 'paste' && $('epAuditCard')) {
      $('epAuditCard').hidden = false;
      if ($('epEditorTitle') && !activeEpisode) $('epEditorTitle').textContent = 'Paste or Upload Existing TTS Script';
    }
  }

  function populateAttemptSelect() {
    const sel = $('epAttemptSelect');
    const appState = window.studioUI?.getState?.();
    if (!sel) return;
    const prev = sel.value;
    const q = ($('epAttemptSearch')?.value || '').trim().toLowerCase();
    const list = (appState?.history || []).filter(h => {
      if (!q) return true;
      const dateStr = new Date(h.created).toLocaleDateString('en-GB').toLowerCase();
      return (h.topic || '').toLowerCase().includes(q)
        || String(h.number).includes(q)
        || dateStr.includes(q);
    });
    sel.replaceChildren();
    if (!list.length) {
      sel.append(new Option('Complete a practice consultation first to upgrade it here', ''));
      return;
    }
    for (const h of list) {
      const ep = appState?.episodeBySession?.[h.id];
      const mark = ep?.hasAudio ? ' [Upgrade Ready]' : ep ? ' [Upgrade Script]' : '';
      const judgement=h.globalJudgement||h.overallBand;
      const band = judgement ? ' · '+judgement.split('_').map(w=>w[0].toUpperCase()+w.slice(1)).join(' ') : '';
      const dateStr = new Date(h.created).toLocaleDateString('en-GB');
      sel.append(new Option(`${String(h.number).padStart(3, '0')} · ${h.topic} (${dateStr}${band}, ${h.turnCount || '?'} turns)${mark}`, h.id));
    }
    if (prev && list.some(h => h.id === prev)) sel.value = prev;
  }

  function stationSafeTitle(c) {
    if (c?.plan?.mock && !c?.done) return `Reserved Mock · Slot ${String(c.plan.mockOrder).padStart(2, '0')}`;
    return c?.title || '';
  }

  function populateStationSelect() {
    const sel = $('epStationSelect');
    const appState = window.studioUI?.getState?.();
    if (!sel || !appState?.allCatalog) return;
    const prev = sel.value;
    const q = ($('epStationSearch')?.value || '').trim().toLowerCase();
    const list = appState.allCatalog.filter(c => {
      const visibleTitle = stationSafeTitle(c).toLowerCase();
      if (!q) return true;
      if (/^#\d+$/.test(q)) {
        const n = Number(q.slice(1));
        return c.plan?.rank === n || c.number === n;
      }
      return visibleTitle.includes(q) || String(c.number).includes(q) || c.modality.includes(q);
    });
    sel.replaceChildren();
    if (!list.length) {
      sel.append(new Option('No matching stations', ''));
      return;
    }
    for (const c of list) {
      const ep = appState.episodeByFile?.[c.file];
      const mark = ep?.hasAudio ? ' [Audio Ready]' : ep ? ' [Script]' : '';
      const prefix = c.plan?.mock && !c.done ? '' : `${String(c.number).padStart(3, '0')} · `;
      sel.append(new Option(`${prefix}${stationSafeTitle(c)} (${c.modality})${mark}`, c.file));
    }
    if (prev && list.some(c => c.file === prev)) sel.value = prev;
  }

  function renderAudit(audit, meta = null) {
    const card = $('epAuditCard');
    const badges = $('epAuditBadges');
    const details = $('epAuditDetails');
    if (!card || !badges || !details) return;
    card.hidden = false;
    badges.replaceChildren();
    details.replaceChildren();

    if (!audit) {
      details.hidden = true;
      return;
    }
    const st = audit.stats || {};
    const addBadge = (txt, cls = '') => {
      const p = el('span', txt, 'pill ' + cls);
      badges.append(p);
    };
    addBadge(audit.ok ? '✓ Valid Script' : `✗ ${audit.errors.length} Error${audit.errors.length === 1 ? '' : 's'}`, audit.ok ? 'done' : 'safety');
    if (audit.warnings?.length) addBadge(`${audit.warnings.length} Warning${audit.warnings.length === 1 ? '' : 's'}`, 'warn-pill');
    if (st.partBWords) addBadge(`Part B: ${st.partBWords}w (~${st.estPartBMin}m)`);
    if (st.outsidePartBWords) addBadge(`Teaching: ${st.outsidePartBWords}w`);
    if (st.totalWords) addBadge(`Total ~${st.estTotalMin}m · ${st.blocks} blocks`);
    if (Number.isFinite(st.estCostUsd)) addBadge(`Est. TTS ~$${st.estCostUsd.toFixed(3)}`);
    if (meta?.consultOverLimit && meta?.consultDurationMs) {
      addBadge(`Consult ${(meta.consultDurationMs / 60000).toFixed(1)}m (≥12m limit)`, 'safety');
    }
    if (meta?.audioStale) addBadge('Script changed — re-render audio', 'warn-pill');
    if (document.body.dataset.account==='owner' && meta?.cachedBlocks && meta?.totalBlocks) addBadge(`Cache ${meta.cachedBlocks}/${meta.totalBlocks}`, 'video');

    const lines = [
      ...(meta?.consultOverLimit && meta?.consultDurationMs ? [{ text: `REVIEW: Rendered consultation is ${(meta.consultDurationMs / 60000).toFixed(2)} min (≥ 12.00 min SCA limit). Shorten Chapter 4 and re-render.`, cls: 'audit-err' }] : []),
      ...(meta?.audioStale ? [{ text: 'WARN: Script changed since the last render. Re-render audio before listening or publishing.', cls: 'audit-warn' }] : []),
      ...(audit.errors || []).map(e => ({ text: 'ERROR: ' + e, cls: 'audit-err' })),
      ...(audit.warnings || []).map(w => ({ text: 'WARN: ' + w, cls: 'audit-warn' })),
    ];
    if (lines.length) {
      details.hidden = false;
      for (const l of lines) details.append(el('div', l.text, l.cls));
    } else {
      details.hidden = true;
    }

    const hasIssues = (audit.errors?.length || 0) + (audit.warnings?.length || 0) > 0;
    if ($('epAutoFixBtn')) $('epAutoFixBtn').hidden = !activeEpisode || !hasIssues;
    if ($('epSaveScriptBtn')) $('epSaveScriptBtn').hidden = !activeEpisode;
    if ($('epRenderBtn')) $('epRenderBtn').hidden = !activeEpisode || !audit.ok;
    if ($('epNewDraftBtn')) $('epNewDraftBtn').hidden = !activeEpisode;
  }

  function renderActiveEpisodeLinks(meta) {
    const box = $('epActiveEpisodeLinks');
    if (!box) return;
    box.replaceChildren();
    if (!meta?.id) return;
    if (meta.files?.m4b) {
      const a = el('a', '↓ M4B', 'ep-link-btn');
      a.href = `/episode-audio/${encodeURIComponent(meta.id)}/m4b?download=1`;
      box.append(a);
    }
    if (meta.files?.mp3) {
      const a = el('a', '↓ MP3', 'ep-link-btn');
      a.href = `/episode-audio/${encodeURIComponent(meta.id)}/mp3?download=1`;
      box.append(a);
    }
    const playBtn = meta.files?.m4b || meta.files?.mp3 ? el('button', '▶ Listen', 'quiet') : null;
    if (playBtn) {
      playBtn.type = 'button';
      playBtn.onclick = () => openPlayer(meta.id);
      box.append(playBtn);
    }
  }

  function renderAutopsyReport(container, autopsy) {
    if (!container) return;
    container.replaceChildren();
    if (!autopsy) {
      container.hidden = true;
      return;
    }

    const t = autopsy.telemetry || {};
    const verdictBox = el('div', '', 'autopsy-verdict');
    verdictBox.append(el('div', 'Detailed review summary', 'eyebrow'), el('p', autopsy.headlineVerdict || ''));
    const telBar = el('div', '', 'tags');
    if (t.durationLabel && t.durationLabel !== 'Unknown') telBar.append(el('span', `Duration: ${t.durationLabel}`, 'pill'));
    if (Number.isFinite(t.doctorTalkPct)) telBar.append(el('span', `GP Talk: ${t.doctorTalkPct}% (${t.doctorWords}w vs ${t.patientWords}w pt)`, 'pill ' + (t.doctorTalkPct > 65 ? 'warn-pill' : '')));
    if (t.estimatedPivotTurn) telBar.append(el('span', `Mgmt Pivot: Turn ${t.estimatedPivotTurn}/${t.totalTurns} (${t.estimatedPivotPct}%)`, 'pill ' + (t.estimatedPivotPct > 65 ? 'warn-pill' : 'done')));
    if (t.stackedQuestionTurns?.length) telBar.append(el('span', `${t.stackedQuestionTurns.length} Stacked ? Turns`, 'pill safety'));
    if (t.monologueTurns?.length) telBar.append(el('span', `${t.monologueTurns.length} Monologues >80w`, 'pill warn-pill'));
    if (Number.isFinite(t.closedQuestionPct) && t.doctorQuestionTurns > 0) {
      telBar.append(el('span', `Closed Qs: ${t.closedQuestionPct}% (${t.closedQuestionTurns}c/${t.openQuestionTurns}o)`, 'pill ' + (t.doctorQuestionTurns >= 4 && t.closedQuestionPct >= 75 ? 'warn-pill' : 'done')));
    }
    if (t.earlyClosedJump) telBar.append(el('span', 'Early closed Q before open story', 'pill safety'));
    if (typeof t.signpostedTransition === 'boolean' && (t.doctorQuestionTurns >= 4 || t.signpostedTransition)) {
      telBar.append(el('span', t.signpostedTransition ? 'Transition signposted' : 'No transition signpost', 'pill ' + (t.signpostedTransition ? 'done' : 'warn-pill')));
    }
    if (Array.isArray(t.lateHistoryReturnTurns) && t.lateHistoryReturnTurns.length) {
      telBar.append(el('span', `${t.lateHistoryReturnTurns.length} Late history return${t.lateHistoryReturnTurns.length === 1 ? '' : 's'}`, 'pill warn-pill'));
    }
    verdictBox.append(telBar);
    container.append(verdictBox);

    if (autopsy.structureAudit && typeof autopsy.structureAudit === 'object') {
      const sa = autopsy.structureAudit;
      container.append(el('h4', 'Consultation structure & questioning audit', 'autopsy-h4'));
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
      container.append(box);
      for (const b of sa.structureBreakdowns || []) {
        const card = el('div', '', 'micro-card sev-high');
        const bRow = el('div', '', 'row');
        bRow.append(
          el('strong', `${b.stage || 'Structure'} · ${b.issue || ''}${b.turn ? ` (Turn ${b.turn})` : ''}`),
          el('span', b.errorType || 'Prioritisation', 'pill video')
        );
        card.append(bRow);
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
        container.append(card);
      }
      if (Array.isArray(sa.simpleNextCallBlueprint) && sa.simpleNextCallBlueprint.length) {
        container.append(el('h4', 'Simple 5-step blueprint for this station', 'autopsy-h4'));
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
        container.append(bpGrid);
      }
    }

    if (Array.isArray(autopsy.handbookScorecard) && autopsy.handbookScorecard.length) {
      container.append(el('h4', 'Master Handbook Phase Scorecard', 'autopsy-h4'));
      const grid = el('div', '', 'autopsy-grid');
      for (const p of autopsy.handbookScorecard) {
        const card = el('div', '', 'score-card');
        const head = el('div', '', 'row');
        head.append(el('strong', p.phase || ''), el('span', (p.rating || 'partial').toUpperCase(), 'pill ' + (p.rating === 'strong' ? 'done' : p.rating === 'weak' ? 'safety' : 'warn-pill')));
        card.append(head);
        if (p.turnRange) card.append(el('span', p.turnRange, 'meta'));
        card.append(el('p', p.verdict || ''));
        grid.append(card);
      }
      container.append(grid);
    }

    if (autopsy.recurringPatternCheck && typeof autopsy.recurringPatternCheck === 'object') {
      const rp = autopsy.recurringPatternCheck;
      container.append(el('h4', 'Your Cross-Station Pattern & Drill Check', 'autopsy-h4'));
      const box = el('div', '', 'keep-card');
      if (rp.lastDrillCheck) box.append(el('p', 'Last Drill Check: ' + rp.lastDrillCheck));
      if (rp.improvedHabits?.length) {
        const g = el('div', 'Improved vs past calls: ' + rp.improvedHabits.join(' · '), 'meta');
        box.append(g);
      }
      if (rp.repeatedHabits?.length) {
        const w = el('div', 'Still repeating: ' + rp.repeatedHabits.join(' · '), 'audit-warn');
        box.append(w);
      }
      container.append(box);
    }

    if (autopsy.questionEfficiencyAudit || autopsy.telemetry?.closedPingPongRuns) {
      container.append(el('h4', 'Question Efficiency & Ping-Pong Audit', 'autopsy-h4'));
      const qBox = el('div', '', 'keep-card');
      const t = autopsy.telemetry || {};
      const qPills = el('div', '', 'ingest-checks');
      if (Number.isFinite(t.openQuestionCount)) qPills.append(el('span', `Open questions: ${t.openQuestionCount}`, 'pill video'));
      if (Array.isArray(t.closedPingPongRuns)) {
        qPills.append(el('span', `Closed ping-pong runs: ${t.closedPingPongRuns.length}`, 'pill ' + (t.closedPingPongRuns.length >= 2 ? 'warn-pill' : 'done')));
      }
      if (typeof t.teachBackDetected === 'boolean') {
        qPills.append(el('span', t.teachBackDetected ? 'Teach-back: Detected' : 'Teach-back: Not detected', 'pill ' + (t.teachBackDetected ? 'done' : 'safety')));
      }
      if (qPills.childNodes.length) qBox.append(qPills);
      if (autopsy.questionEfficiencyAudit) qBox.append(el('p', autopsy.questionEfficiencyAudit));
      container.append(qBox);
    }

    if (Array.isArray(autopsy.keepDoing) && autopsy.keepDoing.length) {
      container.append(el('h4', 'What You Nailed (Keep Doing)', 'autopsy-h4'));
      for (const k of autopsy.keepDoing) {
        const box = el('div', '', 'keep-card');
        box.append(el('strong', `Turn ${k.turn || '?'}: “${k.quote || ''}”`), el('p', k.whyItWorked || ''));
        container.append(box);
      }
    }

    if (Array.isArray(autopsy.microMoments) && autopsy.microMoments.length) {
      container.append(el('h4', `Key consultation moments (${autopsy.microMoments.length})`, 'autopsy-h4'));
      for (const m of autopsy.microMoments) {
        const sev = m.severity === 'critical' ? 'critical' : m.severity === 'high' ? 'high' : 'polish';
        const card = el('div', '', `micro-card sev-${sev}`);
        const head = el('div', '', 'row');
        head.append(
          el('strong', `#${m.id || ''} · ${m.phase || ''} · ${(m.category || '').replace(/_/g, ' ')}`),
          el('span', sev.toUpperCase(), 'pill ' + (sev === 'critical' ? 'safety' : sev === 'high' ? 'warn-pill' : 'video'))
        );
        card.append(head);

        const cueBox = el('div', '', 'micro-quote cue');
        cueBox.append(el('span', `Patient Cue (Turn ${m.patientTurn || '?'}): `, 'micro-lbl'), document.createTextNode(`“${m.patientCue || ''}”`));
        const saidBox = el('div', '', 'micro-quote said');
        saidBox.append(el('span', `What You Said (Turn ${m.doctorTurn || '?'}): `, 'micro-lbl'), document.createTextNode(m.whatYouSaid || ''));
        const critBox = el('p', m.microCritique || '', 'micro-crit');
        const upgBox = el('div', '', 'micro-quote upg');
        upgBox.append(el('span', 'Dr Orus Upgrade: ', 'micro-lbl'), document.createTextNode(`“${m.upgradedLine || ''}”`));
        if (m.whyBetter) upgBox.append(el('div', m.whyBetter, 'meta'));

        card.append(cueBox, saidBox, critBox, upgBox);
        container.append(card);
      }
    }

    if (autopsy.eightPointAudit && typeof autopsy.eightPointAudit === 'object') {
      container.append(el('h4', '8-Point Completion Loop Audit', 'autopsy-h4'));
      const grid = el('div', '', 'eight-pt-grid');
      const labels = [
        ['today', '1. Today'], ['owner', '2. Owner'], ['when', '3. When'], ['results', '4. Results'],
        ['interim', '5. Interim'], ['followUp', '6. Follow-up'], ['failurePlan', '7. Failure Plan'], ['safetyNet', '8. Safety Net'],
      ];
      for (const [k, lbl] of labels) {
        const it = autopsy.eightPointAudit[k] || { status: 'missing', note: '' };
        const cell = el('div', '', 'eight-pt-cell');
        const head = el('div', '', 'row');
        head.append(el('strong', lbl), el('span', (it.status || 'missing').toUpperCase(), 'pill ' + (it.status === 'met' ? 'done' : it.status === 'missing' ? 'safety' : 'warn-pill')));
        cell.append(head, el('p', it.note || '', 'meta'));
        grid.append(cell);
      }
      container.append(grid);
    }

    if (Array.isArray(autopsy.ukEnglishSurgery) && autopsy.ukEnglishSurgery.length) {
      container.append(el('h4', 'UK GP phrasing suggestions', 'autopsy-h4'));
      for (const u of autopsy.ukEnglishSurgery) {
        const card = el('div', '', 'micro-card sev-polish');
        const saidBox = el('div', '', 'micro-quote said');
        saidBox.append(el('span', `Turn ${u.turn || '?'} Said: `, 'micro-lbl'), document.createTextNode(`“${u.said || ''}”`));
        const natBox = el('div', '', 'micro-quote upg');
        natBox.append(el('span', 'Natural UK GP: ', 'micro-lbl'), document.createTextNode(`“${u.naturalUkGp || ''}”`));
        if (u.why) natBox.append(el('div', u.why, 'meta'));
        card.append(saidBox, natBox);
        container.append(card);
      }
    }

    if (Array.isArray(autopsy.wordingHabits) && autopsy.wordingHabits.length) {
      container.append(el('h4', 'Wording & UK English Habits to Fix', 'autopsy-h4'));
      for (const w of autopsy.wordingHabits) {
        const box = el('div', '', 'keep-card');
        box.append(el('strong', w.habit || ''));
        if (w.examples?.length) box.append(el('div', w.examples.join(' · '), 'meta'));
        if (w.fixRule) box.append(el('p', 'Fix: ' + w.fixRule));
        container.append(box);
      }
    }

    if (Array.isArray(autopsy.clinicalGaps) && autopsy.clinicalGaps.length) {
      container.append(el('h4', 'Targeted UK Clinical & Guidance Gaps', 'autopsy-h4'));
      for (const g of autopsy.clinicalGaps) {
        const box = el('div', '', 'keep-card');
        box.append(el('strong', g.topic || ''));
        if (g.missedInConsult) box.append(el('div', 'Missed: ' + g.missedInConsult, 'meta'));
        if (g.ukGuidanceRule) box.append(el('p', g.ukGuidanceRule));
        if (g.whatIfPivot) box.append(el('div', 'What If? Pivot: ' + g.whatIfPivot, 'meta'));
        container.append(box);
      }
    }

    if (Array.isArray(autopsy.topThreeDrills) && autopsy.topThreeDrills.length) {
      container.append(el('h4', 'Top 3 Habits for Your Next Consultation', 'autopsy-h4'));
      const ol = document.createElement('ol');
      ol.className = 'autopsy-drills';
      for (const d of autopsy.topThreeDrills) ol.append(el('li', d));
      container.append(ol);
    }
  }

  function loadIntoWorkbench(detail) {
    activeEpisode = detail;
    if ($('epEditorTitle')) $('epEditorTitle').textContent = detail.meta?.title || 'Episode Script';
    if ($('epScriptArea')) $('epScriptArea').value = detail.script || '';
    if ($('epNotesArea')) $('epNotesArea').value = detail.producerNotes || '';
    if (detail.meta?.mode && $('epMode')) $('epMode').value = detail.meta.mode;
    if (detail.meta?.engine && $('epTtsEngine')) $('epTtsEngine').value = detail.meta.engine;
    const hasAutopsy = !!detail.autopsy;
    if ($('epShowAutopsyBtn')) $('epShowAutopsyBtn').hidden = !hasAutopsy;
    if (hasAutopsy) renderAutopsyReport($('epAutopsyPane'), detail.autopsy);
    showEditorPane(hasAutopsy ? 'autopsy' : 'script');
    renderAudit(detail.audit, detail.meta);
    renderActiveEpisodeLinks(detail.meta);
  }

  function showEditorPane(which) {
    const mode = (which === 'autopsy' && activeEpisode?.autopsy) ? 'autopsy' : (which === 'notes' ? 'notes' : 'script');
    $('epShowAutopsyBtn')?.classList.toggle('selected', mode === 'autopsy');
    $('epShowScriptBtn')?.classList.toggle('selected', mode === 'script');
    $('epShowNotesBtn')?.classList.toggle('selected', mode === 'notes');
    if ($('epAutopsyPane')) $('epAutopsyPane').hidden = mode !== 'autopsy';
    if ($('epScriptArea')) $('epScriptArea').hidden = mode !== 'script';
    if ($('epNotesArea')) $('epNotesArea').hidden = mode !== 'notes';
  }

  function formatEpisodeTitleAndSub(ep) {
    const rawTitle = String(ep?.title || ep?.id || 'Episode').trim();
    const appState = window.studioUI?.getState?.();
    const matchCase = ep?.caseFile
      ? appState?.allCatalog?.find(c => c.file === ep.caseFile)
      : (ep?.sessionId ? appState?.history?.find(h => h.id === ep.sessionId) : null);
    let title = rawTitle;
    let patient = matchCase?.patientName || '';
    if (matchCase?.displayTopic) {
      const suffixMatch = rawTitle.match(/\s*(\([^)]+\))\s*$/);
      title = matchCase.displayTopic + (suffixMatch ? ' ' + suffixMatch[1] : '');
    } else {
      title = rawTitle.replace(/^Station\s+\d{3}\s*[-–—·]\s*/i, '').trim() || rawTitle;
    }
    return { title, patient };
  }

  function renderBadges() {
    const libCount = $('epLibCount');
    if (libCount) {
      if (!libraryReady) {
        libCount.textContent = libraryFailed ? '—' : '…';
        libCount.setAttribute('aria-label', libraryFailed ? 'Episode count unavailable' : 'Loading episode count');
      } else {
        libCount.textContent = String(episodes.length);
        libCount.removeAttribute('aria-label');
      }
    }

    const activeJobs = (queue.items || []).filter(i => i.status === 'running' || i.status === 'queued').length;
    const badge = $('epQueueBadge');
    if (badge) {
      badge.hidden = activeJobs === 0;
      badge.textContent = String(activeJobs);
    }
    const batchBadge = $('epBatchCount');
    if (batchBadge) {
      batchBadge.hidden = activeJobs === 0;
      batchBadge.textContent = String(activeJobs);
    }
  }

  function renderLibraryJobs() {
    const host = $('epLibJobs');
    if (!host) return;
    const relevant = (queue.items || []).filter(j => ['queued', 'running', 'error', 'cancelled'].includes(j.status)).slice().reverse();
    host.replaceChildren();
    host.hidden = !relevant.length;
    if (!relevant.length) return;
    for (const job of relevant) {
      const card = el('div', '', 'ep-lib-job-card' + (job.status === 'error' ? ' is-error' : ''));
      const left = el('div', '', 'ep-lib-info');
      const statusLbl = job.status === 'running' ? `In progress (${job.pct || 0}%)`
        : job.status === 'queued' ? 'Queued'
        : job.status === 'error' ? 'Failed' : 'Cancelled';
      left.append(el('strong', `${job.title || 'Audio episode'} · ${statusLbl}`));
      left.append(el('span', job.error || job.message || '', 'meta'));
      const right = el('div', '', 'ep-lib-actions');
      if (job.status === 'error' || job.status === 'cancelled') {
        const retry = el('button', 'Retry', 'primary');
        retry.type = 'button';
        retry.onclick = async () => {
          warn('');
          try {
            const res = await api('episodeQueueControl', { cmd: 'retryJob', jobId: job.jobId });
            queue = res.queue; episodes = res.episodes || episodes;
            renderBadges(); renderLibraryList();
            window.studioUI?.onEpisodeQueue?.(queue);
          } catch (e) { warn(e.message); }
        };
        right.append(retry);
      } else if (job.status === 'running') {
        const cancel = el('button', 'Cancel', 'quiet ctrl-danger');
        cancel.type = 'button';
        cancel.onclick = async () => {
          warn('');
          try {
            const res = await api('episodeQueueControl', { cmd: 'cancelCurrent' });
            queue = res.queue; renderBadges(); renderLibraryList();
          } catch (e) { warn(e.message); }
        };
        right.append(cancel);
      }
      card.append(left, right);
      host.append(card);
    }
  }

  function renderPlaylists() {
    const card = $('epPlaylistsCard');
    const tabsHost = $('epPlaylistTabs');
    const itemsHost = $('epPlaylistItems');
    const descEl = $('epPlaylistDesc');
    const playAllBtn = $('epPlaylistPlayAll');
    if (!card || !tabsHost || !itemsHost) return;

    const list = Array.isArray(playlists) && playlists.length ? playlists : [
      { id: 'unresolved', title: 'Unresolved learning points', description: 'Ready audio matched to active safety flags, due repeats, weak domains or recurring feedback.', totalDurationMs: 0, items: [] },
      { id: 'quick', title: 'Quick revision', description: 'Shortest ready revision episodes using actual audio duration.', totalDurationMs: 0, items: [] },
      { id: 'recent', title: 'Recently generated', description: 'Your newest ready revision audio and personal upgrades.', totalDurationMs: 0, items: [] },
    ];
    if (!list.some(p => p.id === selectedPlaylistId)) {
      selectedPlaylistId = (list.find(p => p.items?.length) || list[0]).id;
    }
    const current = list.find(p => p.id === selectedPlaylistId) || list[0];

    tabsHost.replaceChildren();
    for (const pl of list) {
      const btn = el('button', '', 'ep-playlist-tab' + (pl.id === current.id ? ' selected' : ''));
      btn.type = 'button';
      btn.role = 'tab';
      btn.setAttribute('aria-selected', pl.id === current.id ? 'true' : 'false');
      const count = pl.items?.length || 0;
      btn.append(
        el('span', pl.title, 'ep-pl-tab-title'),
        el('span', !libraryReady ? (libraryFailed?'—':'…') : count ? `${count} · ${fmtBrowseDuration(pl.totalDurationMs)}` : '0', 'ep-pl-tab-meta')
      );
      btn.onclick = () => {
        selectedPlaylistId = pl.id;
        renderPlaylists();
      };
      tabsHost.append(btn);
    }

    if (descEl) descEl.textContent = current.description || '';
    if (playAllBtn) {
      const hasItems = (current.items?.length || 0) > 0;
      playAllBtn.hidden = !hasItems;
      if (hasItems) {
        const firstResumableIdx = current.items.findIndex(it => readSavedPos(it.episodeId));
        playAllBtn.textContent = firstResumableIdx >= 0 ? 'Resume playlist' : `Play all (${current.items.length})`;
        playAllBtn.onclick = () => {
          const startIdx = firstResumableIdx >= 0 ? firstResumableIdx : 0;
          openPlayer(current.items[startIdx].episodeId, { playlist: current, index: startIdx });
        };
      }
    }

    itemsHost.replaceChildren();
    if (!libraryReady) {
      if(libraryFailed)return;
      for (let i = 0; i < 2; i++) itemsHost.append(el('div', '', 'ep-skeleton-row'));
      return;
    }
    if (!current.items?.length) {
      const emptyMsg = current.id === 'unresolved'
        ? 'No ready audio matches unresolved learning points yet. Complete a debrief or create audio for a flagged station when you are ready.'
        : 'No ready revision audio in this playlist yet. Generate or render an episode in Create audio to build your library.';
      itemsHost.append(el('p', emptyMsg, 'meta ep-pl-empty'));
      return;
    }

    current.items.forEach((item, idx) => {
      const row = el('div', '', 'ep-pl-row' + (playingEpisode?.id === item.episodeId ? ' is-playing' : ''));
      const info = el('div', '', 'ep-pl-info');
      const head = el('div', '', 'ep-lib-title-row');
      const epRef = episodes.find(e => e.id === item.episodeId) || item;
      const fmtEp = formatEpisodeTitleAndSub({ ...epRef, title: item.title });
      head.append(el('strong', fmtEp.title));
      if (item.durationMs > 0) head.append(el('span', fmtDuration(item.durationMs), 'pill'));
      const saved = readSavedPos(item.episodeId);
      if (saved) head.append(el('span', `Resume ${fmtDuration(saved.timeSec * 1000)}`, 'pill video'));
      if (item.shared) head.append(el('span', 'Shared', 'pill'));
      info.append(head);
      const subReason = [fmtEp.patient, item.reason || ''].filter(Boolean).join(' · ');
      info.append(el('span', subReason, 'meta ep-pl-reason'));
      if (item.guidanceNotice) info.append(el('span', item.guidanceNotice, 'meta'));

      const actions = el('div', '', 'ep-lib-actions');
      const isThisPlaying = playingEpisode?.id === item.episodeId && !$('epPlayer')?.paused;
      const playBtn = el('button', isThisPlaying ? 'Pause' : (saved ? 'Resume' : 'Play'), 'primary');
      playBtn.type = 'button';
      playBtn.onclick = () => {
        if (playingEpisode?.id === item.episodeId && $('epPlayer')) {
          if ($('epPlayer').error) openPlayer(item.episodeId,{playlist:current,index:idx});
          else if ($('epPlayer').paused) $('epPlayer').play().catch(() => {});
          else $('epPlayer').pause();
        } else {
          openPlayer(item.episodeId, { playlist: current, index: idx });
        }
      };
      actions.append(playBtn);
      if (item.sessionId) {
        const attemptBtn = el('button', 'View attempt', 'quiet');
        attemptBtn.type = 'button';
        attemptBtn.onclick = () => window.studioUI?.openAttempt?.(item.sessionId);
        actions.append(attemptBtn);
      }
      row.append(info, actions);
      itemsHost.append(row);
    });
  }

  function syncPlaylistBar() {
    const bar = $('epPlaylistBar');
    const lbl = $('epPlaylistBarLabel');
    const prevBtn = $('epPlaylistPrev');
    const nextBtn = $('epPlaylistNext');
    if (!bar || !lbl) return;
    const valid = activePlaylist && Array.isArray(activePlaylist.items) && activePlaylistIndex >= 0 && activePlaylistIndex < activePlaylist.items.length;
    bar.hidden = !valid;
    if (!valid) return;
    lbl.textContent = `Playlist: ${activePlaylist.title} (${activePlaylistIndex + 1} of ${activePlaylist.items.length})`;
    if (prevBtn) {
      prevBtn.disabled = activePlaylistIndex <= 0;
      prevBtn.onclick = () => {
        if (activePlaylistIndex > 0) {
          const nextIdx = activePlaylistIndex - 1;
          openPlayer(activePlaylist.items[nextIdx].episodeId, { playlist: activePlaylist, index: nextIdx });
        }
      };
    }
    if (nextBtn) {
      nextBtn.disabled = activePlaylistIndex >= activePlaylist.items.length - 1;
      nextBtn.onclick = () => {
        if (activePlaylistIndex < activePlaylist.items.length - 1) {
          const nextIdx = activePlaylistIndex + 1;
          openPlayer(activePlaylist.items[nextIdx].episodeId, { playlist: activePlaylist, index: nextIdx });
        }
      };
    }
  }

  function renderLibraryList() {
    renderLibraryJobs();
    renderPlaylists();
    const list = $('epLibraryList');
    const summary = $('epLibSummary');
    if (!list) return;
    const q = ($('epLibSearch')?.value || '').trim().toLowerCase();
    const filt = $('epLibFilter')?.value || 'all';
    const items = episodes.filter(ep => {
      const hasAudio = !!(ep.files?.m4b || ep.files?.mp3);
      if (filt === 'upgrade' && !ep.isPersonalUpgrade) return false;
      if (filt === 'ready' && !hasAudio) return false;
      if (filt === 'script' && hasAudio) return false;
      if (!q) return true;
      return (ep.title || '').toLowerCase().includes(q)
        || String(ep.caseNumber || '').includes(q)
        || (ep.mode || '').toLowerCase().includes(q);
    });
    if (!libraryReady) {
      if (libraryFailed) {
        summary.textContent='Audio library unavailable. Check your connection and try again.';
        const retry=el('button','Try again','quiet');
        retry.onclick=()=>{libraryFailed=false;renderLibraryList();refreshEpisodes();};
        list.replaceChildren(retry);
        return;
      }
      if (summary) summary.textContent = 'Loading audio library…';
      list.replaceChildren();
      for (let i = 0; i < 3; i++) list.append(el('div', '', 'ep-skeleton-row'));
      return;
    }
    if (summary) {
      const readyCount = episodes.filter(e => e.files?.m4b || e.files?.mp3).length;
      const attemptReadyCount = episodes.filter(e => (e.files?.m4b || e.files?.mp3) && e.sessionId).length;
      const distinctAttemptsWithAudio = new Set(episodes.filter(e => (e.files?.m4b || e.files?.mp3) && e.sessionId).map(e => e.sessionId)).size;
      const standaloneReadyCount = Math.max(0, readyCount - attemptReadyCount);
      const scriptOnlyCount = Math.max(0, episodes.length - readyCount);
      const prefix = items.length !== episodes.length ? `${items.length} shown of ` : '';
      const breakdown = [];
      if (distinctAttemptsWithAudio > 0 && standaloneReadyCount > 0) {
        breakdown.push(`${readyCount} playable (${distinctAttemptsWithAudio} ${distinctAttemptsWithAudio === 1 ? 'attempt' : 'attempts'} with audio · ${standaloneReadyCount} standalone)`);
      } else if (distinctAttemptsWithAudio > 0) {
        breakdown.push(`${readyCount} playable across ${distinctAttemptsWithAudio} ${distinctAttemptsWithAudio === 1 ? 'attempt' : 'attempts'}`);
      } else {
        breakdown.push(`${readyCount} playable`);
      }
      if (scriptOnlyCount > 0) breakdown.push(`${scriptOnlyCount} ${scriptOnlyCount === 1 ? 'script' : 'scripts'} only`);
      summary.textContent = `${prefix}${episodes.length} ${episodes.length === 1 ? 'episode' : 'episodes'} · ${breakdown.join(' · ')}`;
    }
    list.replaceChildren();
    if (!items.length) {
      list.append(el('p', episodes.length?'No matching episodes. Change your search or filter.':'No saved audio episodes yet. Switch to Create audio to make your first episode.', 'meta'));
      return;
    }
    for (const ep of items) {
      const row = el('div', '', 'ep-lib-row');
      const left = el('div', '', 'ep-lib-info');
      const titleWrap = el('div', '', 'ep-lib-title-row');
      const fmtEp = formatEpisodeTitleAndSub(ep);
      titleWrap.append(el('strong', fmtEp.title));
      if (ep.isPersonalUpgrade) titleWrap.append(el('span', 'Personalised', 'pill upgrade'));
      else if (ep.hasAutopsy || ep.mode === 'upgrade_forensic') titleWrap.append(el('span', 'Detailed review', 'pill video'));
      left.append(titleWrap);
      const metaParts = [
        ep.caseNumber ? `Station ${String(ep.caseNumber).padStart(3, '0')}` : '',
        fmtEp.patient,
        ep.durationMs ? fmtDuration(ep.durationMs) : (ep.stats?.estTotalMin ? `~${ep.stats.estTotalMin}m est.` : ''),
        ep.files?.m4b ? `M4B (${fmtSize(ep.files.m4b.size)})` : '',
        ep.files?.mp3 ? `MP3 (${fmtSize(ep.files.mp3.size)})` : '',
      ].filter(Boolean);
      left.append(el('span', metaParts.join(' · '), 'meta'));

      const right = el('div', '', 'ep-lib-actions');
      if(ep.guidanceNotice){
        left.append(el('strong',ep.guidanceNotice));
        if(ep.caseFile){
          const renew=el('button','Prepare new script');
          renew.type='button';
          renew.onclick=()=>ep.sessionId&&!ep.shared?window.studioEpisodes.openForAttempt(ep.sessionId):window.studioEpisodes.openForCase(ep.caseFile);
          right.append(renew);
        }
      }
      const hasAudio = !!(ep.files?.m4b || ep.files?.mp3);
      if (hasAudio) {
        const saved = readSavedPos(ep.id);
        const isThisPlaying = playingEpisode?.id === ep.id && !$('epPlayer')?.paused;
        const play = el('button', isThisPlaying ? 'Pause' : (saved ? `Resume ${fmtDuration(saved.timeSec * 1000)}` : 'Play'), 'primary');
        play.type = 'button';
        play.onclick = () => {
          if (playingEpisode?.id === ep.id && $('epPlayer')) {
            if ($('epPlayer').error) openPlayer(ep.id);
            else if ($('epPlayer').paused) $('epPlayer').play().catch(() => {});
            else $('epPlayer').pause();
          } else {
            openPlayer(ep.id);
          }
        };
        right.append(play);
      }
      if(ep.shared){
        titleWrap.append(el('span','Shared','pill'));
        row.append(left,right);
        list.append(row);
        continue;
      }
      if(document.body.dataset.account==='owner' && hasAudio && !ep.isPersonalUpgrade && !ep.isPortfolioAdvice && !ep.sessionId && !ep.hasAutopsy && !ep.id.startsWith('upg-') && !ep.id.startsWith('adv-')){
        const share=el('button',ep.published?'Unpublish':'Share with members','quiet');
        share.type='button';
        share.onclick=async()=>{
          if(!ep.published&&!(await (window.studioConfirm?window.studioConfirm({title:'Share audio with members?',message:'Publish this educational audio to all members? Check that it contains no personal material.',confirmLabel:'Share audio',cancelLabel:'Cancel'}):Promise.resolve(confirm('Publish this educational audio to all members? Check that it contains no personal material.')))))return;
          try{
            const result=await api('episodePublish',{id:ep.id,publish:!ep.published});
            ep.published=result.published;
            renderLibraryList();
          }catch(e){warn(e.message);}
        };
        right.append(share);
      }
      const edit = el('button', 'Edit script', 'quiet');
      edit.type = 'button';
      edit.onclick = async () => {
        warn('');
        try {
          const d = await api('episodeGet', { id: ep.id });
          loadIntoWorkbench(d);
          showSubTab('workbench');
        } catch (e) { warn(e.message); }
      };
      right.append(edit);
      if (!hasAudio && ep.auditOk) {
        const rend = el('button', 'Create audio', 'quiet');
        rend.type = 'button';
        rend.onclick = async () => {
          warn('');
          try {
            const res = await api('episodeRender', {
              id: ep.id,
              engine: $('epTtsEngine')?.value || ep.engine || 'gemini_flash',
              formats: ($('epFormats')?.value || 'm4b,mp3').split(','),
            });
            queue = res.queue;
            renderBadges();
            setStatus('Queued audio creation…');
            showSubTab('library');
          } catch (e) { warn(e.message); }
        };
        right.append(rend);
      }
      const del = el('button', 'Delete', 'quiet ctrl-danger');
      del.setAttribute('aria-label','Delete episode '+fmtEp.title);
      del.type = 'button';
      del.onclick = async () => {
        if (!(await (window.studioConfirm ? window.studioConfirm({ title: 'Delete episode?', message: `Delete episode “${ep.title}”? Original station files are never touched.`, confirmLabel: 'Delete episode', cancelLabel: 'Cancel', danger: true }) : Promise.resolve(confirm(`Delete episode "${ep.title}"? (Original station files are never touched.)`))))) return;
        warn('');
        try {
          const res = await api('episodeDelete', { id: ep.id });
          episodes = res.episodes || [];
          if (activeEpisode?.meta?.id === ep.id) activeEpisode = null;
          if (playingEpisode?.id === ep.id) {
            playingEpisode = null;
            if ($('epPlayerCard')) $('epPlayerCard').hidden = true;
            if ($('epPlayer')) $('epPlayer').src = '';
          }
          renderBadges();
          renderLibraryList();
          window.studioUI?.refreshState?.();
        } catch (e) { warn(e.message); }
      };
      right.append(del);
      row.append(left, right);
      list.append(row);
    }
  }

  async function openPlayer(id, opts = {}) {
    warn('');
    try {
      const request=++playerRequest;
      const detail = await api('episodeGet', { id });
      if(request!==playerRequest)return;
      const meta = detail.meta;
      if(!meta?.files?.m4b&&!meta?.files?.mp3)throw Error('This recording is unavailable. Choose another episode or open the written feedback.');
      const previous=$('epPlayer');
      if(playingEpisode && previous && !previous.error && previous.readyState && !pendingResumeSec)
        writeSavedPos(playingEpisode.id,previous.currentTime,previous.duration);
      playingEpisode = meta;
      if (opts?.playlist && Number.isInteger(opts.index)) {
        activePlaylist = opts.playlist;
        activePlaylistIndex = opts.index;
      } else {
        activePlaylist = null;
        activePlaylistIndex = -1;
      }
      showSubTab('library');
      syncPlaylistBar();
      const card = $('epPlayerCard');
      const audio = $('epPlayer');
      if (!card || !audio) return;
      card.hidden = false;
      $('epPlayTitle').textContent = formatEpisodeTitleAndSub(meta).title;
      $('epGuidance').textContent=meta.guidanceNotice||'';
      $('epGuidance').hidden=!meta.guidanceNotice;
      const managed=document.body.dataset.account&&document.body.dataset.account!=='owner';
      $('epPlayMeta').textContent = [meta.caseNumber && 'Station '+meta.caseNumber,meta.modality,!managed && voiceLabel(meta.engine),fmtDuration(meta.durationMs)].filter(Boolean).join(' · ');
      $('epPlaybackState').textContent = 'Loading audio…';

      const fmt = meta.files?.m4b ? 'm4b' : meta.files?.mp3 ? 'mp3' : null;
      if (!fmt) throw Error('No rendered audio file found for this episode.');
      const saved = readSavedPos(meta.id);
      pendingResumeSec = saved?.timeSec || 0;
      const resumeNote = $('epResumeNote');
      const resumeText = $('epResumeText');
      if (resumeNote && resumeText) {
        if (pendingResumeSec >= 5) {
          resumeText.textContent = `Resume from ${fmtDuration(pendingResumeSec * 1000)}`;
          resumeNote.hidden = false;
        } else {
          resumeNote.hidden = true;
          resumeText.textContent = '';
        }
      }
      audio.src = `/episode-audio/${encodeURIComponent(meta.id)}/${fmt}`;
      window.studioUI.mountContentReport('audio',meta.id);
      audio.load();
      if(!opts.route)audio.play().catch(()=>{if(request===playerRequest&&!audio.error)$('epPlaybackState').textContent='Press play to listen.';});
      requestAnimationFrame(() => {
        audio.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth' });
        syncMiniPlayer();
      });

      const dl = $('epPlayDownloads');
      dl.replaceChildren();
      if (meta.files?.m4b) {
        const a = el('a', `Download M4B (${fmtSize(meta.files.m4b.size)})`, 'ep-link-btn');
        a.href = `/episode-audio/${encodeURIComponent(meta.id)}/m4b?download=1`;
        dl.append(a);
      }
      if (meta.files?.mp3) {
        const a = el('a', `Download MP3 (${fmtSize(meta.files.mp3.size)})`, 'ep-link-btn');
        a.href = `/episode-audio/${encodeURIComponent(meta.id)}/mp3?download=1`;
        dl.append(a);
      }
      const sc = el('a', 'Script (.txt)', 'ep-link-btn');
      sc.href = `/episode-audio/${encodeURIComponent(meta.id)}/script?download=1`;
      const nt = el('a', 'Producer Notes (.md)', 'ep-link-btn');
      nt.href = `/episode-audio/${encodeURIComponent(meta.id)}/notes?download=1`;
      if(!meta.shared)dl.append(sc, nt);
      if($('epPlayEditBtn'))$('epPlayEditBtn').hidden=!!meta.shared;
      if (detail.autopsy) {
        const au = el('a', 'Autopsy (.json)', 'ep-link-btn');
        au.href = `/episode-audio/${encodeURIComponent(meta.id)}/autopsy?download=1`;
        dl.append(au);
      }

      const chBox = $('epChapterList');
      chBox.replaceChildren();
      const chapters = meta.chapters || [];
      chapters.forEach((ch, idx) => {
        const b = el('button', '', 'ep-ch-btn');
        b.type = 'button';
        b.dataset.startMs = String(ch.startMs);
        b.dataset.endMs = String(ch.endMs);
        b.append(el('span', fmtDuration(ch.startMs), 'ep-ch-time'), el('span', ch.title, 'ep-ch-title'));
        b.onclick = () => {
          audio.currentTime = (ch.startMs || 0) / 1000;
          audio.play().catch(() => {});
        };
        if (idx === 0) b.classList.add('active');
        chBox.append(b);
      });
      if ($('epActiveChapter')) $('epActiveChapter').textContent = chapters[0]?.title || 'Full Episode';
      if (!$('episodes')?.hidden) window.studioUI?.syncUrl?.(`/episodes/play/${encodeURIComponent(meta.id)}`, false);
      syncMiniPlayer();
      updateMediaSession(meta, chapters[0]?.title || 'Full Episode');

      const playAutopsy = $('epPlayAutopsy');
      const toggleBtn = $('epToggleAutopsyBtn');
      if (playAutopsy && toggleBtn) {
        if (detail.autopsy) {
          renderAutopsyReport(playAutopsy, detail.autopsy);
          playAutopsy.hidden = false;
          toggleBtn.hidden = false;
          toggleBtn.textContent = 'Hide detailed review';
        } else {
          playAutopsy.hidden = true;
          playAutopsy.replaceChildren();
          toggleBtn.hidden = true;
        }
      }
    } catch (e) { warn(e.message); }
  }

  function syncPlayerChapter() {
    const audio = $('epPlayer');
    const chBox = $('epChapterList');
    if (!audio || !chBox || !playingEpisode) return;
    const nowMs = audio.currentTime * 1000;
    const btns = chBox.querySelectorAll('.ep-ch-btn');
    let activeTitle = '';
    btns.forEach(b => {
      const start = Number(b.dataset.startMs || 0);
      const end = Number(b.dataset.endMs || 0);
      const on = nowMs >= start && (nowMs < end || end === 0);
      b.classList.toggle('active', on);
      if (on) activeTitle = b.querySelector('.ep-ch-title')?.textContent || '';
    });
    if (activeTitle && $('epActiveChapter')) $('epActiveChapter').textContent = activeTitle;
    if (activeTitle && $('miniChapter')) $('miniChapter').textContent = activeTitle;
    if (activeTitle && playingEpisode) updateMediaSession(playingEpisode, activeTitle);
    const now = Date.now();
    if (audio.readyState && !pendingResumeSec && !audio.error && now - lastSavedPosAt >= 3000) {
      lastSavedPosAt = now;
      writeSavedPos(playingEpisode.id, audio.currentTime, audio.duration);
    }
  }

  function updateMediaSession(meta, chapterTitle) {
    if (!('mediaSession' in navigator) || !meta) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: chapterTitle || meta.title || 'SCA Audio Episode',
        artist: 'SCA Masterclass',
        album: meta.title || 'SCA Casebook',
        artwork: [{ src: '/icon.svg', sizes: '512x512', type: 'image/svg+xml' }],
      });
      const audio = $('epPlayer');
      navigator.mediaSession.setActionHandler('play', () => audio?.play().catch(() => {}));
      navigator.mediaSession.setActionHandler('pause', () => audio?.pause());
      navigator.mediaSession.setActionHandler('seekbackward', () => { if (audio) audio.currentTime = Math.max(0, audio.currentTime - 15); });
      navigator.mediaSession.setActionHandler('seekforward', () => { if (audio) audio.currentTime = Math.min(audio.duration || audio.currentTime + 15, audio.currentTime + 15); });
    } catch {}
  }

  let miniTypingFocused = false;
  let miniFocusOutTimer = null;
  function syncMiniTypingState() {
    const bar = $('miniPlayer'), audio = $('epPlayer');
    if (!bar || !audio) return;
    const compact = !bar.hidden && !!audio.paused && miniTypingFocused && window.innerWidth <= 820;
    bar.classList.toggle('compact-typing', compact);
    document.body.classList.toggle('mini-player-compact', compact);
  }
  document.addEventListener('focusin', e => {
    if (e.target && e.target.matches && e.target.matches('input, textarea')) {
      if (miniFocusOutTimer) { clearTimeout(miniFocusOutTimer); miniFocusOutTimer = null; }
      miniTypingFocused = true;
      syncMiniTypingState();
    }
  });
  document.addEventListener('focusout', e => {
    if (e.target && e.target.matches && e.target.matches('input, textarea')) {
      if (miniFocusOutTimer) clearTimeout(miniFocusOutTimer);
      miniFocusOutTimer = setTimeout(() => {
        miniTypingFocused = Boolean(document.activeElement?.matches?.('input, textarea'));
        syncMiniTypingState();
      }, 90);
    }
  });
  window.addEventListener('resize', () => { syncMiniTypingState(); syncMiniPlayer(); });
  window.addEventListener('scroll', () => { if (playingEpisode && !$('episodes')?.hidden) syncMiniPlayer(); }, { passive: true });

  function syncMiniPlayer() {
    const bar = $('miniPlayer'), audio = $('epPlayer');
    if (!bar || !audio) return;
    const card = $('epPlayerCard');
    const onEpLib = !$('episodes')?.hidden && !$('epPaneLibrary')?.hidden && !card?.hidden;
    let mainPlayerInView = false;
    if (onEpLib && card) {
      const r = audio.getBoundingClientRect(), box=card.getBoundingClientRect();
      const nav=document.querySelector('aside')?.getBoundingClientRect();
      const top=nav?.top===0 ? nav.bottom : 0;
      const bottom=nav?.top>0 ? nav.top : innerHeight;
      mainPlayerInView = r.height>0 && Math.min(r.bottom,box.bottom,bottom)-Math.max(r.top,box.top,top)>=Math.min(36,r.height);
    }
    const hasSrc = !!playingEpisode && !!audio.getAttribute('src');
    const restore=bar.contains(document.activeElement);
    bar.hidden = !hasSrc || mainPlayerInView || !!audio.error;
    audio.tabIndex=bar.hidden?0:-1;
    if(restore && mainPlayerInView)audio.focus({preventScroll:true});
    document.body.classList.toggle('has-mini-player', !bar.hidden);
    bar.classList.toggle('is-paused', !!audio.paused);
    syncMiniTypingState();
    if (!hasSrc) return;
    const blind = !$('library').hidden || (!$('practice').hidden &&
      (!$('welcome').hidden || $('station').dataset.stage !== 'ended'));
    if ($('miniTitle')) $('miniTitle').textContent = blind ? 'Revision audio' : playingEpisode.title || 'Audio Episode';
    if ($('miniChapter')) $('miniChapter').textContent = blind ? '' : $('epActiveChapter')?.textContent || 'Full Episode';
    if ($('miniPlayPause')) $('miniPlayPause').setAttribute('aria-label',audio.paused?'Play episode':'Pause episode');
    if ($('miniPlayPause')) $('miniPlayPause').textContent = audio.paused ? '▶' : '⏸';
    if ($('miniSpeed')) $('miniSpeed').textContent = `${audio.playbackRate || 1}×`;
  }

  if ($('epPlayer')) {
    const media=$('epPlayer');
    $('epPlayerCard').addEventListener('scroll',syncMiniPlayer,{passive:true});
    document.addEventListener('visibilitychange',syncMiniPlayer);
    window.addEventListener('pageshow',syncMiniPlayer);
    for(const event of ['waiting','canplay','playing','error','ended','pause']){
      media.addEventListener(event,()=>{
        if(!media.getAttribute('src'))return;
        if(event==='error' && !$('episodes').hidden)warn('Recording unavailable. Check your connection and select the episode again.');
        $('epPlaybackState').textContent=media.error?'Recording unavailable. Check your connection and reopen the episode.':
          event==='waiting'?'Buffering…':media.ended?'Finished':media.paused?'Paused':'Playing';
        syncMiniPlayer();
      });
    }
    media.addEventListener('loadedmetadata', () => {
      const a = $('epPlayer');
      if (!a || !pendingResumeSec || !playingEpisode) return;
      const target = pendingResumeSec;
      pendingResumeSec = 0;
      if (!Number.isFinite(a.duration) || target < a.duration - 5) {
        try { a.currentTime = target; } catch {}
      }
    });
    $('epPlayer').addEventListener('play', () => {
      syncMiniPlayer();
      if (!$('episodes')?.hidden) renderLibraryList();
    });
    $('epPlayer').addEventListener('pause', () => {
      const a = $('epPlayer');
      if (a && playingEpisode?.id && a.readyState && !pendingResumeSec && !a.error) {
        writeSavedPos(playingEpisode.id, a.currentTime, a.duration);
        renderPlaylists();
      }
      syncMiniPlayer();
      if (!$('episodes')?.hidden) renderLibraryList();
    });
    $('epPlayer').addEventListener('ended', () => {
      if (playingEpisode?.id) {
        clearSavedPos(playingEpisode.id);
        renderPlaylists();
      }
      syncMiniPlayer();
      const report = $('audioReport')?.querySelector('details');
      if (report) report.open = true;
      if (activePlaylist && activePlaylistIndex >= 0 && activePlaylistIndex < activePlaylist.items.length - 1) {
        const nextIdx = activePlaylistIndex + 1;
        openPlayer(activePlaylist.items[nextIdx].episodeId, { playlist: activePlaylist, index: nextIdx });
      }
    });
  }
  if ($('epResumeRestart')) $('epResumeRestart').onclick = () => {
    const a = $('epPlayer');
    if (a) {
      a.currentTime = 0;
      if (playingEpisode?.id) clearSavedPos(playingEpisode.id);
      if ($('epResumeNote')) $('epResumeNote').hidden = true;
      renderPlaylists();
      a.play().catch(() => {});
    }
  };
  if ($('miniPlayPause')) $('miniPlayPause').onclick = () => {
    const a = $('epPlayer'); if (!a) return;
    if (a.paused) a.play().catch(() => {}); else a.pause();
  };
  if ($('miniBack15')) $('miniBack15').onclick = () => { const a = $('epPlayer'); if (a) a.currentTime = Math.max(0, a.currentTime - 15); };
  if ($('miniFwd15')) $('miniFwd15').onclick = () => { const a = $('epPlayer'); if (a) a.currentTime = Math.min(a.duration || a.currentTime + 15, a.currentTime + 15); };
  if ($('miniSpeed')) $('miniSpeed').onclick = () => {
    const a = $('epPlayer'); if (!a) return;
    const rates = [1, 1.25, 1.5];
    const next = rates[(rates.indexOf(a.playbackRate) + 1) % rates.length];
    a.playbackRate = next;
    syncMiniPlayer();
  };
  if ($('miniExpand')) $('miniExpand').onclick = () => {
    window.studioUI?.showTab?.('episodes');
    showSubTab('library');
    $('epPlayer').scrollIntoView({block:'center'});
    syncMiniPlayer();
  };
  if ($('miniClose')) $('miniClose').onclick = () => {
    playerRequest++; $('epPlayerCard').hidden=true;
    const a = $('epPlayer'); if (a) { a.pause(); a.removeAttribute('src'); }
    playingEpisode = null;
    syncMiniPlayer();
  };
  document.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => setTimeout(syncMiniPlayer, 30)));

  function filteredBatchStations() {
    const appState = window.studioUI?.getState?.();
    if (!appState?.allCatalog) return [];
    const q = ($('epBatchSearch')?.value || '').trim().toLowerCase();
    const f = $('epBatchFilter')?.value || 'no_episode';
    return appState.allCatalog.filter(c => {
      const ep = appState.episodeByFile?.[c.file];
      if (f === 'no_episode' && ep) return false;
      if (f === 'unseen' && c.done) return false;
      if (f === 'done' && !c.done) return false;
      if (f === 'custom' && !c.custom) return false;
      if (!q) return true;
      return stationSafeTitle(c).toLowerCase().includes(q) || String(c.number).includes(q);
    });
  }

  function renderBatchPicker() {
    const box = $('epBatchPicker');
    if (!box) return;
    const items = filteredBatchStations();
    box.replaceChildren();
    if (!items.length) {
      box.append(el('p', 'No stations match this batch filter.', 'meta'));
    } else {
      for (const c of items.slice(0, 120)) {
        const lbl = document.createElement('label');
        lbl.className = 'ep-batch-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = batchSelected.has(c.file);
        cb.onchange = () => {
          if (cb.checked) batchSelected.add(c.file);
          else batchSelected.delete(c.file);
          updateBatchAddBtn();
        };
        const labelText = c.plan?.mock && !c.done ? stationSafeTitle(c) : `${String(c.number).padStart(3, '0')} · ${stationSafeTitle(c)}`;
        lbl.append(cb, document.createTextNode(labelText));
        box.append(lbl);
      }
      if (items.length > 120) {
        box.append(el('p', `Showing first 120 of ${items.length} matches — narrow search or use "Select shown".`, 'meta'));
      }
    }
    updateBatchAddBtn();
  }

  function updateBatchAddBtn() {
    const btn = $('epBatchAddBtn');
    if (!btn) return;
    btn.textContent = `Add Selected to Queue (${batchSelected.size})`;
    btn.disabled = batchSelected.size === 0;
  }

  function renderQueue() {
    const list = $('epQueueList');
    const logs = $('epQueueLogs');
    if (!list) return;
    if ($('epQueuePauseBtn')) $('epQueuePauseBtn').textContent = queue.paused ? 'Resume Queue' : 'Pause Queue';
    list.replaceChildren();
    const items = queue.items || [];
    if (!items.length) {
      list.append(el('p', 'Background queue is empty.', 'meta'));
    } else {
      for (const job of items.slice().reverse()) {
        const row = el('div', '', 'ep-queue-row');
        const head = el('div', '', 'row');
        const title = el('strong', `${job.title} (${job.action === 'script_only' ? 'Script' : document.body.dataset.account&&document.body.dataset.account!=='owner'?'Audio':voiceLabel(job.engine)})`);
        const pill = el('span', job.status.toUpperCase(), 'pill ' + (job.status === 'done' ? 'done' : job.status === 'error' ? 'safety' : job.status === 'running' ? 'video' : ''));
        head.append(title, pill);
        const bar = el('div', '', 'ep-progress');
        const fill = el('div', '', 'ep-progress-fill');
        fill.style.width = `${Math.max(0, Math.min(100, job.pct || 0))}%`;
        bar.append(fill);
        const msg = el('div', job.message || '', 'meta');
        row.append(head, bar, msg);
        list.append(row);
      }
    }
    if (logs) logs.textContent = (queue.logs || []).join('\n');
  }

  async function refreshEpisodes() {
    try {
      const data = await api('episodeList');
      libraryReady = true; libraryFailed = false;
      episodes = data.episodes || [];
      playlists = data.playlists || [];
      queue = data.queue || queue;
      renderBadges();
      populateStationSelect();
      if (epSubTab === 'library') renderLibraryList();
      if (epSubTab === 'batch') { renderBatchPicker(); renderQueue(); }
    } catch (e) {
      if(!libraryReady){libraryFailed=true;renderBadges();renderLibraryList();}
      else warn(e.message);
    }
  }

  // Event wiring
  for (const [name, id] of [['workbench', 'epTabWorkbench'], ['library', 'epTabLibrary'], ['batch', 'epTabBatch']]) {
    if ($(id)) $(id).onclick = () => showSubTab(name);
  }
  if ($('epSrcStation')) $('epSrcStation').onclick = () => setSourceMode('station');
  if ($('epSrcAttempt')) $('epSrcAttempt').onclick = () => setSourceMode('attempt');
  if ($('epSrcPaste')) $('epSrcPaste').onclick = () => setSourceMode('paste');
  if ($('epSrcRawCase')) $('epSrcRawCase').onclick = () => setSourceMode('raw');
  const guardSearch = (el, fn) => {
    if (typeof window.guardNoAutofill === 'function') window.guardNoAutofill(el, fn);
    else if (el) el.oninput = fn;
  };
  guardSearch($('epStationSearch'), populateStationSelect);
  guardSearch($('epAttemptSearch'), populateAttemptSelect);
  if ($('epShowAutopsyBtn')) $('epShowAutopsyBtn').onclick = () => showEditorPane('autopsy');
  if ($('epShowScriptBtn')) $('epShowScriptBtn').onclick = () => showEditorPane('script');
  if ($('epShowNotesBtn')) $('epShowNotesBtn').onclick = () => showEditorPane('notes');
  if ($('epToggleAutopsyBtn')) $('epToggleAutopsyBtn').onclick = () => {
    const p = $('epPlayAutopsy');
    if (!p) return;
    p.hidden = !p.hidden;
    $('epToggleAutopsyBtn').textContent = p.hidden ? 'Show detailed review' : 'Hide detailed review';
  };
  guardSearch($('epLibSearch'), renderLibraryList);
  if ($('epLibFilter')) $('epLibFilter').onchange = renderLibraryList;
  guardSearch($('epBatchSearch'), renderBatchPicker);
  if ($('epBatchFilter')) $('epBatchFilter').onchange = renderBatchPicker;

  if ($('epPlayer')) {
    $('epPlayer').addEventListener('timeupdate', syncPlayerChapter);
  }
  document.querySelectorAll('.ep-speed').forEach(btn => {
    btn.onclick = () => {
      const rate = Number(btn.dataset.rate || 1);
      if ($('epPlayer')) $('epPlayer').playbackRate = rate;
      document.querySelectorAll('.ep-speed').forEach(b => b.classList.toggle('selected', b === btn));
    };
  });
  if ($('epPlayEditBtn')) $('epPlayEditBtn').onclick = async () => {
    if (!playingEpisode?.id) return;
    try {
      loadIntoWorkbench(await api('episodeGet', { id: playingEpisode.id }));
      showSubTab('workbench');
    } catch (e) { warn(e.message); }
  };

  if ($('epUploadFile')) $('epUploadFile').onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    if ($('epScriptArea')) $('epScriptArea').value = await f.text();
    if ($('epAuditCard')) $('epAuditCard').hidden = false;
    setStatus(`Loaded ${f.name}. Click "Validate & Load Script" to audit and save.`);
  };

  if ($('epGenScriptBtn')) $('epGenScriptBtn').onclick = async () => {
    warn('');
    const btn = $('epGenScriptBtn');
    btn.disabled = true;
    setStatus(sourceMode === 'attempt'
      ? ($('epUpgradeLength')?.value === 'forensic'
          ? 'Stage 1/2: Running detailed turn-by-turn review… (may take 60–150s)'
          : 'Analysing your consultation + Debrief and crafting your upgraded script… (may take 45–120s)')
      : 'Producing Parts A–D script & checking UK clinical guidance… (may take 30–90s)');
    try {
      let detail;
      if (sourceMode === 'attempt') {
        const sid = $('epAttemptSelect')?.value;
        if (!sid) throw Error('Select a completed consultation attempt first.');
        detail = await api('episodeGenerateUpgrade', {
          sessionId: sid,
          length: $('epUpgradeLength')?.value || 'forensic',
          provider: $('epProvider')?.value || 'vertex',
        });
      } else {
        detail = await api('episodeGenerateScript', {
          caseFile: sourceMode === 'station' ? $('epStationSelect')?.value : null,
          rawCaseText: sourceMode === 'raw' ? $('epRawCaseText')?.value : '',
          mode: $('epMode')?.value || 'full',
          provider: $('epProvider')?.value || 'vertex',
        });
      }
      loadIntoWorkbench(detail);
      setStatus(detail.audit.ok ? 'Script generated and passed structural validation!' : 'Script generated with audit warnings/errors — review or click AI Auto-Fix.');
      await refreshEpisodes();
      window.studioUI?.refreshState?.();
    } catch (e) {
      setStatus('');
      warn(e.message);
    } finally { btn.disabled = false; }
  };

  async function queueForAttempt(sessionId, reuseAttempt = false) {
    const res = await api('episodeQueueAdd', {
      items: [{ sessionId }],
      action: 'upgrade_and_render',
      upgradeLength: $('epUpgradeLength')?.value || 'forensic',
      provider: $('epProvider')?.value || 'vertex',
      engine: $('epTtsEngine')?.value || 'gemini_flash',
      formats: ($('epFormats')?.value || 'm4b,mp3').split(','),
      reuseAttempt,
    });
    queue = res.queue;
    renderBadges();
    window.studioUI?.onEpisodeQueue?.(queue);
  }

  if ($('epOneClickUpgradeBtn')) $('epOneClickUpgradeBtn').onclick = async () => {
    warn('');
    try {
      const sid = $('epAttemptSelect')?.value;
      if (!sid) throw Error('Select a completed consultation attempt first.');
      await queueForAttempt(sid);
      setStatus('Personal upgrade queued! Generating script + rendering audio in background…');
      showSubTab('batch');
    } catch (e) { warn(e.message); }
  };

  if ($('epImportBtn')) $('epImportBtn').onclick = async () => {
    warn('');
    try {
      const detail = await api('episodeImportScript', {
        script: $('epScriptArea')?.value || '',
        producerNotes: $('epNotesArea')?.value || '',
        mode: $('epMode')?.value || 'full',
      });
      loadIntoWorkbench(detail);
      setStatus(detail.audit.ok ? 'Imported script validated and saved!' : 'Imported script saved — check audit errors/warnings below.');
      await refreshEpisodes();
    } catch (e) { warn(e.message); }
  };

  if ($('epSaveScriptBtn')) $('epSaveScriptBtn').onclick = async () => {
    if (!activeEpisode?.meta?.id) return;
    warn('');
    try {
      const detail = await api('episodeSaveScript', {
        id: activeEpisode.meta.id,
        script: $('epScriptArea')?.value || '',
        producerNotes: $('epNotesArea')?.value || '',
        engine: $('epTtsEngine')?.value || 'gemini_flash',
      });
      loadIntoWorkbench(detail);
      setStatus(detail.audit.ok ? 'Saved & re-audited — ready to render!' : 'Saved — fix listed errors before rendering.');
      await refreshEpisodes();
    } catch (e) { warn(e.message); }
  };

  if ($('epAutoFixBtn')) $('epAutoFixBtn').onclick = async () => {
    if (!activeEpisode?.meta?.id) return;
    warn('');
    const btn = $('epAutoFixBtn');
    btn.disabled = true;
    setStatus('Running surgical AI audit repair…');
    try {
      const detail = await api('episodeAutoFix', {
        id: activeEpisode.meta.id,
        provider: $('epProvider')?.value || 'vertex',
      });
      loadIntoWorkbench(detail);
      setStatus(detail.audit.ok && !detail.audit.warnings.length ? 'All audit issues fixed cleanly!' : 'Audit repair complete — check updated badges.');
      await refreshEpisodes();
    } catch (e) { warn(e.message); }
    finally { btn.disabled = false; }
  };

  if ($('epRenderBtn')) $('epRenderBtn').onclick = async () => {
    if (!activeEpisode?.meta?.id) return;
    warn('');
    try {
      // Save any pending manual edits first
      const saved = await api('episodeSaveScript', {
        id: activeEpisode.meta.id,
        script: $('epScriptArea')?.value || '',
        producerNotes: $('epNotesArea')?.value || '',
        engine: $('epTtsEngine')?.value || 'gemini_flash',
      });
      loadIntoWorkbench(saved);
      const res = await api('episodeRender', {
        id: saved.meta.id,
        engine: $('epTtsEngine')?.value || 'gemini_flash',
        formats: ($('epFormats')?.value || 'm4b,mp3').split(','),
      });
      queue = res.queue;
      renderBadges();
      setStatus('Rendering started in background — watch progress in Batch Queue or stay here until ready.');
    } catch (e) { warn(e.message); }
  };

  if ($('epNewDraftBtn')) $('epNewDraftBtn').onclick = () => {
    activeEpisode = null;
    if ($('epScriptArea')) $('epScriptArea').value = '';
    if ($('epNotesArea')) $('epNotesArea').value = '';
    if ($('epAuditCard')) $('epAuditCard').hidden = sourceMode !== 'paste';
    setStatus('');
  };

  if ($('epBatchSelectShown')) $('epBatchSelectShown').onclick = () => {
    for (const c of filteredBatchStations()) batchSelected.add(c.file);
    renderBatchPicker();
  };
  if ($('epBatchClearSel')) $('epBatchClearSel').onclick = () => {
    batchSelected.clear();
    renderBatchPicker();
  };
  if ($('epBatchAddBtn')) $('epBatchAddBtn').onclick = async () => {
    if (!batchSelected.size) return;
    warn('');
    try {
      const res = await api('episodeQueueAdd', {
        items: [...batchSelected],
        action: $('epBatchAction')?.value || 'script_and_render',
        mode: $('epMode')?.value || 'full',
        provider: $('epProvider')?.value || 'vertex',
        engine: $('epTtsEngine')?.value || 'gemini_flash',
        formats: ($('epFormats')?.value || 'm4b,mp3').split(','),
      });
      queue = res.queue;
      batchSelected.clear();
      renderBadges();
      renderBatchPicker();
      renderQueue();
    } catch (e) { warn(e.message); }
  };

  for (const [btnId, cmd] of [
    ['epQueuePauseBtn', () => (queue.paused ? 'resume' : 'pause')],
    ['epQueueCancelBtn', () => 'cancelCurrent'],
    ['epQueueRetryBtn', () => 'retryFailed'],
    ['epQueueClearDoneBtn', () => 'clearDone'],
  ]) {
    if ($(btnId)) $(btnId).onclick = async () => {
      warn('');
      try {
        const res = await api('episodeQueueControl', { cmd: cmd() });
        queue = res.queue;
        episodes = res.episodes || episodes;
        renderBadges();
        renderQueue();
      } catch (e) { warn(e.message); }
    };
  }

  window.studio?.onEpisodeEvent?.(ev => {
    if (ev.queue) {
      queue = ev.queue;
      window.studioUI?.onEpisodeQueue?.(queue);
    }
    if (ev.type === 'attempt-feedback-ready' && ev.sessionId === window.studioUI?.getState()?.current?.id) {
      window.studioUI.refreshState();
    }
    if (Array.isArray(ev.episodes)) episodes = ev.episodes;
    renderBadges();
    if (ev.job && activeEpisode?.meta?.id === ev.job.episodeId) {
      setStatus(ev.job.message || '');
    }
    if (ev.type === 'render-done' && ev.meta) {
      setStatus(`Audio episode ready (${fmtDuration(ev.meta.durationMs)})!`);
      if (activeEpisode?.meta?.id === ev.meta.id) {
        activeEpisode.meta = ev.meta;
        renderActiveEpisodeLinks(ev.meta);
      }
      refreshEpisodes();
      window.studioUI?.refreshState?.();
    }
    if (epSubTab === 'batch') renderQueue();
    if (epSubTab === 'library') { renderLibraryJobs(); if (ev.type === 'job-finished') renderLibraryList(); }
  });

  window.studioEpisodes = {
    queueForAttempt,
    syncMiniPlayer,
    onOpen() {
      if (!loadedOnce) { loadedOnce = true; populateAttemptSelect(); renderBadges(); renderLibraryList(); refreshEpisodes(); }
      else { populateStationSelect(); populateAttemptSelect(); renderBadges(); }
    },
    onStateChange() {
      populateStationSelect();
      populateAttemptSelect();
    },
    async openEpisode(episodeId) {
      window.studioUI?.showTab('episodes');
      if (!loadedOnce) { loadedOnce = true; await refreshEpisodes(); }
      else { await refreshEpisodes(); }
      if (episodeId) {
        const found = episodes.find(e => e.id === episodeId);
        if (found && (found.files?.m4b || found.files?.mp3)) {
          await openPlayer(episodeId);
          return;
        }
      }
      showSubTab('library');
    },
    async openForCase(caseFile, epInfo = null) {
      window.studioUI?.showTab('episodes');
      if (!loadedOnce) { loadedOnce = true; await refreshEpisodes(); }
      if (epInfo?.hasAudio && epInfo.id) {
        await openPlayer(epInfo.id);
        return;
      }
      if (epInfo?.id) {
        try {
          loadIntoWorkbench(await api('episodeGet', { id: epInfo.id }));
          showSubTab('workbench');
          return;
        } catch {}
      }
      setSourceMode('station');
      if ($('epStationSearch')) (window.setGuardedValue ? window.setGuardedValue($('epStationSearch'), '') : ($('epStationSearch').value = ''));
      populateStationSelect();
      if ($('epStationSelect') && caseFile) $('epStationSelect').value = caseFile;
      showSubTab('workbench');
    },
    async openForAttempt(sessionId, epInfo = null) {
      window.studioUI?.showTab('episodes');
      if (!loadedOnce) { loadedOnce = true; await refreshEpisodes(); }
      if (epInfo?.hasAudio && epInfo.id) {
        await openPlayer(epInfo.id);
        return;
      }
      if (epInfo?.id) {
        try {
          loadIntoWorkbench(await api('episodeGet', { id: epInfo.id }));
          showSubTab('workbench');
          return;
        } catch {}
      }
      setSourceMode('attempt');
      if ($('epAttemptSearch')) (window.setGuardedValue ? window.setGuardedValue($('epAttemptSearch'), '') : ($('epAttemptSearch').value = ''));
      populateAttemptSelect();
      if ($('epAttemptSelect') && sessionId) $('epAttemptSelect').value = sessionId;
      showSubTab('workbench');
    },
    currentUrl() {
      if (epSubTab === 'library' && playingEpisode?.id) return `/episodes/play/${encodeURIComponent(playingEpisode.id)}`;
      return epSubTab === 'library' ? '/episodes' : `/episodes/${epSubTab}`;
    },
    async openRoute(sub, episodeId = null) {
      if (!loadedOnce) { loadedOnce = true; await refreshEpisodes(); }
      if (sub === 'play' && episodeId) {
        if(playingEpisode?.id===episodeId){showSubTab('library',true);return;}
        await openPlayer(episodeId,{route:true});
      } else if (sub === 'workbench' || sub === 'batch') {
        showSubTab(sub, true);
      } else {
        showSubTab('library', true);
      }
    },
  };
})();
