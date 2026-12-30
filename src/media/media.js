const fs = require("node:fs");
const dns = require("node:dns").promises;
const ip = require("ipaddr.js");
const { pipeline } = require("node:stream/promises");
const { execFile } = require("node:child_process");
const execute = require("node:util").promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH || require("@ffmpeg-installer/ffmpeg").path;
const probe = process.env.FFPROBE_PATH || require("@ffprobe-installer/ffprobe").path;
const limit = 2 * 1024 ** 3;

function checkUrl(input) {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port)
    throw Error("请提供标准端口的 HTTP(S) 公开视频直链");
  return url;
}

async function download(input, file, progress, redirects = 0, headers = {}, trustedCdn) {
  const url = checkUrl(input);
  if (trustedCdn && (url.protocol!=="https:" || !trustedCdn(url))) throw Error("音轨跳转到了不受信任的地址");
  const { address, family } = await dns.lookup(url.hostname.replace(/^\[|\]$/g, ""));
  const resolved=ip.process(address);
  // 仅给平台接口返回的 HTTPS CDN 兼容代理 Fake-IP。每次重定向都重新校验域名和地址。
  const proxyAddress=trustedCdn && family===4 && resolved.match(ip.parse("198.18.0.0"),15);
  if (resolved.range() !== "unicast" && !proxyAddress) throw Error("仅支持公网视频地址");
  const client = url.protocol === "https:" ? require("node:https") : require("node:http");
  const response = await new Promise((resolve, reject) => {
    const request = client.get(url, {
      headers, agent: false, family, lookup: (_, options, cb) => cb(null, address, family),
      signal: AbortSignal.timeout(900000)
    }, resolve);
    request.on("error", reject);
    request.setTimeout(30000, () => request.destroy(Error("视频下载超时")));
  });
  if ([301,302,303,307,308].includes(response.statusCode) && response.headers.location) {
    response.destroy();
    if (redirects >= 4) throw Error("链接重定向过多");
    return download(new URL(response.headers.location, url), file, progress, redirects + 1, headers, trustedCdn);
  }
  const range = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers["content-range"] || "");
  const fullRange = response.statusCode === 206 && headers.Range === "bytes=0-" && range &&
    Number(range[1])+1 === Number(range[2]) && Number(range[2]) === Number(response.headers["content-length"]);
  if ((response.statusCode !== 200 && !fullRange) || /^(text\/|application\/(?:json|xml))/i.test(response.headers["content-type"])) {
    response.destroy();
    throw Error("请检查视频直链，暂不支持网页或登录链接（HTTP " + response.statusCode + "）");
  }
  if (Number(response.headers["content-length"])>limit) {
    response.destroy();
    throw Error("视频超过 2 GiB");
  }
  await receive(response, file, progress);
}

async function receive(stream, file, progress = () => {}) {
  const size = Number(stream.headers["content-length"]);
  if (size > limit) { stream.resume(); throw Error("视频超过 2 GiB"); }
  let total = 0, last = 0;
  try {
    await pipeline(stream, async function* (chunks) {
      for await (const chunk of chunks) {
        total += chunk.length;
        if (total > limit) throw Error("视频超过 2 GiB");
        if (Date.now() - last > 1000) {
          progress(total, size);
          last = Date.now();
        }
        yield chunk;
      }
    }, fs.createWriteStream(file + ".part"));
    if (!total || (size && total !== size)) throw Error("视频文件为空或下载不完整");
    await fs.promises.rename(file + ".part", file);
  } finally { await fs.promises.rm(file + ".part", { force: true }); }
}

function subtitles(raw) {
  if (raw.trimStart().startsWith("{")) {
    const {body}=JSON.parse(raw);
    if (!Array.isArray(body)) return [];
    return body.map(s=>({startTime:Number(s.from),endTime:Number(s.to),text:String(s.content||"").trim()}))
      .filter(s=>s.text && s.startTime>=0 && Number.isFinite(s.endTime) && s.endTime>s.startTime)
      .sort((a,b)=>a.startTime-b.startTime);
  }
  const seconds = t => t.replace(",", ".").split(":").reduce((a,b) => a * 60 + Number(b), 0);
  const time = /^(?:(?:\d+):)?\d{2}:\d{2}[.,]\d{3}$/;
  const result = [];
  for (const block of raw.replace(/\r/g,"").split(/\n\s*\n/)) {
    const lines = block.trim().split("\n");
    const index = lines.findIndex(line => line.includes("-->"));
    if (index < 0) continue;
    const [start,end] = lines[index].trim().split(/\s+-->\s+|\s+/);
    const text = lines.slice(index+1).join(" ").replace(/<[^>]*>/g,"").trim();
    if (time.test(start) && time.test(end) && seconds(end)>seconds(start) && text)
      result.push({startTime: seconds(start), endTime: seconds(end), text});
  }
  return result.sort((a,b) => a.startTime-b.startTime);
}

const path = require("node:path");
const cli = path.join(__dirname,"../../data","whisper","Release","whisper-cli.exe");
const model = path.join(__dirname,"../../data","whisper","ggml-base.bin");
function speechAvailable() {
  return Boolean(process.env.WHISPER_PATH || (fs.existsSync(cli) && fs.existsSync(model)));
}

