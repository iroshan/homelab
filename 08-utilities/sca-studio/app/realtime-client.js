(() => {
  const $ = id => document.getElementById(id);
  let active = null;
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

  function startLevelMeter(stream) {
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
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
      try { src.disconnect(); } catch {}
      ctx.close().catch(() => {});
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
      <div class="row"><h3>Voice engine &amp; cloud APIs</h3><b id="cloudStatus">Local</b></div>
      <p>Switch anytime between free local Whisper/Kokoro, instant <strong>OpenAI Realtime (WebRTC)</strong>, or <strong>Google Gemini Live</strong>. API keys are saved AES-256-GCM encrypted on the server (or via <code>.env</code>).</p>
      <label for="voiceEngine">Live consultation voice engine</label>
      <select id="voiceEngine">
        <option value="local">ChatGPT / Text LLM + Deepgram or Local Speech ($0 out-of-pocket)</option>
        <option value="openai-realtime">OpenAI Realtime Voice (WebRTC · ~300–600 ms phone call)</option>
        <option value="gemini-live">Google Gemini Live Voice (WebSocket · native audio)</option>
      </select>
      <label for="speechBackend">Speech engine (for ChatGPT stations &amp; AI Voice Tutor)</label>
      <select id="speechBackend">
        <option value="auto">Auto · Deepgram Nova-3 + Aura-2 UK when key set, else Local Whisper/Kokoro</option>
        <option value="deepgram">Deepgram Nova-3 STT + Aura-2 UK TTS (~7× faster, uses credits)</option>
        <option value="local">Local Whisper + Kokoro on server (offline)</option>
      </select>
      <label for="realtimeModel">OpenAI Realtime voice model</label>
      <select id="realtimeModel"></select>
      <label for="geminiLiveModel">Gemini Live voice model</label>
      <select id="geminiLiveModel"></select>
      <label for="turnPatience">Live turn patience (pause tolerance while thinking)</label>
      <select id="turnPatience">
        <option value="relaxed">Relaxed · waits cleanly through 1.5–2 s clinical pauses (recommended)</option>
        <option value="balanced">Balanced · standard conversational pace</option>
        <option value="fast">Fast · quickest replies, shortest pause window</option>
      </select>
      <label class="check" style="margin-top:10px"><input type="checkbox" id="autoGreet" checked> Patient answers the call first (“Hello, doctor.”) on connect</label>
      <label for="debriefProvider">Examiner debrief (v3 RCGP feedback) provider</label>
      <select id="debriefProvider">
        <option value="auto">Auto (match active API key / ChatGPT)</option>
        <option value="openai">OpenAI API (recommended flagship: gpt-5.4 / gpt-5)</option>
        <option value="gemini">Google Gemini API (gemini-2.5-pro / latest Pro)</option>
        <option value="chatgpt">ChatGPT Subscription</option>
      </select>
      <label for="debriefModel">Examiner debrief model (optional override)</label>
      <select id="debriefModel"></select>
      <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        <label for="openaiKeyInput">OpenAI API key <span id="openaiKeyBadge" style="font-weight:400;opacity:.75"></span></label>
        <div class="row"><input id="openaiKeyInput" type="password" autocomplete="off" placeholder="sk-… (leave blank to keep current)"></div>
        <label for="geminiKeyInput">Google Gemini API key <span id="geminiKeyBadge" style="font-weight:400;opacity:.75"></span></label>
        <div class="row"><input id="geminiKeyInput" type="password" autocomplete="off" placeholder="AIza… (leave blank to keep current)"></div>
        <label for="deepgramKeyInput">Deepgram API key <span id="deepgramKeyBadge" style="font-weight:400;opacity:.75"></span></label>
        <div class="row"><input id="deepgramKeyInput" type="password" autocomplete="off" placeholder="Paste Deepgram key for fast Nova-3 STT + Aura-2 UK TTS…"></div>
        <div class="actions">
          <button type="button" id="saveKeys" class="primary">Save API keys</button>
          <button type="button" id="clearOpenAIKey" class="quiet">Clear OpenAI key</button>
          <button type="button" id="clearGeminiKey" class="quiet">Clear Gemini key</button>
          <button type="button" id="clearDeepgramKey" class="quiet">Clear Deepgram key</button>
        </div>
        <p id="keysMsg" class="meta" aria-live="polite"></p>
      </div>
    `;
    const header = setup.querySelector('header');
    if (header) header.insertAdjacentElement('afterend', card);
    else setup.prepend(card);

    const applySetting = async (patch) => {
      try {
        const next = await call('settings', patch);
        if (typeof render === 'function') render(next);
      } catch (e) { if (typeof warn === 'function') warn(e.message); }
    };
    $('voiceEngine').onchange = () => applySetting({ voiceEngine: $('voiceEngine').value });
    $('speechBackend').onchange = () => applySetting({ speechBackend: $('speechBackend').value });
    $('realtimeModel').onchange = () => applySetting({ realtimeModel: $('realtimeModel').value });
    $('geminiLiveModel').onchange = () => applySetting({ geminiLiveModel: $('geminiLiveModel').value });
    $('turnPatience').onchange = () => applySetting({ turnPatience: $('turnPatience').value });
    $('autoGreet').onchange = () => applySetting({ autoGreet: $('autoGreet').checked });
    $('debriefProvider').onchange = () => applySetting({ debriefProvider: $('debriefProvider').value, debriefModel: '' });
    $('debriefModel').onchange = () => applySetting({ debriefModel: $('debriefModel').value });

    $('saveKeys').onclick = async () => {
      const btn = $('saveKeys');
      btn.disabled = true;
      $('keysMsg').textContent = 'Saving keys and checking available models…';
      try {
        const payload = {};
        const oa = $('openaiKeyInput').value.trim();
        const gm = $('geminiKeyInput').value.trim();
        const dg = $('deepgramKeyInput').value.trim();
        if (oa) payload.openaiApiKey = oa;
        if (gm) payload.geminiApiKey = gm;
        if (dg) payload.deepgramApiKey = dg;
        if (!oa && !gm && !dg) { $('keysMsg').textContent = 'Paste an OpenAI, Gemini, or Deepgram API key first.'; return; }
        const next = await call('saveKeys', payload);
        $('openaiKeyInput').value = '';
        $('geminiKeyInput').value = '';
        $('deepgramKeyInput').value = '';
        $('keysMsg').textContent = 'Saved encrypted on server and refreshed model list.';
        if (typeof render === 'function') render(next);
      } catch (e) {
        $('keysMsg').textContent = e.message;
      } finally { btn.disabled = false; }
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
      'local': st.activeSpeechBackend === 'deepgram' ? 'Deepgram Nova-3 + Aura-2 UK active' : 'Local Whisper + Kokoro',
      'openai-realtime': st.hasOpenAIKey ? 'OpenAI Realtime ready' : 'Needs OpenAI API key',
      'gemini-live': st.hasGeminiKey ? 'Gemini Live ready' : 'Needs Gemini API key',
    };
    $('cloudStatus').textContent = statusMap[eng] || eng;
    if ($('speechBackend')) $('speechBackend').value = st.speechBackend || 'auto';
    fillSelect($('realtimeModel'), st.openaiRealtimeModels || [], st.realtimeModel);
    fillSelect($('geminiLiveModel'), st.geminiLiveModels || [], st.geminiLiveModel);
    if ($('turnPatience')) $('turnPatience').value = st.turnPatience || 'relaxed';
    if ($('autoGreet')) $('autoGreet').checked = st.autoGreet !== false;
    $('debriefProvider').value = st.debriefProvider || 'auto';
    const dp = st.activeDebriefProvider || 'chatgpt';
    const debriefPool = dp === 'openai' ? (st.openaiTextModels || [])
      : dp === 'gemini' ? (st.geminiTextModels || [])
      : (st.models || []);
    fillSelect($('debriefModel'), debriefPool, st.debriefModel || '', `Auto (${dp === 'openai' ? 'Flagship OpenAI' : dp === 'gemini' ? 'Flagship Gemini' : 'Active model'})`);
    $('openaiKeyBadge').textContent = st.hasOpenAIKey ? `· ${st.openaiKeyHint} (${st.openaiKeySource})` : '· not set';
    $('geminiKeyBadge').textContent = st.hasGeminiKey ? `· ${st.geminiKeyHint} (${st.geminiKeySource})` : '· not set';
    $('deepgramKeyBadge').textContent = st.hasDeepgramKey ? `· ${st.deepgramKeyHint} (${st.deepgramKeySource})` : '· not set';
    $('clearOpenAIKey').hidden = st.openaiKeySource !== 'saved';
    $('clearGeminiKey').hidden = st.geminiKeySource !== 'saved';
    $('clearDeepgramKey').hidden = st.deepgramKeySource !== 'saved';
  }

  async function startOpenAIRealtime(station, hooks) {
    hooks.setStatus('Connecting OpenAI Realtime WebRTC…', 'Connecting…');
    const sess = await call('realtimeSession', { id: station.id });
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const stopMeter = startLevelMeter(stream);
    const pc = new RTCPeerConnection();
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    document.body.appendChild(audioEl);

    let remoteStream = null;
    pc.ontrack = (ev) => {
      remoteStream = ev.streams[0];
      audioEl.srcObject = remoteStream;
      audioEl.play().catch(() => {});
      hooks.attachRemote?.(remoteStream);
    };
    for (const track of stream.getTracks()) pc.addTrack(track, stream);

    const dc = pc.createDataChannel('oai-events');
    let patientDraft = '';
    const commitTurn = async (role, text) => {
      const clean = String(text || '').trim();
      if (!clean) return;
      try {
        const next = await call('realtimeTurn', { id: station.id, role, text: clean });
        hooks.onState?.(next);
      } catch {}
    };

    dc.onopen = () => {
      hooks.setStatus(`Live call · OpenAI ${sess.model} (${sess.voice}) — just speak naturally`, 'Live · OpenAI');
      if (sess.autoGreet) {
        dc.send(JSON.stringify({
          type: 'response.create',
          response: {
            instructions: 'Answer the ringing phone briefly as the caller with just "Hello, doctor." or "Hello?" — nothing else yet.',
          },
        }));
      }
    };
    dc.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const t = msg.type;
      if (t === 'input_audio_buffer.speech_started') {
        hooks.setPhase('Listening…');
      } else if (t === 'response.created' || t === 'output_audio_buffer.started') {
        patientDraft = '';
        hooks.setPhase('Patient speaking… (speak anytime to interrupt)');
      } else if (t === 'response.output_audio_transcript.delta' || t === 'response.audio_transcript.delta') {
        patientDraft += msg.delta || '';
        hooks.setCaption('Patient · ' + patientDraft, true);
      } else if (t === 'conversation.item.input_audio_transcription.completed') {
        if (msg.transcript) {
          hooks.setCaption('Heard · ' + msg.transcript, false);
          commitTurn('doctor', msg.transcript);
        }
      } else if (t === 'response.output_audio_transcript.done' || t === 'response.audio_transcript.done') {
        const finalText = msg.transcript || patientDraft;
        patientDraft = '';
        if (finalText) commitTurn('patient', finalText);
        hooks.setPhase('Listening…');
      } else if (t === 'output_audio_buffer.stopped' || t === 'response.done') {
        hooks.setPhase('Listening…');
      } else if (t === 'error') {
        hooks.onError?.(msg.error?.message || 'OpenAI Realtime error.');
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const sdpRes = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sess.clientSecret}`, 'Content-Type': 'application/sdp' },
      body: offer.sdp,
    });
    if (!sdpRes.ok) {
      const errBody = await sdpRes.text().catch(() => '');
      stream.getTracks().forEach(t => t.stop());
      stopMeter();
      pc.close();
      audioEl.remove();
      throw Error(`OpenAI WebRTC handshake failed (${sdpRes.status}): ${errBody.slice(0, 200)}`);
    }
    const answerSdp = await sdpRes.text();
    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    hooks.attachMic?.(stream);

    return {
      engine: 'openai-realtime',
      stream,
      interrupt() {
        if (dc.readyState === 'open') {
          dc.send(JSON.stringify({ type: 'response.cancel' }));
          dc.send(JSON.stringify({ type: 'output_audio_buffer.clear' }));
        }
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
      stop() {
        stopMeter();
        try { dc.close(); } catch {}
        try { pc.close(); } catch {}
        stream.getTracks().forEach(t => t.stop());
        audioEl.srcObject = null;
        audioEl.remove();
      },
    };
  }

  async function startGeminiLive(station, hooks) {
    hooks.setStatus('Connecting Google Gemini Live…', 'Connecting…');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    const stopMeter = startLevelMeter(stream);
    const captureCtx = new AudioContext({ sampleRate: 16000 });
    await captureCtx.audioWorklet.addModule('capture.js');
    const micSrc = captureCtx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(captureCtx, 'studio-capture');
    const mute = captureCtx.createGain();
    mute.gain.value = 0;
    micSrc.connect(worklet).connect(mute).connect(captureCtx.destination);
    await captureCtx.resume();

    const playCtx = new AudioContext({ sampleRate: 24000 });
    await playCtx.resume();
    let nextPlayAt = 0;
    const activeSources = new Set();
    const stopPlayback = () => {
      for (const s of activeSources) { try { s.stop(); } catch {} }
      activeSources.clear();
      nextPlayAt = 0;
    };

    const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${wsProto}//${location.host}/ws/gemini-live?id=${encodeURIComponent(station.id)}`);

    let doctorBuf = '';
    let patientBuf = '';
    const flushDoctor = async () => {
      const text = doctorBuf.trim();
      doctorBuf = '';
      if (!text) return;
      hooks.setCaption('Heard · ' + text, false);
      try {
        const next = await call('realtimeTurn', { id: station.id, role: 'doctor', text });
        hooks.onState?.(next);
      } catch {}
    };
    const flushPatient = async () => {
      const text = patientBuf.trim();
      patientBuf = '';
      if (!text) return;
      try {
        const next = await call('realtimeTurn', { id: station.id, role: 'patient', text });
        hooks.onState?.(next);
      } catch {}
    };

    let pcmQueue = [];
    let pcmSamples = 0;
    const chunkTarget = Math.round(captureCtx.sampleRate * 0.1);
    worklet.port.onmessage = ({ data }) => {
      if (ws.readyState !== WebSocket.OPEN) return;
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
        if (msg.proxyError) {
          if (!settled) { settled = true; clearTimeout(timer); reject(Error(msg.proxyError)); }
          else hooks.onError?.(msg.proxyError);
          return;
        }
        if (msg.setupComplete && !settled) {
          settled = true; clearTimeout(timer);
          hooks.setStatus(`Live call · Gemini Live (${latestState?.geminiLiveModel || 'native audio'}) — just speak naturally`, 'Live · Gemini');
          resolve();
          return;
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
      ws.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); reject(Error('WebSocket connection to Gemini Live failed.')); } };
      ws.onclose = () => { if (!settled) { settled = true; clearTimeout(timer); reject(Error('Gemini Live connection closed during setup.')); } };
    }).catch(err => {
      stopMeter();
      stopPlayback();
      stream.getTracks().forEach(t => t.stop());
      captureCtx.close().catch(() => {});
      playCtx.close().catch(() => {});
      try { ws.close(); } catch {}
      throw err;
    });

    hooks.attachMic?.(stream);

    return {
      engine: 'gemini-live',
      stream,
      interrupt() {
        stopPlayback();
        flushPatient();
        hooks.setPhase('Listening…');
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
      stop() {
        flushDoctor();
        flushPatient();
        stopMeter();
        stopPlayback();
        try { ws.close(1000); } catch {}
        stream.getTracks().forEach(t => t.stop());
        captureCtx.close().catch(() => {});
        playCtx.close().catch(() => {});
      },
    };
  }

  window.studioRealtime = {
    renderSetup,
    isRealtimeMode(st) {
      const eng = st?.current?.stage === 'live' ? (st.current.voiceEngine || st.voiceEngine) : st?.voiceEngine;
      return eng === 'openai-realtime' || eng === 'gemini-live';
    },
    isActive() { return !!active; },
    async start(station, engine, hooks) {
      this.stop();
      const ctrl = engine === 'gemini-live'
        ? await startGeminiLive(station, hooks)
        : await startOpenAIRealtime(station, hooks);
      active = ctrl;
      return ctrl;
    },
    interrupt() { active?.interrupt(); },
    async sendText(text) { if (active) await active.sendText(text); },
    stop() {
      if (!active) return;
      const old = active;
      active = null;
      try { old.stop(); } catch {}
    },
  };
})();
