// All notes stay in the local page. Only markdown-it output is inserted as HTML.
const NoteReader=(()=>{
  const md=window.markdownit({html:false,breaks:true,linkify:false});
  md.renderer.rules.image=(tokens,i)=>{
    const token=tokens[i],src=token.attrGet("src")||"";
    const alt=md.utils.escapeHtml(token.content||"图片");
    return /^\/api\/note-images\/[a-f0-9]{64}$/.test(src) || /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(src)
      ? '<img loading="lazy" alt="'+alt+'" src="'+src+'">'
      : '<span class="nr-muted">〔'+alt+' · 未加载外部图片〕</span>';
  };
  md.renderer.rules.link_open=(tokens,i)=>{
    const href=tokens[i].attrGet("href")||"";
    return /^https?:\/\//i.test(href)
      ? '<a target="_blank" rel="noopener noreferrer" href="'+md.utils.escapeHtml(href)+'">' : "<a>";
  };
  const el=(tag,parent,text,cls)=>{
    const node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text!=null) node.textContent=text;
    parent.append(node);
    return node;
  };
  const time=t=>[Math.floor(t/60),Math.floor(t%60)].map(v=>String(v).padStart(2,"0")).join(":");
  function rich(parent,text,inline=false){
    if(!text) return;
    const item=el(inline?"span":"div",parent);
    item.innerHTML=inline?md.renderInline(String(text)):md.render(String(text));
    for(const li of item.querySelectorAll("li")){
      const first=li.firstChild?.nodeName==="P"?li.firstChild.firstChild:li.firstChild;
      if(first?.nodeType===3) first.data=first.data.replace(/^\[([ xX])\]\s/,(_,state)=>state===" "?"☐ ":"☑ ");
    }
  }
  function list(parent,items){
    if(!items?.length) return;
    const ul=el("ul",parent);
    for(const item of items) rich(el("li",ul),item,true);
  }
  function projectBody(parent,n){
    n=NoteContent.project(n);
    parent.replaceChildren();
    el("h1",parent,n.title||"未命名笔记");
    if(n.summary){el("h2",parent,"内容摘要");rich(parent,n.summary);}
    if(n.chapters?.length) el("h2",parent,"章节与要点");
    for(const c of n.chapters||[]){
      const h=el("h3",parent);
      rich(h,c.title||"未命名章节",true);
      rich(parent,c.summary);
      list(parent,c.points);
    }
    for(const [label,items] of [["关键概念",n.concepts],["案例与数据",n.examples],["行动项",n.actionItems]]){
      if(items?.length){el("h2",parent,label);list(parent,items);}
    }
    if(parent.childElementCount===1) el("p",parent,"暂无笔记正文，可在编辑器中生成 AI 草稿或手动填写。","nr-muted");
  }
  function liveBody(parent,title,rows,path){
    el("h1",parent,title||"视频学习笔记");
    el("h2",parent,"时间线");
    for(const row of rows){
      const item=el("div",parent,null,row.kind?"nr-entry nr-memo":"nr-entry");
      const label=Handout.label(row);
      el("div",item,time(row.at)+(label?" · "+label:""),"nr-stamp");
      if(row.image){
        const localShot=path && /^shot-[1-9]\d{0,7}\.jpg$/.test(row.image);
        if(localShot || /^data:image\/(jpeg|png|webp);base64,/i.test(row.image)){
          const image=el("img",item);
          image.loading="lazy";image.alt="截图 "+time(row.at);image.src=localShot?path+row.image:row.image;
        }
        rich(item,row.caption);
      }else rich(item,row.text||row.error);
      if(row.reply){
        const reply=el("blockquote",item);
        el("strong",reply,Handout.replyLabel(row));
        rich(reply,row.reply);
        for(const ref of row.references||[]) el("p",reply,"原文 "+time(ref.at)+"　"+ref.text,"nr-muted");
      }
      if(row.check) el("div",item,row.check,"nr-muted");
    }
  }

  const dialog=el("dialog",document.body);
  dialog.id="note-reader";
  dialog.setAttribute("aria-label","阅读笔记");
  const bar=el("div",dialog,null,"nr-bar");
  const label=el("strong",bar);
  function button(text,fn,tip){
    const b=el("button",bar,text);
    b.type="button";b.onclick=fn;
    if(tip) b.setAttribute("aria-label",tip);
    return b;
  }
  let font=17;
  const changeSize=delta=>{
    font=Math.min(24,Math.max(14,font+delta));
    paper.style.fontSize=font+"px";
  };
  button("A−",()=>changeSize(-1),"缩小字号");
  button("A+",()=>changeSize(1),"放大字号");
  const toggle=button("查看原文");
  button("关闭",()=>dialog.close());
  const grid=el("div",dialog,null,"nr-grid");
  const nav=el("nav",grid);
  nav.setAttribute("aria-label","笔记目录");
  const scroller=el("div",grid,null,"nr-scroll");
  scroller.tabIndex=0;
  const paper=el("div",scroller,null,"nr-paper");
  function show(name,render,alternate){
    label.textContent=name;
    paper.replaceChildren();nav.replaceChildren();
    render(paper);
    toggle.hidden=!alternate;
    toggle.textContent=name==="原文"?"查看整理稿":"查看原文";
    toggle.onclick=alternate?()=>show(name==="原文"?"AI 整理稿":"原文",alternate,render):null;
    let headings=[...paper.querySelectorAll("h1,h2,h3")];
    if(headings.length>100) headings=headings.filter(h=>h.tagName!=="H3");
    nav.hidden=headings.length<2;
    el("strong",nav,"目录");
    for(const h of headings){
      const b=el("button",nav,h.textContent,h.tagName==="H3"?"nr-sub":"");
      b.onclick=()=>{
        nav.querySelector("[aria-current]")?.removeAttribute("aria-current");
        b.setAttribute("aria-current","location");
        scroller.scrollTop+=h.getBoundingClientRect().top-scroller.getBoundingClientRect().top-24;
      };
    }
    if(!dialog.open) dialog.showModal();
    scroller.scrollTop=nav.scrollTop=0;
    scroller.focus({preventScroll:true});
  }
  dialog.onclose=()=>{
    if(dialog.open) return; // A second file can open before the prior close event fires.
    paper.replaceChildren();nav.replaceChildren();toggle.onclick=null;
  };
  function live({title,rows,polished,guide},path=""){
    const original=p=>liveBody(p,title,rows,path);
    if(polished?.length) show("AI 整理稿",p=>{
      el("h1",p,title||"视频学习笔记");
      p.insertAdjacentHTML("beforeend",Handout.polishedHtml(polished,guide,path));
    },original);
    else show("原文",original);
  }
  async function file(f){
    if(!f) return;
    if(f.size>64*1024*1024) throw Error("请选择不超过 64 MiB 的 Markdown 文件");
    const content=await f.text();
    show(f.name,p=>rich(p,content.trim()||"文件内容为空"));
  }
  return {live,file,rich,projectBody,project:note=>show("阅读笔记",p=>projectBody(p,note))};
})();
