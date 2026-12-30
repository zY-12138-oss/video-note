const path = require("node:path");
const media = require("../media/media");

// 只读取官方移动分享页提供的公开数据。没有浏览器会话，也不执行网页脚本。
const headers = {
  "User-Agent":"Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  "Accept-Language":"zh-CN,zh;q=0.9"
};
const invalid = "请粘贴抖音单个视频的分享链接，暂不支持主页、图文或直播";
const unavailable = "抖音未提供完整的公开视频，作品可能已下架或需要登录。可补字幕或补音视频";
const network = "抖音分享页连接失败，请检查网络后重试";
const changed = "未读到抖音视频信息，请核对作品链接或稍后重试";

function isHost(url) {
  return /(^|\.)(douyin|iesdouyin)\.com\.?$/i.test(url.hostname);
}

function identify(url) {
  const host=url.hostname.replace(/\.$/,"");
  if (host==="v.douyin.com") throw Error("请先解析抖音短链接，或粘贴视频页完整地址");
  if (!/^(?:(?:www|m)\.)?(?:douyin|iesdouyin)\.com$/.test(host) && host!=="jingxuan.douyin.com")
    throw Error(invalid);
  let id=/^\/(?:share\/|m\/)?video\/(\d+)\/?$/.exec(url.pathname)?.[1];
  if (!id && /^(?:(?:www|m)\.)?douyin\.com$/.test(host) &&
      /^\/(?:(?:user|discover|jingxuan|recommend|search|root|channel|follow|hot)(?:\/.*)?)?$/.test(url.pathname)) {
    id=url.searchParams.get("modal_id") || (url.pathname==="/" && url.searchParams.get("vid"));
  }
  if (!/^[1-9]\d{0,19}$/.test(id || "")) throw Error(invalid);
  return {name:"抖音",url:"https://www.douyin.com/video/"+id};
}

async function resolveInput(url) {
  const signal=AbortSignal.timeout(12000);
  for (let i=0; i<3 && url.hostname==="v.douyin.com"; i++) {
    if (!/^\/[\w-]{1,64}\/?$/.test(url.pathname)) throw Error(invalid);
    // 不转发分享参数，也不跟随任意 Location。解析出作品编号后直接丢弃跳转地址。
    const short="https://v.douyin.com"+url.pathname;
    const res=await fetch(short,{headers,redirect:"manual",signal})
      .catch(()=>{throw Error("抖音短链接连接失败，请粘贴视频页完整地址");});
    await res.body?.cancel();
    const location=res.headers.get("location");
    if (![301,302,303,307,308].includes(res.status) || !location)
      throw Error("抖音短链接已失效或无法解析，请粘贴视频页完整地址");
    try {url=media.checkUrl(new URL(location,short));}
    catch {throw Error("抖音短链接跳转地址无效");}
    if (!isHost(url)) throw Error("短链接未指向抖音作品");
  }
  if (url.hostname==="v.douyin.com") throw Error("抖音短链接跳转过多，请粘贴视频页完整地址");
  return new URL(identify(url).url);
}

function blocked(message=unavailable) {
  return Object.assign(Error(message),{code:"DOUYIN_UNAVAILABLE"});
}

async function pageData(url,variable) {
  const response=await fetch(url,{headers,signal:AbortSignal.timeout(12000),redirect:"manual"})
    .catch(()=>{throw Error(network);});
  const limit=4*1024**2;
  if (!response.ok || !response.body || Number(response.headers.get("content-length"))>limit) {
    await response.body?.cancel();
    if (response.status===429) throw blocked("抖音请求过于频繁，请稍后重试");
    if ([401,403,404,410].includes(response.status)) throw blocked();
    throw Error(changed);
  }
  const chunks=[];
  let bytes=0;
  for await (const chunk of response.body) {
    if ((bytes+=chunk.length)>limit) throw Error(changed);
    chunks.push(chunk);
  }
  const html=Buffer.concat(chunks).toString("utf8");
  const marker="window."+variable;
  const start=html.indexOf(marker);
  const end=html.indexOf("</script>",start);
  if (start<0 || end<0) throw Error(changed);
  const json=html.slice(start+marker.length,end).trim().replace(/^=\s*/,"").replace(/;$/,"");
  try {return JSON.parse(json);}
  catch {throw Error(changed);}
}

function isMedia(url) {
  return (url.hostname==="aweme.snssdk.com" && /^\/aweme\/v1\/play(?:wm)?\/?$/.test(url.pathname)) ||
    /\.(?:douyinvod|zjcdn)\.com$/.test(url.hostname);
}

function trusted(values,accept) {
  const result=new Set();
  for (const value of values) {
    try {
      const url=media.checkUrl(value);
      if (url.protocol==="https:" && accept(url)) result.add(url.href);
    } catch { /* 忽略无效的备用地址 */ }
  }
  return [...result];
}

function cover(values) {
  return trusted(values,url=>/\.(?:douyinpic|byteimg|douyinstatic)\.com$/.test(url.hostname))[0] || "";
}

