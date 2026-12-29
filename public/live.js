const $ = id=>document.getElementById(id) || floating?.document.getElementById(id);
let floating, speech=false, running=false, lastScan=-Infinity, previousCaption;
let filterCaption=captionFilter();
const subtitles=()=>$("mode").value==="ocr";
const hasCaptions=()=>$("mode").value!=="audio";
let ocrQueue=Promise.resolve(), scanning=0;
let video = document.querySelector("video");
const reviewId=new URLSearchParams(location.search).get("review");
const entries = [], pictures = new Map();
let ctx, source, recorder, stream, start, pending=0, queue=Promise.resolve();
let ended=false, dirty=false, polished, reviewing=false, busy=false, capturing=false;
let phase="idle", elapsed=0;
let browserClock=null;
const seconds=()=>browserClock?.time ?? (stream ? elapsed+(capturing?(performance.now()-start)/1000:0) : video.currentTime);
const stamp=t=>[Math.floor(t/60),Math.floor(t%60)].map(x=>String(x).padStart(2,"0")).join(":");
const fail=e=>$("error").textContent=e.message;
function resetEmptyCapture(){
  // A MediaElementAudioSourceNode stays bound to its element even after close().
  previewObserver.unobserve(video);
  const fresh=document.createElement("video");
  fresh.controls=true;
  fresh.playsInline=true;
  fresh.onloadeddata=video.onloadeddata;
  video.onerror=video.onpause=video.onplaying=video.onwaiting=video.onseeking=video.onseeked=video.onloadeddata=null;
  if(video.src) URL.revokeObjectURL(video.src);
  video.removeAttribute("src");
  video.srcObject=null;
  video.load();
  video.replaceWith(fresh);
  video=fresh;
  previewObserver.observe(video);
  $("preview").classList.remove("loaded");
  $("file").value="";
  $("clock").textContent="00:00";
  $("memoAt").textContent=$("engine").textContent="";
  memoStart=browserClock=firstShot=previousCaption=null;
  stream=source=recorder=ctx=null;
  elapsed=0;
  ended=false;
  phase="idle";
  $("mode").disabled=$("lang").disabled=false;
  chooseMode();
}
function refresh(){
  if(phase==="closing" && ended && !pending && !entries.length && !pictures.size)
    return resetEmptyCapture();
  const status={idle:"请选择视频",ready:"等待开始",active:capturing?"● 正在记录":"等待播放",paused:"已暂停",closing:"正在收尾"};
  $("state").textContent=ended ? (pending?"正在整理剩余片段":"已结束") : status[phase];
  $("toggle").textContent=phase==="active"?"暂停记录":phase==="paused"?"继续记录":"开始记录";
  $("toggle").disabled=!running || (phase==="ready" && video.readyState<2);
  $("shot").disabled=!running || phase!=="active" || video.readyState<2;
  $("save").disabled=!ended || !!pending || !entries.length || busy;
  $("readLive").disabled=$("save").disabled;
  const onlyMemos=$("depth").value==="personal";
  $("ai").disabled=$("save").disabled || !entries.some(e=>e.kind?e.kind!=="private":!onlyMemos && (e.text || (e.image && $("graphics").value!=="off")));
  $("addMemo").disabled=!canWriteMemo();
  $("original").disabled=!polished || busy;
  $("original").textContent=reviewing ? "查看原文" : "查看整理稿";
  $("ai").textContent=busy ? "整理中…" : "AI 整理";
  syncPanel();
}
function followLatest(){
  const log=$("log");
  const follow=log.scrollHeight-log.clientHeight-log.scrollTop<48;
  return ()=>{if(follow) log.scrollTop=log.scrollHeight;};
}
function append(e,parent=$("log"),hidden=false){
  const follow=parent===$("log") ? followLatest() : null;
  const row=document.createElement("article");
  row.hidden=hidden;
  const time=document.createElement("time");
  time.textContent=stamp(e.at)+(Handout.label(e)?" · "+Handout.label(e):"");
  if(e.kind) row.className="personal";
  if(!stream && video.src){
    time.className="jump";
    time.title="回看本地视频";
    time.onclick=()=>seekVideo(e.at);
  }
  row.append(time);
  if(e.image){
    const img=new Image();
    if(follow) img.onload=follow;
    img.alt="视频截图 "+time.textContent;
    img.src=e.image;
    row.append(img);
    if(e.caption) row.append(e.caption);
  } else row.append(e.text || e.error || "识别中…");
  if(e.reply){
    const reply=document.createElement("div");
    reply.className="reply";
    reply.textContent=Handout.replyLabel(e)+"\n"+e.reply;
    row.append(reply);
    for(const ref of e.references||[]){
      const link=document.createElement("button");
      link.className="reference";
      link.textContent="原文 "+stamp(ref.at)+"　"+ref.text;
      link.onclick=()=>jumpToReference(ref);
      row.append(link);
    }
  }
  if(e.check){
    const check=document.createElement("small");
    check.style.display="block";
    check.style.color="#c57b36";
    check.textContent=e.check;
    row.append(check);
  }
  parent.append(row);
  follow?.();
  return row;
}
function seekVideo(at){
  if(stream || !video.src) return;
  video.currentTime=at;
  if(ended) video.controls=true;
}
function canWriteMemo(){
  return !busy && (phase==="active" || phase==="paused" || (ended && !polished));
}
let memoStart=null;
function addMemo(kind,value,at){
  const text=value.trim();
  if(!text || !canWriteMemo() || !["question","idea","private"].includes(kind)) return false;
  const e={kind,text,at:at??seconds()};
  let i=entries.length;
  while(i>0 && entries[i-1].at>e.at) i--;
  const row=append(e);
  if(i<entries.length) $("log").children[i].before(row);
  entries.splice(i,0,e);
  scheduleHistory(true);
  refresh();
  return true;
}
$("memo").oninput=()=>{
  if(!$("memo").value.trim()) memoStart=null;
  else if(canWriteMemo()) memoStart??=seconds();
  $("memoAt").textContent=memoStart===null?"":stamp(memoStart);
};
$("composer").onsubmit=event=>{
  event.preventDefault();
  if(addMemo($("kind").value,$("memo").value,memoStart)){
    $("memo").value="";
    $("memo").oninput();
  }
};
$("memo").onkeydown=event=>{
  if(!event.isComposing && event.key==="Enter" && (event.ctrlKey||event.metaKey)) $("composer").requestSubmit();
};
function render(){
  $("log").replaceChildren();
  $("log-title").textContent=reviewing?"AI 整理稿":"记录时间线";
  if(reviewing) showStudy($("log"));
  else for(const e of entries) append(e);
  $("log").scrollTop=0;
  refresh();
}
async function post(path,body){
  const response=await fetch("/api/live/"+path,{method:"POST",body});
  const result=await response.json();
  if(!response.ok) throw Error(result.error);
  return result;
}
let firstShot=null;
function receive({data}){
  if(data==="end"){
    ended=true;
    ctx?.close();
    refresh();
    scheduleHistory(true);
    return;
  }
  if(typeof data==="number" || data?.shot){
    const key=data.shot ?? data;
    const e=pictures.get(key);
    pictures.delete(key);
    entries.push(e);
    const row=append(e);
    scheduleHistory(true);
    if(data.hasPrefix && !firstShot) firstShot={e,row};
    return;
  }
  if(!(data instanceof Int16Array)) return;
  const anchor=firstShot;
  firstShot=null;
  if(!data.some(x=>Math.abs(x)>100)) return;
  const end=seconds();
  const e={at:Math.max(0,end-data.length/16000*(browserClock?.rate ?? (stream?1:video.playbackRate))),end,source:"audio"};
  const row=append(e);
  // OCR may have arrived several seconds before this audio chunk. Never move it past an image.
  let index=anchor?entries.indexOf(anchor.e):entries.length;
  while(index>0 && (entries[index-1].source==="ocr" || entries[index-1].kind) && entries[index-1].at>=e.at) index--;
  if(index<entries.length) $("log").children[index].before(row);
  entries.splice(index,0,e);
  pending++;
  refresh();
  queue=queue.then(async()=>{
    try{
      const result=await post("audio?lang="+$("lang").value,data);
      if(result.fallback){
        $("lang").value="zh";
        $("hint").textContent="中文增强暂不可用，本段及后续音频已切换为本地 Whisper。";
      }
      e.text=result.text.trim();
      if(!e.text){
        entries.splice(entries.indexOf(e),1);
        row.remove();
        return;
      }
    }catch(err){ e.error="【识别失败】"+err.message; }
    finally{ pending--; refresh(); scheduleHistory(ended); }
    const follow=followLatest();
    row.lastChild.textContent=e.text || e.error;
    follow();
  });
}
function record(on){
  on=on && phase==="active";
  if(!running || ended || on===capturing) return;
  if(stream){
    if(on) start=performance.now();
    else elapsed+=(performance.now()-start)/1000;
  }
  capturing=on;
  if(subtitles()){ refresh(); return; }
  if(on) source.connect(recorder);
  else {
    source.disconnect(recorder);
    recorder.port.postMessage("pause");
  }
  refresh();
}
$("toggle").onclick=()=>{
  if(!running) return;
  if(phase==="active"){
    phase="paused";
    record(false);
  }else{
    phase="active";
    filterCaption=captionFilter();
    lastScan=-Infinity;
    if(stream || (!video.paused && !video.seeking && video.readyState>=3)) record(true);
    else if(video.paused) video.play().catch(err=>{
      if(phase==="active"){ phase="paused"; fail(err); refresh(); }
    });
  }
  tick();
  refresh();
};
function finish(){
  if($("stop").disabled) return;
  $("stop").disabled=true;
  record(false);
  running=false;
  phase="closing";
  refresh();
  video.pause();
  $("mode").disabled=true;
  if(stream){
    stopTracks(stream);
    video.srcObject=null;
    $("preview").classList.remove("loaded");
    $("region").hidden=true;
  }
  window.dispatchEvent(new Event("capture-finished"));
  video.controls=false;
  if(!recorder) return receive({data:"end"});
  recorder.port.postMessage("end");
  $("shot").disabled=true;
  $("state").textContent="正在收尾";
}
function stopTracks(media){
  for(const track of media.getTracks()){
    track.onended=null;
    track.stop();
  }
}
async function prepareRecorder(context){
  await context.audioWorklet.addModule("/pcm.js");
  const node=new AudioWorkletNode(context,"recorder",{channelCount:1,channelCountMode:"explicit"});
  node.port.onmessage=receive;
  node.connect(context.destination);
  return node;
}
function previewStream(media){
  stream=media;
  video.muted=true;
  video.controls=false;
  video.srcObject=media;
  media.getTracks().forEach(t=>t.onended=finish);
  video.play().catch(err=>{if(running && stream===media) fail(err);});
}
let sharedMode;
async function switchSharedMode(){
  if(!running || !stream) return chooseMode();
  const next=$("mode").value;
  $("error").textContent="";
  if(next!=="ocr" && !recorder){
    // Keep the original picture-only capture intact until audio sharing succeeds.
    const original=stream;
    $("mode").value=sharedMode;
    $("mode").disabled=true;
    let media,context;
    try{
      media=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
      if(!media.getAudioTracks().length) throw Error("没有共享声音，请重新选择共享源并勾选共享音频。");
      context=new AudioContext({sampleRate:16000});
      await context.resume();
      const node=await prepareRecorder(context);
      const input=context.createMediaStreamSource(media);
      if(!running || stream!==original) return;
      stopTracks(original);
      ctx=context;
      recorder=node;
      source=input;
      previewStream(media);
      $("mode").disabled=false;
      media=context=null;
      $("mode").value=next;
    }catch(err){
      if(running && stream===original) fail(Error("仍使用画面字幕。"+err.message));
      return;
    }finally{
      if(media) stopTracks(media);
      context?.close();
      if(running && stream===original) $("mode").disabled=false;
    }
  }
  if(next==="ocr" && sharedMode!=="ocr"){
    if(capturing){
      source.disconnect(recorder);
      recorder.port.postMessage("pause");
    }
    stream.getAudioTracks().forEach(t=>t.enabled=false);
  }else if(sharedMode==="ocr" && next!=="ocr"){
    stream.getAudioTracks().forEach(t=>t.enabled=true);
    if(capturing) source.connect(recorder);
  }
  if((next==="audio")!==(sharedMode==="audio")){
    filterCaption=captionFilter();
    lastScan=-Infinity;
  }
  sharedMode=next;
  chooseMode();
}
async function begin(file,tabStream){
  $("error").textContent="";
  $("mode").disabled=$("local").disabled=$("share").disabled=$("tabShare").disabled=$("lang").disabled=true;
  try{
    if(!subtitles()) ctx=new AudioContext({sampleRate:16000});
    const resumed=ctx?.resume();
    if(!file){
      stream=tabStream || await navigator.mediaDevices.getDisplayMedia({video:true,audio:!subtitles()});
      if(!subtitles() && !stream.getAudioTracks().length) throw Error(window.videoNoteDesktop?"未获取系统音频，请检查播放设备并重新共享":"没有共享声音，请选择浏览器标签页并勾选共享音频");
    }
    if(ctx){
      await resumed;
      recorder=await prepareRecorder(ctx);
    }
    running=true;
    phase="ready";
    if(file){
      $("title").value=file.name.replace(/\.[^.]+$/,"");
      source=ctx?.createMediaElementSource(video);
      source?.connect(ctx.destination);
      video.src=URL.createObjectURL(file);
      video.onplaying=()=>record(true);
      video.onwaiting=video.onpause=video.onseeking=()=>record(false);
      video.onseeked=()=>{if(!video.paused) record(true);};
      video.onerror=()=>fail(Error("浏览器无法播放该文件，请刷新后选择兼容的视频格式"));
    }else{
      source=ctx?.createMediaStreamSource(stream);
      previewStream(stream);
      sharedMode=$("mode").value;
      if(!tabStream){
        $("mode").disabled=false;
        chooseMode();
      }
    }
    $("stop").disabled=false;
    refresh();
  }catch(e){
    stream?.getTracks().forEach(t=>t.stop());
    stream=null;
    ctx?.close();
    ctx=source=recorder=null;
    running=false;
    phase="idle";
    $("mode").disabled=$("lang").disabled=false;
    chooseMode();
    fail(e);
  }
}
let serial=0;
$("shot").onclick=()=>{
  const canvas=document.createElement("canvas");
  canvas.width=Math.min(1440,video.videoWidth);
  canvas.height=Math.round(canvas.width*video.videoHeight/video.videoWidth);
  const at=seconds();
  canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);
  pictures.set(++serial,{at,image:canvas.toDataURL("image/jpeg",0.88),file:"shot-"+serial+".jpg"});
  if(hasCaptions()) scan(true);
  if(subtitles()){
    receive({data:serial});
  }else recorder.port.postMessage(serial);
  dirty=true;
};
$("stop").onclick=finish;
$("local").onclick=()=>$("file").click();
$("file").onchange=()=>{if($("file").files.length) begin($("file").files[0]);};
$("share").onclick=()=>begin();
video.onloadeddata=()=>{$("preview").classList.add("loaded");region();refresh();};
function tick(){
  if(!running) return;
  $("clock").textContent=stamp(seconds());
  if(hasCaptions() && capturing && !scanning && performance.now()-lastScan>=450) scan();
  syncPanel();
}
setInterval(tick,250);
$("original").onclick=()=>{reviewing=!reviewing; render();};
let studyGuide;
function jumpToReference(ref){
  const index=entries.findIndex(e=>!e.kind && e.at===ref.at && e.text?.startsWith(ref.text));
  if(index<0) return;
  reviewing=false;
  render();
  const source=$("log").children[index];
  source.scrollIntoView({block:"center"});
  source.style.outline="1px solid var(--cyan)";
  seekVideo(ref.at);
}
function showStudy(parent){
  const box=document.createElement("div");
  box.className="nr-paper";
  box.innerHTML=Handout.polishedHtml(polished,studyGuide);
  const refs=polished.filter(e=>e.kind).flatMap(e=>e.references||[]);
  for(const item of box.querySelectorAll("[data-ref]")){
    const link=document.createElement("button");
    link.className="reference";
    link.textContent=item.textContent;
    link.onclick=()=>jumpToReference(refs[item.dataset.ref]);
    item.replaceWith(link);
  }
  parent.append(box);
}
function policy(){
  const depth=$("depth").value;
  const shots=$("graphics").value;
  const cost=["clean","quick"].includes(depth)?"每批调用 1 次。":"每批调用 3 次，另加全局归纳，长视频可能产生多次费用。";
  const images={off:"截图保留在本机。",ocr:"截图留在本机，提取的画面文字会发给模型。",vision:"每张截图额外调用 1 次，图片会发送到所配置的接口，需支持视觉。"};
  $("graphics").disabled=depth==="personal";
  $("policy").textContent=(depth==="personal"?"只发送提问、想法和相关原文、标题与术语。":cost+"将发送标题、记录文字和术语。"+images[shots])+"每条提问和想法各调用一次。「仅保存」随记不发给 AI。";
  refresh();
}
$("graphics").onchange=$("depth").onchange=policy;
policy();
async function readPage(src){
  const img=new Image();
  img.src=src;
  await img.decode();
  const canvas=document.createElement("canvas");
  const scale=Math.min(1,900/img.height,1600/img.width);
  canvas.width=Math.round(img.width*scale);
  canvas.height=Math.round(img.height*scale);
  canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve));
  return (await post("ocr?page=1",blob)).text;
}
$("ai").onclick=async()=>{
  if($("memo").value.trim()) return fail(Error("请先记下或清空正在输入的随记"));
  const options={depth:$("depth").value,graphics:$("depth").value==="personal"?"off":$("graphics").value,
    previous:polished,guide:studyGuide,
    title:$("title").value.slice(0,200),terms:glossary($("domain").value,$("terms").value)};
  if(options.graphics==="vision" && entries.some(e=>e.image) &&
    !confirm("将向设置中的 AI 接口发送本次记录的全部截图，每张单独调用。继续吗？")) return;
  busy=true;
  const fields=document.querySelectorAll("#options select,#options input,#title");
  fields.forEach(el=>el.disabled=true);
  refresh();
  $("error").textContent="";
  const progress=message=>$("progress").textContent=message;
  try{
    const result=await runNotebook(entries,options,
      data=>post("study",JSON.stringify(data)),readPage,progress);
    polished=result.draft;
    studyGuide=result.overview;
    progress(result.warnings.length?"部分完成 · "+result.warnings.join(" / "):"整理完成 · 可切换原文核对");
    reviewing=dirty=true;
    render();
    scheduleHistory(true);
  }catch(e){progress("整理未完成 · 原有内容已保留");fail(e);}
  finally{busy=false;fields.forEach(el=>el.disabled=false);policy();}
};
$("readLive").onclick=()=>NoteReader.live({title:$("title").value.trim(),rows:entries,polished,guide:studyGuide});
$("format").onchange=()=>{
  $("save").textContent=$("format").value==="copy"?"复制当前版本":"导出当前版本 ↓";
};
$("save").onclick=async()=>{
  const format=$("format").value;
  const title=$("title").value.trim()||"视频学习笔记";
  const suffix=reviewing?"整理稿":"原文";
  const guide=reviewing?studyGuide:null;
  const rows=reviewing?polished:entries;
  if(format==="copy"){
    try{
      await navigator.clipboard.writeText(Handout.text(title,rows,guide,true,false,reviewing));
      $("progress").textContent="已复制 Markdown 文字，截图以文字标记保留";
    }catch{fail(Error("无法访问剪贴板，请改用 Markdown 下载"));}
    return;
  }
  const content=format==="html" ? Handout.page(title,suffix,reviewing?Handout.polishedHtml(rows,guide):Handout.html(rows,"entry"))
    :Handout.text(title,rows,guide,format==="md",true,reviewing);
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([format==="txt"?"\uFEFF":"",content],{type:format==="html"?"text/html":"text/plain;charset=utf-8"}));
  a.download=title+"-"+suffix+"."+format;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
