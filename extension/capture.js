let current;
function end(s,error=""){
  if(!s || current!==s) return;
  current=null;
  clearTimeout(s.timer);
  s.stream?.getTracks().forEach(t=>t.stop());
  s.audio?.close();
  s.pc.close();
  if(s.ws.readyState===WebSocket.OPEN) s.ws.send(JSON.stringify({type:error?"error":"stop",error}));
  s.ws.close();
  s.reply({ok:false,error:error||"已取消"});
  chrome.runtime.sendMessage({type:"ended",error}).catch(()=>{});
}
async function handle(s,msg){
  const {pc,ws}=s;
  if(msg.type==="start"){
    const mandatory={chromeMediaSource:"tab",chromeMediaSourceId:s.id};
    const stream=await navigator.mediaDevices.getUserMedia({
      audio:msg.audio?{mandatory}:false,
      video:{mandatory:{...mandatory,maxFrameRate:15,maxWidth:1920,maxHeight:1080}}
    });
    if(s!==current) return stream.getTracks().forEach(t=>t.stop());
    s.stream=stream;
    if(msg.audio){
      s.audio=new AudioContext();
      s.audio.createMediaStreamSource(stream).connect(s.audio.destination);
      await s.audio.resume();
    }
    for(const track of stream.getTracks()){
      track.onended=()=>end(s);
      pc.addTrack(track,stream);
    }
    await pc.setLocalDescription(await pc.createOffer());
    ws.send(JSON.stringify({type:"offer",sdp:pc.localDescription.sdp}));
    s.reply({ok:true});
    s.reply=()=>{};
  }else if(msg.type==="answer"){
    await pc.setRemoteDescription({type:"answer",sdp:msg.sdp});
  }else if(msg.type==="ice") await pc.addIceCandidate(msg.candidate);
  else if(msg.type==="stop") end(s);
}
function open({id,code},reply){
  if(current) return reply({error:"已有共享正在进行"});
  const [port,token]=code.split("-");
  const ws=new WebSocket("ws://127.0.0.1:"+port+"/"+token);
  const pc=new RTCPeerConnection({iceServers:[]});
  const s=current={ws,pc,id,reply};
  s.timer=setTimeout(()=>end(s,"连接超时，请重新配对"),20000);
  ws.onclose=()=>end(s,s.stream?"":"无法连接，请检查配对码及桌面版");
  ws.onerror=()=>end(s,s.stream?"":"无法连接，请检查配对码及桌面版");
  let chain=Promise.resolve();
  ws.onmessage=event=>{
    chain=chain.then(()=>handle(s,JSON.parse(event.data))).catch(e=>end(s,e.message));
  };
  pc.onicecandidate=({candidate})=>{
    if(candidate && current===s) ws.send(JSON.stringify({type:"ice",candidate}));
  };
  pc.onconnectionstatechange=()=>{
    if(pc.connectionState==="connected") clearTimeout(s.timer);
    if(["failed","disconnected"].includes(pc.connectionState)) end(s,"桌面连接已中断");
  };
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(msg.target!=="capture") return;
  if(msg.type==="open"){open(msg,reply);return true;}
  if(msg.type==="stop") end(current);
  if(msg.type==="clock" && current?.ws.readyState===WebSocket.OPEN)
    current.ws.send(JSON.stringify({type:"clock",data:msg.data}));
  reply({ok:true});
});
