const bili=require("./bilibili");
const douyin=require("./douyin");
const login=require("./login");
const fs = require("node:fs/promises");
const path = require("node:path");
const {promisify} = require("node:util");
const execute = promisify(require("node:child_process").execFile);
const media = require("../media/media");
const tool = process.env.YTDLP_PATH || path.join(__dirname,"../../data","tools","yt-dlp.exe");
const ffmpeg = process.env.FFMPEG_PATH || require("@ffmpeg-installer/ffmpeg").path;

function identify(input) {
  const url = media.checkUrl(input);
  if (douyin.isHost(url)) return douyin.identify(url);
  const host = url.hostname.replace(/^(www|m|music)\./,"");
  if (host==="youtube.com" || host==="youtu.be") {
    const id = host==="youtu.be" ? url.pathname.slice(1).replace(/\/$/,"") :
      url.pathname==="/watch" ? url.searchParams.get("v") : /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname)?.[1];
    if (!/^[\w-]{11}$/.test(id || "")) throw Error("请提供 YouTube 单个视频的完整链接");
    return {name:"YouTube",url:"https://www.youtube.com/watch?v="+id};
  }
  if (host==="b23.tv") throw Error("请在浏览器打开短链接，复制 B 站视频页完整地址");
  if (host==="bilibili.com") {
    const id = /^\/video\/(BV[a-zA-Z0-9]{10}|av\d+)\/?$/i.exec(url.pathname)?.[1];
    if (!id) throw Error("请使用 B 站 /video/BV… 或 /video/av… 链接");
    const part = url.searchParams.get("p");
    if (part!==null && !/^[1-9]\d{0,4}$/.test(part)) throw Error("B 站分 P 编号无效，请检查链接中的 p 参数");
    const canonical=(/^av/i.test(id)?"av":"BV")+id.slice(2);
    return {name:"B 站",url:"https://www.bilibili.com/video/"+canonical+(part?"?p="+part:"")};
  }
  return null;
}

