// The mic and the actual playback share a clock. Pauses and interruptions are audible
// as performed. Persist small Opus chunks so resuming a station can start a new segment.
class StationRecorder {
  constructor(id) {
    this.id = id;
    this.pending = Promise.resolve();
  }
  async start(stream) {
    this.ctx = new AudioContext();
    this.mix = this.ctx.createMediaStreamDestination();
    const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(m=>typeof MediaRecorder!=='undefined'&&MediaRecorder.isTypeSupported?.(m));
    this.media = new MediaRecorder(this.mix.stream,mime?{mimeType:mime,audioBitsPerSecond:64000}:{audioBitsPerSecond:64000});
    await this.ctx.resume();
    this.key = await call('audioStart',{id:this.id});
    this.media.ondataavailable = event => {
      if (!event.data.size) return;
      this.pending = this.pending.then(async () => {
        const bytes = new Uint8Array(await event.data.arrayBuffer());
        await call('audioChunk',{key:this.key,bytes});
      }).catch(e => {this.error = e; warn(e.message);});
    };
    this.done = new Promise(resolve => {this.media.onstop = resolve;});
    this.media.onerror = event => {this.error = event.error || Error('The recording stopped unexpectedly.');warn(this.error.message);};
    this.attachMic(stream);
    this.media.start(1000);
    this.started = true;
  }
  attachMic(stream) {
    this.micSource?.disconnect();
    this.micSource = stream ? this.ctx.createMediaStreamSource(stream) : null;
    this.micSource?.connect(this.mix);
  }
  attachRemote(stream) {
    this.remoteSource?.disconnect();
    this.remoteSource = stream ? this.ctx.createMediaStreamSource(stream) : null;
    this.remoteSource?.connect(this.mix);
  }
  playPcm(float32, sampleRate, when) {
    if (!this.ctx || this.ctx.state === 'closed') return null;
    const buf = this.ctx.createBuffer(1, float32.length, sampleRate);
    buf.getChannelData(0).set(float32);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    src.connect(this.mix);
    src.start(when);
    return src;
  }
  playback(audio) {
    const source = this.ctx.createMediaElementSource(audio);
    source.connect(this.ctx.destination);
    source.connect(this.mix);
    return () => source.disconnect();
  }
  finish() {
    // Stop, pause and the end timer can converge while the last chunk is uploading.
    return this.finishing ??= this.finishOnce();
  }
  async finishOnce() {
    try {
      if (this.media?.state === 'recording' || this.media?.state === 'paused') this.media.stop();
      if (this.done && this.key && this.media?.state === 'inactive' && this.started) await this.done;
      await this.pending;
      if (this.error) throw this.error;
    } finally {
      try {
        this.mix?.stream.getTracks().forEach(t => t.stop());
        if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close();
      } finally {
        if (this.key) await call('audioClose',{key:this.key,incomplete:!!this.error || !this.started});
      }
    }
  }
}
