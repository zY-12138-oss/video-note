class Recorder extends AudioWorkletProcessor {
  constructor(){
    super();
    this.data = new Int16Array(10*sampleRate);
    this.frame = Math.round(sampleRate/50);
    this.silence = 0;
    this.energy = 0;
    this.level = 0;
    this.count = 0;
    this.shotAt = null;
    this.port.onmessage = ({data})=>{
      if(typeof data==="number"){
        // Keep speech intact across screenshots, then place this phrase before its first image.
        if(this.count && this.shotAt===null) this.shotAt=this.count;
        this.port.postMessage({shot:data,hasPrefix:this.count>0});
        return;
      }
      this.flush();
      this.port.postMessage(data);
    };
  }
  flush(){
    if(this.count){
      const chunk = this.data.slice(0,this.count);
      this.port.postMessage(chunk,[chunk.buffer]);
      this.count = 0;
      this.shotAt = null;
      this.silence = this.energy = this.level = 0;
    }
  }
  process([input]){
    const mono = input[0];
    if(mono) for(const value of mono){
      this.data[this.count++] = Math.max(-32768,Math.min(32767,value*32768));
      this.energy += value*value;
      if(this.count%this.frame===0){
        // Measure 20 ms of audio. Shorter gaps are acceptable near the 10 s API limit.
        const rms=Math.sqrt(this.energy/this.frame);
        this.energy=0;
        this.level=Math.max(rms,this.level*.98);
        const threshold=Math.max(.001,Math.min(.012,this.level*.09));
        this.silence=rms<threshold ? this.silence+1 : 0;
        const frames=this.count/this.frame;
        const afterShot=this.shotAt!==null && (this.silence>=8 || this.count-this.shotAt>=2*sampleRate);
        if(afterShot || (frames>=150 && this.silence >= (frames>=400 ? 4 : frames>=300 ? 8 : 15)))
          this.flush();
      }
      if(this.count===this.data.length) this.flush();
    }
    return true;
  }
}
registerProcessor("recorder",Recorder);
