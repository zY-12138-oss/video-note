// Dialogs, offline media and conversion shared by both writing modes.
const NoteTools=(()=>{
  const dialog=document.getElementById("book-dialog"), fields=document.getElementById("book-fields");
  function modal(title,action,submit,danger=false){
    dialog.classList.toggle("danger",danger);
    dialog.querySelector("h2").textContent=title;
    fields.replaceChildren();
    const form=dialog.querySelector("form"),error=dialog.querySelector("p"),ok=form.querySelector(".primary");
    const cancel=form.querySelector(".secondary");
    cancel.onclick=()=>dialog.close();
    cancel.textContent=action?"取消":"关闭";
    ok.textContent=action;
    ok.hidden=!action;
    error.textContent="";
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!action || ok.disabled) return;
      error.textContent="";
      ok.disabled=cancel.disabled=true;
      dialog.oncancel=e=>e.preventDefault();
      try{if(await submit()!==false) dialog.close()}
      catch(err){error.textContent=err.message}
      finally{ok.disabled=cancel.disabled=false;dialog.oncancel=null}
    };
    dialog.showModal();
    return fields;
  }
  function field(label,options,value){
    const line=document.createElement("label");
    line.textContent=label;
    const input=document.createElement(options?"select":"input");
    if(options) for(const [id,name] of options) input.add(new Option(name,id));
    if(value!=null) input.value=value;
    line.append(input);
    fields.append(line);
    return input;
  }
  function message(text){
    const p=document.createElement("div");
    p.textContent=text;
    fields.append(p);
    return p;
  }
  const post=(url,data)=>api(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  async function image(blob){
    if(blob.size>8*1024*1024) throw Error("单张图片最大 8 MiB");
    return (await api("/api/note-images",{method:"POST",body:blob})).url;
  }
  async function blob(url){
    const r=await fetch(url);
    if(!r.ok) throw Error("无法读取图片，请检查来源");
    return r.blob();
  }
  async function embed(md){
    for(const url of new Set(md.match(/\/api\/note-images\/[a-f0-9]{64}/g))){
      const file=await blob(url);
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(file);
      });
      md=md.replaceAll(url,data);
    }
    return md;
  }
  async function sources(){
    const [projects,history]=await Promise.all([api("/api/projects"),historyRequest()]);
    return [...projects.filter(p=>p.status==="completed").map(p=>["project:"+p.id,"视频 · "+p.title]),
      ...history.notes.filter(n=>n.canRestore).map(n=>["history:"+n.id,"历史 · "+n.title+" · "+n.id.slice(0,10)])];
  }
  async function copy(source){
    const [type,id]=source.split(":");
    if(type==="project"){
      const response=await fetch("/api/projects/"+id+"/export?format=md");
      if(!response.ok) throw Error("视频分析尚未完成或项目已删除");
      const md=await response.text();
      return {title:md.split("\n")[0].replace(/^# /,""),content:md.replace(/^.*\n+/,"")};
    }
    const data=await historyRequest("/"+id+"/record");
    const polished=!!data.polished?.length;
    const rows=(polished?data.polished:data.rows).filter(row=>row.image || row.kind || (polished && !row.source && row.text));
    if(!rows.length) throw Error("此记录只有原始转写，请先在历史笔记中完成 AI 整理");
    for(const row of rows){
      if(!row.image) continue;
      if(/^shot-[1-9]\d{0,7}\.jpg$/.test(row.image)) row.image="/api/history/"+id+"/"+row.image;
      else if(!/^data:image\/(?:jpeg|png|webp);base64,/i.test(row.image)) throw Error("截图格式无效");
      row.image=await image(await blob(row.image));
    }
    const content=Handout.text("",rows,polished?data.guide:null,true,true,true).replace(/^# \s*/,"");
    return {title:data.title,content};
  }
  const converter=new TurndownService({headingStyle:"atx",bulletListMarker:"-",codeBlockStyle:"fenced"});
  converter.use(turndownPluginGfm.gfm);
  converter.addRule("plainPre",{
    filter:node=>node.nodeName==="PRE" && node.firstChild?.nodeName!=="CODE",
    replacement:(_,node)=>"\n\n~~~\n"+node.textContent+"\n~~~\n\n"
  });
  converter.addRule("task",{filter:"input",replacement:(_,node)=>node.checked?"[x] ":"[ ] "});
  function toMarkdown(editor){
    return converter.turndown(editor).replace(/\\\[\\\[([^\n]+?)\\\]\\\]/g,"[[$1]]");
  }
  function rich(editor,md){
    editor.replaceChildren();
    NoteReader.rich(editor,md);
    if(editor.firstChild) editor.replaceChildren(...editor.firstChild.childNodes);
    for(const li of editor.querySelectorAll("li")){
      const node=li.firstChild?.nodeName==="P"?li.firstChild.firstChild:li.firstChild;
      if(node?.nodeType!==3 || !/^[☐☑] /.test(node.data)) continue;
      const input=document.createElement("input");
      input.type="checkbox";
      input.checked=node.data.startsWith("☑");
      node.data=node.data.slice(2);
      node.before(input);
    }
  }
  function format(name){
    const cmd=(action,arg)=>document.execCommand(action,false,arg);
    const commands={H2:["formatBlock","h2"],B:["bold"],I:["italic"],列表:["insertUnorderedList"],
      引用:["formatBlock","blockquote"],代码:["formatBlock","pre"],
      待办:["insertHTML",'<ul><li><input type="checkbox">待办事项</li></ul><p><br></p>'],
      表格:["insertHTML","<table><thead><tr><th>项目</th><th>说明</th></tr></thead><tbody><tr><td>内容</td><td>内容</td></tr></tbody></table><p><br></p>"]};
    if(commands[name]) cmd(...commands[name]);
  }
  const templates={
    "课堂笔记":"## 本节目标\n\n## 核心知识\n\n## 例题与思路\n\n## 课后复习\n\n- [ ] 整理疑问",
    "读书笔记":"## 书籍信息\n\n## 原文摘录\n\n> \n\n## 我的理解\n\n## 延伸阅读",
    "每日计划":"## "+new Date().toLocaleDateString("zh-CN")+"\n\n- [ ] 最重要的事\n- [ ] 今日学习\n\n## 今日回顾",
    "视频复盘":"## 一句话总结\n\n## 关键时间点\n\n## 我的思考\n\n## 下一步\n\n- [ ] 实践"
  };
  return {modal,field,message,post,image,embed,sources,copy,toMarkdown,rich,format,templates};
})();
