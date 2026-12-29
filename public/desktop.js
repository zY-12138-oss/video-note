// Keep the command stream open even when the playback tab has focus.
let panel;
const nativePanel=window.videoNoteDesktop;
if(nativePanel){
  nativePanel.onOpenPanel(()=>{if(!panel && !reviewId) $("desktop").click();});
  $("float").hidden=true;
  $("share").textContent="窗口或屏幕";
  $("sourceHelp").textContent="窗口或屏幕的语音模式会采集全电脑的声音。选择「共享标签页」可只采集指定标签页，切换标签页后仍可继续。";
}
async function sendNative(data,signal){
  if(!data.open){
    nativePanel.update(data);
    return {ok:true};
  }
  if(!await nativePanel.open()) throw Error("无法打开桌面悬浮窗");
  const body=new ReadableStream({
    start(controller){
      const command=cmd=>controller.enqueue(cmd+"\n");
      nativePanel.listen(command,()=>controller.close());
      command("ready");
      if(signal.aborted) nativePanel.close();
      else signal.addEventListener("abort",()=>nativePanel.close(),{once:true});
    }
  });
  return {ok:true,body};
}
$("desktop").onclick=async()=>{
  if(panel){panel.abort();return;}
  const controller=panel=new AbortController();
  const id=crypto.randomUUID();
  const send=data=>nativePanel?sendNative(data,controller.signal):fetch("/api/live/overlay",{method:"POST",signal:controller.signal,
    headers:{"Content-Type":"application/json"},body:JSON.stringify({id,...data})});
  let timer, ready=false, previousState="", updating=false, started=null;
  async function update(){
    if(updating) return;
    tick();
    const list=reviewing?polished:entries;
    const lines=list.slice(-40).filter(e=>e.text||e.error||e.image)
      .map(e=>(reviewing?"• ":stamp(e.at)+"  ")+(e.kind?Handout.label(e)+" · ":"")+(e.image?"✓ 已插入截图":e.text||e.error)+(e.reply?"\n"+Handout.replyLabel(e)+" · "+e.reply:"")).join("\n\n").slice(-3000);
    const status=$("clock").textContent+" · "+($("error").textContent||$("state").textContent);
    const state={lines,status,shot:!$("shot").disabled,stop:!$("stop").disabled,
      toggle:!$("toggle").disabled,label:$("toggle").textContent,active:phase==="active",memo:canWriteMemo()};
    const key=JSON.stringify(state);
    if(previousState===key) return;
    updating=true;
    try{
      const result=await send(state);
      if(result.ok) previousState=key;
    }catch(err){if(!controller.signal.aborted) fail(err);}
    finally{updating=false;}
  }
  try{
    $("desktop").textContent="取消打开";
    const response=await send({open:true});
    if(!response.ok) throw Error((await response.json()).error);
    const reader=(nativePanel?response.body:response.body.pipeThrough(new TextDecoderStream())).getReader();
    let remaining="";
    while(true){
      const {done,value}=await reader.read();
      if(done) break;
      const commands=(remaining+value).split("\n");
      remaining=commands.pop();
      for(const cmd of commands){
        if(cmd==="ready" && !ready){
          ready=true;
          $("desktop").textContent="收回透明悬浮窗";
          timer=setInterval(update,350);
        }
        if(cmd==="shot" || cmd==="stop") $(cmd).click();
        if(cmd==="mark") started=canWriteMemo()?seconds():null;
        if(cmd.startsWith("memo:")){
          const [,kind,encoded]=cmd.split(":");
          const text=new TextDecoder().decode(Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0)));
          if(!addMemo(kind,text,started)){
            $("memo").value=[$("memo").value,text].filter(Boolean).join("\n");
            $("kind").value=kind;
            fail(Error("随记已放回输入框，请稍后提交"));
          }
          started=null;
        }
        if((cmd==="pause" && phase==="active") || (cmd==="resume" && phase!=="active")) $("toggle").click();
        update();
      }
    }
    if(!ready) throw Error("桌面悬浮窗启动失败，请使用浏览器悬浮窗");
  }catch(err){if(!controller.signal.aborted) fail(err);}
  finally{
    clearInterval(timer);
    panel=null;
    $("desktop").textContent="透明悬浮窗 ↗";
  }
};
window.addEventListener("pagehide",()=>panel?.abort());
