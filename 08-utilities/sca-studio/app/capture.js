class Capture extends AudioWorkletProcessor {
  constructor(){super();this.buffer=new Float32Array(512);this.at=0;}
  process(inputs){
    const input=inputs[0]?.[0];
    if(!input)return true;
    for(const sample of input){
      this.buffer[this.at++]=sample;
      if(this.at===this.buffer.length){this.port.postMessage(this.buffer,[this.buffer.buffer]);this.buffer=new Float32Array(512);this.at=0;}
    }
    return true;
  }
}
registerProcessor('studio-capture',Capture);
