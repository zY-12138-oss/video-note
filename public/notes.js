const personalNotes=(()=>{
  const el=name=>document.getElementById("book-"+name);
  const scope=el("scope"), search=el("search"), items=el("items"), status=el("status");
  const title=el("title"), body=el("text"), folder=el("folder"), render=el("render");
  let notes=[], active, loading, pending=false, saving, timer;
  const label=n=>n.title.trim()||"无标题笔记";
  const T=NoteTools,rich=el("rich"),tags=el("tags");
  let books=[],richMode=true;
  const tagList=n=>(n.tags||"").split(/[,，\s]+/).filter(Boolean);
  const currentBook=()=>scope.value.startsWith("folder:")?scope.value.slice(7):"";
  const bookOptions=()=>[["","未分类"],...books.map(f=>[f,f])];
  const plain=text=>text.replace(/^\[shot-\d+\]: .*$/gm,"").replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g,"〔图片〕")
    .replace(/^#{1,6} +/gm,"").replace(/\*\*|\[\[|\]\]/g,"").trim();

  const menu=el("menu"),commands=[...menu.querySelectorAll("button")];
  let trigger;
  function showMenu(from,button,event){
    if(menu.matches(":popover-open")) menu.hidePopover();
    trigger=button;
    menu.dataset.target=from;
    el("menu-name").textContent=from;
    el("menu-name").title=from;
    button.setAttribute("aria-expanded","true");
    const rect=button.getBoundingClientRect();
    const x=event?.clientX ?? rect.left, y=event?.clientY ?? rect.bottom;
    menu.showPopover();
    menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+"px";
    menu.style.top=Math.max(8,y+menu.offsetHeight+8<=innerHeight?y:(event?y:rect.top)-menu.offsetHeight)+"px";
    commands[0].focus({preventScroll:true});
  }
  menu.onbeforetoggle=e=>{
    if(e.newState==="closed") trigger?.setAttribute("aria-expanded","false");
  };
  menu.onkeydown=e=>{
    const i=commands.indexOf(document.activeElement);
    const next={ArrowDown:(i+1)%commands.length,ArrowUp:(i+commands.length-1)%commands.length,Home:0,End:commands.length-1};
    if(Object.hasOwn(next,e.key)){
      e.preventDefault();
      commands[next[e.key]].focus();
    }else if(e.key==="Escape" || e.key==="Tab"){
      if(e.key==="Escape") e.preventDefault();
      menu.hidePopover();
      trigger?.focus({preventScroll:true});
    }
  };
  menu.onclick=e=>{
    const action=e.target.closest("button")?.id;
    if(!action) return;
    const from=menu.dataset.target;
    menu.hidePopover();
    if(action==="book-menu-new") create(from);
    if(action==="book-menu-child") addNotebook(from);
    if(action==="book-menu-import") collect("",false,from);
    if(action==="book-rename") renameNotebook(from);
  };
  const dismissMenu=()=>{if(menu.matches(":popover-open")) menu.hidePopover()};
  window.addEventListener("resize",dismissMenu);
  window.addEventListener("blur",dismissMenu);
  window.addEventListener("scroll",e=>{if(!menu.contains(e.target)) dismissMenu()},true);

  function filters(value=scope.value){
    const previous=folder.value;
    scope.replaceChildren(new Option("全部笔记","all"),new Option("我的收藏","star"),
      new Option("回收站","trash"),new Option("未分类","folder:"));
    folder.replaceChildren(...bookOptions().map(([id,name])=>new Option(name,id)));
    folder.value=previous;
    const tree=el("tree");
    tree.replaceChildren();
    for(const f of books){
      scope.add(new Option("笔记本 · "+f,"folder:"+f));
      const btn=document.createElement("button");
      btn.title=f;
      btn.dataset.folder=f;
      btn.style.paddingLeft=Math.min(60,8+14*(f.split("/").length-1))+"px";
      btn.textContent="▤  "+f.split("/").pop()+"  ·  "+notes.filter(n=>!n.trashed && n.folder===f).length;
      btn.onclick=()=>{scope.value="folder:"+f;search.value="";scope.onchange()};
      const row=document.createElement("div"),more=document.createElement("button");
      row.className="book-branch";
      more.className="book-more";
      more.textContent="···";
      more.title="笔记本操作";
      more.setAttribute("aria-label",f+" 的操作");
      more.setAttribute("aria-haspopup","menu");
      more.setAttribute("aria-controls","book-menu");
      more.setAttribute("aria-expanded","false");
      more.onclick=()=>showMenu(f,more);
      row.oncontextmenu=e=>{
        e.preventDefault();
        showMenu(f,more,e.clientX||e.clientY?e:null);
      };
      row.onkeydown=e=>{
        if(e.key==="ContextMenu" || (e.shiftKey && e.key==="F10")){
          e.preventDefault();
          showMenu(f,more);
        }
      };
      row.append(btn,more);
      tree.append(row);
    }
    for(const tag of new Set(notes.filter(n=>!n.trashed).flatMap(tagList))) scope.add(new Option("# "+tag,"tag:"+tag));
    scope.value=value;
    if(scope.selectedIndex<0) scope.value="all";
  }
  function list(){
    const key=search.value.trim().toLowerCase(), mode=scope.value;
    const rows=notes.filter(n=>n.trashed===(mode==="trash") &&
      (mode!=="star" || n.favorite) && (!mode.startsWith("folder:") || n.folder===mode.slice(7)) &&
      (!mode.startsWith("tag:") || tagList(n).includes(mode.slice(4))) &&
      (!key || n.title.toLowerCase().includes(key) || n.content.toLowerCase().includes(key) || (n.tags||"").toLowerCase().includes(key)));
    for(const b of el("tree").querySelectorAll("[data-folder]")) b.setAttribute("aria-current",String(b.dataset.folder===currentBook()));
    el("heading").textContent=(scope.selectedOptions[0]?.textContent||"全部笔记")+" · "+rows.length;
    rows.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    items.replaceChildren();
    for(const n of rows){
      const btn=document.createElement("button");
      btn.setAttribute("aria-current",String(n===active));
      for(const [tag,text] of [["strong",(n.favorite?"★ ":"")+(n.source?"▷ ":"")+label(n)],
        ["span",plain(n.content.slice(0,400)).slice(0,100)||"暂无正文"],
        ["small",new Date(n.updatedAt).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})+" · "+(n.folder||"未分类")]]){
        const line=document.createElement(tag);
        line.textContent=text;
        btn.append(line);
      }
      btn.onclick=async()=>{if(await flush()) select(n)};
      items.append(btn);
    }
    if(!rows.length) items.textContent=mode==="trash"?"回收站为空":notes.length?"没有匹配的笔记":"还没有笔记";
    return rows;
  }
  function preview(on){
    body.hidden=on||richMode;
    rich.hidden=on||!richMode;
    el("preview").setAttribute("aria-pressed",String(on));
    el("mode").setAttribute("aria-pressed",String(!on && richMode));
    el("markdown").setAttribute("aria-pressed",String(!on && !richMode));
    el("tools").hidden=on;
    el("template").hidden=on;
    el("ai").hidden=on;
    render.hidden=!on;
    render.replaceChildren();
    if(on){
      NoteReader.rich(render,body.value||"暂无正文");
      if(!active.trashed) linkify();
    }
    render.scrollTop=0;
  }
  function details(){
    el("star").textContent=active.favorite?"★ 已收藏":"☆ 收藏";
    el("count").textContent=plain(body.value).replace(/\s/g,"").length+" 字";
  }
  function select(n){
    active=n;
    list();
    el("empty").hidden=!!n;
    el("page").hidden=!n;
    el("start").hidden=scope.value==="trash";
    if(!n){
      exitFocus();
      if(scope.value==="trash"){
        el("empty").querySelector("h2").textContent=search.value.trim()?"没有匹配的笔记":"回收站为空";
        el("empty").querySelector("p").textContent="移入回收站的笔记可以恢复，也可以彻底删除。";
        return;
      }
      const name=currentBook();
      el("empty").querySelector("h2").textContent=name||"写下第一个想法";
      el("empty").querySelector("p").textContent=name?"在这里新建笔记，或收录已有的视频笔记。":"无需导入视频，笔记会自动保存在本机。";
      return;
    }
    title.value=n.title;
    body.value=n.content;
    folder.value=n.folder;
    tags.value=n.tags||"";
    title.readOnly=tags.readOnly=folder.disabled=n.trashed;
    for(const name of ["views","source","map"]) el(name).hidden=n.trashed;
    el("open").hidden=!n.source;
    el("source").textContent=n.source?"更改关联":"关联视频";
    richMode=true;
    rich.replaceChildren();
    el("star").hidden=n.trashed;
    el("trash").textContent=n.trashed?"恢复":"移入回收站";
    el("purge").hidden=!n.trashed;
    status.textContent=n.trashed?"回收站 · 只读":"已保存到本机";
    status.disabled=n.trashed;
    preview(n.trashed || !!n.content.trim());
    rich.scrollTop=0;
    body.scrollTop=0;
    details();
  }
  async function save(){
    while(pending){
      const snapshot=JSON.stringify(active);
      status.textContent="保存中…";
      try{
        const result=await api("/api/notes",{method:"PUT",headers:{"Content-Type":"application/json"},body:snapshot});
        pending=snapshot!==JSON.stringify(active);
        Object.assign(active,result);
        status.textContent="已保存到本机";
        filters();
        list();
      }catch(e){
        status.textContent="未保存 · 点击重试";
        toast(e.message);
        return false;
      }
    }
    return true;
  }
  function flush(){
    clearTimeout(timer);
    if(!saving) saving=save().finally(()=>saving=null);
    return saving;
  }
  function changed(){
    Object.assign(active,{title:title.value,content:body.value,folder:folder.value.trim(),tags:tags.value});
    details();
    pending=true;
    status.textContent="待保存";
    clearTimeout(timer);
    timer=setTimeout(flush,400);
  }
  async function create(f=currentBook(),data={}){
    if(!await flush()) return;
    search.value="";
    filters(f?"folder:"+f:"all");
    const n={id:crypto.randomUUID(),revision:0,title:"",content:"",folder:f,
      favorite:false,trashed:false,updatedAt:new Date().toISOString(),...data};
    notes.unshift(n);
    select(n);
    if(render.hidden) title.focus();
    changed();
  }
  async function open(fresh){
    if(!loading){
      el("new").disabled=el("start").disabled=scope.disabled=search.disabled=true;
      loading=Promise.all([api("/api/notes"),api("/api/notebooks")]).then(([data,names])=>{
        books=names;
        notes=data;
        filters();
        select(list()[0]);
        return true;
      }).catch(e=>{
        loading=null;
        items.textContent="加载失败，点击「我的笔记」重试";
        toast(e.message);
        return false;
      });
    }
    if(!await loading) return;
    el("new").disabled=el("start").disabled=scope.disabled=search.disabled=false;
    if(fresh) await create("");
  }
  el("new").onclick=el("start").onclick=()=>create();
  scope.onchange=async()=>{if(await flush()) select(list()[0])};
  search.oninput=list;
  title.oninput=body.oninput=tags.oninput=changed;
  folder.onchange=async()=>{
    const dest=folder.value;
    changed();
    if(await flush()){search.value="";filters("folder:"+dest);list()}
  };
  title.onkeydown=e=>{if(e.key==="Enter" && !e.isComposing && render.hidden) (richMode?rich:body).focus()};
  status.onclick=flush;
  el("star").onclick=()=>{active.favorite=!active.favorite; changed(); flush()};
  el("trash").onclick=async()=>{
    const n=active;
    if(!await flush() || active!==n) return;
    el("trash").disabled=true;
    n.trashed=!n.trashed;
    pending=true;
    if(await flush()){
      if(!n.trashed){search.value=""; filters(n.folder?"folder:"+n.folder:"all")}
      select(n.trashed?list()[0]:n);
    }else{
      n.trashed=!n.trashed;
      status.disabled=false;
    }
    el("trash").disabled=false;
  };
  el("purge").onclick=()=>{
    const n=active;
    if(!n?.trashed || pending) return;
    T.modal("彻底删除笔记？","彻底删除",async()=>{
      await api("/api/notes",{method:"DELETE",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({id:n.id,revision:n.revision})});
      notes=notes.filter(item=>item.id!==n.id);
      filters("trash");
      select(list()[0]);
      toast("笔记已彻底删除");
    },true);
    T.message("将永久删除「"+label(n)+"」及其本地笔记备份，删除后无法恢复。原视频和历史记录会保留。");
  };
  function switchView(target){
    const current=render.hidden ? (richMode?rich:body) : render;
    if(current===target || active.trashed) return;
    const progress=current.scrollTop/Math.max(1,current.scrollHeight-current.clientHeight);
    if(target!==render) richMode=target===rich;
    if(target===rich) T.rich(rich,body.value);
    preview(target===render);
    if(target!==render) target.focus({preventScroll:true});
    target.scrollTop=progress*(target.scrollHeight-target.clientHeight);
  }
  el("preview").onclick=()=>switchView(render);
  el("mode").onclick=()=>switchView(rich);
  el("markdown").onclick=()=>switchView(body);
  function exitFocus(){
    document.body.classList.remove("book-focus");
    el("focus").textContent="专注";
  }
  el("focus").onclick=()=>{
    el("focus").textContent=document.body.classList.toggle("book-focus")?"退出专注":"专注";
  };
  el("export").onclick=async()=>{
    const a=document.createElement("a");
    a.download=label(active).replace(/[\\/:*?"<>|]/g,"_")+".md";
    try{
      const text=await T.embed((title.value?"# "+title.value+"\n\n":"")+body.value);
      a.href=URL.createObjectURL(new Blob([text],{type:"text/markdown;charset=utf-8"}));
    }catch(e){return toast(e.message)}
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };

  // Chromium 的 insertText 会把工具栏操作放入原生撤销栈。
  function replaceSelection(text){
    body.focus();
    if(!document.execCommand("insertText",false,text)){
      body.setRangeText(text,body.selectionStart,body.selectionEnd,"end");
      changed();
    }
  }
  function insert(prefix,suffix,placeholder,block){
    const start=body.selectionStart,end=body.selectionEnd;
    const selected=body.value.slice(start,end)||placeholder;
    if(block && start && body.value[start-1]!=="\n") prefix="\n"+prefix;
    if(block && end<body.value.length && body.value[end]!=="\n") suffix+="\n";
    replaceSelection(prefix+selected+suffix);
    body.setSelectionRange(start+prefix.length,start+prefix.length+selected.length);
  }
  const formats=[
    ["H2","## ","","小标题",true],["B","**","**","粗体"],["I","*","*","斜体"],
    ["列表","- ","","列表项",true],["待办","- [ ] ","","待办事项",true],
    ["引用","> ","","引用内容",true],["代码","~~~\n","\n~~~","代码块",true],
    ["表格","| "," | 说明 |\n| --- | --- |\n| 内容 | 内容 |","项目",true],
    ["链接","[","](https://)","链接文字"]
  ];
  for(const [name,...args] of formats){
    const btn=document.createElement("button");
    btn.textContent=name;
    btn.title=args[2];
    btn.onmousedown=e=>e.preventDefault();
    btn.onclick=()=>{
      if(!richMode) return insert(...args);
      rich.focus();
      if(name==="链接") return addLink();
      T.format(name);
    };
    el("tools").append(btn);
  }
  body.onkeydown=e=>{
    if(e.isComposing) return;
    const key=e.key.toLowerCase();
    if((e.ctrlKey||e.metaKey) && ["b","i"].includes(key)){
      e.preventDefault();
      insert(...formats[key==="b"?1:2].slice(1));
    }
    if(key==="enter" && !e.shiftKey && body.selectionStart===body.selectionEnd){
      const line=body.value.slice(0,body.selectionStart).split("\n").pop();
      const match=line.match(/^(\s*[-*] (?:\[[ xX]\] )?)(.*)$/);
      if(!match) return;
      e.preventDefault();
      const pos=body.selectionStart;
      if(match[2]) replaceSelection("\n"+match[1].replace(/\[[xX]\]/,"[ ]"));
      else {
        body.setSelectionRange(pos-line.length,pos);
        replaceSelection("");
      }
    }
  };
  window.addEventListener("keydown",e=>{
    if(e.key==="Escape") exitFocus();
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==="s" && !$("#notes-view").classList.contains("hidden")){
      e.preventDefault();
      flush();
    }
  });
  window.addEventListener("beforeunload",e=>{
    if(pending){flush();e.preventDefault();e.returnValue=true}
  });
  async function renameNotebook(from){
    if(!from || !await flush()) return;
    T.modal("重命名笔记本","保存",async()=>{
      const result=await api("/api/notebooks",{method:"PATCH",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({from,name:name.value})});
      books=result.books;
      notes=result.notes;
      if(currentBook()!==from) search.value="";
      filters("folder:"+result.target);
      const rows=list();
      select(rows.find(n=>n.id===active?.id)||rows[0]);
      toast("笔记本已重命名");
    });
    const name=T.field("新名称",null,from.split("/").pop());
    name.maxLength=80;
    T.message("「"+from+"」下的子笔记本和笔记会一起更新，包括回收站中的笔记。");
    name.focus();
    name.select();
  }
  el("add").onclick=()=>addNotebook(currentBook());
  async function addNotebook(parentBook){
    await open();
    if(!loading || !await flush()) return;
    T.modal("新建笔记本","创建",async()=>{
      const f=[parent.value,name.value.trim()].filter(Boolean).join("/");
      if(!name.value.trim() || name.value.includes("/")) throw Error("请填写名称，层级请用上级笔记本选择");
      if(books.includes(f)) throw Error("同一层级已有该笔记本");
      books=await T.post("/api/notebooks",{name:f});
      filters("folder:"+f);
      search.value="";
      select(list()[0]);
    });
    const parent=T.field("上级笔记本",[["","顶层"],...bookOptions().slice(1)],parentBook);
    const name=T.field("名称");
    name.maxLength=80;
    name.focus();
  }
  async function collect(source="",linkOnly=false,destination=currentBook()){
    try{
      await open();
      if(!loading || !await flush()) return;
      const available=await T.sources();
      if(!available.length && !linkOnly && !source) return toast("暂无可收录记录，请先完成视频分析或实时记录");
      if(source && !available.some(([id])=>id===source)) available.unshift([source,"当前记录"]);
      T.modal(linkOnly?"关联视频":"加入笔记本",linkOnly?"保存关联":"收录副本",async()=>{
        if(linkOnly){
          active.source=video.value;
          changed();
          if(!await flush()) throw Error("未保存关联");
          select(active);
          return;
        }
        if(!video.value) throw Error("请选择一条记录");
        const data=await T.copy(video.value);
        let f=dest.value;
        if(f==="+new"){
          f=name.value.trim();
          if(!f || f.includes("/") || books.includes(f)) throw Error("请输入不重复的顶层笔记本名称");
          books=await T.post("/api/notebooks",{name:f});
          dest.add(new Option(f,f));
          dest.value=f;
          name.parentElement.hidden=true;
        }
        if(new Blob([JSON.stringify(data)]).size>8*1024*1024-4096) throw Error("正文超过本机保存限制，请分段收录");
        await create(f,{...data,title:(data.title||"视频笔记").slice(0,200),source:video.value});
        showView("notes");
        if(await flush()) toast("已收录，原视频笔记保持不变");
      });
      const video=T.field("视频或历史记录",linkOnly?[["","解除关联"],...available]:available,source||undefined);
      if(linkOnly){T.message("只更改回看入口，保留当前笔记正文。");return}
      const dest=T.field("收录到",[...bookOptions().slice(1),["+new","＋ 新建笔记本"],["","未分类"]],destination||books[0]||"+new");
      const name=T.field("新笔记本名称");
      dest.onchange=()=>name.parentElement.hidden=dest.value!=="+new";
      dest.onchange();
      T.message("收录整理内容，保留回看入口。未整理的历史记录仅收录随记和截图。");
    }catch(e){toast(e.message)}
  }
  el("import").onclick=()=>collect();
  el("source").onclick=()=>collect(active.source||"",true);
  el("open").onclick=async()=>{
    if(!await flush()) return;
    const [type,id]=active.source.split(":");
    try{
      if(type==="project") await openProject(id);
      else {
        await historyRequest("/"+id+"/record");
        showView("history",id);
      }
    }catch{toast("来源已移除或暂时不可用，当前笔记仍保留")}
  };
  rich.oninput=()=>{
    body.value=T.toMarkdown(rich);
    changed();
  };
  rich.onchange=e=>{
    if(e.target.type==="checkbox"){
      e.target.toggleAttribute("checked",e.target.checked);
      rich.oninput();
    }
  };
  function append(text){
    body.value=(body.value?body.value+"\n\n":"")+text;
    if(richMode) T.rich(rich,body.value);
    preview(false);
    changed();
  }
  function bookmark(){
    const sel=window.getSelection();
    if(!sel.rangeCount || !rich.contains(sel.anchorNode)) return ()=>rich.focus();
    const range=sel.getRangeAt(0).cloneRange();
    return ()=>{rich.focus();sel.removeAllRanges();sel.addRange(range)};
  }
  function addLink(){
    const restore=bookmark();
    T.modal("插入网页链接","插入",()=>{
      const url=new URL(input.value);
      if(!["https:","http:"].includes(url.protocol)) throw Error("请输入网页地址");
      document.getElementById("book-dialog").close();
      restore();
      if(window.getSelection().isCollapsed) document.execCommand("insertHTML",false,'<a href="'+escapeHtml(url.href)+'">'+escapeHtml(url.href)+'</a>');
      else document.execCommand("createLink",false,url.href);
    });
    const input=T.field("地址");
    input.placeholder="https://";
  }
  function tool(name,click){
    const btn=document.createElement("button");
    btn.textContent=name;
    btn.onmousedown=e=>e.preventDefault();
    btn.onclick=click;
    el("tools").append(btn);
  }
  async function putImage(file){
    const n=active,mode=richMode,restore=bookmark();
    try{
      const url=await T.image(file);
      if(active!==n || n.trashed || !render.hidden || mode!==richMode) return toast("编辑状态已改变，请重新插入");
      if(richMode){
        restore();
        document.execCommand("insertHTML",false,'<img alt="图片" src="'+url+'">');
      }else replaceSelection("![图片]("+url+")");
    }catch(e){toast(e.message)}
  }
  tool("图片",()=>el("file").click());
  el("file").onchange=e=>{
    const file=e.target.files[0];
    if(file) putImage(file);
    e.target.value="";
  };
  for(const editor of [body,rich]){
    editor.ondragover=e=>e.preventDefault();
    editor.onpaste=editor.ondrop=e=>{
      const data=e.clipboardData||e.dataTransfer;
      if(!data.files.length && editor===body && e.type==="paste") return;
      e.preventDefault();
      if(data.files.length) return putImage(data.files[0]);
      if(editor===rich) document.execCommand("insertText",false,data.getData("text/plain"));
    };
  }
  el("template").onclick=()=>{
    T.modal("追加笔记模板","追加到末尾",()=>append(T.templates[choice.value]));
    const choice=T.field("选择模板",Object.keys(T.templates).map(t=>[t,t]));
    const preview=T.message("");
    choice.onchange=()=>preview.textContent=T.templates[choice.value];
    choice.onchange();
  };
  el("ai").onmousedown=e=>e.preventDefault();
  el("ai").onclick=()=>{
    const selected=window.getSelection();
    const selection=richMode?(rich.contains(selected.anchorNode)?selected.toString():""):body.value.slice(body.selectionStart,body.selectionEnd);
    const text=(selection.trim()||body.value).replace(/data:image\/[^)\s]+|\/api\/note-images\/[a-f0-9]{64}/g,"〔本地图片〕");
    let suggestion="";
    const area=T.modal("AI 助写","发送并生成",async()=>{
      if(suggestion){append(suggestion);return}
      const result=await T.post("/api/notes/assist",{mode:mode.value,text});
      suggestion=result.content;
      output.textContent=suggestion;
      mode.disabled=true;
      area.closest("form").querySelector(".primary").textContent="追加到笔记";
      return false;
    });
    const mode=T.field("写作任务",[["summary","提炼记录要点"],["polish","润色文字"]]);
    T.message("点击生成将把下方文字发送给设置中的 AI 服务。可先选中部分正文。");
    const output=T.message(text);
  };
  const wiki=/\[\[([^\]\n]+)\]\]/g;
  function resolve(ref,from){
    const hits=notes.filter(n=>!n.trashed && (n.title.trim()===ref || n.id===ref));
    return hits.find(n=>n.folder===from.folder)||hits[0];
  }
  async function jump(n){
    if(!n || !await flush()) return;
    search.value="";
    filters(n.folder?"folder:"+n.folder:"all");
    select(n);
  }
  function linkify(){
    const walker=document.createTreeWalker(render,NodeFilter.SHOW_TEXT);
    const nodes=[];
    while(walker.nextNode()) nodes.push(walker.currentNode);
    for(const node of nodes){
      if(node.parentElement.closest("pre,code,a")) continue;
      let pos=0;
      for(const m of node.data.matchAll(wiki)){
        const ref=m[1].trim(),target=resolve(ref,active);
        const btn=document.createElement("button");
        btn.textContent=target?label(target):ref+" ＋";
        btn.className="wiki";
        btn.onclick=()=>target?jump(target):create(active.folder,{title:ref.slice(0,200)});
        node.before(node.data.slice(pos,m.index),btn);
        pos=m.index+m[0].length;
      }
      if(pos) node.data=node.data.slice(pos);
    }
  }
  tool("双链",()=>{
    const other=notes.filter(n=>n!==active && !n.trashed);
    if(!other.length) return toast("输入 [[标题]] 后在预览中点击即可新建关联笔记");
    const restore=bookmark();
    T.modal("插入笔记链接","插入",()=>{
      const ref=other.find(n=>n.id===choice.value);
      const key=ref.title.trim();
      const text="[["+(key && !key.includes("]") && resolve(key,active)===ref?key:ref.id)+"]]";
      document.getElementById("book-dialog").close();
      if(richMode){restore();document.execCommand("insertText",false,text)}
      else replaceSelection(text);
    });
    const choice=T.field("目标笔记",other.map(n=>[n.id,(n.folder||"未分类")+" / "+label(n)]));
  });
  el("map").onclick=()=>{
    const neighbors=new Map();
    for(const n of notes.filter(n=>!n.trashed)){
      for(const match of n.content.matchAll(wiki)){
        const to=resolve(match[1].trim(),n);
        if(!to || to===n || (n!==active && to!==active)) continue;
        const other=n===active?to:n;
        const arrow=n===active?"→":"←";
        neighbors.set(other,neighbors.has(other)&&neighbors.get(other)!==arrow?"↔":arrow);
      }
    }
    const area=T.modal("笔记关系图","");
    T.message("从「"+label(active)+"」出发，→ 指向其他笔记，← 表示被引用。");
    if(!neighbors.size) return T.message("暂无连接。在正文中输入 [[笔记标题]] 或点击「双链」来创建。");
    const graph=document.createElement("div");
    graph.className="note-graph";
    const center=document.createElement("strong");
    center.textContent=label(active);
    graph.append(center);
    const edges=document.createElement("div");
    graph.append(edges);
    for(const [n,arrow] of neighbors){
      const b=document.createElement("button");
      b.type="button";
      b.textContent=arrow+"  "+label(n);
      b.title=n.folder;
      b.onclick=()=>{area.closest("dialog").close();jump(n)};
      edges.append(b);
    }
    area.append(graph);
  };
  return {open,flush,exitFocus,collect};
})();
