// Each page records a new session. Filenames never depend on user-entered titles.
function newSessionId(){
  const d=new Date();
  const local=new Date(d.getTime()-d.getTimezoneOffset()*60000);
  return local.toISOString().slice(0,19).replace("T","_").replaceAll(":","-")+"_"+crypto.randomUUID().replaceAll("-","").slice(0,12);
}
let sessionId, saveTimer, writing=false, changed=false, retryDelay=2000;
const uploaded=new Set();
function scheduleHistory(immediate=false){
  if(!sessionId && !entries.some(e=>e.image || e.text || e.error)) return;
  sessionId??=newSessionId();
  dirty=changed=true;
  if(writing) return;
  if(immediate){
    clearTimeout(saveTimer);
    saveTimer=null;
  }
  if(!saveTimer){
    $("autoState").textContent="正在保存…";
    saveTimer=setTimeout(writeHistory,immediate?0:900);
  }
}
function snapshot(rows){
  return rows?.filter(e=>e.text || e.error || e.image).map(({image,file,...fields})=>
    image ? {...fields,image:file} : fields);
}
async function writeHistory(){
  saveTimer=null;
  if(writing || !changed) return;
  writing=true;
  changed=false;
  const path="/"+sessionId;
  const data={title:$("title").value.trim(),rows:snapshot(entries),polished:snapshot(polished),
    guide:studyGuide,complete:ended && !pending};
  try{
    const shots=entries.filter(e=>e.image && !uploaded.has(e.file));
    for(const e of shots){
      const jpeg=await (await fetch(e.image)).blob();
      await historyRequest(path+"/"+e.file,jpeg);
      uploaded.add(e.file);
    }
    const saved=await historyRequest(path,JSON.stringify(data));
    $("autoState").textContent="已保存到本机 · "+new Date(saved.updated).toLocaleTimeString("zh-CN");
    $("retrySave").hidden=true;
    dirty=changed;
    retryDelay=2000;
  }catch(err){
    dirty=changed=true;
    $("autoState").textContent="未保存 · "+err.message;
    $("retrySave").hidden=false;
    saveTimer=setTimeout(writeHistory,retryDelay);
    retryDelay=Math.min(30000,retryDelay*2);
  }finally{
    writing=false;
    if(changed && !saveTimer) scheduleHistory(true);
  }
}
$("title").addEventListener("input",()=>scheduleHistory());
$("retrySave").onclick=()=>scheduleHistory(true);
document.addEventListener("visibilitychange",()=>{
  if(document.hidden && changed && !writing) scheduleHistory(true);
});

const loadHistory=createHistoryBrowser({
  isVisible:()=>$("historyDialog").open,
  isCurrent:id=>id===sessionId&&!ended
});
$("historyButton").onclick=async()=>{
  $("historyDialog").showModal();
  if(changed && !writing){
    clearTimeout(saveTimer);
    await writeHistory();
  }
  await loadHistory();
};
$("closeHistory").onclick=()=>$("historyDialog").close();
if(location.hash==="#history"){
  history.replaceState(null,"",location.pathname);
  $("historyButton").click();
}else loadHistory();
async function restoreCopy(id){
  if(!/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_[a-f0-9]{12}$/.test(id)) throw Error("历史编号无效");
  const path="/"+id;
  const data=await historyRequest(path+"/record");
  const images=new Map();
  for(const e of [...data.rows,...(data.polished||[])]){
    if(!e.image) continue;
    if(!/^shot-[1-9]\d{0,7}\.jpg$/.test(e.image)) throw Error("历史截图名称无效");
    e.file=e.image;
    if(!images.has(e.file)){
      const response=await fetch("/api/history"+path+"/"+e.file);
      if(!response.ok || response.headers.get("content-type")!=="image/jpeg") throw Error("读取历史截图失败");
      const blob=await response.blob();
      const src=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      });
      images.set(e.file,src);
    }
    e.image=images.get(e.file);
  }
  entries.push(...data.rows);
  polished=data.polished;
  studyGuide=data.guide;
  reviewing=!!polished;
  ended=true;
  $("title").value=data.title;
  $("autoState").textContent="历史副本 · 更改后另存";
  $("hint").textContent="当前预览历史记录。可以重新整理或导出，不会覆盖原笔记。";
  render();
}
if(reviewId){
  $("autoState").textContent="正在读取历史笔记…";
  restoreCopy(reviewId).catch(err=>{$("autoState").textContent="读取失败";fail(err);});
}
