// Shared by the live page and the offline history renderer. No scripts in exported HTML.
const Handout=(()=>{
  const outline=typeof module!=="undefined"?require("./outline"):NoteOutline;
  function polishedHtml(rows,guide,path=""){
    return '<div class="study-outline">'+outline.html(rows,guide,{label,replyLabel,escape},path)+'</div>';
  }
  const names={question:"我的问题",idea:"我的想法",private:"个人随记"};
  const label=e=>names[e.kind] || (e.source==="audio"?"语音":e.source==="ocr"?"字幕":e.image?"截图":"");
  const replyLabel=e=>e.kind==="idea"?"AI 润色":e.references?.length?"AI 解答 · 依据视频":"AI 补充 · 视频依据不足";
  const time=t=>[Math.floor(t/60),Math.floor(t%60)].map(n=>String(n).padStart(2,"0")).join(":");
  const escape=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const stamp=e=>time(e.at)+(label(e)?" · "+label(e):"");
  function html(rows,prefix){
    const links=[];
    const articles=rows.map((e,i)=>{
      const id=prefix+"-"+i;
      if(e.kind) links.push('<a href="#'+id+'">'+stamp(e)+"　"+escape(e.text.slice(0,44))+"</a>");
      let content=e.image?'<img loading="lazy" src="'+escape(e.image)+'" alt="截图">'+escape(e.caption):escape(e.text||e.error);
      if(e.reply){
        content+="<aside><b>"+replyLabel(e)+"</b>\n"+escape(e.reply)+"</aside>";
        for(const r of e.references||[]) content+="<small>原文 "+time(r.at)+"　"+escape(r.text)+"</small>";
      }
      return '<article id="'+id+'"'+(e.kind?' class="personal"':"")+'><time>'+stamp(e)+'</time>'+content+(e.check?'<small>'+escape(e.check)+'</small>':'')+'</article>';
    });
    return (links.length?"<nav><h2>随记索引</h2>"+links.join("")+"</nav>":"")+articles.join("");
  }
  const outlineCss=`.study-outline h2{border-bottom:1px solid #dde5eb;padding-bottom:.4em;margin-top:1.6em}
    .study-outline h3{font-size:17px;margin:1.3em 0 .5em}
    .study-outline ul{margin:.4em 0;padding-left:1.5em;border:0}
    .study-outline li{margin:.35em 0}.study-outline li::marker{color:#16726e}
    .study-outline blockquote,pre,details{background:#f5f8fb;padding:12px 16px;border-radius:8px;margin:12px 0;overflow:auto}
    .study-outline figure{margin:1em 0}figcaption{color:#58677b;font-size:14px}
    .study-outline p{white-space:normal}`;
  const css=`body{max-width:820px;margin:auto;padding:24px;font:16px/1.8 "Microsoft YaHei",sans-serif;overflow-wrap:anywhere;color:#25323a;background:#fff}h1{font-size:24px;margin:0}h2{font-size:19px}time,small{display:block;color:#16726e;font-size:13px}article,p{white-space:pre-wrap}article{padding:12px 0;border-bottom:1px solid #dce7e8}img{max-width:100%;display:block;margin:6px 0}summary{cursor:pointer;font-weight:bold}ul{border-left:2px solid teal}a{color:teal;margin-right:16px}nav a{display:block}nav,.personal{background:#f1f8f7;border-left:4px solid teal;padding:12px;margin:14px 0}aside{margin-top:10px;border-top:1px solid #bfdfdb;padding-top:10px}article:target{outline:2px solid teal}#raw{display:none}#raw:target,#raw:has(:target){display:block}#raw:target+#edited,#raw:has(:target)+#edited{display:none}@media print{nav,a{display:none}img,.personal{break-inside:avoid}}`;
  function page(title,subtitle,content){
    return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+escape(title)+'</title><style>'+css+outlineCss+'</style><h1>'+escape(title)+'</h1><small>'+escape(subtitle)+'</small>'+content+'</html>';
  }
  function text(title,rows,guide,markdown,embed=true,polished=false){
    const sections=[],images=[];
    const safe=s=>markdown?String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/([\\`*_\[\]#|])/g,"\\$1"):String(s);
    // Preserve Markdown in AI prose, keeping HTML and model-supplied image URLs inert.
    const prose=s=>markdown && polished?String(s).replace(/</g,"&lt;").replace(/!\[/g,"\\!["):safe(s);
    const heading=(level,s)=>sections.push((markdown?"#".repeat(level)+" ":"")+safe(s));
    heading(1,title);
    if(polished){
      outline.text(rows,guide,{markdown,embed,sections,images,heading,safe,prose,label,replyLabel});
      return sections.join("\n\n")+"\n\n"+images.join("\n");
    }
    if(guide){
      heading(2,"全篇摘要");sections.push(prose(guide.summary));
      if(guide.topics) heading(2,"思维导图");
      for(const t of guide.topics||[]) sections.push("- "+prose(t.name)+"\n"+t.points.map(p=>"  - "+prose(p)).join("\n"));
    }
    heading(2,"时间线");
    for(const e of rows){
      heading(3,stamp(e));
      if(e.image){
        if(markdown && embed){
          const key="shot-"+(images.length+1);
          sections.push("![截图 "+time(e.at)+"]["+key+"]");
          images.push("["+key+"]: "+e.image);
        }else sections.push("〔截图 "+time(e.at)+"〕");
        if(e.caption) sections.push(prose(e.caption));
      }else sections.push(e.kind?safe(e.text):prose(e.text||e.error));
      if(e.reply) sections.push(replyLabel(e)+"\n\n"+prose(e.reply));
      for(const r of e.references||[]) sections.push((markdown?"> ":"")+"原文 "+time(r.at)+"　"+safe(r.text));
      if(e.check) sections.push(safe(e.check));
    }
    return sections.join("\n\n")+"\n\n"+images.join("\n");
  }
  return {label,replyLabel,html,polishedHtml,page,text};
})();
if(typeof module!=="undefined") module.exports=Handout;