function title(text,id) {
  const first=String(text||"").trim().split(/\r?\n/,1)[0].trim();
  const clean=first.replace(/(?<![Cc])#(?=\S).*$/u,"").trim();
  return Array.from(clean || first || "抖音视频 "+id).slice(0,120).join("");
}

function chapters(item,duration) {
  const list=Array.isArray(item.chapter_list)?item.chapter_list:[];
  const points=new Map();
  const add=(time,name)=>{
    const text=String(name||"").trim();
    if (text && time>=0 && time<duration) points.set(time,{title:text,startTime:time,summary:"",points:[]});
  };
  for (const c of list) add(Number(c.timestamp)/1000,c.desc||c.title);
  if (!points.size) {
    // 部分作者把目录写在简介里。只接受独立成行、以零开始的多条时间点。
    for (const line of String(item.desc||"").split(/\r?\n/)) {
      const m=/^\s*(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\s+(.+)$/.exec(line);
      if (m) add(Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3]),m[4]);
    }
    if (points.size<2 || !points.has(0)) return [];
  }
  return [...points.values()].sort((a,b)=>a.startTime-b.startTime);
}

async function sharePage(id) {
  const data=await pageData("https://www.iesdouyin.com/share/video/"+id+"/","_ROUTER_DATA");
  const page=Object.values(data.loaderData||{}).find(o=>o?.videoInfoRes);
  if (!page) throw Error(changed);
  const info=page.videoInfoRes;
  const item=info.item_list?.find(i=>i.aweme_id===id);
  if (!item || info.status_code || item.status?.is_private || item.is_preview) throw blocked();
  if (item.images?.length || item.image_infos?.length || item.aweme_type===68 || item.is_live) throw blocked(invalid);
  const video=item.video;
  const duration=Number(video?.duration)/1000;
  if (!Number.isFinite(duration) || duration<=0 || video.is_preview) throw blocked();
  // play_addr 是作品本身。music 即使标为原声也可能只是配乐。
  const urls=trusted(video.play_addr?.url_list||[],isMedia);
  return {title:title(item.desc,id),duration,thumbnail:cover(video.cover?.url_list||[]),
    chapters:chapters(item,duration),track:null,player:{urls,duration,referer:"https://www.iesdouyin.com/"}};
}

// 精选页使用另一种公开数据结构。仍然校验作品编号，只使用页面直接给出的 MP4。
async function selectedPage(id) {
  const data=await pageData("https://jingxuan.douyin.com/m/video/"+id,"_SSR_DATA");
  const detail=data.data?.storeState?.detail;
  const item=detail?.videoData?.result;
  if (item?.gid!==id || detail.isForbiden?.result || item.shouldMute || item.is_preview) throw blocked();
  const model=JSON.parse(item.video_model);
  const duration=Number(model.video_duration);
  if (model.media_type!=="video" || model.is_preview || !Number.isFinite(duration) || duration<=0 ||
      (item.video_id && item.video_id!==model.video_id)) throw blocked();
  const formats=(model.video_list||[]).filter(v=>v.video_meta?.vtype==="mp4")
    .sort((a,b)=>a.video_meta.size-b.video_meta.size);
  const urls=trusted(formats.flatMap(v=>[v.main_url,v.backup_url]),isMedia);
  return {title:title(item.title||item.abstract,id),duration,thumbnail:cover([item.cover_image_url]),
    track:null,player:{urls,duration,selected:true,referer:"https://jingxuan.douyin.com/"}};
}

async function metadata(source) {
  const id=source.url.split("/").pop();
  let info,reason;
  try {info=await sharePage(id);}
  catch (error) {
    if (error.code==="DOUYIN_UNAVAILABLE") throw error;
    reason=error.message===network?network:changed;
  }
  if (!info?.player.urls.length) {
    try {
      const other=await selectedPage(id);
      if (info) info.player={...other.player,duration:info.duration};
      else info=other;
    } catch (error) {
      if (!info) throw Error(error.code==="DOUYIN_UNAVAILABLE"?error.message:reason);
    }
  }
  if (!info.player.urls.length) info.warning=unavailable;
  return info;
}

async function download(source,folder,player,progress) {
  const file=path.join(folder,"clip.mp4");
  let reason="抖音公开媒体下载失败，请重试或补音视频";
  const variants=[player];
  // 分享页通常只有一种码率。精选页经常提供更小的完整文件，先试它的主备地址。
  if (!player.selected) {
    const other=await selectedPage(source.url.split("/").pop()).catch(()=>null);
    if (other && Math.abs(other.duration-player.duration)<=1) variants.unshift(other.player);
  }
  for (const {urls,referer,selected} of variants) {
    for (const url of urls.slice(0,2)) {
      try {
        await media.download(url,file,progress,0,{...headers,Referer:referer,Range:"bytes=0-"},isMedia);
        const info=await media.inspect(file,true);
        // 分享页可能多出约 3 秒片尾，转写时只读取作品时长内的声音。
        const delta=info.duration-player.duration;
        if (delta < -1 || delta > (selected?1:4)) {
          reason="抖音媒体时长与作品不符，可能只有试看片段，请补充完整音视频";
          break;
        }
        if (!info.hasAudio && !info.transcript.length) throw blocked("抖音视频没有音轨或可用字幕，请补字幕");
        const thumbnail=await media.thumbnail(file,player.duration).catch(()=>"");
        return {file,transcript:info.transcript,duration:player.duration,thumbnail};
      } catch (error) {
        if (error.code==="DOUYIN_UNAVAILABLE") throw error;
        if (/超过 2 GiB/.test(error.message)) {
          reason="抖音视频超过 2 GiB，请补充音轨或字幕";
          break;
        }
        if (/HTTP 429/.test(error.message)) throw blocked("抖音请求过于频繁，请稍后重试");
      }
    }
  }
  throw Error(reason);
}

module.exports={isHost,identify,resolveInput,metadata,download};