async function resolveInput(input) {
  let raw=String(input||"").trim();
  if (/^(BV[a-z\d]{10}|av\d+)(?:\?p=\d+)?$/i.test(raw)) raw="https://www.bilibili.com/video/"+raw;
  if (/^(?:(?:www|m|v|jingxuan)\.)?(?:douyin|iesdouyin)\.com\//i.test(raw)) raw="https://"+raw;
  const link=raw.match(/https?:\/\/(?:(?:www\.|m\.)?bilibili\.com\/video\/|b23\.tv\/|(?:[\w-]+\.)?(?:douyin|iesdouyin)\.com\/)[^\s\]）)】，。！”"'<>]*/i);
  if (link && (!link.index || !/^https?:\/\//i.test(raw))) raw=link[0].replace(/[.,!;；]+$/,"");
  let url;
  try {url=media.checkUrl(raw);} catch {throw Error("请输入视频链接、抖音或 B 站分享文本、BV 或 av 号");}
  if (douyin.isHost(url)) return douyin.resolveInput(url);
  if (url.hostname!=="b23.tv") return url;
  const part=url.searchParams.get("p");
  const signal=AbortSignal.timeout(12000);
  for(let i=0;i<3;i++) {
    if (!/^\/[\w-]{1,64}\/?$/.test(url.pathname)) break;
    const res=await fetch("https://b23.tv"+url.pathname,{redirect:"manual",signal})
      .catch(()=>{throw Error("B 站短链接连接失败，请粘贴视频页完整链接");});
    await res.body?.cancel();
    const location=res.headers.get("location");
    if(![301,302,303,307,308].includes(res.status) || !location) break;
    url=media.checkUrl(new URL(location,url));
    if(url.hostname==="b23.tv") continue;
    if(!/^(www\.|m\.)?bilibili\.com$/.test(url.hostname)) break;
    if(part!==null && !url.searchParams.has("p")) url.searchParams.set("p",part);
    return new URL(identify(url).url);
  }
  throw Error("短链接未指向 B 站单个视频，请粘贴视频页完整链接");
}

async function run(source,args,timeout=45000) {
  const session=login.browserArgs(source);
  try {
    const result = await execute(tool,["--ignore-config","--no-playlist","--no-cache-dir",
      "--encoding","utf-8","--js-runtimes","node:"+process.execPath,"--ffmpeg-location",ffmpeg,
      "--socket-timeout","12","--retries","1","--extractor-retries","1","--no-progress",
      ...session,...args,"--",source.url],{windowsHide:true,timeout,maxBuffer:32*1024**2});
    return result.stdout;
  } catch(e) {
    if (e.code==="ENOENT") throw Error("缺少平台工具，请运行 ./scripts/setup/setup-platform.ps1");
    if (e.killed) throw Error("平台请求超时，请稍后重试");
    if (/HTTP Error 429/i.test(e.stderr)) throw Error(source.name+" 请求过于频繁，请稍后重试");
    if (/sign in|login|HTTP Error (403|412)|登录|cookie database|cookies.sqlite/i.test(e.stderr))
      throw Error(source.name+" 要求验证或限制访问，请尝试其他公开视频或导入本地文件");
    if (/timed out|establish a new connection|resolve host|WinError 10013/i.test(e.stderr))
      throw Error("无法连接 "+source.name+"，请检查网络后重试");
    throw Error(source.name+" 解析失败，请确认网络和视频可公开访问");
  }
}

function chooseTrack(info,language) {
  const preferred = ["zh","en"].includes(language) ? language : info.language?.split("-")[0];
  for (const [tracks,automatic] of [[info.subtitles,false],[info.automatic_captions,true]]) {
    const names = Object.keys(tracks||{}).filter(k=>/^[a-z]{2,3}(-[\w]+)*$/i.test(k) &&
      k!=="live_chat" && tracks[k]?.length);
    const first = lang=>names.find(k=>k===lang || k.startsWith(lang+"-"));
    const code = first(preferred) || names.find(k=>k.endsWith("-orig")) || first("zh") || first("en") || names[0];
    if (code) return {code,automatic};
  }
  return null;
}

function cover(value) {
  try {
    const url = new URL(value);
    if (!url.username && !url.password && !url.port && /^https?:$/.test(url.protocol) &&
        /\.(ytimg\.com|hdslb\.com|bilibili\.com)$/.test(url.hostname)) {
      url.protocol="https:";
      return url.href;
    }
  } catch {}
  return "";
}

async function metadata(source,language) {
  if (source.name==="抖音") return douyin.metadata(source);
  let direct;
  if (source.name==="B 站") {
    if (!login.browserArgs(source).length) return bili.metadata(source,language);
    direct=await bili.metadata(source,language).catch(error=>{
      if(error.code==="INVALID_PART") throw error;
      return null;
    });
    if (direct?.track) return direct;
  }
  try {
    const info = JSON.parse(await run(source,["--skip-download","--dump-single-json"]));
    if (info.is_live || info._type==="playlist") throw Error("仅支持单个已发布视频");
    const track=chooseTrack(info,language);
    if (direct) return {...direct,track,subtitleError:track?undefined:direct.subtitleError};
    return {title:info.title,thumbnail:cover(info.thumbnail),duration:Number(info.duration)||0,
      chapters:direct?.chapters,player:direct?.player,track};
  } catch (error) {
    if (direct) return {...direct,subtitleError:"未取得登录字幕，仍可尝试公开音轨转写"};
    if (error.message==="仅支持单个已发布视频") throw error;
    if (source.name==="YouTube") {
      try {
        const response = await fetch("https://www.youtube.com/oembed?format=json&url="+encodeURIComponent(source.url),
          {signal:AbortSignal.timeout(8000),redirect:"error"});
        if (response.ok) {
          const data = await response.json();
          return {title:data.title,thumbnail:cover(data.thumbnail_url),duration:0,warning:error.message};
        }
      } catch {}
    }
    throw error;
  }
}

async function captions(source,folder,track) {
  if (source.name==="B 站" && track.url) return bili.captions(track);
  await run(source,["--skip-download",track.automatic?"--write-auto-subs":"--write-subs",
    "--sub-langs",track.code,"--sub-format","srt/vtt/best","--convert-subs","srt",
    "-o",path.join(folder,"clip.%(ext)s")],90000);
  const file = (await fs.readdir(folder)).find(f=>/\.(srt|vtt)$/.test(f));
  if (!file) return [];
  const target = path.join(folder,file);
  if ((await fs.stat(target)).size>8*1024**2) throw Error("字幕超过 8 MiB");
  return media.subtitles(await fs.readFile(target,"utf8"));
}

async function audio(source,folder,player,progress) {
  if (source.name==="抖音") return douyin.download(source,folder,player,progress);
  let directError;
  if (source.name==="B 站" && player) {
    try {return await bili.audio(source,folder,player,progress);}
    catch(error) {
      if (!login.browserArgs(source).length) throw error;
      directError=error.message;
    }
  }
  try {
    await run(source,["--max-filesize","2G","-f","bestaudio","-o",path.join(folder,"voice.%(ext)s")],900000);
  } catch(error) {
    if (directError) throw Error(directError+"；登录提取也失败了 · "+error.message);
    throw error;
  }
  const file = (await fs.readdir(folder)).find(f=>/^voice\.(m4a|webm|mp3|ogg|opus|aac|mp4)$/i.test(f));
  if (!file) throw Error("未找到可用媒体或文件超过 2 GiB，请导入字幕或本地视频");
  return path.join(folder,file);
}

async function processLink(p,root,update,adapter=module.exports) {
  const source = identify(p.sourceUrl);
  p.platform=source.name;
  p.sourceUrl=source.url;
  update(10,"正在读取"+source.name+"视频信息");
  const info = await adapter.metadata(source,p.language).catch(e=>({warning:e.message}));
  if (info.chapters?.length) p.platformChapters=info.chapters;
  if (p.autoTitle && info.title && !p.note) p.title=info.title;
  p.thumbnail=info.thumbnail || p.thumbnail || "";
  p.duration=info.duration || p.duration || 0;
  if (p.external) {p.transcriptSource="导入字幕";return;}
  if (info.warning) throw Error(info.warning);
  const folder = await fs.mkdtemp(path.join(root,"platform-"));
  try {
    let reason=info.subtitleError || "没有可用平台字幕";
    if (info.track) {
      update(35,"正在获取平台字幕");
      p.transcript=await adapter.captions(source,folder,info.track).catch(e=>{
        reason="字幕获取失败 · "+e.message;
        return [];
      });
      if (p.transcript.length) {
        p.transcriptSource=info.track.automatic?"平台自动字幕":"平台字幕";
        return;
      }
    }
    if (p.language==="off") throw Error(reason+"，已跳过语音转写。请导入字幕或启用转写");
    if (!media.speechAvailable()) throw Error(reason+"，请安装 Whisper 或导入字幕");
    const label=source.name==="抖音"?"正在临时下载抖音视频":"正在下载音轨";
    update(48,label);
    const clip=await adapter.audio(source,folder,info.player,(bytes,size)=>{
      const mib=n=>(n/1048576).toFixed(1);
      update(size?48+Math.min(20,Math.floor(20*bytes/size)):48,
        label+" · "+mib(bytes)+(size?" / "+mib(size):"")+" MiB");
    });
    if (clip.thumbnail) p.thumbnail=clip.thumbnail;
    const withinVideo=segments=>segments.map(s=>({...s,endTime:p.duration?Math.min(p.duration,s.endTime):s.endTime}))
      .filter(s=>s.startTime<s.endTime);
    const embedded=withinVideo(clip.transcript||[]);
    if (embedded.length) {
      p.transcript=embedded;
      p.transcriptSource="内置字幕";
      return;
    }
    const file=clip.file || clip;
    update(70,"正在本地转写音频"+(p.duration?" · 约 "+Math.ceil(p.duration/60)+" 分钟内容":""));
    const segments=await media.transcribe(file,p.language,percent=>{
      update(70+Math.floor(14*percent/100),"正在本地转写音频 · "+percent+"%");
    },clip.duration).catch(error=>{
      throw Error(error.killed?"音轨已获取，本地转写超时":"音轨已获取，本地转写失败，请检查 Whisper 和音频格式");
    });
    p.transcript=withinVideo(segments);
    if (!p.transcript.length) throw Error("未识别到语音，请尝试导入字幕");
    p.transcriptSource="本地语音转写";
  } finally {
    await fs.rm(folder,{recursive:true,force:true,maxRetries:3});
  }
}

module.exports={identify,resolveInput,metadata,chooseTrack,processLink,captions,audio};
