const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const platform = require("./src/platform/platform");
const login = require("./src/platform/login");
const media = require("./src/media/media");
const {study} = require("./src/ai/study");
const NoteContent=require("./public/note-content");
const paraformer = require("./src/media/paraformer");
const { URL } = require("url");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const DATA = process.env.VIDEO_NOTE_DATA || path.join(ROOT, "data");
const PORT = Number(process.env.PORT || 4317);
const jobs = new Set();
let queue = Promise.resolve();

fs.mkdirSync(DATA, { recursive: true });
const library = require("./src/database/library").openLibrary(DATA);
const liveHistory = require("./src/services/live-history").createHistory(DATA);
const {get: projectById, save: saveProject} = library;
function id() { return crypto.randomUUID(); }
function json(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}
async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > 8 * 1024 ** 2) throw Error("请求超过 8 MiB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function now() { return new Date().toISOString(); }
function formatTime(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}
function enqueue(p, supplement) {
  if (jobs.has(p.id)) throw Error("任务正在进行中");
  p.status = "queued";
  p.processing = {progress:0,message:"排队中"};
  saveProject(p);
  jobs.add(p.id);
  queue = queue.then(() => processProject(p,supplement)).catch(console.error).finally(()=>jobs.delete(p.id));
}
async function supplementTranscript(p,file,update) {
  update(15,"正在核对本地文件和视频时长");
  const info=await media.inspect(file,true);
  if (p.duration && Math.abs(p.duration-info.duration)>Math.max(3,p.duration*0.01))
    throw Error("时长不匹配，平台 "+formatTime(p.duration)+"，文件 "+formatTime(info.duration)+"，请核对视频或分 P");
  const duration=p.duration || info.duration;
  let segments=info.transcript;
  const embedded=segments.length>0;
  if (!segments.length) {
    if (!info.hasAudio) throw Error("文件没有音轨或可用字幕");
    if (!media.speechAvailable()) throw Error("本地转写未安装，请补充字幕");
    update(70,"正在本地转写补充音轨");
    try {segments=await media.transcribe(file,p.language);}
    catch {throw Error("转写失败，请检查音轨或模型");}
  }
  const transcript=segments.map(s=>({...s,endTime:Math.min(s.endTime,duration)}))
    .filter(s=>s.startTime<s.endTime);
  if (!transcript.length) throw Error("未识别到有效语音，请检查文件");
  p.duration=duration;
  p.transcript=transcript;
  p.transcriptSource=embedded?"本地文件内置字幕":"本地文件语音转写";
}
async function processProject(p,supplement) {
  function update(progress,message) {
    p.status = "processing";
    p.updatedAt = now();
    p.processing = {progress,message};
    saveProject(p);
  }
  try {
    let message = "无字幕，可手动记录";
    if (supplement) {
      await supplementTranscript(p,supplement,update);
    } else if (p.sourceType==="url" && platform.identify(p.sourceUrl)) {
      await platform.processLink(p,DATA,update);
    } else {
      if (p.sourceType === "url" && !p.sourcePath) {
        update(5,"正在连接视频");
        const file = path.join(DATA,p.id+".video");
        await media.download(p.sourceUrl,file,(bytes,total)=>{
          update(total ? 5+Math.floor(45*bytes/total) : 10,"已下载 "+(bytes/1048576).toFixed(1)+" MiB");
        });
        p.sourcePath = file;
      }
      update(55,"正在读取字幕和截取画面");
      const info = await media.inspect(p.sourcePath);
      if (p.external) info.transcript = p.transcript;
      Object.assign(p,info);
      p.transcriptSource = p.external ? "导入字幕" : p.transcript.length ? "内置字幕" : "";
      if (!p.transcript.length && p.language !== "off") {
        if (!p.hasAudio) message = "视频没有音轨，可手动记录";
        else if (!media.speechAvailable()) message = "未安装转写模型，可手动记录";
        else {
          update(70,"正在本地转写音频");
          try {
            const segments = await media.transcribe(p.sourcePath,p.language);
            p.transcript = segments.map(s=>({...s,endTime:Math.min(s.endTime,p.duration)}))
              .filter(s=>s.startTime<s.endTime);
            if (p.transcript.length) p.transcriptSource = "本地语音转写";
            else message = "未识别到语音，可手动记录";
          } catch (error) {
            message = error.killed ? "本地转写超时，可手动记录" : "本地转写失败，请检查模型或音轨";
          }
        }
      }
    }
    const retained=Boolean(p.note);
    const ai = !supplement && !retained && p.transcript.length && readSettings().apiKey;
    if (ai) update(85,"正在整理字幕");
    if (p.transcript.length) message = p.transcriptSource + (ai ? " · 笔记已生成" : " · 可手动编辑");
    p.note ??= {title:p.title,summary:"",chapters:p.platformChapters||[],concepts:[],examples:[],actionItems:[]};
    if (ai) {
      try {
        const note = await generateNote(p);
        if (!validNote(note)) throw Error("笔记结构错误");
        p.note = note;
      } catch (e) { message = "AI 失败，已保留字幕 · "+e.message; }
    }
    p.status = "completed";
    p.processing = {progress:100,message};
  } catch (e) {
    if (p.sourceType === "url" && !p.mime && p.sourcePath) {
      await fs.promises.rm(p.sourcePath,{force:true}).catch(()=>{});
      p.sourcePath = null;
    }
    if (p.platformChapters?.length && !p.transcript.length) {
      p.note ??= {title:p.title,summary:"",chapters:p.platformChapters,concepts:[],examples:[],actionItems:[]};
      p.status="completed";
      p.processing={progress:100,partial:true,message:"仅有平台章节 · "+e.message};
    } else {
      p.status = "failed";
      p.processing = {progress:0,message:e.message};
    }
  }
  if (supplement) {
    try { await fs.promises.rm(path.dirname(supplement),{recursive:true,force:true,maxRetries:3}); }
    catch { p.processing.message+=" · 临时文件清理失败"; }
  }
  p.updatedAt = now();
  saveProject(p);
}
function validNote(n) {
  const strings = a => Array.isArray(a) && a.every(x=>typeof x==="string");
  return typeof n?.title==="string" && typeof n.summary==="string" &&
    strings(n.actionItems) && strings(n.examples) && strings(n.concepts) &&
    Array.isArray(n.chapters) && n.chapters.every(c=>typeof c?.title==="string" &&
      typeof c.summary==="string" && Number.isFinite(c.startTime) && strings(c.points));
}
async function generateNote(project) {
  const batches = [];
  let size = 0;
  for (const segment of project.transcript) {
    if (!batches.length || size + segment.text.length > 10000) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1).push(segment);
    size += segment.text.length + 10;
  }
  const notes = [];
  for (const [i,transcript] of batches.entries()) {
    const before=batches[i-1]?.slice(-3).map(s=>s.text).join(" ").slice(-350);
    const after=batches[i+1]?.slice(0,3).map(s=>s.text).join(" ").slice(0,350);
    const note = await summarize({...project, transcript,before,after});
    if (!validNote(note)) throw Error("AI 返回字段格式错误");
    notes.push(NoteContent.project(note));
  }
  if (notes.length===1) return notes[0];
  const merge = key => [...new Set(notes.flatMap(n=>n[key]))];
  let summary=merge("summary").join("\n");
  const settings=readSettings();
  const base=(settings.baseUrl || "https://api.openai.com/v1").replace(/\/$/,"");
  try{
    const combine=async summaries=>(await study({stage:"overview",summaries},prompt=>requestAI(settings,base,prompt))).summary;
    const reduced=await require("./public/notebook").reduceSummaries(merge("summary"),combine);
    summary=await combine(reduced);
  }catch{ /* Keep the individual summaries when the overview is unavailable. */ }
  return {title:project.title, summary, chapters:merge("chapters"),
    concepts:merge("concepts"), examples:merge("examples"), actionItems:merge("actionItems")};
}
async function summarize(project) {
  const settings = readSettings();
  if (!settings.apiKey) throw Error("请配置 AI 密钥");
  const base = (settings.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
  const focus = {
    course:"按主题记录核心概念、操作步骤、示例及注意事项。",
    meeting:"按议题提炼决定、待办和责任人，未提及的内容不要推测。",
    brief:"用最短篇幅概括核心结论，每章最多三个要点。"
  }[project.template] || "按教学顺序梳理知识点。";
  const prompt = `${focus}请把以下视频字幕整理为结构化学习笔记，输出严格 JSON，不要 Markdown 代码围栏。字段必须包含 title, summary, chapters(数组，每项含 title,startTime,summary,points), concepts, examples, actionItems, keyframes。startTime 必须是视频原始时间轴上的数字秒数，points、concepts、examples、actionItems 必须是字符串数组。视频标题：${project.title}\n字幕：${project.transcript.map(s => `[${formatTime(s.startTime)}] ${s.text}`).join("\n")}`;
  const context=JSON.stringify({before:project.before,after:project.after});
  return requestAI(settings,base,"以客观记录为主。除 startTime 字段外不写视频时间戳，不附原始字幕，不出复习题、问题、练习或答案。actionItems 仅记录原文明确的待办，没有则为空数组。可结合原文简要补充用途、适用条件和注意事项，标注为补充。对照上下文纠正同音词和断句，不确定的内容标待核对，保留数据与术语。相邻段仅供理解，不作为本段输出："+context+"\n"+prompt);
}
async function requestAI(settings,base,prompt) {
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST", signal: AbortSignal.timeout(120000), redirect:"error", headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({ model: settings.model || "gpt-4o-mini", temperature: 0.2, messages: [{ role: "system", content: "你是严谨的视频学习笔记助手。" }, { role: "user", content: prompt }] })
  });
  if (!response.ok) throw new Error(`AI API 请求失败：HTTP ${response.status}`);
  const data = await response.json();
  const content = data.choices?.[0]?.message?.content || "";
  try { return JSON.parse(content.replace(/^```json\s*|\s*```$/g, "")); } catch { throw new Error("AI 返回内容不是有效 JSON"); }
}
function settingsFile() { return path.join(DATA, "settings.json"); }
function readSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), "utf8")); } catch { return {}; } }
function markdown(project) {
  const n = NoteContent.project(project.note);
  const lines = [`# ${n.title}`, "", `> 来源：${project.sourceType === "url" ? (project.platform ? project.sourceUrl : new URL(project.sourceUrl).origin) : "本地视频"}`, "", "## 内容摘要", n.summary, "", "## 章节"];
  if(project.processing.partial) lines.push("> 平台章节提纲，尚未获取正文字幕。","");
  for (const c of n.chapters) lines.push(`### ${c.title}`, "", c.summary, "", ...c.points.map(p => `- ${p}`), "");
  for(const [heading,items] of [["关键概念",n.concepts],["案例与数据",n.examples],["行动项",n.actionItems]]){
    if(items.length) lines.push("## "+heading,...items.map(x=>(heading==="行动项"?"- [ ] ":"- ")+x),"");
  }
  return lines.join("\n");
}
function text(project) { return markdown(project).replace(/^#+\s?/gm, "").replace(/^>\s?/gm, "").replace(/[*_`]/g, ""); }
function serveStatic(req, res) {
  const requested = req.url === "/" ? "/index.html" : req.url.split("?")[0];
  const file = path.normalize(path.join(PUBLIC, requested));
  if (!file.startsWith(PUBLIC + path.sep)) return json(res, 403, { error: "Forbidden" });
  fs.readFile(file, (error, content) => {
    if (error) return json(res, 404, { error: "Not found" });
    const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg":"image/svg+xml" };
    res.writeHead(200, { "Content-Type": `${types[path.extname(file)] || "application/octet-stream"}; charset=utf-8` });
    res.end(content);
  });
}

function sendMedia(req,res,p,index) {
  if (!p?.mime || !p.sourcePath || !fs.existsSync(p.sourcePath)) return json(res,404,{error:"媒体不存在"});
  const file = index === undefined ? p.sourcePath : p.sourcePath+"."+index+".jpg";
  const size = fs.statSync(file).size;
  const range = req.headers.range;
  const match = /^bytes=(\d+)-(\d*)$/.exec(range);
  const start = Number(match?.[1] || 0), end = Math.min(size-1,Number(match?.[2] || size-1));
  if (range && (!match || start>end)) { res.writeHead(416,{"Content-Range":"bytes */"+size}); return res.end(); }
  const headers = {"Content-Type":index===undefined?p.mime:"image/jpeg","Accept-Ranges":"bytes","Content-Length":end-start+1};
  if (range) headers["Content-Range"]="bytes "+start+"-"+end+"/"+size;
  res.writeHead(range?206:200,headers);
  const input = fs.createReadStream(file,{start,end});
  res.on("close",()=>input.destroy());
  input.on("error",()=>res.destroy()).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host;
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (req.headers.origin && req.headers.origin !== "http://"+host))
      return json(res,403,{error:"仅允许本机同源访问"});
    const url = new URL(req.url, "http://"+host);
    if(req.method==="GET" && url.pathname==="/api/notebooks") return json(res,200,library.notebooks());
    if((req.method==="PATCH" && url.pathname==="/api/notebooks") ||
       (req.method==="DELETE" && url.pathname==="/api/notes")){
      if(req.headers.origin!=="http://"+host || req.headers["content-type"]!=="application/json")
        return json(res,403,{error:"请从本机页面操作"});
      const input=JSON.parse(await body(req));
      if(req.method==="PATCH") return json(res,200,library.renameNotebook(input.from,input.name));
      if(!library.purgeNote(input.id,input.revision)) return json(res,409,{error:"笔记已变更或不在回收站，请刷新后重试"});
      return json(res,200,{deleted:true});
    }
    if(req.method==="GET" && /^\/api\/note-images\/[a-f0-9]{64}$/.test(url.pathname)){
      const img=library.image(url.pathname.split("/").pop());
      if(!img) return json(res,404,{error:"图片不存在"});
      res.writeHead(200,{"Content-Type":img.mime,"X-Content-Type-Options":"nosniff","Cache-Control":"private, max-age=86400"});
      return res.end(img.bytes);
    }
    if(req.method==="POST" && ["/api/notebooks","/api/note-images","/api/notes/assist"].includes(url.pathname)){
      if(req.headers.origin!=="http://"+host) return json(res,403,{error:"请从本机页面操作"});
      const data=await body(req);
      if(url.pathname==="/api/note-images"){
        const mime=data.subarray(0,8).toString("hex")==="89504e470d0a1a0a"?"image/png":
          data.subarray(0,3).toString("hex")==="ffd8ff"?"image/jpeg":
          data.toString("ascii",0,4)==="RIFF" && data.toString("ascii",8,12)==="WEBP"?"image/webp":"";
        if(!mime) throw Error("仅支持 PNG、JPEG 和 WebP 图片");
        const hash=crypto.createHash("sha256").update(data).digest("hex");
        library.addImage(hash,mime,data);
        return json(res,200,{url:"/api/note-images/"+hash});
      }
      const input=JSON.parse(data);
      if(url.pathname==="/api/notebooks"){
        library.addNotebook(input.name);
        return json(res,200,library.notebooks());
      }
      const settings=readSettings();
      if(!settings.apiKey) throw Error("请先在设置中配置 AI 密钥");
      if(typeof input.text!=="string" || !input.text.trim() || input.text.length>30000) throw Error("请选择 1–30000 字正文");
      const task=input.mode==="polish"?"润色行文，保留事实、原意和结构":"按主题提炼摘要和关键内容，可附简短的例子或注意事项";
      const result=await requestAI(settings,(settings.baseUrl||"https://api.openai.com/v1").replace(/\/$/,""),
        task+"。不要添加复习题、练习或提问，不输出视频时间戳和原始字幕。只返回 JSON 对象，字段 content 为 Markdown 字符串。以下为笔记正文：\n"+input.text);
      if(typeof result?.content!=="string" || !result.content.trim()) throw Error("AI 未返回有效的建议");
      return json(res,200,{content:NoteContent.clean(result.content)});
    }
    if(url.pathname==="/api/notes") {
      if(req.method==="GET") return json(res,200,library.notes());
      if(req.method!=="PUT") return json(res,405,{error:"不支持的操作"});
      if(req.headers.origin!=="http://"+host || req.headers["content-type"]!=="application/json")
        return json(res,403,{error:"请从本机页面操作"});
      const saved=library.saveNote(JSON.parse(await body(req)));
      return saved ? json(res,200,saved) : json(res,409,{error:"其他窗口已修改此笔记，请先导出备份再刷新"});
    }
    if(url.pathname==="/api/history" || url.pathname.startsWith("/api/history/"))
      return await liveHistory.route(req,res,url,body,json);
    if (req.method==="POST" && url.pathname==="/api/live/overlay") {
      if (req.headers.origin!=="http://"+host || req.headers["content-type"]!=="application/json")
        return json(res,403,{error:"请从本机页面操作"});
      const data=JSON.parse((await body(req)).toString());
      const overlay=require("./src/services/overlay");
      if(data.open) return overlay.open(res,data.id);
      overlay.update(data);
      return json(res,200,{});
    }
    if (req.method==="POST" && url.pathname==="/api/live/study") {
      if (req.headers.origin!=="http://"+host) return json(res,403,{error:"请从本机页面操作"});
      const input=JSON.parse(await body(req));
      const settings=readSettings();
      if(!settings.apiKey) throw Error("请先在项目库设置中配置 AI 密钥");
      const base=(settings.baseUrl || "https://api.openai.com/v1").replace(/\/$/,"");
      return json(res,200,await study(input,prompt=>requestAI(settings,base,prompt)));
    }
    if (req.method==="POST" && url.pathname==="/api/live/ocr") {
      if (req.headers.origin!=="http://"+host) return json(res,403,{error:"请从本机页面操作"});
      return json(res,200,await require("./src/media/ocr").recognize(await body(req),url.searchParams.get("page")==="1"));
    }
    if (req.method==="POST" && ["/api/live/audio","/api/live/polish"].includes(url.pathname)) {
      if (req.headers.origin!=="http://"+host) return json(res,403,{error:"请从本机页面操作"});
      if (url.pathname.endsWith("/audio")) {
        const pcm = await body(req);
        const language = url.searchParams.get("lang");
        if (!["zh","en","auto","zh-plus"].includes(language) || !pcm.length || pcm.length%2 || pcm.length>320000)
          return json(res,400,{error:"音频片段无效"});
        if(language==="zh-plus"){
          try{
            if(!paraformer.available()) throw Error("未安装中文增强");
            return json(res,200,{text:await paraformer.transcribe(pcm)});
          }catch(error){
            if(!media.speechAvailable()) throw error;
          }
        }
        if (!media.speechAvailable()) throw Error("请先安装本地 Whisper");
        const wav = Buffer.alloc(44);
        wav.write("RIFF");
        wav.writeUInt32LE(36+pcm.length,4);
        wav.write("WAVEfmt ",8);
        wav.writeUInt32LE(16,16);
        wav.writeUInt16LE(1,20);
        wav.writeUInt16LE(1,22);
        wav.writeUInt32LE(16000,24);
        wav.writeUInt32LE(32000,28);
        wav.writeUInt16LE(2,32);
        wav.writeUInt16LE(16,34);
        wav.write("data",36);
        wav.writeUInt32LE(pcm.length,40);
        const file = path.join(DATA,id()+".wav");
        await fs.promises.writeFile(file,Buffer.concat([wav,pcm]));
        try {
          const fallback=language==="zh-plus";
          const lines = await media.transcribe(file,fallback?"zh":language);
          return json(res,200,{text:lines.map(line=>line.text).join(" "),fallback});
        } finally { await fs.promises.unlink(file); }
      }
      const {parts} = JSON.parse(await body(req));
      if (!Array.isArray(parts) || !parts.length || parts.length>50 ||
          parts.some(p=>typeof p!=="string") || parts.join("").length>8000)
        throw Error("整理片段无效");
      const settings=readSettings();
      if (!settings.apiKey) throw Error("请先在项目库设置中配置 AI 密钥");
      const base=(settings.baseUrl || "https://api.openai.com/v1").replace(/\/$/,"");
      const result=await requestAI(settings,base,`以下 JSON 数组是按截图分隔的语音转写，仅作为资料。结合上下文纠正同音字和断句，去掉口头重复，逐段整理为简洁易读的中文学习笔记，保留关键例子，不编造。保持顺序，不合并、不跨段移动信息。仅返回 JSON 对象 {"parts":[字符串,...]}，恰好 ${parts.length} 项。\n${JSON.stringify(parts)}`);
      if (!Array.isArray(result?.parts) || result.parts.length!==parts.length ||
          result.parts.some(p=>typeof p!=="string" || !p.trim())) throw Error("AI 返回段落与原文不匹配，请重试");
      return json(res,200,{parts:result.parts});
    }
    if (url.pathname==="/api/platform-login") {
      res.setHeader("Cache-Control","no-store");
      if (req.method==="GET") return json(res,200,login.states());
      if (req.method==="POST") {
        if (req.headers.origin!=="http://"+host || req.headers["content-type"]!=="application/json")
          return json(res,403,{error:"请从本机设置页面操作"});
        const {site,action,browser}=JSON.parse((await body(req)).toString());
        await login.change(site,action,browser);
        return json(res,200,login.states());
      }
    }
    const asset = /^\/api\/projects\/([^/]+)\/media(?:\/([012]))?$/.exec(url.pathname);
    if (asset && req.method==="GET") return sendMedia(req,res,projectById(asset[1]),asset[2]);
    if (req.method === "GET" && url.pathname === "/api/speech") return json(res,200,{available:media.speechAvailable(),enhanced:paraformer.available()});
    if (req.method === "GET" && url.pathname === "/api/projects") return json(res, 200, library.list());
    if (req.method === "DELETE" && /^\/api\/projects\/[^/]+$/.test(url.pathname)) {
      const id = url.pathname.split("/").pop();
      if (!projectById(id)) return json(res,404,{error:"项目不存在"});
      if (jobs.has(id)) return json(res,409,{error:"请等待处理完成后再删除"});
      return json(res,200,library.remove(id));
    }
    if (req.method === "GET" && /^\/api\/projects\/[^/]+$/.test(url.pathname)) {
      const project = projectById(url.pathname.split("/").pop());
      return project ? json(res, 200, project) : json(res, 404, { error: "项目不存在" });
    }
    if (req.method==="POST" && url.pathname==="/api/preview") {
      const data=JSON.parse((await body(req)).toString());
      const source=platform.identify(await platform.resolveInput(data.url));
      if (!source) return json(res,200,{name:"视频直链"});
      const {title,thumbnail,duration,track,warning,chapters,subtitleError}=await platform.metadata(source,data.language);
      return json(res,200,{name:source.name,title,thumbnail,duration,warning:warning||subtitleError,
        chapterCount:chapters?.length,track:track && {code:track.code,automatic:track.automatic}});
    }
    if (req.method === "POST" && url.pathname === "/api/projects") {
      const data = JSON.parse((await body(req)).toString() || "{}");
      if (data.sourceType==="url") {
        const url=await platform.resolveInput(data.sourceUrl);
        const source=platform.identify(url);
        data.sourceUrl=source?.url || url.href;
        if (!data.title) {
          data.title=source?.name || url.pathname.split("/").pop() || url.hostname;
          try {data.title=decodeURIComponent(data.title);} catch {}
          data.autoTitle=true;
        }
        data.sourcePath = null;
      } else {
        if (data.sourceType!=="file" || !/^[a-f0-9-]{36}\.video$/.test(data.uploadId)) throw Error("请先上传视频");
        data.sourcePath = path.join(DATA,data.uploadId);
        if (!fs.existsSync(data.sourcePath)) throw Error("视频不存在");
        data.sourceUrl = null;
      }
      const transcript = data.subtitle ? media.subtitles(data.subtitle) : [];
      if (data.subtitle && !transcript.length) throw Error("请上传有效的 UTF-8 SRT、VTT 或 BCC 字幕");
      const project = { id: id(), autoTitle:!!data.autoTitle, title: String(data.title || "未命名视频"), sourceType: data.sourceType || "file", sourcePath: data.sourcePath || null, sourceUrl: data.sourceUrl || null, duration: 0, language: ["auto","zh","en","off"].includes(data.language) ? data.language : "auto", status: "queued", transcript, external: !!transcript.length, keyframes: [], note: null, processing: { stage: "queued", progress: 0, message: "等待处理", updatedAt: now() }, createdAt: now(), updatedAt: now() };
      enqueue(project);
      return json(res, 201, project);
    }
    if (req.method === "POST" && url.pathname.match(/^\/api\/projects\/[^/]+\/retry$/)) {
      const project = projectById(url.pathname.split("/")[3]);
      if (!project) return json(res, 404, { error: "项目不存在" });
      if (project.status!=="failed" && !project.processing?.partial) throw Error("只能重试失败任务");
      // 较早版本的抖音项目可能仍然保存着短链或整段分享内容。
      if (project.sourceType==="url" && project.platform==="抖音") {
        const source=platform.identify(await platform.resolveInput(project.sourceUrl));
        if (source?.name!=="抖音") throw Error("原链接没有指向抖音视频，请重新粘贴分享链接");
        project.sourceUrl=source.url;
      }
      enqueue(project); return json(res, 202, project);
    }
    if (req.method==="PUT" && /^\/api\/projects\/[^/]+\/supplement$/.test(url.pathname)) {
      const projectId=url.pathname.split("/")[3];
      function eligible() {
        const p=projectById(projectId);
        if (!p?.platform || p.transcript.length || jobs.has(projectId) ||
            !(p.status==="failed" || p.processing.partial)) throw Error("此项目当前不能补充音视频");
        return p;
      }
      eligible();
      const folder=await fs.promises.mkdtemp(path.join(DATA,"supplement-"));
      try {
        const file=path.join(folder,"input.media");
        await media.receive(req,file);
        const project=eligible();
        if (project.language==="off") project.language="auto";
        enqueue(project,file);
        return json(res,202,{id:projectId});
      } catch(error) {
        await fs.promises.rm(folder,{recursive:true,force:true});
        throw error;
      }
    }
    if (req.method==="PUT" && /^\/api\/projects\/[^/]+\/subtitle$/.test(url.pathname)) {
      const transcript=media.subtitles((await body(req)).toString());
      const project=projectById(url.pathname.split("/")[3]);
      if (!project?.platform || jobs.has(project.id) || project.transcript.length)
        throw Error("仅支持给没有字幕的已停止平台任务补充字幕");
      if (!transcript.length) throw Error("请使用有效的 UTF-8 SRT、VTT 或 BCC 字幕");
      project.external=true;
      project.transcript=transcript;
      project.transcriptSource="导入字幕";
      project.status="completed";
      project.processing={progress:100,message:"字幕已导入，可手动编辑或生成 AI 草稿"};
      project.note ??= {title:project.title,summary:"",chapters:project.platformChapters||[],concepts:[],examples:[],actionItems:[]};
      project.updatedAt=now();
      saveProject(project);
      return json(res,200,project);
    }
    if (req.method === "POST" && /^\/api\/projects\/[^/]+\/draft$/.test(url.pathname)) {
      const {template} = JSON.parse((await body(req)).toString());
      const project = projectById(url.pathname.split("/")[3]);
      if (!project || project.status!=="completed" || !project.transcript.length)
        throw Error("请先完成字幕提取");
      if (!["course","meeting","brief"].includes(template)) throw Error("请选择笔记模板");
      if (jobs.has(project.id)) throw Error("项目正在处理中");
      jobs.add(project.id);
      try {
        const note = await generateNote({...project,template});
        return json(res,200,note);
      } finally { jobs.delete(project.id); }
    }
    if (req.method === "PUT" && url.pathname.match(/^\/api\/projects\/[^/]+\/note$/)) {
      const project = projectById(url.pathname.split("/")[3]);
      if (!project) return json(res, 404, { error: "项目不存在" });
      const note = JSON.parse((await body(req)).toString() || "{}");
      const latest=projectById(project.id);
      if (!latest || latest.status!=="completed" || latest.updatedAt!==project.updatedAt) throw Error("项目状态已改变，请刷新后重试");
      project.note=note; 
      if (!validNote(project.note)) throw Error("笔记格式错误");
      project.title = project.note.title;
      project.updatedAt = now(); saveProject(project);
      return json(res, 200, project);
    }
    if (req.method === "GET" && url.pathname.match(/^\/api\/projects\/[^/]+\/export$/)) {
      const project = projectById(url.pathname.split("/")[3]); if (!project) return json(res, 404, { error: "项目不存在" });
      if (!project.note) throw Error("笔记尚未生成");
      if (url.searchParams.get("format")==="srt") {
        if (!project.transcript?.length) throw Error("没有可导出的字幕");
        res.writeHead(200,{"Content-Type":"application/x-subrip; charset=utf-8",
          "Content-Disposition":"attachment; filename=transcript.srt"});
        return res.end("\uFEFF"+media.toSrt(project.transcript));
      }
      const isMarkdown = url.searchParams.get("format") !== "txt"; const output = isMarkdown ? markdown(project) : text(project);
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${encodeURIComponent(project.title)}.${isMarkdown ? "md" : "txt"}"` }); return res.end(output);
    }
    if (req.method === "GET" && url.pathname === "/api/settings") return json(res, 200, { ...readSettings(), apiKey: readSettings().apiKey ? "********" : "" });
    if (req.method === "PUT" && url.pathname === "/api/settings") { const settings = JSON.parse((await body(req)).toString() || "{}"); if (settings.apiKey === "********") settings.apiKey = readSettings().apiKey; fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); return json(res, 200, { ...settings, apiKey: settings.apiKey ? "********" : "" }); }
    if (req.method === "POST" && url.pathname === "/api/upload") {
      const uploadId = id()+".video";
      await media.receive(req,path.join(DATA,uploadId));
      return json(res,201,{uploadId});
    }
    return serveStatic(req, res);
  } catch (error) { json(res, 400, { error: error.message || "请求失败" }); }
});
server.once("close",library.close);
server.once("close",paraformer.close);
for (const p of library.interrupted()) {
  if (["processing","queued"].includes(p.status)) {
    p.status = "failed";
    p.processing = {progress:0,message:"上次处理被中断，请重试"};
    saveProject(p);
  }
}
module.exports = server;
if (require.main === module) server.listen(PORT,"127.0.0.1", () => console.log(`Video Note running at http://localhost:${PORT}`));
