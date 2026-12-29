// The source rows remain intact. Only the reading and export views use this outline.
const NoteOutline=(()=>{
  const {clean}=typeof module!=="undefined"?require("./note-content"):NoteContent;
  const heading=/^#{1,6}\s+(.+)$/;
  const bullet=/^(?:[-*+•●▪]|\d+[.)、])\s+/;
  function outline(rows,guide){
    const blocks=[];
    const add=(type,text,extra={})=>blocks.push({type,text,...extra});
    if(guide?.summary){
      add("section","全篇摘要");
      add("paragraph",clean(guide.summary));
    }
    if(guide?.topics?.length){
      add("section","思维导图");
      for(const topic of guide.topics){
        const name=clean(topic.name),points=topic.points.map(clean).filter(Boolean);
        if(!name || !points.length) continue;
        add("topic",name);
        add("list","",{points});
      }
    }
    add("section","知识要点");
    let lastTitle="",number=0;
    function point(text){
      const prev=blocks.at(-1);
      if(prev?.type!=="list") add("list","",{points:[]});
      const points=blocks.at(-1).points;
      if(points.at(-1)!==text) points.push(text);
    }
    for(const row of rows){
      if(row.image) add("image",clean(row.caption),{row});
      else if(row.kind) add("memo",row.text,{row});
      else if(row.error) add("check",row.error);
      else {
        const lines=clean(row.text).split(/\r?\n/);
        // Keep code, tables, quotes and nested lists together, including indentation.
        let i=0;
        while(i<lines.length){
          const line=lines[i++].trim();
          if(!line) continue;
          if(/^#{1,6}\s*时间线\s*$/.test(line)) continue;
          const title=line.match(heading)?.[1] || line.match(/^\*\*([^*]{1,60})\*\*$/)?.[1];
          if(title){
            if(title!==lastTitle) add("topic",++number+". "+title);
            lastTitle=title;
            continue;
          }
          const fence=line.match(/^(\x60{3,}|~{3,})/)?.[1];
          if(fence || /^(?:\||>| {4}|\t)/.test(lines[i-1]) || (bullet.test(line) && /^\s+/.test(lines[i]||""))){
            const start=i-1;
            if(fence){
              while(i<lines.length && !lines[i++].trim().startsWith(fence)) {}
            }else while(i<lines.length && lines[i].trim() && !heading.test(lines[i].trim())) i++;
            add("paragraph",lines.slice(start,i).join("\n"));
            continue;
          }
          if(bullet.test(line)) point(line.replace(bullet,""));
          else if(/[。！？；].+/.test(line) && !/[\x60*\[\]]/.test(line)){
            for(const sentence of line.split(/(?<=[。！？；])\s*/u)) if(sentence) point(sentence);
          }else point(line);
        }
      }
      if(row.check) add("check",row.check);
    }
    return blocks;
  }
  let md;
  function html(rows,guide,helpers,path=""){
    if(!md){
      const markdown=typeof module!=="undefined"?require("./vendor/markdown-it.min.js"):window.markdownit;
      md=markdown({html:false,breaks:true,linkify:false}).disable(["image"]);
      md.renderer.rules.link_open=(tokens,i)=>{
        const href=tokens[i].attrGet("href")||"";
        return /^https?:\/\//i.test(href)
          ? '<a target="_blank" rel="noopener noreferrer" href="'+md.utils.escapeHtml(href)+'">' : "<a>";
      };
    }
    const {escape,label,replyLabel}=helpers;
    const inline=s=>md.renderInline(String(s||""));
    const render=s=>md.render(String(s||""));
    let refIndex=0;
    return outline(rows,guide).map(({type,text,points,row})=>{
      switch(type){
        case "section":return "<h2>"+text+"</h2>";
        case "topic":return "<h3>"+inline(text)+"</h3>";
        case "paragraph":return render(text);
        case "list":return "<ul>"+points.map(p=>"<li>"+inline(p)+"</li>").join("")+"</ul>";
        case "image":{
          const src=/^shot-[1-9]\d{0,7}\.jpg$/.test(row.image)?path+row.image:
            /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(row.image)?row.image:"";
          return '<figure>'+(src?'<img loading="lazy" alt="截图" src="'+escape(src)+'">':"")+
            (text?"<figcaption>"+inline(text)+"</figcaption>":"")+"</figure>";
        }
        case "memo":{
          const reply=row.reply?"<strong>"+replyLabel(row)+"</strong>"+render(row.reply):"";
          const refs=(row.references||[]).map(r=>'<small data-ref="'+refIndex+++'">原文依据　'+escape(r.text)+'</small>').join("");
          return '<blockquote><strong>'+escape(label(row))+"</strong><p>"+escape(text)+"</p>"+reply+refs+"</blockquote>";
        }
        case "check":return "<small>"+escape(text)+"</small>";
      }
    }).join("");
  }
  function text(rows,guide,{markdown,embed,sections,images,heading,safe,prose,label,replyLabel}){
    for(const block of outline(rows,guide)){
      const {type,text,points,row}=block;
      switch(type){
        case "section":heading(2,text);break;
        case "topic":sections.push((markdown?"### ":"")+prose(text));break;
        case "paragraph":sections.push(prose(text));break;
        case "list":sections.push(points.map(p=>(markdown?"- ":"• ")+prose(p)).join("\n"));break;
        case "image":{
          if(markdown && embed){
            const key="shot-"+(images.length+1);
            sections.push("![截图]["+key+"]");
            images.push("["+key+"]: "+row.image);
          }else sections.push("〔截图〕");
          if(text) sections.push(prose(text));
          break;
        }
        case "memo":
          sections.push((markdown?"> ":"")+label(row)+"　"+safe(text));
          if(row.reply) sections.push(replyLabel(row)+"\n\n"+prose(row.reply));
          for(const ref of row.references||[]) sections.push((markdown?"> ":"")+"原文依据　"+safe(ref.text));
          break;
        case "check":sections.push(safe(text));break;
      }
    }
  }
  return {html,text};
})();
if(typeof module!=="undefined") module.exports=NoteOutline;
