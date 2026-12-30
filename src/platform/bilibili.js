const path = require("node:path");
const media = require("../media/media");

async function query(endpoint,params) {
  const response = await fetch("https://api.bilibili.com/x/"+endpoint+"?"+new URLSearchParams(params),
    {signal:AbortSignal.timeout(12000),redirect:"error",headers:{Referer:"https://www.bilibili.com/"}})
    .catch(()=>{throw Error("B 站接口连接失败，请检查网络后重试");});
  if (!response.ok) throw Error("B 站请求失败（HTTP "+response.status+"）");
  const result=await response.json().catch(()=>{throw Error("B 站接口响应异常，请稍后重试");});
  if (result.code===-404) throw Error("B 站未找到此视频，请核对 BV 或 av 号");
  if (result.code!==0 || !result.data) throw Error("B 站未提供公开数据（"+result.code+"）");
  return result.data;
}

function trusted(value,domains) {
  const url=new URL(value,"https://www.bilibili.com/");
  if (!["http:","https:"].includes(url.protocol) || url.username || url.password || url.port ||
      !domains.some(domain=>url.hostname.endsWith("."+domain))) throw Error("无效的 B 站资源地址");
  url.protocol="https:";
  return url.href;
}

async function metadata(source,language) {
  const url=new URL(source.url);
  const id=url.pathname.split("/").pop();
  const params=/^av/i.test(id)?{aid:id.slice(2)}:{bvid:"BV"+id.slice(2)};
  const info=await query("web-interface/view",params);
  const part=Number(url.searchParams.get("p")||1);
  const page=info.pages?.find(item=>item.page===part) || (part===1 && !info.pages?.length ? info : null);
  if (!page?.cid) {
    const error=Error("B 站视频没有第 "+part+" 分 P，请检查分集编号");
    error.code="INVALID_PART";
    throw error;
  }
  const player={...params,cid:page.cid};
  let subtitleError;
  const data=await query("player/v2",player).catch(e=>{subtitleError=e.message;});
  const tracks=[...(data?.subtitle?.subtitles||[]),...(page.cid===info.cid ? info.subtitle?.list||[] : [])]
    .filter(t=>t.subtitle_url && t.lan);
  const lang=language==="en"?"en":"zh";
  const score=t=>(t.lan.replace(/^ai-/,"").startsWith(lang)?2:0)+(t.lan.startsWith("ai-")?0:1);
  const ordered=tracks.sort((a,b)=>score(b)-score(a));
  const best=ordered[0];
  let thumbnail="";
  try {thumbnail=trusted(info.pic,["hdslb.com","bilibili.com"]);} catch {}
  const chapters=(data?.view_points||[]).map(point=>({
    title:String(point.content||point.title||"").trim(),startTime:Number(point.from),
    summary:"",points:[]
  })).filter(c=>c.title && Number.isFinite(c.startTime) && c.startTime>=0 && c.startTime<page.duration)
    .sort((a,b)=>a.startTime-b.startTime);
  return {chapters,title:info.title+(info.pages?.length>1?" · P"+part+" "+page.part:""),thumbnail,
    duration:Number(page.duration)||0,player,subtitleError:best?undefined:subtitleError,
    track:best?{code:best.lan,automatic:best.lan.startsWith("ai-"),url:best.subtitle_url,
      alternatives:ordered.slice(1).filter(t=>t.lan===best.lan).map(t=>t.subtitle_url)}:null};
}

async function captions(track) {
  for (const address of [...new Set([track.url,...(track.alternatives||[])])].slice(0,3)) {
    try {
      const url=trusted(address,["hdslb.com","bilibili.com","bilivideo.com"]);
      const res=await fetch(url,{signal:AbortSignal.timeout(15000),redirect:"error",headers:{Referer:"https://www.bilibili.com/"}});
      if (!res.ok || Number(res.headers.get("content-length"))>8*1024**2) {
        await res.body?.cancel();
        continue;
      }
      const segments=media.subtitles(await res.text());
      if (segments.length) return segments;
    } catch { /* 尝试同一语言的备用字幕 */ }
  }
  throw Error("无法读取 B 站字幕");
}

const audioDomains=["bilivideo.com","bilivideo.cn","akamaized.net"];
function isAudioCdn(url) {
  return audioDomains.some(domain=>url.hostname.endsWith("."+domain));
}

async function audio(source,folder,player,progress) {
  const params=player.aid?{avid:player.aid,cid:player.cid}:player;
  const data=await query("player/playurl",{...params,fnval:16});
  const tracks=(data.dash?.audio||[]).filter(a=>a.baseUrl || a.base_url);
  if (!tracks.length || data.is_preview || data.dash.duration<1)
    throw Error("B 站未提供完整公开音轨，请导入自有字幕或本地视频");
  tracks.sort((a,b)=>a.bandwidth-b.bandwidth);
  const file=path.join(folder,"voice.m4a");
  const addresses=tracks.flatMap(a=>[a.baseUrl||a.base_url,...(a.backupUrl||a.backup_url||[])]);
  const failures=new Set();
  for (const address of [...new Set(addresses)].slice(0,6)) {
    try {
      const url=trusted(address,audioDomains);
      await media.download(url,file,progress,0,{Referer:"https://www.bilibili.com/",Range:"bytes=0-","User-Agent":"VideoNote/0.1 (Node.js)"},isAudioCdn);
      return file;
    } catch(error) {
      if (/超过 2 GiB/.test(error.message)) throw error;
      failures.add(/HTTP \d+/.exec(error.message)?.[0] ||
        (/公网/.test(error.message)?"地址解析异常":/超时|timeout/i.test(error.message)?"下载超时":"连接失败"));
    }
  }
  throw Error("B 站音轨下载失败（"+[...failures].join("、")+"）");
}
module.exports={metadata,captions,audio};


