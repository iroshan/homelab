function encode(bytes){
  let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
function downsample16k(frames,rate){
  const total=frames.reduce((n,f)=>n+f.length,0);
  if(rate<=16000||!total){
    const flat=new Float32Array(total);
    let at=0;for(const f of frames){flat.set(f,at);at+=f.length;}
    return {samples:flat,rate};
  }
  const flat=new Float32Array(total);
  let at=0;for(const f of frames){flat.set(f,at);at+=f.length;}
  // Anti-aliased windowed-average decimation to 16 kHz (cuts IPC 3x and prevents >8 kHz aliasing).
  const ratio=rate/16000;
  const outLen=Math.max(1,Math.floor(total/ratio));
  const out=new Float32Array(outLen);
  for(let i=0;i<outLen;i++){
    const start=Math.floor(i*ratio), end=Math.min(total,Math.max(start+1,Math.floor((i+1)*ratio)));
    let sum=0;for(let j=start;j<end;j++)sum+=flat[j];
    out[i]=sum/(end-start);
  }
  return {samples:out,rate:16000};
}
function wave(frames,rate){
  const {samples,rate:outRate}=downsample16k(frames,rate);
  const length=samples.length;
  const b=new ArrayBuffer(44+2*length), v=new DataView(b);
  const tag=(at,s)=>[...s].forEach((c,i)=>v.setUint8(at+i,c.charCodeAt(0)));
  tag(0,'RIFF');v.setUint32(4,36+2*length,true);tag(8,'WAVE');tag(12,'fmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,outRate,true);
  v.setUint32(28,outRate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,2*length,true);
  let at=44;for(let i=0;i<length;i++){v.setInt16(at,Math.max(-1,Math.min(1,samples[i]))*32767,true);at+=2;}
  return encode(new Uint8Array(b));
}
const BACKCHANNEL_WORDS=new Set(['mm','mmm','hmm','mhm','mmhmm','hm','uh','huh','uhhuh','um','ah','oh','okay','ok','right','yeah','yes','and','sure','alright','yep','yup']);
const BACKCHANNEL_PHRASE=/^(?:(?:mm|mmm|hmm|mhm|hm|uh|huh|um|ah|oh|okay|ok|right|yeah|yes|and)\s+)*(?:i see|go on|all right|of course|i understand|got it|carry on|please go on)$/;
const INTERRUPT_CUES=new Set(['sorry','wait','stop','pardon','excuse','hold','hang','no','pain','when','where','how','why','what','who','can','could','do','did','are','is','have','has']);
const ECHO_STOP=new Set(['a','an','the','to','of','in','on','at','is','it','i','im','ive','and','or','so','but','for','my','me','you','your','that','this','was','be','been','with']);
const NEGATION_WORDS=new Set(['no','not','never','none','nothing','neither','without','dont','doesnt','didnt','isnt','arent','wasnt','werent','wont','wouldnt','cant','cannot','couldnt','havent','hasnt','hadnt','nope']);
const QUESTION_LEAD=/^(?:so|and|meaning|you mean|you said|is it|are you|do you|did you|have you|has it|was it|were you|can|could|would|will|what|when|where|why|how|which|who)\b/;

function overlapDecision(text,patientText,duringPlayback=true){
  const raw=String(text||'').trim();
  const rawPatient=String(patientText||'').trim();
  const words=s=>String(s||'').toLowerCase().replace(/[’']/g,'').match(/[a-z0-9]+/g)||[];
  const heard=words(raw), patient=words(rawPatient);
  if(!heard.length)return 'no-speech';
  const joined=heard.join(' ');
  // Backchannels only apply while the patient is actively speaking; after playback ends,
  // a quick "Yes", "Okay" or "Right" is a legitimate doctor answer and must be preserved.
  if(duringPlayback){
    if(heard.every(w=>BACKCHANNEL_WORDS.has(w)))return 'backchannel';
    if(BACKCHANNEL_PHRASE.test(joined))return 'backchannel';
  }
  // A change in negation polarity (e.g. "It is not getting worse at night?" vs "It is getting worse at night.",
  // or dropping a negation from the matched clause) cannot be passive loudspeaker echo.
  const heardNeg=heard.some(w=>NEGATION_WORDS.has(w));
  const patientNeg=patient.some(w=>NEGATION_WORDS.has(w));
  if(heardNeg&&!patientNeg)return 'speech';
  if(!heardNeg&&patientNeg){
    const idx=patient.findIndex((_,i)=>heard.length>=2&&patient[i]===heard[0]&&patient[i+1]===heard[1]);
    if(idx>0&&patient.slice(Math.max(0,idx-3),idx).some(w=>NEGATION_WORDS.has(w)))return 'speech';
    const content=heard.filter(w=>!ECHO_STOP.has(w));
    if(content.length){
      const negNear=patient.some((w,i)=>NEGATION_WORDS.has(w)&&patient.slice(i+1,i+5).some(p=>content.includes(p)));
      if(negNear)return 'speech';
    }
  }
  const endsQuestion=/\?\s*$/.test(raw);
  const patientEndedQuestion=/\?\s*$/.test(rawPatient);
  const isQuestion=endsQuestion||QUESTION_LEAD.test(joined);
  // After playback ends, protect short answers, reflections and doctor questions,
  // while still filtering declarative tail reverb and near-verbatim echoes of the patient's own question.
  if(!duringPlayback){
    if(heard.length<=3)return 'speech';
    const tail=patient.slice(-Math.max(heard.length+4,12));
    const tailPhrase=' '+tail.join(' ')+' ';
    let bigrams=0;
    for(let i=1;i<heard.length;i++)if(tailPhrase.includes(' '+heard[i-1]+' '+heard[i]+' '))bigrams++;
    const bgRatio=bigrams/(heard.length-1);
    if(isQuestion){
      const tailSet=new Set(tail);
      const wordRatio=heard.filter(w=>tailSet.has(w)).length/heard.length;
      if(heard.length>=5&&patientEndedQuestion&&(tailPhrase.includes(' '+joined+' ')||bgRatio>=.75||(bgRatio>=.5&&wordRatio>=.85)))return 'speaker-echo';
      return 'speech';
    }
    if(tailPhrase.includes(' '+joined+' ')||bgRatio>=.65)return 'speaker-echo';
    return 'speech';
  }
  // During playback, allow short rising-intonation reflections of a declarative patient statement.
  if(endsQuestion&&heard.length<=4&&!patientEndedQuestion)return 'speech';
  const phrase=' '+patient.join(' ')+' ';
  const patientSet=new Set(patient);
  // Protect short genuine doctor interruptions during playback.
  if(heard.length===1){
    if(INTERRUPT_CUES.has(heard[0])||heard[0].length<6)return 'speech';
    return patientSet.has(heard[0])?'speaker-echo':'speech';
  }
  if(phrase.includes(' '+joined+' '))return 'speaker-echo';
  if(heard.length>=3){
    let bigrams=0;
    for(let i=1;i<heard.length;i++)if(phrase.includes(' '+heard[i-1]+' '+heard[i]+' '))bigrams++;
    if(heard.length>=4&&bigrams/(heard.length-1)>=.55)return 'speaker-echo';
    const content=heard.filter(w=>!ECHO_STOP.has(w));
    if(content.length>=2){
      let hits=0;
      for(const w of content){
        if(patientSet.has(w)||patient.some(p=>p.length>=4&&w.length>=4&&(p.startsWith(w)||w.startsWith(p))))hits++;
      }
      const ratio=hits/content.length;
      if(ratio>=.75&&(bigrams>=1||hits>=3))return 'speaker-echo';
    }
  }
  return 'speech';
}
class LaptopMic{
  constructor(enabled,playing,onSpeech,onTurn,onLevel){Object.assign(this,{enabled,playing,onSpeech,onTurn,onLevel});this.levels=[];this.observedMs=0;this.reset();}
  reset(){this.pre=[];this.frames=[];this.talk=false;this.hits=0;this.silence=0;this.noise??=.002;this.span=0;this.preview=null;this.quietMs=0;this.nextCaption=1400;}
  async open(deviceId){
    const audio={echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1};
    if(deviceId)audio.deviceId={exact:deviceId};
    this.stream=await navigator.mediaDevices.getUserMedia({audio,video:false});
    try{
      try{this.ctx=new AudioContext({sampleRate:16000});}catch{this.ctx=new AudioContext();}
      await this.ctx.resume();
      await this.ctx.audioWorklet.addModule('/capture.js');
      this.source=this.ctx.createMediaStreamSource(this.stream);
      this.node=new AudioWorkletNode(this.ctx,'studio-capture');
      const mute=this.ctx.createGain();mute.gain.value=0;
      this.source.connect(this.node).connect(mute).connect(this.ctx.destination);
      this.node.port.onmessage=e=>this.frame(e.data);
    } catch(e){this.close();throw e;}
  }
  close(){this.node?.disconnect();this.source?.disconnect();this.stream?.getTracks().forEach(t=>t.stop());this.ctx?.close().catch?.(()=>{});this.node=null;this.source=null;this.stream=null;this.ctx=null;this.reset();}
  frame(f){
    let power=0;for(const x of f)power+=x*x;
    const rms=Math.sqrt(power/f.length);
    this.onLevel(rms);
    if(!this.enabled()&&!this.talk){this.pre=[];this.hits=0;return;}
    const ms=1000*f.length/this.ctx.sampleRate;
    // Steady or fluctuating room noise (fan/AC) can stay above the initial speech gate.
    // Require a ~1 s flat window before raising the floor so sustained voiced speech is never misread as room noise.
    if(!this.playing()){
      this.levels.push(rms);
      if(this.levels.length*ms>1250)this.levels.shift();
      this.observedMs+=ms;
      if(this.observedMs>=150&&this.levels.length*ms>=900){
        this.observedMs=0;
        const levels=this.levels.slice().sort((a,b)=>a-b);
        const floor=levels[Math.floor(levels.length*.15)],peak=levels[Math.floor(levels.length*.85)];
        if(peak<floor*1.28+.0004&&floor<=.050)this.noise=Math.max(.001,Math.min(.050,floor));
      }
    }
    const above=rms>Math.max(this.playing()?.020:.009,this.noise*3.2);
    if(!this.talk){
      if(!above&&!this.playing())this.noise=.985*this.noise+.015*Math.min(rms,.050);
      this.pre.push(f);if(this.pre.length*ms>320)this.pre.shift();
      this.hits=above?this.hits+ms:0;
      if(this.hits<(this.playing()?240:85))return;
      this.talk=true;this.frames=this.pre.slice();this.span=this.frames.length*ms;this.silence=0;this.onSpeech();
    }else{this.frames.push(f);this.span+=ms;}
    if(above){this.silence=0;this.lastVoice=performance.now();}else this.silence+=ms;
    if(above && this.onCaption && this.span>=this.nextCaption){
      this.nextCaption=this.span+2400;
      this.onCaption(()=>wave(this.frames.slice(-Math.ceil(12000/ms)),this.ctx.sampleRate),this.span>12000);
    }
    // Start only local recognition during the pause. Even quieter trailing words
    // invalidate the snapshot. The ordinary endpoint still owns submission.
    if(above || rms>Math.max(.0045,this.noise*2)){
      this.preview=null;this.quietMs=0;
    }else this.quietMs+=ms;
    if(this.onPause && !this.preview && this.quietMs>=(this.pauseStartMs??320) && this.silence<900 && this.span<54000){
      this.preview=this.onPause(()=>wave(this.frames,this.ctx.sampleRate));
    }
    // Allow long 40-55s management explanations in one turn; if still speaking at 55s,
    // emit as a continued chunk so the turn controller joins it with the remainder.
    const endedTurn=this.silence>=1100;
    const splitLong=this.span>=55000;
    if(endedTurn||splitLong){
      const continued=!endedTurn;
      const frames=this.frames,rate=this.ctx.sampleRate,end=this.lastVoice;
      const preview=endedTurn?this.preview:null;
      const encodeFinal=()=>wave(frames,rate);
      this.reset();this.onTurn(preview?null:encodeFinal(),end,continued,preview,encodeFinal);
    }
  }
  flushNow(){
    if(!this.ctx||!this.frames.length)return false;
    const frames=this.frames,rate=this.ctx.sampleRate,end=this.lastVoice||performance.now();
    const preview=this.preview;
    const encodeFinal=()=>wave(frames,rate);
    this.reset();
    this.onTurn(preview?null:encodeFinal(),end,false,preview,encodeFinal);
    return true;
  }
}
