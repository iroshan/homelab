/** Consultation audio controller. ui.js owns the current station and calls
 * bindRoomAudio once during boot. Late device callbacks must check micRequest
 * before changing the UI, particularly after pause, navigation or disconnect. */
function caption(text = '', draft = false) {
  $('caption').hidden = !text || (draft && !$('captions').checked);
  $('caption').textContent = text;
}
let pendingRemoteStream = null;
function stopMic() {
  micOpening = false;
  pendingRemoteStream = null;
  $('microphone').disabled = $('roomMic').disabled = false;
  realtimeMicReady = false;
  caption();
  recorder?.attachMic(null);
  recorder?.attachRemote?.(null);
  clearFlush();
  micRequest++;
  mic?.close();
  mic = null;
  window.studioRealtime?.stop();
  $('microphone').textContent = 'Enable microphone';
  $('micstatus').textContent = 'Microphone off';
  $('signal').style.setProperty('--level', 0);
  if (phase === 'recognising') setPhase('idle', 'Microphone off');
  buttons();
}
// The pre-call check never invokes speech recognition, recording or a provider.
let inputCheck = null,
  inputTimer = 0;
function stopInputCheck() {
  clearTimeout(inputTimer);
  if (inputCheck) {
    inputCheck.close();
    inputCheck = null;
    $('inputResult').textContent = 'Microphone check stopped.';
  }
  $('checkInput').textContent = 'Check microphone';
  $('inputLevel').value = 0;
}
function stopTest() {
  testRequest++;
  testMic?.close();
  testMic = null;
  $('testmic').textContent = 'Test microphone';
}
let preview;
function stopPreview() {
  preview?.pause();
  preview = null;
}
function unfinishedAcknowledgement(text) {
  const phrase = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /^(?:(?:okay|ok|right|mm|hm|mhm|yeah|um|uh|well|yes) )*(?:and|but|so)$/.test(phrase);
}
let micOpening = false;
async function startMic() {
  if (micOpening || tab !== 'practice' || state?.current?.stage !== 'live' || ending) return;
  const ticket = (micOpening = Symbol());
  $('microphone').disabled = $('roomMic').disabled = true;
  $('connectionNote').hidden = true;
  try {
    await switchMic();
  } catch (e) {
    if (micOpening !== ticket) return;
    if (e.name === 'AbortError' && (tab !== 'practice' || state?.current?.stage !== 'live')) return;
    stopMic();
    const detail =
      typeof e?.message === 'string' && e.message.trim() ? e.message.trim().slice(0, 220) : '';
    const reason =
      e.name === 'NotAllowedError'
        ? 'Microphone permission denied. Allow microphone access in your browser.'
        : e.name === 'NotFoundError'
          ? 'No microphone found. Connect a device and retry.'
          : detail
            ? 'Voice setup failed: ' + detail
            : 'Voice setup failed. Check your connection and microphone.';
    $('connectionNote').textContent =
      reason + ' The timer continues. Pause or select Enable mic to retry.';
    $('connectionNote').hidden = false;
    $('phase').textContent = 'Voice unavailable';
    warn(reason);
  } finally {
    if (micOpening === ticket) {
      micOpening = false;
      $('microphone').disabled = $('roomMic').disabled = false;
      buttons();
    }
  }
}