async function transcribe(file, language="auto", onProgress, maxDuration) {
  const folder = await fs.promises.mkdtemp(path.join(path.dirname(file),"speech-"));
  try {
    const audio = path.join(folder,"audio.wav");
    await execute(ffmpeg,["-nostdin","-v","error","-protocol_whitelist","file","-i",file,
      ...(Number.isFinite(maxDuration) && maxDuration>0 ? ["-t",String(maxDuration)] : []),
      "-map","0:a:0","-vn","-ac","1","-ar","16000",audio],{windowsHide:true,timeout:300000});
    const python = process.env.WHISPER_PATH;
    const args = python
      ? [audio,"--model",process.env.WHISPER_MODEL || "base","--output_dir",folder,
         "--output_format","srt","--verbose","False","--fp16","False",
         ...(language==="auto" ? [] : ["--language",language])]
      : ["-m",model,"-f",audio,"-l",language,"-osrt","-of",path.join(folder,"audio"),
         "-t","4","-np","-sns","-ml","60",...(onProgress?["-pp"]:[])];
    const job=execute(python || cli,args,
      {windowsHide:true,timeout:7200000,maxBuffer:8*1024**2,
       env:{...process.env,PATH:path.dirname(ffmpeg)+path.delimiter+process.env.PATH}});
    if (!python && onProgress) {
      let pending="",last=0;
      job.child.stderr.on("data",chunk=>{
        pending+=chunk.toString();
        const lines=pending.split(/[\r\n]+/);
        pending=lines.pop().slice(-128);
        for (const line of lines) {
          const percent=Number(/progress\s*=\s*(\d+)%/.exec(line)?.[1]);
          if(percent>last && percent<=100) {
            last=percent;
            onProgress(percent);
          }
        }
      });
    }
    await job;
    return subtitles(await fs.promises.readFile(path.join(folder,"audio.srt"),"utf8"));
  } finally {
    await fs.promises.rm(folder,{recursive:true,force:true});
  }
}

// 抖音的封面链接会过期。只为已检查过的临时 MP4 生成一张小图，随项目保存。
async function thumbnail(file,duration) {
  const position=Math.min(5,duration*0.1);
  const {stdout}=await execute(ffmpeg,["-nostdin","-v","error","-protocol_whitelist","file,pipe",
    "-format_whitelist","mov,mp4,m4a,3gp,3g2,mj2","-ss",String(position),"-i",file,"-an","-frames:v","1",
    "-vf","scale=400:300:force_original_aspect_ratio=decrease","-f","image2pipe","-vcodec","mjpeg","pipe:1"],
    {encoding:"buffer",windowsHide:true,timeout:10000,maxBuffer:192*1024});
  return stdout.length?"data:image/jpeg;base64,"+stdout.toString("base64"):"";
}

async function inspect(file, supplement=false) {
  const opts = {windowsHide:true, timeout:60000, maxBuffer: 8*1024**2};
  const safe = ["-v","error","-protocol_whitelist","file","-format_whitelist","mov,matroska,webm,mp4,m4a,3gp,3g2,mj2"+(supplement?",mp3,wav,flac,ogg,aac":"")];
  let meta;
  try {
    const info = await execute(probe,[...safe,"-show_streams","-show_format","-of","json",file],opts);
    meta = JSON.parse(info.stdout);
    if ((!supplement && !meta.streams.some(s=>s.codec_type==="video" && !s.disposition?.attached_pic)) ||
        !(Number(meta.format.duration)>0)) throw Error();
  } catch (e) { throw Error(e.code==="ENOENT" ? "未找到 FFprobe" : supplement ? "无法读取音视频文件，请检查格式" : "无法识别视频，请使用有效的 MP4、WebM 或 MKV 文件"); }
  const duration = Number(meta.format.duration);
  const run = args => execute(ffmpeg,[...safe.map(x=>x==="file"?"file,pipe":x),"-nostdin","-y",...args],opts);
  let transcript = [];
  if (meta.streams.some(s=>s.codec_type==="subtitle")) {
    const sub = await run(["-i",file,"-map","0:s:0","-f","srt","pipe:1"])
      .catch(()=>null);
    if (sub) transcript = subtitles(sub.stdout);
  }
  if (supplement) return {hasAudio:meta.streams.some(s=>s.codec_type==="audio"),duration,transcript};
  const keyframes = [];
  for (const fraction of [0,0.4,0.8]) {
    const timestamp = duration*fraction;
    const index = keyframes.length;
    const target = file+"."+index+".jpg";
    try {
      await run(["-ss",String(timestamp),"-i",file,"-frames:v","1","-vf","scale=480:-2",target]);
      if (fs.existsSync(target)) keyframes.push({timestamp,index});
    } catch { /* 截图失败时保留字幕与播放功能 */ }
  }
  return {hasAudio:meta.streams.some(s=>s.codec_type==="audio"), duration, transcript, keyframes, mime:meta.format.format_name.includes("mov")?"video/mp4":"video/webm"};
}

function toSrt(segments) {
  function stamp(seconds) {
    const ms = Math.round(seconds*1000);
    const pad = (n,width=2) => String(Math.floor(n)).padStart(width,"0");
    return pad(ms/3600000)+":"+pad(ms/60000%60)+":"+pad(ms/1000%60)+","+pad(ms%1000,3);
  }
  return segments.map(({startTime,endTime,text},i)=>
    (i+1)+"\r\n"+stamp(startTime)+" --> "+stamp(endTime)+"\r\n"+text+"\r\n"
  ).join("\r\n");
}

module.exports = {toSrt, checkUrl, download, receive, inspect, subtitles, transcribe, speechAvailable, thumbnail};

