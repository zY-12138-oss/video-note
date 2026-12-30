const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const path=require("node:path");

function capture(){
  const events=[];
  let recorder;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../public/pcm.js"),"utf8"),{
    sampleRate:16000,
    AudioWorkletProcessor:class {port={postMessage:x=>events.push(x)}},
    registerProcessor:(_,Processor)=>{recorder=new Processor();}
  });
  return {events,signal:data=>recorder.port.onmessage({data}),
    feed:(seconds,value=.1)=>recorder.process([[new Float32Array(16000*seconds).fill(value)]])};
}
test("语音在停顿处分段，连续讲话不超过接口上限",()=>{
  const {events,feed,signal}=capture();
  feed(4);
  feed(.3,0);
  assert.equal(events[0].length,68800);
  feed(11);
  signal("end");
  assert.equal(events[1].length,160000);
  assert.equal(events[2].length,16000);
  assert.equal(events[3],"end");
});
test("连拍立即发出图片标记，保留正在说的词，暂停时送出尾音",()=>{
  const {events,feed,signal}=capture();
  feed(1);
  signal(1);
  feed(.2);
  signal(2);
  assert.equal(events.length,2);
  assert.equal(events[0].shot,1);
  assert.equal(events[1].shot,2);
  feed(.16,0);
  assert.equal(events[2].length,21760);
  feed(.4);
  signal("pause");
  assert.equal(events[3].length,6400);
  assert.equal(events[4],"pause");
});