async function switchMic() {
  if (window.studioRealtime?.isRealtimeMode(state)) {
    if (window.studioRealtime.isActive()) {
      stopMic();
      return;
    }
    micStoppedByTab = false;
    const req = ++micRequest;
    pendingRemoteStream = null;
    const s = state.current;
    const eng = s.voiceEngine || state.voiceEngine;
    await window.studioRealtime.start(s, eng, {
      setStatus(phaseText, statusText) {
        if (req !== micRequest) return;
        realtimeMicReady = statusText.startsWith('Live ·');
        const lost = statusText === 'Disconnected' || statusText === 'Microphone off';
        $('connectionNote').hidden = !lost;
        if (lost) {
          $('connectionNote').textContent =
            'Voice disconnected. The timer continues. Pause or enable the microphone again.';
          queueMicrotask(() => {
            if (req === micRequest) stopMic();
          });
        }
        $('phase').textContent = phaseText;
        $('micstatus').textContent = statusText;
        buttons();
      },
      setPhase(phaseText) {
        if (req === micRequest) $('phase').textContent = phaseText;
      },
      setCaption(text, draft) {
        caption(text, draft);
      },
      onTurns(patch) {
        if (!patch || state?.current?.id !== s.id || !Array.isArray(patch.turns)) return;
        state.current.turns = patch.turns;
        if (Number.isInteger(patch.lastVoiceTurnId))
          state.current.lastVoiceTurnId = patch.lastVoiceTurnId;
        if ($('turnBadge')) $('turnBadge').textContent = String(patch.turns.length);
        const box = $('turns');
        if (box) {
          box.replaceChildren();
          for (const [idx, t] of patch.turns.entries()) {
            const div = node('div', '');
            div.className = 'turn ' + (t.role === 'doctor' ? 'gp' : 'pt');
            div.append(
              node('b', `${t.role === 'doctor' ? 'You · GP' : 'Patient'} · #${idx + 1}`),
              node('span', t.text),
            );
            box.append(div);
          }
          box.scrollTop = box.scrollHeight;
        }
        if ($('transcript') && activeWorkspaceTab === 'transcript') $('transcript').hidden = false;
      },
      onState(next) {
        if (state?.current?.id === s.id) render(next);
      },
      onError(msg) {
        if (req === micRequest) warn(msg);
      },
      getRecorder() {
        return recorder;
      },
      attachMic(stream) {
        if (req !== micRequest || !s.recordAudio || !stream) return;
        if (recorder?.id === s.id) {
          recorder.attachMic(stream);
          if (pendingRemoteStream) recorder.attachRemote?.(pendingRemoteStream);
          return;
        }
        const candidate = new StationRecorder(s.id);
        startingRecording = (async () => {
          try {
            await candidate.start(stream);
            if (req === micRequest && state.current?.stage === 'live' && !ending) {
              recorder = candidate;
              if (pendingRemoteStream) recorder.attachRemote?.(pendingRemoteStream);
            } else await candidate.finish();
          } catch (e) {
            await candidate.finish().catch(() => {});
            warn('MP3 recording unavailable. ' + e.message);
          }
        })();
      },
      attachRemote(stream) {
        if (req !== micRequest || !s.recordAudio) return;
        pendingRemoteStream = stream || null;
        startingRecording.then(() => {
          if (req === micRequest && recorder?.id === s.id) {
            recorder.attachRemote?.(pendingRemoteStream);
          }
        });
      },
    });
    if (req !== micRequest || state.current?.stage !== 'live') {
      window.studioRealtime.stop();
      return;
    }
    $('microphone').textContent = 'Mute microphone';
    buttons();
    return;
  }
  if (mic) {
    stopMic();
    return;
  }
  micStoppedByTab = false;
  const req = ++micRequest;
  let context = null,
    serial = 0,
    queue = Promise.resolve();
  const recent = () =>
    lastPlayback?.station === state.current?.id && performance.now() - lastPlayback.at < 320
      ? { ...lastPlayback, during: false }
      : null;
  const audible = () => !!reply && phase === 'playing' && !!playing && !playing.paused;
  const betweenChunks = () => !!reply && !audible() && completed > 0;
  // Keep listening during thinking & pre-first-audio preparing so follow-up clauses are never dropped;
  // gate noisy-room protection across audible playback, between-sentence preparing gaps, and the 320 ms tail.
  const listenAllowed = () => {
    if (state?.current?.stage !== 'live' || state.current.waiting || ending) return false;
    if (audible()) return !state.protectPlayback;
    if (state.protectPlayback && (betweenChunks() || recent())) return false;
    return true;
  };
  const scheduleFlush = (station, end, turnId) => {
    clearFlush();
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (
        req !== micRequest ||
        ending ||
        busy ||
        reply ||
        state?.current?.id !== station ||
        state?.current?.stage !== 'live'
      )
        return;
      if (mic?.talk) return;
      const held = heldText();
      if (!held) return;
      clearHeld(true);
      if (unfinishedAcknowledgement(held)) {
        diagnostic('unfinished-acknowledgement', undefined, station, turnId);
        setPhase('idle', 'Listening for your next turn…');
        return;
      }
      doctorTurn(held, true, end, { path: 'flushed', turnId }).catch((e) => warn(e.message));
    }, 2000);
  };
  const device = new LaptopMic(
    listenAllowed,
    audible,
    () => {
      clearFlush();
      serial++;
      const preAudioWait = (busy && !reply) || (!!reply && !audible() && completed === 0);
      const spokenSoFar = () =>
        lastPlayback?.id === reply?.id
          ? lastPlayback.text
          : reply.chunks.slice(0, completed).join(' ');
      context = audible()
        ? { id: reply.id, text: reply.chunks.slice(0, completed + 1).join(' '), during: true }
        : betweenChunks()
          ? { id: reply.id, text: spokenSoFar(), during: false }
          : preAudioWait
            ? { busyWait: true }
            : recent();
      if (!context) {
        caption();
        $('phase').textContent = 'Listening…';
      }
    },
    (data, end, continued = false, preview = null, encodeFinal = null) => {
      if ($('caption').textContent.startsWith('Draft')) caption();
      const segment = serial,
        over = context ? { ...context } : null,
        station = state.current?.id;
      if (over && !over.busyWait) {
        if (reply && over.id === reply.id)
          over.text = audible()
            ? reply.chunks.slice(0, completed + 1).join(' ')
            : lastPlayback?.id === reply.id
              ? lastPlayback.text
              : reply.chunks.slice(0, completed).join(' ');
        else if (lastPlayback?.id === over.id) over.text = lastPlayback.text;
      }
      const recognise = async () => {
        if (req !== micRequest || ending) return;
        const turnId = nextTurnId(station);
        if (!reply && !busy) setPhase('recognising', 'Transcribing on this laptop…');
        const start = performance.now();
        if (Number.isFinite(end)) diagnostic('vad-tail', Math.max(0, start - end), station, turnId);
        const early = preview ? await preview : null;
        if (req !== micRequest || ending) return;
        const usedEarly = !!(early && typeof early.text === 'string');
        const text = usedEarly
          ? early.text
          : await call('listen', { data: data ?? encodeFinal(), id: station });
        if (
          req !== micRequest ||
          state.current?.id !== station ||
          state.current.stage !== 'live' ||
          ending
        )
          return;
        if (usedEarly) {
          diagnostic(
            'recognition-overlap',
            Math.max(0, Math.min(start, early.done) - early.started),
            station,
            turnId,
          );
          diagnostic('recognition', early.done - early.started, station, turnId);
        } else diagnostic('recognition', performance.now() - start, station, turnId);
        const verdict =
          over && !over.busyWait
            ? overlapDecision(text, over.text, over.during)
            : text.trim()
              ? 'speech'
              : 'no-speech';
        if (verdict !== 'speech') {
          diagnostic(verdict, undefined, station, turnId);
          return;
        }
        // Preserve spoken follow-up into #pendingbox without touching a manual typed draft.
        const existingHeld = heldText();
        const combined = [existingHeld, text.trim()].filter(Boolean).join(' ');
        if (!existingHeld && over?.busyWait && unfinishedAcknowledgement(text)) {
          diagnostic('unfinished-acknowledgement', undefined, station, turnId);
          return;
        }
        if (over?.busyWait || (busy && !reply) || state.current?.waiting) {
          setHeld(combined, 'thinking', end, turnId);
          diagnostic('speech-during-thinking', undefined, station, turnId);
          return;
        }
        if (reply) {
          if (!over || over.id !== reply.id) {
            setHeld(combined, 'preserved', end, turnId);
            diagnostic('turn-preserved', undefined, station, turnId);
            return;
          }
          diagnostic('overlap-confirmed', undefined, station, turnId);
          await cut();
        }
        if (continued) {
          setHeld(combined, 'holding', end, turnId);
          diagnostic('long-turn-joined', undefined, station, turnId);
          setPhase('idle', 'Go on — keeping your explanation together…');
          scheduleFlush(station, end, turnId);
          return;
        }
        if (
          serial !== segment ||
          unfinishedAcknowledgement(combined) ||
          /\b(?:and|but|because|so that)[\s.,…-]*$/i.test(combined)
        ) {
          setHeld(combined, 'holding', end, turnId);
          diagnostic('incomplete-phrase', undefined, station, turnId);
          setPhase('idle', 'Go on — I’m keeping those words with your next phrase.');
          scheduleFlush(station, end, turnId);
          return;
        }
        clearHeld(true);
        // Do not hold the recognition queue while the patient is talking.
        doctorTurn(combined, true, end, { path: 'model', turnId }).catch((e) => warn(e.message));
      };
      queue = queue
        .then(recognise)
        .catch((e) => warn(e.message))
        .finally(() => {
          if (req === micRequest && phase === 'recognising' && !busy)
            setPhase('idle', 'Listening for your next turn…');
        });
    },
    (power) => $('signal').style.setProperty('--level', Math.min(1, power * 7)),
  );
  let previewRunning = false;
  let captionRunning = false;
  device.onCaption = (encode, rolling) => {
    if (
      !$('captions').checked ||
      captionRunning ||
      busy ||
      reply ||
      ending ||
      req !== micRequest ||
      state.current?.stage !== 'live'
    )
      return;
    const segment = serial,
      station = state.current.id;
    captionRunning = true;
    call('caption', { id: station, data: encode() })
      .then((text) => {
        if (
          !text ||
          !device.talk ||
          segment !== serial ||
          req !== micRequest ||
          ending ||
          busy ||
          reply ||
          state.current?.id !== station ||
          state.current.stage !== 'live'
        )
          return;
        caption('Draft · ' + (rolling ? '… ' : '') + text, true);
      })
      .catch(() => {})
      .finally(() => {
        captionRunning = false;
      });
  };
  device.onPause = (encode) => {
    if (
      previewRunning ||
      busy ||
      reply ||
      ending ||
      req !== micRequest ||
      state.current?.stage !== 'live'
    )
      return null;
    previewRunning = true;
    const started = performance.now();
    return call('listen', { data: encode(), id: state.current.id })
      .then(
        (text) => ({ text, started, done: performance.now() }),
        () => null,
      )
      .finally(() => {
        previewRunning = false;
      });
  };
  await device.open();
  if (req !== micRequest || state.current?.stage !== 'live') {
    device.close();
    return;
  }
  mic = device;
  for (const track of device.stream?.getAudioTracks() || []) {
    track.addEventListener('ended', () => {
      if (mic === device) stopMic();
    });
  }
  if (state.current.recordAudio && device.stream) {
    const id = state.current.id;
    if (recorder?.id === id) recorder.attachMic(device.stream);
    else {
      const candidate = new StationRecorder(id);
      startingRecording = (async () => {
        try {
          await candidate.start(device.stream);
          if (req === micRequest && mic === device && state.current?.stage === 'live' && !ending)
            recorder = candidate;
          else await candidate.finish();
        } catch (e) {
          await candidate.finish().catch(() => {});
          warn('MP3 recording unavailable. ' + e.message);
        }
      })();
      await startingRecording;
      if (req !== micRequest) return;
    }
  }
  $('microphone').textContent = 'Mute microphone';
  $('micstatus').textContent = 'Microphone on';
  $('phase').textContent = 'Listening for your next turn…';
  buttons();
}
async function endMySpeech() {
  const s = state?.current;
  if (!s || s.stage !== 'live' || ending) return;
  if (window.studioRealtime?.isActive()) {
    diagnostic('manual-end-speech');
    window.studioRealtime.commitSpeech();
    return;
  }
  if (mic?.flushNow?.()) {
    diagnostic('manual-end-speech');
    return;
  }
  const held = heldText();
  if (held && !busy && !reply) {
    clearFlush();
    clearHeld(true);
    diagnostic('manual-end-speech');
    await doctorTurn(held, true, performance.now(), { path: 'flushed', turnId: nextTurnId(s.id) });
  }
}
async function cut() {
  if (window.studioRealtime?.isActive()) {
    window.studioRealtime.interrupt();
    return;
  }
  clearFlush();
  token++;
  const r = reply;
  reply = null;
  call('cancelSpeak').catch(() => {});
  if (playing) {
    playing.pause();
    playing = null;
    if (r)
      lastPlayback = {
        station: r.station,
        id: r.id,
        text: r.chunks.slice(0, completed + 1).join(' '),
        at: performance.now(),
      };
  }
  if (r) {
    await call('heard', { id: r.station, reply: r.id, count: completed, interrupted: true });
  }
  busy = false;
  setPhase('idle', 'Listening for your next turn…');
}
function play(audio, stamp) {
  return new Promise((resolve, reject) => {
    const stop = setInterval(() => {
      if (stamp !== token) {
        clearInterval(stop);
        resolve(false);
      }
    }, 35);
    const done = (value) => {
      clearInterval(stop);
      resolve(value);
    };
    audio.onended = () => done(true);
    audio.onerror = () => {
      clearInterval(stop);
      reject(Error('Patient audio could not play.'));
    };
    audio.play().catch((e) => {
      clearInterval(stop);
      if (stamp !== token) resolve(false);
      else reject(e);
    });
  });
}
async function doctorTurn(text, voice, end, meta = {}) {
  const s = state.current;
  if (s?.stage !== 'live' || busy) return;
  clearFlush();
  lastPlayback = null;
  const stamp = ++token;
  busy = true;
  setPhase('thinking', 'Patient is considering your question…');
  const commitAt = performance.now();
  const path = meta.path || (voice ? 'model' : 'typed');
  const turnId = meta.turnId || nextTurnId(s.id);
  if (voice && text) caption('Heard · ' + text);
  try {
    const speechEnd =
      voice && path === 'model' && Number.isFinite(end) ? performance.timeOrigin + end : undefined;
    const r = await call('turn', {
      id: s.id,
      text,
      voice,
      turnId,
      speechEnd,
      playVoice: !!mic,
      replace: meta.replace,
      expectedTurnId: meta.expectedTurnId,
    });
    if (stamp !== token || ending) return;
    reply = { ...r, station: s.id };
    completed = 0;
    const tid = r.turnId || turnId;
    if (!mic) {
      await call('heard', { id: s.id, reply: r.id, count: r.chunks.length });
      reply = null;
      $('transcript').open = true;
    } else {
      const prepare = (chunk) =>
        call('speak', { text: chunk, voice: s.voice, reply: r.id }).then(
          (wav) => ({ wav }),
          (error) => ({ error }),
        );
      const ttsStart = performance.now();
      let next = prepare(r.chunks[0]);
      let measuredFirst = false;
      for (let i = 0; i < r.chunks.length; i++) {
        setPhase('preparing', 'Preparing the patient’s voice…');
        const { wav, error } = await next;
        if (stamp !== token) return;
        if (error) throw error;
        if (i + 1 < r.chunks.length) next = prepare(r.chunks[i + 1]);
        if (!wav) {
          diagnostic('empty-chunk-skipped', undefined, s.id, tid);
          completed = i + 1;
          await call('heard', { id: s.id, reply: r.id, count: completed });
          continue;
        }
        if (!measuredFirst) {
          measuredFirst = true;
          diagnostic('first-voice-ready', performance.now() - ttsStart, s.id, tid);
        }
        const audio = new Audio('data:audio/wav;base64,' + wav);
        playing = audio;
        if (i === 0 && voice) {
          audio.onplaying = () => {
            const now = performance.now();
            const experiencedMs = Number.isFinite(end) ? now - end : now - commitAt;
            const commitMs = now - commitAt;
            call('latency', {
              id: s.id,
              ms: experiencedMs,
              commitMs,
              turnId: tid,
              path: r.opening ? 'opening' : path,
            }).catch(() => {});
          };
        }
        setPhase(
          'playing',
          state.protectPlayback
            ? 'Patient speaking · use Interrupt patient to take the floor'
            : 'Patient speaking · short acknowledgements let them continue',
        );
        let detach;
        try {
          detach = recorder?.playback(audio);
        } catch (e) {
          if (recorder) recorder.error = e;
          warn('Patient audio could not be added to the recording.');
        }
        try {
          if (!(await play(audio, stamp)) || stamp !== token) return;
        } finally {
          detach?.();
        }
        lastPlayback = {
          station: s.id,
          id: r.id,
          text: r.chunks.slice(0, i + 1).join(' '),
          at: performance.now(),
        };
        playing = null;
        completed = i + 1;
        await call('heard', { id: s.id, reply: r.id, count: completed });
      }
      reply = null;
    }
  } catch (e) {
    if (reply && stamp === token) {
      diagnostic('playback-failure', undefined, s.id, turnId);
      // Preserve remaining reply text in transcript if audio playback fails so trainee doesn't lose the patient's answer.
      await call('heard', { id: s.id, reply: reply.id, count: reply.chunks.length }).catch(
        () => {},
      );
      reply = null;
      playing = null;
      $('transcript').open = true;
    }
    if (!ending) warn(e.message);
  } finally {
    if (stamp === token) {
      busy = false;
      setPhase('idle', '');
    }
    render(await call('state'));
  }
}
async function openingGreet(id) {
  if (busy || ending || window.studioRealtime?.isRealtimeMode(state) || state?.autoGreet === false)
    return;
  const s = state.current;
  if (!s || s.id !== id || s.stage !== 'live' || s.turns?.length) return;
  const stamp = ++token;
  busy = true;
  try {
    const r = await call('greet', { id: s.id });
    if (!r || stamp !== token || ending) return;
    reply = { ...r, station: s.id };
    completed = 0;
    if (!mic) {
      await call('heard', { id: s.id, reply: r.id, count: r.chunks.length });
      reply = null;
      $('transcript').open = true;
    } else {
      const prepare = (chunk) =>
        call('speak', { text: chunk, voice: s.voice, reply: r.id }).then(
          (wav) => ({ wav }),
          (error) => ({ error }),
        );
      let next = prepare(r.chunks[0]);
      for (let i = 0; i < r.chunks.length; i++) {
        setPhase('preparing', 'Preparing the patient’s voice…');
        const { wav, error } = await next;
        if (stamp !== token) return;
        if (error) throw error;
        if (i + 1 < r.chunks.length) next = prepare(r.chunks[i + 1]);
        if (!wav) {
          completed = i + 1;
          await call('heard', { id: s.id, reply: r.id, count: completed });
          continue;
        }
        const audio = new Audio('data:audio/wav;base64,' + wav);
        playing = audio;
        setPhase(
          'playing',
          state.protectPlayback
            ? 'Patient speaking · use Interrupt patient to take the floor'
            : 'Patient speaking · short acknowledgements let them continue',
        );
        let detach;
        try {
          detach = recorder?.playback(audio);
        } catch (e) {
          if (recorder) recorder.error = e;
        }
        try {
          if (!(await play(audio, stamp)) || stamp !== token) return;
        } finally {
          detach?.();
        }
        lastPlayback = {
          station: s.id,
          id: r.id,
          text: r.chunks.slice(0, i + 1).join(' '),
          at: performance.now(),
        };
        playing = null;
        completed = i + 1;
        await call('heard', { id: s.id, reply: r.id, count: completed });
      }
      reply = null;
    }
  } catch (e) {
    if (reply && stamp === token) {
      await call('heard', { id: s.id, reply: reply.id, count: reply.chunks.length }).catch(
        () => {},
      );
      reply = null;
      playing = null;
      $('transcript').open = true;
    }
    if (!ending) warn(e.message);
  } finally {
    if (stamp === token) {
      busy = false;
      setPhase('idle', '');
    }
    render(await call('state'));
  }
}
async function ended(expired = false) {
  if (ending) return;
  ending = true;
  const hadPending = !!heldText();
  clearHeld(true);
  userTyped = false;
  micStoppedByTab = false;
  try {
    await window.studioRealtime?.flush?.().catch(() => {});
    stopMic();
    await cut();
    await startingRecording;
    await closeRecording();
    const id = state?.current?.id;
    render(expired ? await call('state') : await call('end', { id }));
    if (window.innerWidth <= 1100) $('notes').open = false;
    if (state.current?.audioStatus === 'pending')
      exportAudio(state.current, false).catch((e) => warn(e.message));
    if (expired)
      warn(
        'Time is up. Your consultation has been saved.' +
          (hadPending ? ' Your unsent pending question was not delivered.' : ''),
      );
  } finally {
    ending = false;
  }
}

