let opening=false;
async function start({tab,code}){
  if(opening || (await chrome.storage.session.get("active")).active) throw Error("已有标签页正在共享");
  opening=true;
  try{
    if(!(await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"]})).length){
      await chrome.offscreen.createDocument({
        url:"capture.html", reasons:["USER_MEDIA","WEB_RTC"],
        justification:"将用户选定的标签页传给本机 Video Note，并保持原音频播放"
      });
    }
    const id=await chrome.tabCapture.getMediaStreamId({targetTabId:tab});
    await chrome.storage.session.set({active:tab,error:""});
    const response=await chrome.runtime.sendMessage({target:"capture",type:"open",id,code});
    if(!response?.ok) throw Error(response?.error||"请检查桌面版配对码");
    await chrome.action.setBadgeBackgroundColor({color:"#bf334d"});
    await chrome.action.setBadgeText({text:"REC"});
    // Only inspect the selected page's main frame. No URL, title or page text is sent.
    await chrome.scripting.executeScript({target:{tabId:tab},func:()=>{
      const port=chrome.runtime.connect({name:"video-time"});
      function update(){
        const video=Array.from(document.querySelectorAll("video"))
          .filter(v=>v.videoWidth && Number.isFinite(v.duration))
          .sort((a,b)=>Number(a.paused)-Number(b.paused)||b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
        port.postMessage(video?{time:video.currentTime,rate:video.playbackRate,paused:video.paused||video.seeking}:null);
      }
      const timer=setInterval(update,400);
      port.onDisconnect.addListener(()=>clearInterval(timer));
      update();
    }}).catch(()=>{});
    return {ok:true};
  }catch(e){
    await chrome.runtime.sendMessage({target:"capture",type:"stop"}).catch(()=>{});
    await clear(e.message);
    throw e;
  }finally{opening=false;}
}
let clock;
chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=="video-time") return;
  clock?.disconnect();
  clock=port;
  port.onMessage.addListener(data=>{
    if(clock===port) chrome.runtime.sendMessage({target:"capture",type:"clock",data}).catch(()=>port.disconnect());
  });
});
async function clear(error=""){
  clock?.disconnect();
  clock=null;
  await chrome.storage.session.set({active:null,error});
  await chrome.action.setBadgeText({text:""});
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(msg.target==="capture") return;
  if(msg.type==="start" && sender.url===chrome.runtime.getURL("popup.html")){
    start(msg).then(reply,e=>reply({error:e.message}));
    return true;
  }
  if(msg.type==="ended" && sender.url===chrome.runtime.getURL("capture.html")){
    clear(msg.error).then(()=>reply({ok:true}));
    return true;
  }
});
async function stopIfSelected(id){
  if((await chrome.storage.session.get("active")).active===id)
    await chrome.runtime.sendMessage({target:"capture",type:"stop"}).catch(()=>clear());
}
chrome.tabs.onRemoved.addListener(stopIfSelected);
chrome.tabs.onUpdated.addListener((id,info)=>{
  if(info.status==="loading") stopIfSelected(id);
});
chrome.runtime.onStartup.addListener(()=>clear());
