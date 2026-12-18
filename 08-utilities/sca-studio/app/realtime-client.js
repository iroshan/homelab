(() => {
  const $ = id => document.getElementById(id);
  let active = null;
  let opening = null;
  // Cancel a partially opened voice session even before the normal controller exists.
  function duringSetup(signal,release){
    if(signal.aborted){release();signal.throwIfAborted();}
    signal.addEventListener('abort',release,{once:true});
  }
  let setupMounted = false;
  let latestState = null;

  function pcm16ToBase64(float32, inputRate) {
    const outRate = 16000;
    let samples = float32;
    if (inputRate > outRate) {
      const ratio = inputRate / outRate;
      const len = Math.max(1, Math.floor(float32.length / ratio));
      const down = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const s = Math.floor(i * ratio);
        const e = Math.min(float32.length, Math.max(s + 1, Math.floor((i + 1) * ratio)));
        let sum = 0;
        for (let j = s; j < e; j++) sum += float32[j];
        down[i] = sum / (e - s);
      }
      samples = down;
    }
    const bytes = new Uint8Array(samples.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples.length; i++) {
      const v = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(i * 2, v < 0 ? v * 32768 : v * 32767, true);
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(bin);
  }

  function base64Pcm16ToFloat32(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    const view = new DataView(bytes.buffer);
    const count = Math.floor(len / 2);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    return out;
  }

  function buildCleanMicStream(rawStream, nrMode) {
    if (nrMode === 'off') return { stream: rawStream, cleanup: () => {} };
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(rawStream);
    // Voice-band high-pass filter kills fan/AC/desk rumble (<95 Hz) and low-pass trims hiss (>7.5 kHz)
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = nrMode === 'far_field' ? 115 : 90;
    hp.Q.value = 0.7;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7500;
    lp.Q.value = 0.7;
    const dest = ctx.createMediaStreamDestination();
    src.connect(hp).connect(lp).connect(dest);
    ctx.resume().catch(() => {});
    return {
      stream: dest.stream,
      cleanup: () => {
        try { src.disconnect(); hp.disconnect(); lp.disconnect(); } catch {}
        ctx.close().catch(() => {});
      },
    };
  }

  function startLevelMeter(stream, existingCtx = null, sourceNode = null) {
    const ctx = existingCtx || new AudioContext();
    const ownsCtx = !existingCtx;
    const src = sourceNode || ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let alive = true;
    const tick = () => {
      if (!alive) return;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const el = $('signal');
      if (el) el.style.setProperty('--level', Math.min(1, rms * 18).toFixed(3));
      requestAnimationFrame(tick);
    };
    tick();
    return () => {
      alive = false;
      const el = $('signal');
      if (el) el.style.setProperty('--level', 0);
      try { if (!sourceNode) src.disconnect(); analyser.disconnect(); } catch {}
      if (ownsCtx) ctx.close().catch(() => {});
    };
  }

  function mountSetupCard() {
    if (setupMounted) return;
    const setup = $('setup');
    if (!setup) return;
    setupMounted = true;
    const card = document.createElement('div');
    card.className = 'card';
    card.id = 'cloudCard';
    card.innerHTML = `
      <div class="settings-hero">
        <div class="row"><strong style="font-size:15px">Active Voice &amp; AI Setup</strong><b id="cloudStatus">Local</b></div>
        <p style="margin:4px 0 0;font-size:13px;opacity:.9">One-tap presets for your GCP Free Trial credits, low-cost paid mode, or £0 offline local speech.</p>
        <div class="preset-chips">
          <button type="button" class="m3-chip" id="presetGcpBtn">GCP Free Credits (Recommended)</button>
          <button type="button" class="m3-chip" id="presetBudgetBtn">Low-Cost Paid</button>
          <button type="button" class="m3-chip" id="presetLocalBtn">Offline £0 Local</button>
        </div>
      </div>

      <details class="settings-group" open>
        <summary>1. Live Voice Engine &amp; Audio</summary>
        <label for="voiceEngine">Live consultation voice engine</label>
        <select id="voiceEngine">
          <option value="local">ChatGPT / Text LLM + Google HD / Deepgram / Local Speech ($0 out-of-pocket)</option>
          <option value="vertex-live">Vertex AI Gemini Live (Uses GCP Free Trial Credits · native audio)</option>
          <option value="openai-realtime">OpenAI Realtime Voice (WebRTC · ~300–600 ms phone call)</option>
          <option value="gemini-live">Google AI Studio Gemini Live (WebSocket · Developer Program credits)</option>
        </select>
        <label for="speechBackend">Speech engine (for ChatGPT stations &amp; AI Voice Tutor)</label>
        <select id="speechBackend">
          <option value="auto">Auto · Groq STT (if set) / Google Cloud STT + HD TTS → Deepgram → Local</option>
          <option value="groq">Groq Whisper Turbo STT (~0.05p/min · Fastest) + Google HD TTS</option>
          <option value="google-tts">Google Cloud Speech-to-Text + Gemini 2.5 Flash TTS UK (GCP Free Credits)</option>
          <option value="deepgram">Deepgram Nova-3 STT + Aura-2 UK TTS (~7× faster, uses credits)</option>
          <option value="local">Local Whisper + Kokoro on server (offline)</option>
        </select>
        <label for="vertexLiveModel">Vertex AI Live voice model (GCP Free Credits)</label>
        <select id="vertexLiveModel"></select>
        <label for="vertexLocation">Vertex AI region (EU/US supported Live regions)</label>
        <select id="vertexLocation">
          <option value="europe-west4">europe-west4 · Netherlands (closest supported EU region to UK)</option>
          <option value="europe-west1">europe-west1 · Belgium (EU)</option>
          <option value="us-central1">us-central1 · Iowa (US — widest model availability)</option>
        </select>
        <label for="realtimeModel">OpenAI Realtime voice model</label>
        <select id="realtimeModel"></select>
        <label for="geminiLiveModel">Google AI Studio Gemini Live model</label>
        <select id="geminiLiveModel"></select>
        <label for="turnPatience">Live turn patience (pause tolerance while thinking)</label>
        <select id="turnPatience">
          <option value="balanced">Balanced · crisp replies without waiting on background noise (recommended)</option>
          <option value="relaxed">Relaxed · waits longer for 1.5–2 s mid-sentence pauses</option>
          <option value="fast">Fast · quickest replies, shortest pause window</option>
        </select>
        <label for="noiseReduction">Background noise cancellation (live calls)</label>
        <select id="noiseReduction">
          <option value="near_field">Near-field · headphones / laptop mic + neural noise filter (recommended)</option>
          <option value="far_field">Far-field · noisy room / stronger rumble filter</option>
          <option value="off">Off · standard browser microphone only</option>
        </select>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="autoGreet" checked> Patient opens the consultation first (“Hello, doctor.”) on start</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="audioDebrief" checked> Analyse consultation voice recording for tone, warmth &amp; pacing (Gemini debrief · ~2p extra)</label>
      </details>

      <details class="settings-group">
        <summary>2. Debrief &amp; Model Overrides</summary>
        <label for="debriefProvider">Examiner debrief (v4 RCGP feedback) provider</label>
        <select id="debriefProvider">
          <option value="auto">Auto (prefers Vertex AI GCP credits if configured, else active key)</option>
          <option value="vertex">Vertex AI Gemini (Uses GCP Free Trial Credits · gemini-3.8-flash)</option>
          <option value="openai">OpenAI API (flagship: gpt-5.4 / gpt-5)</option>
          <option value="gemini">Google AI Studio Gemini API (gemini-2.5-flash)</option>
          <option value="chatgpt">ChatGPT Subscription ($0 extra)</option>
        </select>
        <label for="debriefModel">Examiner debrief model (optional override)</label>
        <select id="debriefModel"></select>
      </details>

      <details class="settings-group">
        <summary>3. Connected API Keys &amp; GCP Service Account</summary>
        <div style="margin-top:8px">
          <div class="row">
            <label for="vertexSaInput" style="margin:0">GCP Service Account JSON (unlocks Vertex AI Live + Vertex Pro/Flash + Google Cloud STT &amp; HD TTS) <span id="vertexSaBadge" style="font-weight:400;opacity:.75"></span></label>
            <label class="file-pick">Load .json file<input type="file" id="vertexSaFile" accept=".json,application/json" hidden></label>
          </div>
          <textarea id="vertexSaInput" rows="3" placeholder='Paste GCP Service Account JSON ({"type":"service_account",...}) or click Load .json file above…' style="margin-top:6px;font-family:ui-monospace,monospace;font-size:12px"></textarea>
          <label for="vertexApiKeyInput">Vertex AI Express API key (optional text-only alternative if no Service Account) <span id="vertexApiKeyBadge" style="font-weight:400;opacity:.75"></span></label>
          <div class="row"><input id="vertexApiKeyInput" name="vertexApiKeySecret" type="password" readonly autocomplete="new-password" data-1p-ignore="true" data-lpignore="true" placeholder="AQ.… or AIza… (optional; Service Account JSON covers everything)"></div>
          <label for="openaiKeyInput">OpenAI API key <span id="openaiKeyBadge" style="font-weight:400;opacity:.75"></span></label>
          <div class="row"><input id="openaiKeyInput" name="openaiApiKeySecret" type="password" readonly autocomplete="new-password" data-1p-ignore="true" data-lpignore="true" placeholder="sk-… (leave blank to keep current)"></div>
          <label for="geminiKeyInput">Google AI Studio Gemini API key <span id="geminiKeyBadge" style="font-weight:400;opacity:.75"></span></label>
          <div class="row"><input id="geminiKeyInput" name="geminiApiKeySecret" type="password" readonly autocomplete="new-password" data-1p-ignore="true" data-lpignore="true" placeholder="AIza… (leave blank to keep current)"></div>
          <label for="deepgramKeyInput">Deepgram API key <span id="deepgramKeyBadge" style="font-weight:400;opacity:.75"></span></label>
          <div class="row"><input id="deepgramKeyInput" name="deepgramApiKeySecret" type="password" readonly autocomplete="new-password" data-1p-ignore="true" data-lpignore="true" placeholder="Paste Deepgram key for fast Nova-3 STT + Aura-2 UK TTS…"></div>
          <label for="groqKeyInput">Groq API key (cheapest fast cloud STT · Whisper Large v3 Turbo ~0.05p/min) <span id="groqKeyBadge" style="font-weight:400;opacity:.75"></span></label>
          <div class="row"><input id="groqKeyInput" name="groqApiKeySecret" type="password" readonly autocomplete="new-password" data-1p-ignore="true" data-lpignore="true" placeholder="gsk_… (leave blank to keep current)"></div>
          <label for="googleTtsKeyInput">Google Cloud Speech &amp; TTS API key (optional — Service Account JSON above already covers both) <span id="googleTtsKeyBadge" style="font-weight:400;opacity:.75"></span></label>
          <div class="row"><input id="googleTtsKeyInput" name="googleTtsApiKeySecret" type="password" readonly autocomplete="new-password" data-1p-ignore="true" data-lpignore="true" placeholder="AIza… (only needed if not using a GCP Service Account JSON)"></div>
          <div class="actions">
            <button type="button" id="saveKeys" class="primary">Save credentials</button>
            <button type="button" id="clearVertexSA" class="quiet">Clear GCP Service Account</button>
            <button type="button" id="clearVertexApiKey" class="quiet">Clear Vertex key</button>
            <button type="button" id="clearOpenAIKey" class="quiet">Clear OpenAI key</button>
            <button type="button" id="clearGeminiKey" class="quiet">Clear Gemini key</button>
            <button type="button" id="clearDeepgramKey" class="quiet">Clear Deepgram key</button>
            <button type="button" id="clearGroqKey" class="quiet">Clear Groq key</button>
            <button type="button" id="clearGoogleTtsKey" class="quiet">Clear Google TTS key</button>
          </div>
          <p id="keysMsg" class="meta" aria-live="polite"></p>
        </div>
      </details>
    `;
    const adv = $('advancedCloudMount');
    if (adv) adv.append(card);
    else {
      const header = setup.querySelector('header');
      if (header) header.insertAdjacentElement('afterend', card);
      else setup.prepend(card);
    }

    for (const id of ['vertexApiKeyInput','openaiKeyInput','geminiKeyInput','deepgramKeyInput','groqKeyInput','googleTtsKeyInput']) {
      const el = $(id);
      if (!el) continue;
      el.onfocus = () => { el.readOnly = false; };
      el.onblur = () => { el.readOnly = true; };
    }

    const identity=document.body.dataset.account;
    if(identity && identity!=='owner'){
      const personal=$('readyCheckCard');
      for(const field of ['turnPatience','noiseReduction']){
        personal.append(card.querySelector('label[for="'+field+'"]'),$(field));
      }
      personal.append($('autoGreet').closest('label'));
      if ($('audioDebrief')) personal.append($('audioDebrief').closest('label'));
      for(const name of ['epProvider','ingestProvider']){
        if($(name)){
          $(name).value='vertex';
          $(name).disabled=true;
        }
      }
    }
    const applySetting = async (patch) => {
      try {
        const next = await call('settings', patch);
        if (typeof render === 'function') render(next);
      } catch (e) { if (typeof warn === 'function') warn(e.message); }
    };
    $('voiceEngine').onchange = () => applySetting({ voiceEngine: $('voiceEngine').value });
    if ($('presetGcpBtn')) $('presetGcpBtn').onclick = () => applySetting({ voiceEngine: 'vertex-live', speechBackend: 'google-tts', textProvider: 'vertex', debriefProvider: 'vertex', debriefModel: 'gemini-3.8-flash' });
    if ($('presetBudgetBtn')) $('presetBudgetBtn').onclick = () => applySetting({ voiceEngine: 'vertex-live', speechBackend: 'google-tts', textProvider: 'vertex', debriefProvider: 'vertex', debriefModel: 'gemini-3.8-flash', realtimeModel: 'gpt-realtime-2.1-mini' });
    if ($('presetLocalBtn')) $('presetLocalBtn').onclick = () => applySetting({ voiceEngine: 'local', speechBackend: 'local' });
    $('speechBackend').onchange = () => applySetting({ speechBackend: $('speechBackend').value });
    if ($('vertexLiveModel')) $('vertexLiveModel').onchange = () => applySetting({ vertexLiveModel: $('vertexLiveModel').value });
    if ($('vertexLocation')) $('vertexLocation').onchange = () => applySetting({ vertexLocation: $('vertexLocation').value });
    $('realtimeModel').onchange = () => applySetting({ realtimeModel: $('realtimeModel').value });
    $('geminiLiveModel').onchange = () => applySetting({ geminiLiveModel: $('geminiLiveModel').value });
    $('turnPatience').onchange = () => applySetting({ turnPatience: $('turnPatience').value });
    $('noiseReduction').onchange = () => applySetting({ noiseReduction: $('noiseReduction').value });
    $('autoGreet').onchange = () => applySetting({ autoGreet: $('autoGreet').checked });
    if ($('audioDebrief')) $('audioDebrief').onchange = () => applySetting({ audioDebrief: $('audioDebrief').checked });
    $('debriefProvider').onchange = () => applySetting({ debriefProvider: $('debriefProvider').value, debriefModel: '' });
    $('debriefModel').onchange = () => applySetting({ debriefModel: $('debriefModel').value });

    if ($('vertexSaFile')) {
      $('vertexSaFile').onchange = async () => {
        const f = $('vertexSaFile').files?.[0];
        if (!f) return;
        try {
          $('vertexSaInput').value = await f.text();
          $('keysMsg').textContent = `Loaded ${f.name} — click Save credentials to verify and encrypt on server.`;
        } catch (e) { $('keysMsg').textContent = e.message; }
        $('vertexSaFile').value = '';
      };
    }

    $('saveKeys').onclick = async () => {
      const btn = $('saveKeys');
      btn.disabled = true;
      $('keysMsg').textContent = 'Verifying and saving credentials encrypted on server…';
      try {
        const payload = {};
        const sa = $('vertexSaInput')?.value.trim() || '';
        const vk = $('vertexApiKeyInput')?.value.trim() || '';
        const oa = $('openaiKeyInput').value.trim();
        const gm = $('geminiKeyInput').value.trim();
        const dg = $('deepgramKeyInput').value.trim();
        const gq = $('groqKeyInput')?.value.trim() || '';
        const gt = $('googleTtsKeyInput')?.value.trim() || '';
        if (sa) payload.vertexServiceAccountJson = sa;
        if (vk) payload.vertexApiKey = vk;
        if (oa) payload.openaiApiKey = oa;
        if (gm) payload.geminiApiKey = gm;
        if (dg) payload.deepgramApiKey = dg;
        if (gq) payload.groqApiKey = gq;
        if (gt) payload.googleTtsApiKey = gt;
        if (!sa && !vk && !oa && !gm && !dg && !gq && !gt) { $('keysMsg').textContent = 'Paste a GCP Service Account JSON or API key first.'; return; }
        const next = await call('saveKeys', payload);
        if ($('vertexSaInput')) $('vertexSaInput').value = '';
        if ($('vertexApiKeyInput')) $('vertexApiKeyInput').value = '';
        $('openaiKeyInput').value = '';
        $('geminiKeyInput').value = '';
        $('deepgramKeyInput').value = '';
        if ($('groqKeyInput')) $('groqKeyInput').value = '';
        if ($('googleTtsKeyInput')) $('googleTtsKeyInput').value = '';
        $('keysMsg').textContent = sa
          ? 'GCP Service Account verified (OAuth token OK) and saved encrypted on server.'
          : 'Saved encrypted on server and refreshed model list.';
        if (typeof render === 'function') render(next);
      } catch (e) {
        $('keysMsg').textContent = e.message;
      } finally { btn.disabled = false; }
    };
    if ($('clearVertexSA')) $('clearVertexSA').onclick = async () => {
      try {
        const next = await call('saveKeys', { vertexServiceAccountJson: '' });
        $('keysMsg').textContent = 'Cleared saved GCP Service Account.';
        if (typeof render === 'function') render(next);
      } catch (e) { $('keysMsg').textContent = e.message; }
    };
    if ($('clearVertexApiKey')) $('clearVertexApiKey').onclick = async () => {
      try {
        const next = await call('saveKeys', { vertexApiKey: '' });
        $('keysMsg').textContent = 'Cleared saved Vertex AI API key.';
        if (typeof render === 'function') render(next);
      } catch (e) { $('keysMsg').textContent = e.message; }
    };
    $('clearOpenAIKey').onclick = async () => {
      try {
        const next = await call('saveKeys', { openaiApiKey: '' });
        $('keysMsg').textContent = 'Cleared saved OpenAI API key.';
        if (typeof render === 'function') render(next);
      } catch (e) { $('keysMsg').textContent = e.message; }
    };
    $('clearGeminiKey').onclick = async () => {
      try {
        const next = await call('saveKeys', { geminiApiKey: '' });
        $('keysMsg').textContent = 'Cleared saved Gemini API key.';
        if (typeof render === 'function') render(next);
      } catch (e) { $('keysMsg').textContent = e.message; }
    };
    $('clearDeepgramKey').onclick = async () => {
      try {
        const next = await call('saveKeys', { deepgramApiKey: '' });
        $('keysMsg').textContent = 'Cleared saved Deepgram API key.';
        if (typeof render === 'function') render(next);
      } catch (e) { $('keysMsg').textContent = e.message; }
    };
    if ($('clearGroqKey')) $('clearGroqKey').onclick = async () => {
      try {
        const next = await call('saveKeys', { groqApiKey: '' });
        $('keysMsg').textContent = 'Cleared saved Groq API key.';
        if (typeof render === 'function') render(next);
      } catch (e) { $('keysMsg').textContent = e.message; }
    };
    if ($('clearGoogleTtsKey')) $('clearGoogleTtsKey').onclick = async () => {
      try {
        const next = await call('saveKeys', { googleTtsApiKey: '' });
        $('keysMsg').textContent = 'Cleared saved Google Cloud TTS API key.';
        if (typeof render === 'function') render(next);
      } catch (e) { $('keysMsg').textContent = e.message; }
    };
  }

  function fillSelect(sel, options, selected, autoLabel) {
    if (!sel) return;
    sel.replaceChildren();
    if (autoLabel) sel.append(new Option(autoLabel, ''));
    const seen = new Set();
    for (const item of options) {
      const val = typeof item === 'string' ? item : item.slug;
      const label = typeof item === 'string' ? item : (item.displayName || item.slug);
      if (!val || seen.has(val)) continue;
      seen.add(val);
      sel.append(new Option(label, val));
    }
    if (selected && !seen.has(selected)) sel.append(new Option(selected, selected));
    sel.value = selected || '';
  }

  function renderSetup(st) {
    latestState = st;
    mountSetupCard();
    if (!$('cloudCard')) return;
    const eng = st.voiceEngine || 'local';
    $('voiceEngine').value = eng;
    const statusMap = {
      'local': st.activeSpeechBackend === 'google-tts'
        ? 'Google Cloud STT + Chirp 3 HD UK TTS active'
        : st.activeSpeechBackend === 'deepgram'
        ? 'Deepgram Nova-3 + Aura-2 UK active'
        : 'Local Whisper + Kokoro',
      'vertex-live': st.hasVertexSA ? `Vertex AI Live ready (${st.vertexProjectId} · ${st.vertexLocation})` : 'Needs GCP Service Account JSON',
      'openai-realtime': st.hasOpenAIKey ? 'OpenAI Realtime ready' : 'Needs OpenAI API key',
      'gemini-live': st.hasGeminiKey ? 'Gemini Live ready' : 'Needs Gemini API key',
    };
    $('cloudStatus').textContent = statusMap[eng] || eng;
    if ($('speechBackend')) $('speechBackend').value = st.speechBackend || 'auto';
    fillSelect($('vertexLiveModel'), st.vertexLiveModels || [], st.vertexLiveModel);
    if ($('vertexLocation')) $('vertexLocation').value = st.vertexLocation || 'europe-west4';
    fillSelect($('realtimeModel'), st.openaiRealtimeModels || [], st.realtimeModel);
    fillSelect($('geminiLiveModel'), st.geminiLiveModels || [], st.geminiLiveModel);
    if ($('turnPatience')) $('turnPatience').value = st.turnPatience || 'balanced';
    if ($('noiseReduction')) $('noiseReduction').value = st.noiseReduction || 'near_field';
    if ($('autoGreet')) $('autoGreet').checked = st.autoGreet !== false;
    if ($('audioDebrief')) $('audioDebrief').checked = st.audioDebrief !== false;
    $('debriefProvider').value = st.debriefProvider || 'auto';
    const dp = st.debriefProvider && st.debriefProvider !== 'auto' ? st.debriefProvider : st.activeDebriefProvider || 'chatgpt';
    const debriefPool = dp === 'vertex' ? (st.vertexTextModels || [])
      : dp === 'openai' ? (st.openaiTextModels || [])
      : dp === 'gemini' ? (st.geminiTextModels || [])
      : (st.models || []);
    const override = debriefPool.some(m => (m.slug || m) === st.debriefModel) ? st.debriefModel : '';
    fillSelect($('debriefModel'), debriefPool, override, `Auto (${dp === 'vertex' ? 'Vertex gemini-3.8-flash' : dp === 'openai' ? 'Flagship OpenAI' : dp === 'gemini' ? 'Flagship Gemini' : 'ChatGPT plan selection'})`);
    if ($('vertexSaBadge')) $('vertexSaBadge').textContent = st.hasVertexSA ? `· ${st.vertexProjectId} (${st.vertexClientEmail})` : '· not set';
    if ($('vertexApiKeyBadge')) $('vertexApiKeyBadge').textContent = st.hasVertexApiKey ? `· ${st.vertexApiKeyHint} (${st.vertexApiKeySource})` : '· not set';
    $('openaiKeyBadge').textContent = st.hasOpenAIKey ? `· ${st.openaiKeyHint} (${st.openaiKeySource})` : '· not set';
    $('geminiKeyBadge').textContent = st.hasGeminiKey ? `· ${st.geminiKeyHint} (${st.geminiKeySource})` : '· not set';
    $('deepgramKeyBadge').textContent = st.hasDeepgramKey ? `· ${st.deepgramKeyHint} (${st.deepgramKeySource})` : '· not set';
    if ($('groqKeyBadge')) $('groqKeyBadge').textContent = st.hasGroqKey ? `· ${st.groqKeyHint} (${st.groqKeySource})` : '· not set';
    if ($('googleTtsKeyBadge')) $('googleTtsKeyBadge').textContent = st.hasGoogleTtsKey ? `· ${st.googleTtsKeyHint} (${st.googleTtsKeySource})` : (st.hasVertexSA ? '· covered by GCP Service Account' : '· not set');
    if ($('clearVertexSA')) $('clearVertexSA').hidden = st.vertexSASource !== 'saved';
    if ($('clearVertexApiKey')) $('clearVertexApiKey').hidden = st.vertexApiKeySource !== 'saved';
    $('clearOpenAIKey').hidden = st.openaiKeySource !== 'saved';
    $('clearGeminiKey').hidden = st.geminiKeySource !== 'saved';
    $('clearDeepgramKey').hidden = st.deepgramKeySource !== 'saved';
    if ($('clearGroqKey')) $('clearGroqKey').hidden = st.groqKeySource !== 'saved';
    if ($('clearGoogleTtsKey')) $('clearGoogleTtsKey').hidden = st.googleTtsKeySource !== 'saved';
  }

  async function startOpenAIRealtime(station, hooks) {
    hooks.setStatus('Connecting OpenAI Realtime WebRTC…', 'Connecting…');
    const sess = await call('realtimeSession', { id: station.id });
    hooks.signal.throwIfAborted();
    const rawStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    duringSetup(hooks.signal,()=>rawStream.getTracks().forEach(t=>t.stop()));
    // Preserve Chrome's hardware WebRTC AEC link in near_field mode (OpenAI runs server-side neural noise_reduction).
    // Apply browser Web Audio rumble filtering only in far_field mode.
    const nrMode = sess.noiseReduction || latestState?.noiseReduction || 'near_field';
    const cleaned = nrMode === 'far_field' ? buildCleanMicStream(rawStream, 'far_field') : { stream: rawStream, cleanup: () => {} };
    const stream = cleaned.stream;
    const stopMeter = startLevelMeter(stream);
    duringSetup(hooks.signal,()=>{stopMeter();cleaned.cleanup();});
    const pc = new RTCPeerConnection();
    duringSetup(hooks.signal,()=>pc.close());
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    document.body.appendChild(audioEl);
    duringSetup(hooks.signal,()=>audioEl.remove());

    let remoteStream = null;
    pc.ontrack = (ev) => {
      remoteStream = ev.streams[0];
      audioEl.srcObject = remoteStream;
      audioEl.play().catch(() => {});
      hooks.attachRemote?.(remoteStream);
    };
    for (const track of stream.getTracks()) pc.addTrack(track, stream);

    const dc = pc.createDataChannel('oai-events');
    let userStopped = false;
    let patientDraft = '';
    const pendingUsage = new Set();
    let lastManualCommitAt = 0;
    let protectPlayback = sess.protectPlayback === true;
    let audioPlaying = false;
    let unmuteTimer = null;
    const clearUnmuteTimer = () => {
      if (unmuteTimer) { clearTimeout(unmuteTimer); unmuteTimer = null; }
    };
    const setMicEnabled = (enabled) => {
      for (const t of stream.getAudioTracks()) t.enabled = enabled;
      if (stream !== rawStream) {
        for (const t of rawStream.getAudioTracks()) t.enabled = enabled;
      }
    };
    const speakingPhase = () => protectPlayback
      ? 'Patient speaking… (click Interrupt to take the floor)'
      : 'Patient speaking… (speak anytime to interrupt)';
    const unsavedTurns = [];
    let flushing = false;
    let retryTimer = null;
    const flushTurns = async () => {
      if (flushing || !unsavedTurns.length) return;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      flushing = true;
      try {
        while (unsavedTurns.length) {
          const batch = unsavedTurns.slice(0, 50);
          const patch = await call('realtimeTurn', { id: station.id, turns: batch });
          unsavedTurns.splice(0, batch.length);
          hooks.onTurns?.(patch);
        }
      } catch (e) {
        hooks.onError?.('Transcript save delayed (retrying automatically): ' + e.message);
        retryTimer = setTimeout(() => { retryTimer = null; flushTurns(); }, 2500);
      } finally {
        flushing = false;
      }
    };
    const commitTurn = async (role, text) => {
      const clean = String(text || '').trim();
      if (!clean) return;
      unsavedTurns.push({ role, text: clean });
      await flushTurns();
    };

    dc.onopen = () => {
      hooks.setStatus(`Live call · OpenAI ${sess.model} (${sess.voice}) — just speak naturally`, 'Live · OpenAI');
      if (sess.autoGreet) {
        const isVid = station.modality === 'video';
        dc.send(JSON.stringify({
          type: 'response.create',
          response: {
            instructions: isVid
              ? 'The video consultation just connected. Open with ONLY a brief natural greeting such as "Hello, doctor." or "Hello doctor, can you hear me okay?" (2 to 6 words). Do NOT mention your symptoms or reason for calling yet.'
              : 'The telephone consultation just connected. Open with ONLY a brief natural greeting such as "Hello?" or "Hello, doctor." (1 to 4 words). Do NOT mention your symptoms or reason for calling yet.',
          },
        }));
      }
    };
    pc.onconnectionstatechange=()=>{
      if(userStopped)return;
      if(pc.connectionState==='failed')hooks.setStatus('Voice connection failed','Disconnected');
      if(pc.connectionState==='disconnected')hooks.setStatus('Network interrupted','Waiting for network…');
      if(pc.connectionState==='connected'&&dc.readyState==='open')hooks.setStatus('Live call · speak naturally','Live · OpenAI');
    };
    dc.onclose = () => {
      if (!userStopped) hooks.setStatus('Live voice connection closed', 'Disconnected');
    };
    for (const track of rawStream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (!userStopped) hooks.setStatus('Microphone unavailable', 'Microphone off');
      });
    }

    dc.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const t = msg.type;
      if (t === 'input_audio_buffer.speech_started') {
        if (!audioPlaying) hooks.setPhase('Listening…');
      } else if (t === 'response.created') {
        patientDraft = '';
        if (!audioPlaying) hooks.setPhase('Patient thinking…');
      } else if (t === 'output_audio_buffer.started') {
        clearUnmuteTimer();
        audioPlaying = true;
        if (protectPlayback) setMicEnabled(false);
        hooks.setPhase(speakingPhase());
      } else if (t === 'response.output_audio_transcript.delta' || t === 'response.audio_transcript.delta') {
        patientDraft += msg.delta || '';
        hooks.setCaption('Patient · ' + patientDraft, true);
      } else if (t === 'conversation.item.input_audio_transcription.completed') {
        const clean = String(msg.transcript || '').trim();
        if (clean && /[A-Za-z0-9]/.test(clean)) {
          hooks.setCaption('Heard · ' + clean, false);
          commitTurn('doctor', clean);
        }
      } else if (t === 'response.output_audio_transcript.done' || t === 'response.audio_transcript.done') {
        const finalText = msg.transcript || patientDraft;
        patientDraft = '';
        if (finalText) commitTurn('patient', finalText);
        if (!audioPlaying) hooks.setPhase('Listening…');
      } else if (t === 'output_audio_buffer.stopped' || t === 'output_audio_buffer.cleared') {
        audioPlaying = false;
        clearUnmuteTimer();
        if (protectPlayback) {
          unmuteTimer = setTimeout(() => {
            unmuteTimer = null;
            if (!userStopped && !audioPlaying) setMicEnabled(true);
          }, 220);
        }
        hooks.setPhase('Listening…');
      } else if (t === 'response.done') {
        if (msg.response?.usage) {
          const u = msg.response.usage;
          const id = u.input_token_details || {};
          const cd = id.cached_tokens_details || {};
          const od = u.output_token_details || {};
          const inAudioCached = Number(cd.audio_tokens || 0);
          const inTextCached = Number(cd.text_tokens || 0);
          const inAudio = Math.max(0, Number(id.audio_tokens || 0) - inAudioCached);
          const inText = Math.max(0, Number(id.text_tokens || 0) - inTextCached);
          const outAudio = Number(od.audio_tokens || 0);
          const outText = Number(od.text_tokens || 0);
          const usageEvent = {
            responseId: msg.response.id, connectionId: sess.connectionId,
            id: station.id, engine: 'openai-realtime', model: sess.model,
            inputAudioTokens: inAudio, inputAudioCachedTokens: inAudioCached,
            inputTextTokens: inText, inputTextCachedTokens: inTextCached,
            outputAudioTokens: outAudio, outputTextTokens: outText,
          };
          // Reuse the provider ID if the acknowledgement was lost. Never
          // retry a legacy event that the server cannot deduplicate.
          const task = (async () => {
            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                await call('realtimeUsage', usageEvent);
                return;
              } catch {
                if (!usageEvent.responseId || attempt === 2) break;
                await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
              }
            }
            console.warn('Realtime usage acknowledgement unavailable');
          })();
          pendingUsage.add(task);
          task.finally(() => pendingUsage.delete(task));
        }
        if (patientDraft.trim()) {
          const leftover = patientDraft;
          patientDraft = '';
          commitTurn('patient', leftover);
        }
        if (!audioPlaying) {
          clearUnmuteTimer();
          setMicEnabled(true);
          hooks.setPhase('Listening…');
        }
      } else if (t === 'error') {
        const emsg = msg.error?.message || 'OpenAI Realtime error.';
        if (/buffer too small|input_audio_buffer_commit_empty/i.test(emsg) && Date.now() - lastManualCommitAt < 2000) {
          hooks.setPhase('Listening… (no new speech buffered yet)');
        } else {
          hooks.onError?.(emsg);
        }
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const sdpRes = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sess.clientSecret}`, 'Content-Type': 'application/sdp' },
      signal: hooks.signal,
      body: offer.sdp,
    });
    if (!sdpRes.ok) {
      const errBody = await sdpRes.text().catch(() => '');
      rawStream.getTracks().forEach(t => t.stop());
      cleaned.cleanup();
      stopMeter();
      pc.close();
      audioEl.remove();
      throw Error(`OpenAI WebRTC handshake failed (${sdpRes.status}): ${errBody.slice(0, 200)}`);
    }
    const answerSdp = await sdpRes.text();
    hooks.attachMic?.(stream);
    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });

    return {
      engine: 'openai-realtime',
      stream,
      interrupt() {
        clearUnmuteTimer();
        audioPlaying = false;
        setMicEnabled(true);
        if (dc.readyState === 'open') {
          dc.send(JSON.stringify({ type: 'response.cancel' }));
          dc.send(JSON.stringify({ type: 'output_audio_buffer.clear' }));
        }
        hooks.setPhase('Listening…');
      },
      setProtectPlayback(on) {
        protectPlayback = !!on;
        if (!protectPlayback) {
          clearUnmuteTimer();
          setMicEnabled(true);
        }
        if (audioPlaying) hooks.setPhase(speakingPhase());
      },
      commitSpeech() {
        if (dc.readyState !== 'open') return false;
        lastManualCommitAt = Date.now();
        dc.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
        dc.send(JSON.stringify({ type: 'response.create' }));
        hooks.setPhase('Patient thinking…');
        return true;
      },
      async sendText(text) {
        if (dc.readyState !== 'open') throw Error('Realtime call is not connected.');
        dc.send(JSON.stringify({
          type: 'conversation.item.create',
          item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
        }));
        dc.send(JSON.stringify({ type: 'response.create' }));
        await commitTurn('doctor', text);
      },
      async flush() {
        await flushTurns();
        if (pendingUsage.size) await Promise.allSettled([...pendingUsage]);
      },
      stop() {
        userStopped = true;
        clearUnmuteTimer();
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        flushTurns();
        stopMeter();
        cleaned.cleanup();
        try { dc.close(); } catch {}
        try { pc.close(); } catch {}
        rawStream.getTracks().forEach(t => t.stop());
        audioEl.srcObject = null;
        audioEl.remove();
      },
    };
  }

  async function startGeminiLive(station, hooks, engine = 'gemini-live') {
    const isVertex = engine === 'vertex-live';
    hooks.setStatus(isVertex ? 'Connecting Vertex AI Gemini Live…' : 'Connecting Google Gemini Live…', 'Connecting…');
    hooks.signal.throwIfAborted();
    const rawStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    duringSetup(hooks.signal,()=>rawStream.getTracks().forEach(t=>t.stop()));
    const nrMode = latestState?.noiseReduction || 'near_field';
    const captureCtx = new AudioContext({ sampleRate: 16000 });
    duringSetup(hooks.signal,()=>captureCtx.close().catch(()=>{}));
    await captureCtx.audioWorklet.addModule('/capture.js');
    const micSrc = captureCtx.createMediaStreamSource(rawStream);
    const worklet = new AudioWorkletNode(captureCtx, 'studio-capture');
    const mute = captureCtx.createGain();
    mute.gain.value = 0;
    let feedNode = micSrc;
    if (nrMode !== 'off') {
      const hp = captureCtx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = nrMode === 'far_field' ? 115 : 90;
      const lp = captureCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 7500;
      micSrc.connect(hp).connect(lp);
      feedNode = lp;
    }
    feedNode.connect(worklet).connect(mute).connect(captureCtx.destination);
    await captureCtx.resume();
    const stopMeter = startLevelMeter(rawStream, captureCtx, feedNode);
    duringSetup(hooks.signal,stopMeter);
    const cleaned = { cleanup: () => {} };
    const stream = rawStream;
    for (const track of rawStream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (!userStopped) hooks.setStatus('Microphone unavailable', 'Microphone off');
      });
    }

    const playCtx = new AudioContext({ sampleRate: 24000 });
    duringSetup(hooks.signal,()=>playCtx.close().catch(()=>{}));
    await playCtx.resume();
    hooks.signal.throwIfAborted();
    let nextPlayAt = 0;
    const activeSources = new Set();
    const stopPlayback = () => {
      for (const s of activeSources) { try { s.stop(); } catch {} }
      activeSources.clear();
      nextPlayAt = 0;
    };

    const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${wsProto}//${location.host}/ws/gemini-live?id=${encodeURIComponent(station.id)}&engine=${encodeURIComponent(engine)}&account=${encodeURIComponent(document.body.dataset.account||'')}`);

    let doctorBuf = '';
    let patientBuf = '';
    duringSetup(hooks.signal,()=>ws.close());
    let userStopped = false;
    const unsavedTurns = [];
    let flushing = false;
    let retryTimer = null;
    const flushTurns = async () => {
      if (flushing || !unsavedTurns.length) return;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      flushing = true;
      try {
        while (unsavedTurns.length) {
          const batch = unsavedTurns.slice(0, 50);
          const patch = await call('realtimeTurn', { id: station.id, turns: batch });
          unsavedTurns.splice(0, batch.length);
          hooks.onTurns?.(patch);
        }
      } catch (e) {
        hooks.onError?.('Transcript save delayed (retrying automatically): ' + e.message);
        retryTimer = setTimeout(() => { retryTimer = null; flushTurns(); }, 2500);
      } finally {
        flushing = false;
      }
    };
    let lastDoctorText = '';
    const normWords = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9\s']/g, ' ').split(/\s+/).filter(Boolean);
    // Role-swap guard: drop patient sentences that merely parrot the GP's last words.
    const scrubParrot = (text) => {
      const ref = normWords(lastDoctorText).join(' ');
      if (!ref) return text;
      const sentences = text.match(/[^.?!]+[.?!]*\s*/g) || [text];
      const kept = sentences.filter((s) => {
        const w = normWords(s);
        if (w.length < 10) return true;
        let hits = 0;
        for (let i = 0; i + 2 < w.length; i++) if (ref.includes(w.slice(i, i + 3).join(' '))) hits++;
        return hits / Math.max(1, w.length - 2) < 0.75;
      });
      return kept.join('').trim();
    };
    const flushDoctor = async () => {
      const text = doctorBuf.trim();
      doctorBuf = '';
      if (!text) return;
      lastDoctorText = text;
      hooks.setCaption('Heard · ' + text, false);
      unsavedTurns.push({ role: 'doctor', text });
      await flushTurns();
    };
    const flushPatient = async () => {
      const raw = patientBuf.trim();
      patientBuf = '';
      if (!raw) return;
      const text = scrubParrot(raw);
      if (!text) return;
      unsavedTurns.push({ role: 'patient', text });
      await flushTurns();
    };

    let setupDone = false;
    let pcmQueue = [];
    let pcmSamples = 0;
    const chunkTarget = Math.round(captureCtx.sampleRate * 0.1);
    worklet.port.onmessage = ({ data }) => {
      if (!setupDone || ws.readyState !== WebSocket.OPEN) return;
      pcmQueue.push(data);
      pcmSamples += data.length;
      if (pcmSamples < chunkTarget) return;
      const merged = new Float32Array(pcmSamples);
      let off = 0;
      for (const chunk of pcmQueue) { merged.set(chunk, off); off += chunk.length; }
      pcmQueue = [];
      pcmSamples = 0;
      ws.send(JSON.stringify({
        realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: pcm16ToBase64(merged, captureCtx.sampleRate) } },
      }));
    };

    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(Error('Timed out connecting to Gemini Live.')); } }, 15000);
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.proxyNotice) {
          hooks.setStatus(msg.proxyNotice, 'Reconnecting voice…');
          return;
        }
        if (msg.proxyResumed) {
          const liveModelLabel = isVertex ? (latestState?.vertexLiveModel || 'gemini-3.8-live') : (latestState?.geminiLiveModel || 'native audio');
          hooks.setStatus(
            isVertex
              ? `Live call · Vertex AI (${liveModelLabel} · ${latestState?.vertexLocation || 'us-central1'}) — just speak naturally`
              : `Live call · Gemini Live (${liveModelLabel}) — just speak naturally`,
            isVertex ? 'Live · Vertex AI' : 'Live · Gemini'
          );
          hooks.setPhase('Listening…');
          return;
        }
        if (msg.proxyError) {
          if (!settled) { settled = true; clearTimeout(timer); reject(Error(msg.proxyError)); }
          else hooks.onError?.(msg.proxyError);
          return;
        }
        if (msg.setupComplete && !settled) {
          settled = true; clearTimeout(timer);
          setupDone = true;
          pcmQueue = [];
          pcmSamples = 0;
          const liveModelLabel = isVertex ? (latestState?.vertexLiveModel || 'gemini-3.8-live') : (latestState?.geminiLiveModel || 'native audio');
          hooks.setStatus(
            isVertex
              ? `Live call · Vertex AI (${liveModelLabel} · ${latestState?.vertexLocation || 'europe-west4'}) — just speak naturally`
              : `Live call · Gemini Live (${liveModelLabel}) — just speak naturally`,
            isVertex ? 'Live · Vertex AI' : 'Live · Gemini'
          );
          resolve();
          return;
        }
        if (msg.usageMetadata) {
          const um = msg.usageMetadata;
          let inAudio = 0, inText = 0, outAudio = 0, outText = 0;
          for (const d of (um.promptTokensDetails || [])) {
            if (d.modality === 'AUDIO') inAudio += Number(d.tokenCount || 0);
            else inText += Number(d.tokenCount || 0);
          }
          for (const d of (um.responseTokensDetails || [])) {
            if (d.modality === 'AUDIO') outAudio += Number(d.tokenCount || 0);
            else outText += Number(d.tokenCount || 0);
          }
          if (!inAudio && !inText && um.promptTokenCount) inAudio = Number(um.promptTokenCount);
          if (!outAudio && !outText && um.responseTokenCount) outAudio = Number(um.responseTokenCount);
          if (inAudio || inText || outAudio || outText) {
            call('realtimeUsage', {
              id: station.id,
              engine: isVertex ? 'vertex-live' : 'gemini-live',
              model: isVertex ? (latestState?.vertexLiveModel || 'gemini-3.8-live') : (latestState?.geminiLiveModel || 'gemini-3.8-live'),
              inputAudioTokens: inAudio, inputTextTokens: inText,
              outputAudioTokens: outAudio, outputTextTokens: outText,
            }).catch(() => {});
          }
        }
        const sc = msg.serverContent;
        if (!sc) return;
        if (sc.interrupted) {
          stopPlayback();
          flushPatient();
          hooks.setPhase('Listening…');
        }
        if (sc.inputTranscription?.text) {
          doctorBuf += sc.inputTranscription.text;
          hooks.setCaption('Draft · ' + doctorBuf, true);
        }
        if (sc.outputTranscription?.text) {
          if (doctorBuf.trim()) flushDoctor();
          patientBuf += sc.outputTranscription.text;
          hooks.setCaption('Patient · ' + patientBuf, true);
        }
        const parts = sc.modelTurn?.parts || [];
        for (const part of parts) {
          if (part.inlineData?.data && /audio\/pcm/i.test(part.inlineData.mimeType || 'audio/pcm')) {
            if (doctorBuf.trim()) flushDoctor();
            hooks.setPhase('Patient speaking… (speak anytime to interrupt)');
            const floats = base64Pcm16ToFloat32(part.inlineData.data);
            const rateMatch = /rate=(\d+)/.exec(part.inlineData.mimeType || '');
            const rate = rateMatch ? Number(rateMatch[1]) : 24000;
            const rec = hooks.getRecorder?.();
            const targetCtx = rec?.ctx && rec.ctx.state !== 'closed' ? rec.ctx : playCtx;
            const now = targetCtx.currentTime;
            if (nextPlayAt < now) nextPlayAt = now + 0.02;
            let src;
            if (rec?.ctx && rec.ctx.state !== 'closed') {
              src = rec.playPcm(floats, rate, nextPlayAt);
            } else {
              const buf = playCtx.createBuffer(1, floats.length, rate);
              buf.getChannelData(0).set(floats);
              src = playCtx.createBufferSource();
              src.buffer = buf;
              src.connect(playCtx.destination);
              src.start(nextPlayAt);
            }
            if (src) {
              activeSources.add(src);
              src.onended = () => activeSources.delete(src);
              nextPlayAt += floats.length / rate;
            }
          }
        }
        if (sc.turnComplete) {
          flushDoctor();
          flushPatient();
          hooks.setPhase('Listening…');
        }
      };
      ws.onerror = () => {
        if (!settled) { settled = true; clearTimeout(timer); reject(Error('WebSocket connection to Gemini Live failed.')); }
        else if (!userStopped) { hooks.onError?.('Live voice connection dropped. Click Mute then Enable microphone to reconnect.'); }
      };
      ws.onclose = () => {
        if (!settled) { settled = true; clearTimeout(timer); reject(Error('Gemini Live connection closed during setup.')); }
        else if (!userStopped) {
          hooks.setStatus('Live connection closed', 'Disconnected');
          hooks.setPhase('Connection closed — click Mute then Enable microphone to reconnect');
          hooks.onError?.('Live voice connection closed. Click Mute then Enable microphone to reconnect.');
        }
      };
    }).catch(err => {
      stopMeter();
      cleaned.cleanup();
      stopPlayback();
      rawStream.getTracks().forEach(t => t.stop());
      captureCtx.close().catch(() => {});
      playCtx.close().catch(() => {});
      try { ws.close(); } catch {}
      throw err;
    });

    hooks.attachMic?.(stream);

    return {
      engine: isVertex ? 'vertex-live' : 'gemini-live',
      stream,
      interrupt() {
        stopPlayback();
        flushPatient();
        hooks.setPhase('Listening…');
      },
      commitSpeech() {
        if (ws.readyState !== WebSocket.OPEN) return false;
        if (pcmSamples > 0) {
          const merged = new Float32Array(pcmSamples);
          let off = 0;
          for (const chunk of pcmQueue) { merged.set(chunk, off); off += chunk.length; }
          pcmQueue = [];
          pcmSamples = 0;
          ws.send(JSON.stringify({
            realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: pcm16ToBase64(merged, captureCtx.sampleRate) } },
          }));
        }
        ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        hooks.setPhase('Patient thinking…');
        return true;
      },
      async sendText(text) {
        if (ws.readyState !== WebSocket.OPEN) throw Error('Gemini Live is not connected.');
        stopPlayback();
        ws.send(JSON.stringify({
          clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true },
        }));
        try {
          const next = await call('realtimeTurn', { id: station.id, role: 'doctor', text });
          hooks.onState?.(next);
        } catch {}
      },
      async flush() {
        await flushDoctor();
        await flushPatient();
        await flushTurns();
      },
      stop() {
        userStopped = true;
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        flushDoctor();
        flushPatient();
        stopMeter();
        cleaned.cleanup();
        stopPlayback();
        try { ws.close(1000); } catch {}
        rawStream.getTracks().forEach(t => t.stop());
        captureCtx.close().catch(() => {});
        playCtx.close().catch(() => {});
      },
    };
  }

  window.studioRealtime = {
    renderSetup,
    isRealtimeMode(st) {
      const eng = st?.current?.stage === 'live' ? (st.current.voiceEngine || st.voiceEngine) : st?.voiceEngine;
      return eng === 'openai-realtime' || eng === 'gemini-live' || eng === 'vertex-live';
    },
    isActive() { return !!active; },
    async start(station, engine, hooks) {
      this.stop();
      const request=new AbortController();
      opening=request;
      const guarded={...hooks,signal:request.signal};
      try{
        const ctrl=(engine==='gemini-live'||engine==='vertex-live')
          ? await startGeminiLive(station,guarded,engine)
          : await startOpenAIRealtime(station,guarded);
        if(request.signal.aborted){ctrl.stop();request.signal.throwIfAborted();}
        active=ctrl;
        return ctrl;
      }catch(error){
        request.abort();
        throw error;
      }finally{if(opening===request)opening=null;}
    },
    interrupt() { active?.interrupt(); },
    setProtectPlayback(on) { active?.setProtectPlayback?.(!!on); },
    commitSpeech() { return !!active?.commitSpeech?.(); },
    async flush() { if (active?.flush) await active.flush(); },
    async sendText(text) { if (active) await active.sendText(text); },
    stop() {
      opening?.abort();
      if (!active) return;
      const old = active;
      active = null;
      try { old.stop(); } catch {}
    },
  };
})();
