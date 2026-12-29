const dictionaries={
  general:[],
  java:["Java","Spring Boot","MyBatis","MySQL","Redis","Key","Value","HashMap","ArrayList","JVM","HTTP","TCP","JWT","Docker","Kubernetes","MongoDB"],
  web:["HTML","CSS","JavaScript","TypeScript","React","Vue","Node.js","DOM","HTTP","WebSocket","Vite","npm"],
  ml:["Transformer","Attention","Embedding","Token","RAG","PyTorch","LoRA","CNN","GPU","梯度下降","过拟合"]
};
function glossary(domain,custom){
  return [...new Set([...custom.split(/[,，、;；\n]/),...(dictionaries[domain]||[])].map(s=>s.trim()).filter(Boolean))];
}
function normalizeTerms(text,terms){
  // Only normalize unambiguous ASCII spellings. Phonetic guesses need context.
  const names=new Map(terms.filter(t=>/^[a-zA-Z][\w.+#-]*$/.test(t)).map(t=>[t.toLowerCase(),t]));
  return text.trim().replace(/[A-Za-z][\w.+#-]*/g,s=>names.get(s.toLowerCase())||s);
}
function alignSources(rows,terms){
  const segments=rows.filter(e=>e.source!=="ocr").map(e=>({
    at:e.at,end:e.end??e.at,audio:normalizeTerms(e.text,terms),captions:[]
  }));
  let last;
  for(const row of rows.filter(e=>e.source==="ocr")){
    const text=normalizeTerms(row.text,terms);
    if(last && text===last.text && Math.abs(row.at-last.at)<2) continue;
    last={text,at:row.at};
    const match=segments.find(e=>e.audio && row.at>=e.at && row.at<e.end) ||
      segments.find(e=>e.audio && row.at>=e.at-.35 && row.at<=e.end+.35);
    const item=match || {at:row.at,captions:[]};
    if(!match) segments.push(item);
    if(text!==item.audio) item.captions.push({at:row.at,text,confidence:row.score});
  }
  return segments.sort((a,b)=>a.at-b.at);
}

// A screenshot is a fixed boundary. Never let generated text determine its position.
function prepareNotebook(entries,terms){
  const draft=[],items=[];
  let buffer=[],size=0;
  function flush(){
    if(!buffer.length) return;
    const evidence=alignSources(buffer,terms);
    const entry={at:evidence[0].at};
    draft.push(entry);
    items.push({id:items.length,entry,evidence});
    buffer=[];
    size=0;
  }
  for(const entry of entries){
    if(entry.image || entry.error || entry.kind){
      flush();
      draft.push({...entry});
      continue;
    }
    if(!entry.text?.trim()) continue;
    if(size+entry.text.length>680 || buffer.length>=24) flush();
    size+=entry.text.length;
    buffer.push(entry);
  }
  flush();
  return {items,draft};
}
function batchesOf(items,max=6,limit=9500){
  const groups=[];
  let size=0;
  for(const item of items){
    const length=JSON.stringify(item).length;
    if(!groups.length || groups.at(-1).length>=max || size+length>limit){
      groups.push([]);
      size=0;
    }
    groups.at(-1).push(item);
    size+=length;
  }
  return groups;
}
function compact(item){
  return item?.entry.text || item?.evidence.map(s=>s.audio || s.captions.map(c=>c.text).join(" ")).join(" ") || "";
}
function changedNumbers(item){
  const numbers=text=>text.match(/[-+]?\d+(?:\.\d+)?%?/g)||[];
  const raw=item.evidence.flatMap(s=>[s.audio,...s.captions.map(c=>c.text)]);
  const known=new Set(numbers(raw.concat((item.figures||[]).map(f=>f.caption)).join(" ")));
  const added=numbers(item.entry.text.replace(/^\s*\d+[.、)]\s+/gm,"")).filter(n=>!known.has(n));
  return [...new Set(added)];
}
function relatedSources(entries,note){
  // Keep nearby explanations and bring in relevant fragments from elsewhere in the lecture.
  const tokens=text=>{
    const normalized=text.toLowerCase();
    const terms=new Set(normalized.match(/[a-z0-9_]+/g)||[]);
    for(const m of normalized.matchAll(/(?=(\p{Script=Han}{2}))/gu)) terms.add(m[1]);
    return terms;
  };
  const query=tokens(note.text);
  const candidates=entries.filter(e=>!e.kind && e.text).map((e,id)=>{
    const distance=Math.abs(e.at-note.at);
    const matches=[...tokens(e.text)].filter(t=>query.has(t)).length;
    return {id,at:e.at,text:e.text.slice(0,400),distance,matches};
  });
  const nearby=candidates.filter(e=>e.distance<60).sort((a,b)=>a.distance-b.distance).slice(0,9);
  const relevant=candidates.filter(e=>e.matches && !nearby.includes(e)).sort((a,b)=>b.matches-a.matches||a.distance-b.distance).slice(0,5);
  return [...nearby,...relevant].sort((a,b)=>a.id-b.id).map(({id,at,text})=>({id,at,text}));
}
async function processMemos(entries,draft,options,ask,progress,warnings){
  const memos=draft.filter(e=>["question","idea"].includes(e.kind));
  for(const [i,e] of memos.entries()){
    progress("答疑与润色 "+(i+1)+" / "+memos.length);
    const sources=relatedSources(entries,e);
    try{
      const result=await ask({stage:"memo",title:options.title,terms:options.terms,kind:e.kind,text:e.text,at:e.at,sources});
      e.reply=result.reply;
      e.references=sources.filter(s=>result.refs.includes(s.id));
    }catch(err){
      warnings.push("随记 "+(i+1)+" 处理失败 · "+err.message);
    }
  }
}
async function runNotebook(entries,options,ask,readPage,progress){
  const {depth,graphics,title,terms}=options;
  const {items,draft}=prepareNotebook(entries,terms);
  const warnings=[];
  const personal=draft.some(e=>e.kind==="question" || e.kind==="idea");
  if(depth==="personal" || (!items.length && personal && graphics==="off")){
    const copy=(options.previous || entries).map(e=>({...e}));
    await processMemos(entries,copy,options,ask,progress,warnings);
    return {draft:copy,overview:options.guide,warnings};
  }
  const images=draft.filter(e=>e.image);
  if(graphics!=="off"){
    for(const [i,entry] of images.entries()){
      const index=draft.indexOf(entry);
      let l=index-1,r=index+1;
      while(draft[l]?.image || draft[l]?.kind) l--;
      while(draft[r]?.image || draft[r]?.kind) r++;
      const left=items.find(t=>t.entry===draft[l]);
      const right=items.find(t=>t.entry===draft[r]);
      const previous=compact(left).slice(-320);
      const next=compact(right).slice(0,320);
      progress("处理截图 "+(i+1)+" / "+images.length);
      try{
        if(graphics==="vision"){
          const result=await ask({stage:"vision",title,terms,before:previous,after:next,image:entry.image});
          entry.caption=result.caption;
        }else{
          const text=await readPage(entry.image);
          if(text.trim()) entry.caption="画面文字 · "+text.trim().slice(0,800);
        }
        if(entry.caption){
          const target=left||right;
          if(target) (target.figures??=[]).push({at:entry.at,caption:entry.caption});
        }
      }catch(err){warnings.push("截图 "+(i+1)+" 保留原图 · "+err.message);}
    }
  }
  if(!items.length && !images.some(e=>e.caption) && !personal) throw Error(warnings[0]||"没有可整理的文字");
  const stages={clean:["clean"],quick:["quick"],fine:["clean","refine","audit"],deep:["clean","refine","audit"]}[depth];
  const labels={clean:"校对原文",quick:"提炼重点",refine:"整理知识点",audit:"核对原始材料"};
  const groups=batchesOf(items);
  for(const stage of stages){
    for(const [i,group] of groups.entries()){
      const label=labels[stage]+" "+(i+1)+" / "+groups.length;
      progress(label);
      const before=compact(items[group[0].id-1]).slice(-350);
      const after=compact(items[group.at(-1).id+1]).slice(0,350);
      const payload=group.map(({id,evidence,figures,entry})=>({
        id,evidence,figures:figures?.slice(0,8),draft:entry.text?.slice(0,2200)
      }));
      try{
        const {parts}=await ask({stage,title,terms,before,after,items:payload});
        group.forEach(({entry},j)=>entry.text=parts[j]);
      }catch(err){
        if(!group.every(t=>t.entry.text)) throw Error(label+" 失败 · "+err.message);
        warnings.push(label+" 未完成，保留上一版 · "+err.message);
      }
    }
  }
  for(const item of items){
    const added=changedNumbers(item);
    if(added.length) item.entry.check="原文中未找到相同写法的数字，请核对 "+added.join("、");
  }
  let overview;
  if((depth==="fine" || depth==="deep") && (items.length || images.some(e=>e.caption))){
    try{
      const summaries=await reduceSummaries(draft.filter(e=>!e.kind).map(e=>e.text||e.caption).filter(Boolean),async block=>{
        progress("合并长视频分段摘要");
        return (await ask({stage:"overview",title,terms,summaries:block})).summary;
      });
      progress(depth==="deep"?"整理主题和思维导图":"归纳全篇");
      overview=await ask({stage:depth==="deep"?"study":"overview",title,terms,summaries});
    }catch(err){warnings.push("全局整理失败，保留分段稿 · "+err.message);}
  }
  await processMemos(entries,draft,options,ask,progress,warnings);
  return {draft,overview,warnings};
}
// Limit by encoded size so escaped code samples cannot overflow the next request.
async function reduceSummaries(texts,reduce){
  let parts=[];
  function split(text){
    if(JSON.stringify(text).length<=5500) parts.push(text);
    else{
      const half=Math.floor(text.length/2);
      split(text.slice(0,half));
      split(text.slice(half));
    }
  }
  texts.forEach(split);
  while(JSON.stringify(parts).length>15000){
    const reduced=[];
    for(const block of batchesOf(parts,50,14000)){
      reduced.push((await reduce(block)).slice(0,700));
    }
    parts=reduced;
  }
  return parts;
}
if(typeof module!=="undefined") module.exports={runNotebook,prepareNotebook,glossary,alignSources,reduceSummaries};
