(()=>{
  const api=window.videoNoteDesktop;
  if(!api || reviewId) return;
  const trigger=$("tabShare"), pairing=$("pairing"), state=$("tabState");
  let session=null;
  trigger.hidden=false;
  trigger.disabled=$("local").disabled;
  function status(text){
    state.textContent=text;
    state.hidden=!text;
  }
  function release(message=""){
    const s=session;
    if(!s) return;
    session=null;
    clearTimeout(s.timer);
    clearTimeout(s.stale);
    s.pc?.close();
    api.signal({type:"stop"});
    pairing.hidden=true;
    $("pairCode").value="";
    status(message);
    if(running || !$("stop").disabled) finish();
    else if(!ended && phase==="idle"){
      browserClock=null;
      $("mode").disabled=$("lang").disabled=false;
      chooseMode();
    }
  }
  addEventListener("capture-finished",()=>release("标签页共享已结束"));
  addEventListener("pagehide",()=>release());
  $("cancelPair").onclick=()=>release();
  $("extensionFolder").onclick=async()=>{
    const error=await api.extensionFolder();
    if(error) fail(Error(error));
  };
  $("copyCode").onclick=async()=>{
    try{
      await navigator.clipboard.writeText($("pairCode").value);
      $("copyCode").textContent="已复制";
    }catch{
      $("pairCode").select();
      $("copyCode").textContent="请按 Ctrl + C";
    }
  };
  trigger.onclick=async()=>{
    if(session || running || ended) return;
    const s=session={queue:Promise.resolve()};
    $("error").textContent="";
    for(const id of ["local","share","tabShare","mode","lang"]) $(id).disabled=true;
    try{
      const code=await api.pair();
      if(session!==s) return;
      $("pairCode").value=code;
      $("copyCode").textContent="复制配对码";
      pairing.hidden=false;
      status("");
    }catch(e){release(e.message);}
  };
  function clock(s,data){
    clearTimeout(s.stale);
    const valid=Number.isFinite(data?.time) && data.time>=0 && data.time<1e8;
    browserClock=valid?{time:data.time,rate:Number.isFinite(data.rate)&&data.rate>0?data.rate:1}:null;
    status("仅共享选定标签页 · "+(valid?"视频时间 "+stamp(data.time):"未检测到播放器，使用记录计时"));
    if(valid) s.stale=setTimeout(()=>{if(s===session) clock(s,null);},3000);
  }
  async function connect(s,msg){
    if(msg.type==="connected"){
      pairing.hidden=true;
      $("pairCode").value="";
      status("正在接收标签页…");
      s.timer=setTimeout(()=>release("未收到画面，请重新配对"),24000);
      const pc=s.pc=new RTCPeerConnection({iceServers:[]});
      pc.onicecandidate=({candidate})=>{
        if(candidate && session===s) api.signal({type:"ice",candidate:candidate.toJSON()});
      };
      pc.onconnectionstatechange=()=>{
        if(s===session && ["failed","disconnected"].includes(pc.connectionState)) release("标签页连接中断");
      };
      api.signal({type:"start",audio:!subtitles()});
    }else if(msg.type==="offer"){
      const pc=s.pc;
      if(!pc || s.media) throw Error("重复的共享请求");
      await pc.setRemoteDescription({type:"offer",sdp:msg.sdp});
      const media=s.media=new MediaStream(pc.getReceivers().map(r=>r.track));
      if(!media.getVideoTracks().length) throw Error("未收到标签页画面");
      await pc.setLocalDescription(await pc.createAnswer());
      if(s!==session) return;
      api.signal({type:"answer",sdp:pc.localDescription.sdp});
      video.addEventListener("loadeddata",()=>{
        if(s!==session) return;
        clearTimeout(s.timer);
        refresh();
        if(phase==="ready") $("toggle").click();
        if(!panel) $("desktop").click();
      },{once:true});
      if(!browserClock) clock(s,null);
      await begin(null,media);
      if(!running) release("无法启动记录，请检查识别模式");
    }else if(msg.type==="ice") await s.pc.addIceCandidate(msg.candidate);
    else if(msg.type==="clock") clock(s,msg.data);
    else release(msg.reason || msg.error || "标签页共享已结束");
  }
  api.onTab(msg=>{
    const s=session;
    if(!s) return;
    s.queue=s.queue.then(()=>s===session && connect(s,msg)).catch(e=>{
      if(s===session) release("共享失败 · "+e.message);
    });
  });
})();
