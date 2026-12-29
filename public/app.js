const $ = (s) => document.querySelector(s);
let liveNotes = [], projects = [], current = null, filter = "all", source = "file";

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}
function statusLabel(p) { return p.processing?.partial ? "章节提纲" : p.status === "completed" ? "已完成" : p.status === "failed" ? "处理失败" : "处理中"; }
function size(bytes) {
  const unit = Math.min(3,Math.floor(Math.log2(Math.max(bytes,1))/10));
  return (bytes/1024**unit).toFixed(unit?1:0)+" "+["B","KiB","MiB","GiB"][unit];
}
$("#search").oninput=renderProjects;
function liveCard(note) {
  const title=escapeHtml(note.title);
  const details=[Number(note.shots)||0,"张截图 ·",Number(note.memos)||0,"条随记"].join(" ");
  return `<button type="button" class="project-card live-card" data-live-id="${escapeHtml(note.id)}">
    <span class="card-top">
      <span><span class="card-title" title="${title}">${title}</span>
        <span class="card-date">实时记录 · ${formatDate(note.updatedAt)}</span></span>
      <span class="pill ${note.complete?"completed":"pending"}">${note.complete?"已结束":"未结束"}</span>
    </span>
    <span class="card-bottom"><span>${details}${note.edited?" · 有整理稿":""}</span><span>查看笔记 →</span></span>
  </button>`;
}
const liveSuggestion='<span class="live-suggestion">若网页能播放，可使用<a href="/live.html">实时记录</a></span>';
function showLinkError(box,message,suggest=true) {
  box.textContent=message;
  if(suggest) box.insertAdjacentHTML("beforeend",liveSuggestion);
}
function renderProjects() {
  const grid = $("#project-grid"), empty = $("#empty-state");
  const term=$("#search").value.trim().toLowerCase();
  const records = projects.concat(liveNotes);
  const visible = records.filter(p=>{
    if(!p.title.toLowerCase().includes(term)) return false;
    if(filter==="live") return p.live;
    if(filter==="processing") return ["processing","queued"].includes(p.status);
    return filter==="all" || p.status===filter;
  }).sort((a,b)=>new Date(b.updatedAt)-new Date(a.updatedAt));
  $("#project-count").textContent = records.length;
  const bytes=projects.reduce((sum,p)=>sum+(p.mediaOwner===p.id?p.bytes:0),0);
  $("#storage").textContent=visible.length+" 条记录 · 视频项目占用 "+size(bytes);
  $("#empty-state h3").textContent=records.length?"没有匹配的记录":"还没有记录";
  $("#empty-state p").textContent=records.length?"试试其他关键词或筛选条件。":"导入视频、粘贴链接或开始实时记录。";
  grid.innerHTML = visible.map(p => {
    if(p.live) return liveCard(p);
    const progress = p.processing?.progress || 0;
    const title=escapeHtml(p.title);
    const failed=p.status==="failed",partial=p.processing?.partial;
    const linkFailure=(failed || partial) && (p.sourceType==="url" || p.platform);
    const unsupported=failed && p.platform && !["B 站","抖音","YouTube"].includes(p.platform);
    const hint=unsupported?"此平台已停止链接提取":p.processing?.message || "等待处理";
    return `<article class="project-card" data-id="${p.id}">
      <div><div class="card-top">
        <div><div class="card-title" title="${title}">${title}</div><div class="card-date">${formatDate(p.updatedAt)} · ${escapeHtml(p.platform || size(p.bytes))}</div></div>
        <div class="card-controls"><span class="pill ${p.status}">${statusLabel(p)}</span>${failed||p.status==="completed"?'<button class="delete-project">删除</button>':""}</div>
      </div><div class="card-progress"><span style="width:${progress}%"></span></div></div>
      <div class="card-bottom"><span>${escapeHtml(hint)}
        ${!unsupported && (failed||partial)?'<button class="text-button retry">重试</button>':""}
        ${partial||(p.platform&&failed)?'<button class="text-button supplement">补字幕</button> <button class="text-button attach-media">补音视频</button>':""}
        ${linkFailure?liveSuggestion:""}
      </span><span>${p.duration ? time(p.duration) : "--:--"}</span></div></article>`;
  }).join("");
  grid.style.display = visible.length ? "grid" : "none"; empty.style.display = visible.length ? "none" : "block";
  grid.querySelectorAll(".project-card").forEach(card => card.onclick = async e => {
    try {
      if (card.dataset.liveId) return showView("history",card.dataset.liveId);
      if (e.target.closest(".live-suggestion")) return;
      if (e.target.matches(".supplement,.attach-media")) {
        const isMedia=e.target.matches(".attach-media");
        const input=document.createElement("input");
        input.type="file";
        input.accept=isMedia?".mp4,.mkv,.webm,.m4a,.mp3,.flac,.wav,.ogg,.aac":".srt,.vtt,.bcc,.json";
        input.onchange=async()=>{
          try {
            const file=input.files[0];
            if(!file) return;
            if (isMedia) {
              if (file.size>2*1024**3) throw Error("文件不能超过 2 GiB");
              if (!confirm("请确认文件与原视频或所选分集对应。将优先读取内置字幕，否则尝试语音转写。处理后删除临时副本，不调用云端 AI。")) return;
              toast("正在上传本地文件");
              await api("/api/projects/"+card.dataset.id+"/supplement",{method:"PUT",body:file});
              filter="all";
              $('[data-filter="all"]').click();
              await loadProjects();
              return;
            }
            await api("/api/projects/"+card.dataset.id+"/subtitle",{method:"PUT",body:file});
            await loadProjects();
            await openProject(card.dataset.id);
          } catch(err) {toast(err.message);}
        };
        input.click();
      } else if (e.target.matches(".delete-project")) {
        const project=projects.find(p=>p.id===card.dataset.id);
        if (!confirm("删除「"+project.title+"」及其笔记？未被其他项目使用的视频副本和截图也会删除，无法撤销。")) return;
        if (current?.id===project.id) {
          $("#player").removeAttribute("src");
          $("#player").load();
          current=null;
        }
        const result=await api("/api/projects/"+project.id,{method:"DELETE"});
        await loadProjects();
        toast(result.remaining?"记录已删除，部分媒体文件未能清理":"已删除记录");
      } else if (e.target.matches(".retry")) { await api(`/api/projects/${card.dataset.id}/retry`,{method:"POST"}); await loadProjects(); }
      else await openProject(card.dataset.id);
    } catch(err) {toast(err.message);}
  });
}
function escapeHtml(v = "") { return String(v).replace(/[&<>"']/g, x => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[x])); }
function formatDate(v) { return v ? new Date(v).toLocaleDateString("zh-CN", { month:"short", day:"numeric" }) : ""; }
function time(s) { const n = Math.floor(Number(s) || 0); return `${String(Math.floor(n/60)).padStart(2,"0")}:${String(n%60).padStart(2,"0")}`; }
// History reads local metadata files. Keep them outside the video progress poll.
let liveRequest=0;
async function refreshLiveNotes(){
  const request=++liveRequest;
  try{
    const {notes}=await historyRequest();
    if(request!==liveRequest) return;
    liveNotes=notes.map(n=>({...n,live:true,updatedAt:n.updated,status:n.complete?"completed":"unfinished"}));
    renderProjects();
  }catch(err){
    if(request===liveRequest) toast("读取实时记录失败 · "+err.message);
  }
}
window.addEventListener("pageshow",()=>refreshLiveNotes());
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden && !$("#library-view").classList.contains("hidden")) refreshLiveNotes();
});
let timer;
async function loadProjects() {
  clearTimeout(timer);
  projects = await api("/api/projects");
  renderProjects();
  clearTimeout(timer);
  if (projects.some(p=>["queued","processing"].includes(p.status))) timer=setTimeout(()=>loadProjects().catch(e=>toast(e.message)),1200);
}
const loadHistory=createHistoryBrowser({
  onCollect:id=>personalNotes.collect("history:"+id),
  isVisible:()=>!$("#history-view").classList.contains("hidden")
});
function showView(name,noteId) {
  if(name==="notes") personalNotes.open(noteId==="create");
  else personalNotes.exitFocus();
  if(name!=="editor") $("#player").pause();
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  $(`#${name}-view`).classList.remove("hidden");
  $("#page-title").textContent = document.querySelector('.nav-item[data-view="'+name+'"]')?.title || "笔记编辑";
  $(".library-tools").hidden = name !== "library";
  if(name==="history") loadHistory(noteId);
  if(name==="library") refreshLiveNotes();
  window.scrollTo(0,0);
  document.querySelectorAll(".nav-item").forEach(n => n.classList.toggle("active", n.dataset.view === name));
}
async function openProject(projectId) {
  current = await api(`/api/projects/${projectId}`);
  if (!current.note) { showView("library"); return; }
  $("#player").hidden=!current.mime;
  if(current.mime) $("#player").src = `/api/projects/${current.id}/media`;
  else $("#player").removeAttribute("src");
  $("#original").hidden=!current.platform;
  $("#keyframes").parentElement.hidden=!!current.platform;
  if(current.platform) {
    $("#original").href=current.sourceUrl;
    $("#cover").hidden=!current.thumbnail;
    if(current.thumbnail) {
      $("#cover").onerror=()=>$("#cover").hidden=true;
      $("#cover").src=current.thumbnail;
    }
  }
  $("#result").textContent = current.processing.message;
  dirty=false;
  renderEditor(); showView("editor");
}
function renderEditor() {
  const p = current, n = p.note || {};
  $("#editor-status").textContent = statusLabel(p); $("#editor-status").className = `pill ${p.status}`;
  $("#editor-source").textContent = p.sourceType === "url" ? new URL(p.sourceUrl).hostname : "本地视频";
  $("#note-title").value = n.title || p.title;
  $("#note-summary").value = n.summary || "";
  $("#info-language").textContent = ({auto:"自动识别",zh:"中文",en:"英文",off:"跳过"})[p.language] || "自动识别";
  $(".draft-tools").hidden=!p.transcript?.length;
  $("#sub-title").textContent=p.transcriptSource || "原始字幕";
  $("#export-srt").hidden=!p.transcript?.length;
  $("#info-duration").textContent = p.duration ? time(p.duration) : "--:--";
  $("#info-segments").textContent = p.transcript?.length || 0;
  $("#chapters").innerHTML = (n.chapters || []).map((c, i) => `<div class="chapter" data-index="${i}"><div class="chapter-head"><button class="chapter-time text-button" data-time="${Number(c.startTime)}" title="回看本章" aria-label="回看本章">▶</button><input value="${escapeAttr(c.title)}"><button class="remove" data-remove="${i}">删除</button></div><textarea>${escapeHtml(c.summary || "")}</textarea>${(c.points || []).map((point, j) => `<div class="point"><span>•</span><input value="${escapeAttr(point)}"><button class="remove" data-point="${i},${j}">×</button></div>`).join("")}<button class="text-button add-point" data-chapter="${i}">＋ 添加要点</button></div>`).join("");
  $("#concepts").innerHTML = (n.concepts || []).map(x => `<span class="tag">${escapeHtml(x)}</span>`).join("");
  $("#actions").innerHTML = (n.actionItems || []).map((x, i) => `<div class="action-row"><input data-action="${i}" value="${escapeAttr(x)}"><button class="remove" data-action-remove="${i}">×</button></div>`).join("");
  $("#keyframes").innerHTML = (p.keyframes || []).map(k => `<button class="preview" data-time="${Number(k.timestamp)}"><img src="/api/projects/${p.id}/media/${Number(k.index)}">${time(k.timestamp)}</button>`).join("") || `<p class="muted">暂无关键帧预览</p>`;
  $("#transcript").innerHTML = (p.transcript || []).map(s => `<div class="transcript-line" data-time="${Number(s.startTime)}"><time>${time(s.startTime)}</time>${escapeHtml(s.text)}</div>`).join("") || `<p class="muted">暂无字幕</p>`;
  $("#chapters").querySelectorAll("[data-remove]").forEach(b => b.onclick = () => { collectNote(); dirty=true; current.note.chapters.splice(Number(b.dataset.remove), 1); renderEditor(); });
  $("#chapters").querySelectorAll("[data-point]").forEach(b => b.onclick = () => { collectNote(); dirty=true; const [i,j] = b.dataset.point.split(",").map(Number); current.note.chapters[i].points.splice(j,1); renderEditor(); });
  $("#chapters").querySelectorAll(".add-point").forEach(b => b.onclick = () => { collectNote(); dirty=true; current.note.chapters[Number(b.dataset.chapter)].points.push("新的关键要点"); renderEditor(); });
  $("#actions").querySelectorAll("[data-action-remove]").forEach(b => b.onclick = () => { collectNote(); dirty=true; current.note.actionItems.splice(Number(b.dataset.actionRemove),1); renderEditor(); });
}
function collectNote() {
  const n = current.note;
  n.title = $("#note-title").value.trim() || "未命名视频"; n.summary = $("#note-summary").value;
  document.querySelectorAll(".chapter").forEach((el, i) => { const inputs = el.querySelectorAll("input"); const textareas = el.querySelectorAll("textarea"); n.chapters[i].title = inputs[0].value; n.chapters[i].summary = textareas[0].value; n.chapters[i].points = [...el.querySelectorAll(".point input")].map(x => x.value); });
  n.actionItems = [...$("#actions").querySelectorAll("input[data-action]")].map(x => x.value);
  current.title = n.title;
}
let dirty=false;
$("#editor-view").oninput=e=>{if(e.target.matches("input,textarea")) dirty=true;};
$("#editor-view").addEventListener("click",e=>{
  const el=e.target.closest("[data-time]");
  if(!el) return;
  if(current.platform) {
    const url=new URL(current.sourceUrl);
    url.searchParams.set("t",Math.floor(Number(el.dataset.time)));
    window.open(url,"_blank","noopener,noreferrer");
  } else $("#player").currentTime=Number(el.dataset.time);
});
$("#add-chapter").onclick=()=>{
  collectNote();
  current.note.chapters.push({title:"新章节",startTime:$("#player").currentTime,summary:"",points:[]});
  dirty=true;
  renderEditor();
};
async function saveNote() {
  collectNote();
  const project=current;
  const body=JSON.stringify(project.note);
  await api("/api/projects/"+project.id+"/note",{method:"PUT",headers:{"Content-Type":"application/json"},body});
  if(current===project) {collectNote();dirty=body!==JSON.stringify(current.note);}
  await loadProjects();
}
window.onbeforeunload=e=>{if(dirty){e.preventDefault();e.returnValue=true;}};
async function leave(callback) {
  try { if(dirty) await saveNote(); if(!dirty) await callback(); }
  catch(e) {toast(e.message);}
}
function toast(message) { const t = document.createElement("div"); t.className = "toast"; t.textContent = message; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }
async function createProject(e) {
  e.preventDefault();
  const submit = $("#new-form .primary");
  submit.disabled=true;
  $("#new-error").textContent="";
  try {
    const data={language:$("#speech-language").value,sourceType:source, title:$("#new-title").value.trim()};
    const sub=$("#sub-file").files[0];
    if(sub) data.subtitle=await sub.text();
    if(source==="file") {
      const file=$("#file-input").files[0];
      if(!file || file.size>2*1024**3) throw Error("请选择不超过 2 GiB 的视频");
      submit.textContent="上传中…";
      data.uploadId=(await api("/api/upload",{method:"POST",body:file})).uploadId;
      data.title ||= file.name;
    } else {
      data.sourceUrl=$("#url-input").value.trim();
      if(!data.sourceUrl) throw Error("请粘贴视频链接、分享文案或输入 BV、av 号");
      submit.textContent="正在提交…";
    }
    await api("/api/projects",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
    $("#new-form").reset();
    clearLinkPreview();
    $("#file-source strong").textContent="选择视频文件";
    $("#search").value="";
    $('[data-filter="all"]').click();
    if(!$("#new-view").classList.contains("hidden")) showView("library");
    await loadProjects();
  } catch(err) {
    showLinkError($("#new-error"),err.message,source==="url" && !!$("#url-input").value.trim());
  }
  finally {submit.disabled=false;submit.textContent="开始处理 →";}
}
function download(format) { leave(()=>location.href="/api/projects/"+current.id+"/export?format="+format); }
async function loadSettings() { const s = await api("/api/settings"); $("#setting-base").value = s.baseUrl || ""; $("#setting-key").value = s.apiKey || ""; $("#setting-model").value = s.model || ""; }
async function saveSettings() { await api("/api/settings", { method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify({baseUrl:$("#setting-base").value,apiKey:$("#setting-key").value,model:$("#setting-model").value}) }); $("#settings-message").textContent = "设置已保存"; }
$("#quick-note").onclick=()=>leave(()=>showView("notes","create"));
document.querySelectorAll(".nav-item").forEach(b => b.onclick = () => leave(async()=> {
  if(!await personalNotes.flush()) return;
  if (b.dataset.view === "live") return location.assign("/live.html");
  showView(b.dataset.view);
  if (b.dataset.view === "settings") await loadSettings();
}));
document.querySelectorAll(".filter").forEach(b => b.onclick = () => { document.querySelectorAll(".filter").forEach(x => x.classList.remove("active")); b.classList.add("active"); filter = b.dataset.filter; renderProjects(); });
$("#empty-new").onclick = () => {
  $('.source-tab[data-source="file"]').click();
  showView("new");
};
function clearNewError() {
  $("#new-error").textContent="";
}
$("#new-form").addEventListener("input",clearNewError);
document.querySelectorAll(".source-tab").forEach(b => b.onclick = () => {
  clearNewError();
  source = b.dataset.source;
  $("#url-input").disabled = source !== "url";
  document.querySelectorAll(".source-tab").forEach(x => x.classList.toggle("active", x === b));
  $("#file-source").classList.toggle("hidden", source !== "file");
  $("#url-source").classList.toggle("hidden", source !== "url");
});
$("#new-form").onsubmit = createProject; $("#back-library").onclick = () => leave(()=>showView("library")); $("#save-note").onclick = ()=>saveNote().then(()=>toast("修改已保存")).catch(e=>toast(e.message)); $("#export-md").onclick = () => download("md"); $("#export-txt").onclick = () => download("txt"); $("#save-settings").onclick = saveSettings;
function escapeAttr(v = "") { return escapeHtml(v).replace(/`/g, "&#96;"); }
loadProjects();


$("#file-input").onchange=e=>$("#file-source strong").textContent=e.target.files[0]?.name || "选择视频文件";
$("#cancel-new").onclick=()=>showView("library");
$('.source-tab[data-source="url"]').click();




$("#export-srt").onclick=()=>download("srt");
api("/api/speech").then(({available})=>{
  $("#speech-state").textContent=available ? "本地转写已就绪，长视频需要更多时间。" : "本机未配置转写，仍可导入字幕。";
  if (!available) {
    $("#speech-language").querySelector('[value="off"]').defaultSelected=true;
    $("#speech-language").disabled=true;
  }
}).catch(()=>$("#speech-state").textContent="无法查询转写状态，请刷新页面。");



let highlighted;
$("#player").ontimeupdate=()=>{
  const t=$("#player").currentTime, segments=current?.transcript;
  if (!segments?.length) return;
  let left=0,right=segments.length;
  while(left<right) {
    const mid=(left+right)>>1;
    if(segments[mid].startTime<=t) left=mid+1;
    else right=mid;
  }
  const box=$("#transcript");
  const line=left && t<segments[left-1].endTime ? box.children[left-1] : null;
  if(line===highlighted) return;
  highlighted?.classList.remove("playing");
  highlighted=line;
  if(line) {
    line.classList.add("playing");
    const offset=line.getBoundingClientRect().top-box.getBoundingClientRect().top;
    if(offset<0 || offset+line.offsetHeight>box.clientHeight) box.scrollTop+=offset-box.clientHeight/3;
  }
};
let draft;
function previewDraft(result,heading) {
  draft=result;
  $("#draft-preview h2").textContent=heading;
  NoteReader.projectBody($("#draft-body"),draft);
  $("#draft-body").scrollTop=0;
  $("#draft-preview").showModal();
}
$("#collect-project").onclick=()=>leave(()=>personalNotes.collect("project:"+current.id));
$("#read-note").onclick=()=>{
  collectNote();
  NoteReader.project(current.note);
};
$("#read-md").onclick=()=>$("#md-file").click();
$("#md-file").onchange=async e=>{
  const file=e.target.files[0];
  e.target.value="";
  try {await NoteReader.file(file);} catch(error){toast(error.message);}
};
$("#extract").onclick=()=>{
  collectNote();
  previewDraft(excerptNote(current.note,current.transcript),"本地字幕摘录预览");
};
$("#draft").onclick=async()=>{
  if (!confirm("将标题和字幕发送至设置中的 AI 接口生成草稿，可能产生费用。继续吗？")) return;
  const project=current,button=$("#draft");
  button.disabled=true;
  button.textContent="正在生成…";
  try {
    const result=await api("/api/projects/"+project.id+"/draft",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({template:$("#template").value})
    });
    if (current!==project || $("#editor-view").classList.contains("hidden")) return;
    previewDraft(result,"AI 草稿预览");
  } catch(e) {toast(e.message);}
  finally {button.disabled=false;button.textContent="生成 AI 草稿";}
};
$("#discard").onclick=()=>$("#draft-preview").close();
$("#apply").onclick=()=>{
  current.note=draft;
  dirty=true;
  renderEditor();
  $("#draft-preview").close();
  toast("已替换草稿，离开编辑页时会自动保存");
};



let linkPreview;
function clearLinkPreview() {
  linkPreview=null;
  $("#link-info").replaceChildren();
}
function updatePreviewAction() {
  const line=$("#link-info .preview-action");
  if (!line) return;
  const off=$("#speech-language").value==="off";
  let message="";
  if ($("#sub-file").files.length) message="优先使用所选字幕";
  else if (linkPreview.track) message="字幕 "+linkPreview.track.code;
  else if (linkPreview.name==="抖音" && !linkPreview.warning)
    message=off?"请启用本地转写或选择配套字幕":"将在本机转写，处理后删除临时视频";
  else if (linkPreview.name==="B 站" && !off) message="开始处理后将尝试本地语音转写";
  else if (!linkPreview.warning) message="未发现字幕";
  line.textContent=message;
}
function showLinkPreview(info) {
  const box=$("#link-info");
  if (info.name==="视频直链") {
    box.textContent="直链将在开始处理后验证格式和时长。";
    return;
  }
  linkPreview=info;
  const meta=[info.name,info.duration?time(info.duration):"",info.chapterCount?info.chapterCount+" 个章节":""];
  box.innerHTML='<div class="link-preview"><div><span></span><strong></strong><small class="preview-action"></small></div></div>';
  const card=box.firstElementChild, details=card.firstElementChild;
  details.querySelector("span").textContent=meta.filter(Boolean).join(" · ");
  details.querySelector("strong").textContent=info.title || "";
  updatePreviewAction();
  if (info.warning) {
    const warning=document.createElement("small");
    showLinkError(warning,info.warning);
    details.append(warning);
  }
  if (info.thumbnail) {
    const img=document.createElement("img");
    img.referrerPolicy="no-referrer";
    img.alt="";
    img.onload=()=>card.prepend(img);
    img.src=info.thumbnail;
  }
}
$("#url-input").oninput=clearLinkPreview;
// 单行输入框会直接删掉换行，粘贴多行分享文案时先保留链接与后文的边界。
$("#url-input").onpaste=e=>{
  const text=e.clipboardData?.getData("text/plain");
  if (!text || !/[\r\n]/.test(text)) return;
  e.preventDefault();
  e.target.setRangeText(text.replace(/[\r\n]+/g," "),e.target.selectionStart,e.target.selectionEnd,"end");
  e.target.dispatchEvent(new Event("input",{bubbles:true}));
};
$("#speech-language").onchange=updatePreviewAction;
$("#sub-file").onchange=updatePreviewAction;
$("#parse-link").onclick=async()=>{
  const button=$("#parse-link"),box=$("#link-info"),url=$("#url-input").value.trim();
  clearLinkPreview();
  if (!url) {box.textContent="请先粘贴链接";return;}
  button.disabled=true;
  box.textContent="正在解析…";
  try {
    const info=await api("/api/preview",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({url,language:$("#speech-language").value})});
    if(url!==$("#url-input").value.trim()) return;
    showLinkPreview(info);
  } catch(e) {if(url===$("#url-input").value.trim()) showLinkError(box,e.message);}
  finally {button.disabled=false;}
};