window.onbeforeunload=e=>{if(dirty || busy || pending || capturing || pictures.size || $("memo").value.trim() || (running && phase==="paused")){e.preventDefault();e.returnValue=true;}};
if(reviewId){
  $("preview").parentElement.hidden=true;
  $("options").open=true;
  $("timeline").style.gridColumn="1 / -1";
  $("desktop").hidden=$("float").hidden=true;
  $("timeline").prepend($("error"));
  $("timeline").prepend($("hint"));
  $("composer").hidden=true;
}else fetch("/api/speech").then(r=>r.json()).then(s=>{
  speech=s.available || s.enhanced;
  for(const option of $("lang").options)
    option.disabled=option.value==="zh-plus" ? !s.enhanced : !s.available;
  $("lang").value=s.enhanced?"zh-plus":"zh";
  if(!speech) $("mode").value="ocr";
  chooseMode();
}).catch(fail);
function chooseMode(){
  $("lang").hidden=subtitles();
  $("crop").hidden=!hasCaptions();
  $("hint").textContent=$("mode").value==="dual" ? "请打开视频字幕并共享音频。原文保留两路记录，AI 整理时按时间对齐、交叉纠错。" :
    subtitles() ? "自动比对相邻画面，过滤重复和不稳定的字幕。首次加载模型需要几秒。" :
    !speech ? "请安装本地语音模型，或选择画面字幕。" :
    $("lang").value==="zh-plus" ? "中文增强优先在说话停顿处分段。原文通常不带标点，结束后可以用 AI 整理。" :
    "本地 Whisper 优先在说话停顿处分段。";
  if(running && stream && !$("mode").disabled){
    if(!recorder && speech) $("hint").textContent+=" 切换到语音需重新选择共享源并授权声音。";
    if(recorder && subtitles()) $("hint").textContent+=" 已暂停音频输入，共享授权仍保留。";
  }
  for(const option of $("mode").options) option.disabled=option.value!=="ocr" && !speech;
  $("local").disabled=running || (!speech && !subtitles());
  $("share").disabled=$("local").disabled || !navigator.mediaDevices?.getDisplayMedia;
  $("tabShare").disabled=$("local").disabled;
  region();
  refresh();
}
$("mode").onchange=switchSharedMode;
$("lang").onchange=chooseMode;
function region(){
  const w=video.videoWidth,h=video.videoHeight;
  $("region").hidden=!running || !hasCaptions() || !w || !$("outline").checked;
  if(!w) return;
  const height=Math.round(h*$("height").value/100);
  const width=Math.round(w*$("width").value/100);
  const x=Math.round((w-width)/2);
  const y=Math.min(h-height,Math.max(0,Math.round(h*$("center").value/100-height/2)));
  const scale=Math.min(video.clientWidth/w,video.clientHeight/h);
  Object.assign($("region").style,{
    left:(video.clientWidth-width*scale)/2+"px",width:width*scale+"px",
    top:(video.clientHeight-h*scale)/2+y*scale+"px",height:height*scale+"px"
  });
  return {w:width,x,y,height};
}
const previewObserver=new ResizeObserver(region);
previewObserver.observe(video);
$("crop").oninput=region;
function scan(force=false){
  if(!running || phase!=="active" || video.readyState<2 || (force && scanning>=3)) return;
  const filter=filterCaption;
  lastScan=performance.now();
  const {w,x,y,height}=region();
  const c=document.createElement("canvas");
  const scale=Math.min(1600/w,900/height,2);
  c.width=Math.round(w*scale);
  c.height=Math.round(height*scale);
  const context=c.getContext("2d");
  context.imageSmoothingQuality="high";
  context.drawImage(video,x,y,w,height,0,0,c.width,c.height);
  const e={at:seconds(),source:"ocr"};
  entries.push(e);
  const row=append(e,$("log"),true);
  pending++;
  refresh();
  const blob=new Promise(resolve=>c.toBlob(resolve));
  scanning++;
  ocrQueue=ocrQueue.then(async()=>{
    let resultChanged=false;
    try{
      const {text,score,engine}=await post("ocr",await blob);
      $("engine").textContent="本地识别 · "+engine;
      $("error").textContent="";
      const result=filter(text,score,e.at,force);
      if(!result) return;
      if(result.replace){
        resultChanged=true;
        previousCaption.entry.text=result.text;
        previousCaption.entry.score=score;
        previousCaption.row.lastChild.textContent=result.text;
        return;
      }
      previousCaption={entry:e,row};
      e.score=score;
      e.text=result.text;
      dirty=true;
      const follow=followLatest();
      row.lastChild.textContent=e.text;
      row.hidden=false;
      follow();
    }catch(err){
      fail(err);
      lastScan=performance.now()+2500;
    }finally{
      if(!e.text){
        entries.splice(entries.indexOf(e),1);
        row.remove();
      }
      scanning--;
      pending--;
      refresh();
      if(e.text || resultChanged || ended) scheduleHistory(ended);
    }
  });
}
function syncPanel(){
  if(!floating || floating.closed) return;
  const doc=floating.document;
  doc.querySelector("strong").textContent=$("clock").textContent+" · "+$("state").textContent;
  doc.querySelector("small").textContent=$("error").textContent;
  doc.querySelector("#toggle").disabled=$("toggle").disabled;
  doc.querySelector("#toggle").textContent=$("toggle").textContent;
  doc.querySelector("#shot").disabled=$("shot").disabled;
  doc.querySelector("#stop").disabled=$("stop").disabled;
}
$("float").onclick=async()=>{
  if(floating && !floating.closed){floating.close();return;}
  if(!window.documentPictureInPicture) return fail(Error("当前浏览器不支持悬浮窗，请用桌面版 Chrome 或 Edge 打开本机页面"));
  try{
    const win=await documentPictureInPicture.requestWindow({width:380,height:580});
    const doc=win.document;
    doc.title="视频笔记";
    document.querySelectorAll("style,link[rel=stylesheet]").forEach(el=>doc.head.append(el.cloneNode(true)));
    doc.body.className="floating";
    doc.body.innerHTML='<strong></strong><small style="color:#ffad91"></small><div class="row"><button class="primary" id="toggle"></button><button class="primary" id="shot">＋ 截图</button><button class="secondary" id="stop">结束记录</button></div>';
    const log=$("log"),composer=$("composer");
    doc.body.insertBefore(log,doc.querySelector(".row"));
    doc.body.insertBefore(composer,log.nextSibling);
    floating=win;
    for(const id of ["toggle","shot","stop"]) doc.getElementById(id).onclick=()=>document.getElementById(id).click();
    $("float").textContent="收回悬浮窗";
    syncPanel();
    log.scrollTop=log.scrollHeight;
    win.setInterval(tick,250);
    win.addEventListener("pagehide",()=>{
      $("timeline").append(composer,log);
      floating=null;
      $("float").textContent="浏览器悬浮窗 ↗";
      log.scrollTop=log.scrollHeight;
    },{once:true});
  }catch(err){fail(err);}
};