/** Bind only after the main UI has initialised the shared DOM helpers. */
function bindRoomAudio() {
  action('checkInput', async () => {
    if (inputCheck) {
      stopInputCheck();
      return;
    }
    if (state.current?.stage !== 'brief') return;
    const device = new LaptopMic(
      () => false,
      () => false,
      () => {},
      () => {},
      (level) => {
        if (inputCheck === device) $('inputLevel').value = Math.min(1, level * 10);
      },
    );
    inputCheck = device;
    $('checkInput').textContent = 'Stop check';
    $('inputResult').textContent = 'Waiting for microphone permission…';
    try {
      await device.open();
      if (inputCheck !== device) {
        device.close();
        return;
      }
      $('inputResult').textContent =
        'Speak to check the level. Stops automatically after 8 seconds.';
      inputTimer = setTimeout(stopInputCheck, 8000);
      const micName = device.stream?.getAudioTracks()[0]?.label || 'Default microphone';
      const devices = (await navigator.mediaDevices.enumerateDevices?.().catch(() => [])) || [];
      const output = devices.find(
        (d) => d.kind === 'audiooutput' && d.deviceId === 'default',
      )?.label;
      if (inputCheck === device)
        $('soundRoute').textContent = micName + ' · ' + (output || 'System audio output');
    } catch (e) {
      if (inputCheck !== device) return;
      stopInputCheck();
      $('inputResult').textContent =
        e.name === 'NotAllowedError'
          ? 'Permission denied. Allow your microphone and try again.'
          : e.name === 'NotFoundError'
            ? 'No microphone found. Connect one and try again.'
            : 'Unable to check the microphone. Check your device settings.';
    }
  });
  window.addEventListener('pagehide', () => {
    stopInputCheck();
    stopTest();
    stopTutorVoice();
    window.stopMicroDrillMic?.();
    stopCrossCoachVoice();
    stopMic();
  });
  $('roomMic').onclick = () => startMic();
}
