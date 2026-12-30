const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const path = require("node:path");
let worker, idle, waiting;
let enhanced = require("node:fs").existsSync(path.join(__dirname,"../../data/ocr/rapidocr_onnxruntime/models"));

function recognize(image,fullPage=false) {
  if (process.platform !== "win32") throw Error("画面字幕识别需要 Windows");
  if (waiting) throw Error("字幕识别繁忙，请仅开启一个记录页面");
  if (image.length < 24 || image.toString("hex",0,8)!=="89504e470d0a1a0a" ||
      image.readUInt32BE(16)>1600 || image.readUInt32BE(20)>900)
    throw Error("字幕图片格式或尺寸不正确");
  clearTimeout(idle);
  if (!worker) {
    const rapid=enhanced;
    const child = worker = spawn(rapid?"python":"powershell.exe",rapid
      ? [path.join(__dirname,"../../scripts/python/subtitle_ocr.py")]
      : ["-NoProfile","-NonInteractive","-File",path.join(__dirname,"../../scripts/windows/ocr.ps1")],
      {windowsHide:true,stdio:["pipe","pipe","inherit"]});
    function stop(){
      if(worker!==child) return;
      worker=null;
      if(rapid && waiting) enhanced=false;
      child.kill();
      waiting?.reject(Error(rapid?"增强识别启动失败，已切换到 Windows OCR":"请检查 Windows OCR 语言包和脚本执行权限"));
      waiting=null;
    }
    child.on("error",stop);
    child.stdin.on("error",stop);
    child.on("exit",stop);
    createInterface({input:child.stdout}).on("line",line=>{
      if(worker!==child || !waiting) return;
      if(line==="!") waiting.reject(Error("字幕识别失败，请调整字幕区域"));
      else {
        const [score,encoded]=rapid ? line.split(":") : [0.85,line];
        if(encoded===undefined || !Number.isFinite(+score)) return;
        const text=Buffer.from(encoded,"base64").toString("utf8").replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu,"").trim();
        waiting.resolve({text,score:+score,engine:rapid?"PP-OCRv4":"Windows OCR"});
      }
      waiting=null;
      clearTimeout(idle);
      idle=setTimeout(stop,30000).unref();
    });
  }
  return new Promise((resolve,reject)=>{
    waiting={resolve,reject};
    const active=worker;
    idle=setTimeout(()=>active.kill(),12000);
    worker.stdin.write((enhanced && fullPage?"page:":"")+image.toString("base64")+"\n");
  });
}
module.exports={recognize};
