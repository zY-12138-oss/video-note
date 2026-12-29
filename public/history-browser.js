async function historyRequest(suffix="",body){
  const options=body===undefined ? {} : {method:"POST",body};
  const response=await fetch("/api/history"+suffix,options);
  const result=await response.json();
  if(!response.ok) throw Error(result.error||"本地服务不可用");
  return result;
}

function createHistoryBrowser({isVisible, isCurrent=()=>false, onCollect}){
  const $=id=>document.getElementById(id);
  let notes=[],selectedId,rootPath="";
  $("noteBrowserHost").innerHTML=`<p id="historyError" role="alert"></p>
<div class="noteBrowser">
<div><input type="search" id="historySearch" placeholder="搜索标题或日期" aria-label="搜索历史笔记"><div id="historyList"></div></div>
<div><div class="row" id="historyActions" hidden><button class="primary" id="readHistory">阅读笔记</button><button class="secondary" id="openNote">打开所在目录 ↗</button><a id="downloadNote">下载完整 HTML ↓</a><a id="restore" target="_blank" rel="noopener">整理或导出副本 ↗</a></div>
<small id="selectedPath"></small><iframe hidden sandbox id="historyFrame" title="历史笔记预览"></iframe></div>
</div>
`;
  const collect=document.createElement("button");
  if(onCollect){
    collect.className="secondary";
    collect.textContent="加入笔记本";
    collect.id="collect-history";
    collect.onclick=()=>onCollect(selectedId);
    $("readHistory").after(collect);
  }
  function selectNote(note){
    selectedId=note?.id;
    $("historyActions").hidden=!note;
    $("historyFrame").hidden=!note;
    $("selectedPath").textContent=note ? rootPath+(rootPath.includes("\\")?"\\":"/")+note.id :
      notes.length?"请尝试其他标题或日期。":"有了文字或截图后，笔记会自动保存在这里。";
    for(const button of $("historyList").children) button.setAttribute("aria-current",String(button.dataset.id===selectedId));
    if(!note) return;
    const path="/api/history/"+note.id;
    $("historyFrame").src=path+"/view?v="+note.updated;
    $("downloadNote").href=path+"/download";
    $("restore").hidden=!note.canRestore;
    $("readHistory").hidden=!note.canRestore;
    collect.hidden=!note.canRestore;
    $("restore").href="/live.html?review="+encodeURIComponent(note.id);
  }
  function showNotes(){
    const query=$("historySearch").value.toLowerCase().trim();
    const results=notes.filter(n=>n.title.toLowerCase().includes(query)||n.id.includes(query));
    const list=$("historyList");
    list.replaceChildren();
    if(!results.length) list.textContent=notes.length?"没有匹配的笔记":"还没有历史笔记";
    for(const note of results){
      const button=document.createElement("button");
      button.dataset.id=note.id;
      button.textContent=note.title;
      const details=document.createElement("small");
      const state=isCurrent(note.id)?"本次记录":note.complete?"已结束":"未结束";
      details.textContent=new Date(note.updated).toLocaleString("zh-CN",{hour12:false})+" · "+state+
        " · "+note.shots+" 张截图"+(note.memos?" · "+note.memos+" 条随记":"")+(note.edited?" · 有整理稿":"");
      button.append(details);
      button.onclick=()=>selectNote(note);
      list.append(button);
    }
    selectNote(results.find(n=>n.id===selectedId)||results[0]);
  }
  async function loadHistory(noteId){
    if(noteId){
      $("historySearch").value="";
      selectedId=noteId;
    }
    $("historyError").textContent="";
    try{
      const result=await historyRequest();
      rootPath=result.root;
      $("storagePath").textContent=rootPath;
      notes=result.notes;
      if(isVisible()){
        showNotes();
        if(noteId) $("historyList").querySelector('[aria-current=true]')?.scrollIntoView({block:"nearest"});
      }
    }catch(err){
      $("historyError").textContent="读取历史失败 · "+err.message;
      if(!rootPath) $("storagePath").textContent="无法读取保存目录，请检查本机服务";
    }
  }
  async function openFolder(id){
    const error=isVisible() ? $("historyError") : $("error");
    error.textContent="";
    try{await historyRequest(id?"/"+id+"/open":"/open","{}");}
    catch(err){error.textContent=err.message+"，可复制路径打开。";}
  }
  $("openRoot").onclick=()=>openFolder();
  $("openNote").onclick=()=>openFolder(selectedId);
  $("readHistory").onclick=async()=>{
    const id=selectedId;
    $("readHistory").disabled=true;
    $("historyError").textContent="";
    try{
      const data=await historyRequest("/"+id+"/record");
      if(id===selectedId && isVisible()) NoteReader.live(data,"/api/history/"+id+"/");
    }catch(err){$("historyError").textContent="无法打开笔记 · "+err.message;}
    finally{$("readHistory").disabled=false;}
  };
  $("historySearch").oninput=showNotes;
  $("reloadHistory").onclick=()=>loadHistory();
  return loadHistory;
}
