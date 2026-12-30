const {spawn}=require("node:child_process");
const {join}=require("node:path");
const {createInterface}=require("node:readline");
let current;

function open(res,id){
  if(current || process.platform!=="win32") throw Error("请关闭已打开的桌面悬浮窗，或使用浏览器悬浮窗");
  const child=spawn("powershell.exe",["-STA","-NoProfile","-NonInteractive","-File",join(__dirname,"../../scripts/windows/overlay.ps1")],
    {windowsHide:true,stdio:["pipe","pipe","inherit"]});
  current={child,id};
  res.writeHead(200,{"Content-Type":"text/plain","Cache-Control":"no-store"});
  res.flushHeaders();
  function close(){
    if(current?.child!==child) return;
    current=null;
    child.kill();
    res.end();
  }
  res.on("close",close);
  child.on("error",close);
  child.on("exit",close);
  child.stdin.on("error",close);
  createInterface({input:child.stdout}).on("line",line=>{
    if(["ready","shot","stop","pause","resume","mark"].includes(line) ||
       /^memo:(question|idea|private):[A-Za-z0-9+/=]{1,8000}$/.test(line)) res.write(line+"\n");
  });
}
function update({id,status,lines,shot,stop,toggle,label,active,memo}){
  if(!current || current.id!==id) return;
  const data=JSON.stringify({status,lines,shot,stop,toggle,label,active,memo});
  if(data.length>16000) throw Error("悬浮窗内容过长");
  if(!current.child.stdin.writableNeedDrain)
    current.child.stdin.write(Buffer.from(data).toString("base64")+"\n");
}
module.exports={open,update};
