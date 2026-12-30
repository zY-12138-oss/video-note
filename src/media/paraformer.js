const {spawn}=require("node:child_process");
const {createInterface}=require("node:readline");
const {join}=require("node:path");
const fs=require("node:fs");
const root=join(__dirname,"../../data","paraformer");
const available=()=>["tokens.txt","model.int8.onnx","runtime/sherpa_onnx"].every(name=>fs.existsSync(join(root,name)));

let child, pending, idle;
function close(){
  clearTimeout(idle);
  const process=child;
  child=null;
  process?.kill();
  pending?.reject(Error("中文增强启动失败，请检查 Python 和模型安装"));
  pending=null;
}
function decode(pcm){
  clearTimeout(idle);
  if(!child){
    const worker=child=spawn("python",[join(__dirname,"../../scripts/python/paraformer.py")],
      {windowsHide:true,stdio:["pipe","pipe","inherit"]});
    const failed=()=>{if(worker===child) close();};
    worker.on("error",failed);
    worker.stdin.on("error",failed);
    worker.on("exit",failed);
    createInterface({input:worker.stdout}).on("line",line=>{
      if(worker!==child || !pending) return;
      clearTimeout(idle);
      pending.resolve(Buffer.from(line,"base64").toString("utf8"));
      pending=null;
      idle=setTimeout(close,60000).unref();
    });
  }
  return new Promise((resolve,reject)=>{
    pending={resolve,reject};
    idle=setTimeout(close,30000);
    child.stdin.write(pcm.toString("base64")+"\n");
  });
}
let queue=Promise.resolve();
function transcribe(pcm){
  const task=queue.then(()=>decode(pcm));
  queue=task.catch(()=>{});
  return task;
}
module.exports={available,transcribe,close};
