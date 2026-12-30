const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const platform=require("../src/platform/platform");
const media=require("../src/media/media");
const sourceUrl="https://youtu.be/jNQXAC9IVRw?list=abc";

test("抖音只接受单个视频，不把主页、图文、直播等当成直链，也不启用登录",async t=>{
  t.mock.method(global,"fetch",()=>assert.fail("不应发起网络请求"));
  for(const url of ["https://live.douyin.com/123","https://www.douyin.com/user/self",
    "https://www.iesdouyin.com/share/note/123/","https://www.douyin.com/note/123",
    "https://www.douyin.com/?modal_id=invalid","https://other.douyin.com/video/123"]){
    await assert.rejects(platform.resolveInput(url),/暂不支持/);
    assert.throws(()=>platform.identify(url),/暂不支持/);
  }
  assert.deepEqual(require("../src/platform/login").browserArgs({name:"抖音"}),[]);
  await assert.rejects(require("../src/platform/login").change("douyin","open"),/未知平台/);
});

test("B 站分享、短链接、BV 号和带跟踪参数的原链接都定位到第 34 分 P",async t=>{
  const url="https://www.bilibili.com/video/BV19E411D78Q?p=34";
  const share=url.replace("?p=34","/?spm_id_from=player.switch&vd_source=test&p=34");
  let target=share;
  const requests=[];
  t.mock.method(global,"fetch",async (input,opts)=>{
    const u=new URL(input);
    requests.push(u.hostname);
    if(u.hostname==="b23.tv") {
      assert.equal(opts.redirect,"manual");
      return Response.redirect(target,302);
    }
    assert.equal(u.hostname,"api.bilibili.com");
    assert.equal(u.searchParams.get("bvid"),"BV19E411D78Q");
    if(u.pathname.endsWith("/view")) return Response.json({code:0,data:{
      title:"计算机网络",cid:11,pages:[{page:1,cid:11},{page:34,cid:27484425991,part:"CSMA CA",duration:2285}],
      subtitle:{list:[{lan:"zh",subtitle_url:"//i.hdslb.com/p1.json"}]}
    }});
    assert.equal(u.searchParams.get("cid"),"27484425991");
    return Response.json({code:0,data:{subtitle:{subtitles:[]}}});
  });
  for(const input of [share,"["+share+"]("+share+")","BV19E411D78Q?p=34","【课程】 https://b23.tv/example"]) {
    const source=platform.identify(await platform.resolveInput(input));
    assert.equal(source.url,url);
  }
  const info=await require("../src/platform/bilibili").metadata(platform.identify(url),"auto");
  assert.equal(info.title,"计算机网络 · P34 CSMA CA");
  assert.equal(info.duration,2285);
  assert.equal(info.track,null);
  assert.throws(()=>platform.identify(url+"x"),/分 P/);
  target="http://127.0.0.1/internal";
  await assert.rejects(platform.resolveInput("https://b23.tv/xyz"),/未指向/);
  assert.equal(requests.includes("127.0.0.1"),false);
});

test("代理虚拟地址仅适用于 B 站接口返回的受信任 HTTPS 音轨，重定向仍受检查",async t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-audio-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const src=platform.identify("https://www.bilibili.com/video/BV19E411D78Q?p=34");
  let address="198.18.1.23";
  let redirect;
  const cdn="https://a.bilivideo.com/clip";
  t.mock.method(require("node:dns").promises,"lookup",async()=>({address,family:4}));
  t.mock.method(global,"fetch",async()=>Response.json({code:0,data:{dash:{
    duration:2285,audio:[{baseUrl:cdn}]
  }}}));
  let calls=0;
  t.mock.method(require("node:https"),"get",(url,opts,cb)=>{
    calls++;
    assert.equal(url.href,cdn);
    const response=require("node:stream").Readable.from([Buffer.from("abc")]);
    response.statusCode=redirect?302:206;
    response.headers=redirect?{location:redirect}:{"content-length":"3","content-range":"bytes 0-2/3"};
    cb(response);
    return {on(){},setTimeout(){}};
  });
  const run=()=>require("../src/platform/bilibili").audio(src,root,{bvid:"BV19E411D78Q",cid:27484425991});
  await assert.rejects(media.download(cdn,path.join(root,"direct")),/公网/);
  assert.equal(fs.readFileSync(await run(),"utf8"),"abc");
  redirect="https://a.bilivideo.com.example.org/evil";
  await assert.rejects(run,/下载失败/);
  redirect="http://a.bilivideo.com/downgrade";
  await assert.rejects(run,/下载失败/);
  address="192.168.1.1";
  await assert.rejects(run,/地址解析异常/);
  assert.equal(calls,3);
});

test("仅解析已知平台单集，保留分 P，去掉分享和合集参数",()=>{
  assert.equal(platform.identify(sourceUrl).url,"https://www.youtube.com/watch?v=jNQXAC9IVRw");
  assert.equal(platform.identify("https://m.bilibili.com/video/BV1GJ411x7h7/?p=3&share=1").url,
    "https://www.bilibili.com/video/BV1GJ411x7h7?p=3");
  assert.equal(platform.identify("https://youtube.com.example.org/watch?v=jNQXAC9IVRw"),null);
  assert.throws(()=>platform.identify("https://youtube.com/playlist?list=test"));
  assert.throws(()=>platform.identify("https://b23.tv/example"));
  assert.deepEqual(platform.chooseTrack({subtitles:{en:[{}],"zh-Hans":[{}]},automatic_captions:{zh:[{}]}},"zh"),
    {code:"zh-Hans",automatic:false});
});

test("平台字幕优先，受限时允许自带字幕，音频转写后清理临时目录",async t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-platform-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const segments=[{startTime:0,endTime:4,text:"课程"}];
  let downloads=0;
  const adapter={
    metadata:async()=>({title:"标题",duration:4,track:{code:"zh"}}),
    captions:async()=>segments,
    audio:async(_,dir)=>{
      downloads++;
      const file=path.join(dir,"voice.m4a");
      fs.writeFileSync(file,"fixture");
      return file;
    }
  };
  const p={sourceUrl,autoTitle:true,language:"auto"};
  const run=()=>platform.processLink(p,root,()=>{},adapter);
  await run();
  assert.equal(p.title,"标题");
  assert.equal(p.transcriptSource,"平台字幕");
  assert.equal(downloads,0);
  adapter.captions=async()=>[];
  t.mock.method(media,"speechAvailable",()=>true);
  t.mock.method(media,"transcribe",async()=>segments);
  await run();
  assert.equal(downloads,1);
  assert.equal(p.transcriptSource,"本地语音转写");
  p.language="off";
  await assert.rejects(run,/跳过/);
  adapter.metadata=async()=>{throw Error("访问受限");};
  await assert.rejects(run,/受限/);
  p.external=true;
  p.transcript=segments;
  await run();
  assert.equal(p.transcriptSource,"导入字幕");
  assert.equal(downloads,1);
  assert.deepEqual(fs.readdirSync(root),[]);
});

test("B 站 BCC 字幕可转换为按时间排序的文本",()=>{
  const raw=JSON.stringify({body:[{from:2,to:3,content:"后"},{from:1,to:2,content:"前"}]});
  assert.deepEqual(media.subtitles(raw).map(s=>s.text),["前","后"]);
});

test("登录仅使用专用 Firefox 配置，启用和停用相互独立",async t=>{
  const child=require("node:child_process");
  const login=require("../src/platform/login");
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-login-"));
  const previous={...process.env};
  process.env.VIDEO_NOTE_DATA=root;
  process.env.FIREFOX_PATH=process.execPath;
  t.after(()=>{
    for (const key of ["VIDEO_NOTE_DATA","FIREFOX_PATH"]) {
      if (previous[key]===undefined) delete process.env[key]; else process.env[key]=previous[key];
    }
    fs.rmSync(root,{recursive:true,force:true});
  });
  const profile=path.join(root,"platform-login","youtube");
  const browser=new (require("node:events").EventEmitter)();
  browser.unref=()=>{};
  t.mock.method(child,"spawn",(exe,args)=>{
    assert.deepEqual(args,["-no-remote","-profile",profile,"https://www.youtube.com/"]);
    process.nextTick(()=>browser.emit("spawn"));
    return browser;
  });
  const yt=platform.identify(sourceUrl);
  await assert.rejects(login.change("../x","open"),/未知平台/);
  await assert.rejects(login.change("youtube","enable"),/关闭/);
  await login.change("youtube","open");
  fs.writeFileSync(path.join(profile,"cookies.sqlite"),"fixture");
  await assert.rejects(login.change("youtube","enable"),/关闭/);
  browser.emit("exit",0);
  assert.deepEqual(login.browserArgs(yt),[]);
  await login.change("youtube","enable");
  assert.deepEqual(login.browserArgs(yt),["--cookies-from-browser","firefox:"+profile]);
  assert.deepEqual(login.browserArgs({name:"B 站"}),[]);
  assert.deepEqual(login.browserArgs({name:"unknown"}),[]);
  await login.change("youtube","disable");
  assert.deepEqual(login.browserArgs(yt),[]);
});

test("B 站默认浏览器只打开官网，专用窗口单独启用并兼容旧配置",async t=>{
  const login=require("../src/platform/login");
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-bili-"));
  const old={...process.env};
  process.env.VIDEO_NOTE_DATA=root;
  process.env.EDGE_PATH=process.env.CHROME_PATH=process.execPath;
  t.after(()=>{
    for(const k of ["VIDEO_NOTE_DATA","EDGE_PATH","CHROME_PATH"]) {
      if(old[k]===undefined) delete process.env[k]; else process.env[k]=old[k];
    }
    fs.rmSync(root,{recursive:true,force:true});
  });
  const calls=[];
  t.mock.method(require("node:child_process"),"spawn",(exe,args)=>{
    calls.push({exe,args});
    const child=new (require("node:events").EventEmitter)();
    child.unref=()=>child.emit("exit",0);
    process.nextTick(()=>child.emit("spawn"));
    return child;
  });
  const dir=path.join(root,"platform-login");
  const source={name:"B 站"};
  fs.mkdirSync(path.join(dir,"bilibili"),{recursive:true});
  fs.writeFileSync(path.join(dir,"bilibili","cookies.sqlite"),"fixture");
  fs.writeFileSync(path.join(dir,"bilibili.enabled"),"enabled");
  await login.change("bilibili","open","default");
  assert.deepEqual(calls[0].args,["https://passport.bilibili.com/login"]);
  assert.equal(login.browserArgs(source)[1],"firefox:"+path.join(dir,"bilibili"));
  await assert.rejects(login.change("bilibili","open","../browser"),/不支持/);
  await assert.rejects(login.change("youtube","open","edge"),/不支持/);
  await assert.rejects(login.change("bilibili","enable","default"),/不支持/);
  for(const key of ["edge","chrome"]) {
    await login.change("bilibili","open",key);
    const profile=path.join(dir,"bilibili-"+key);
    assert.equal(calls.at(-1).args[0],"--user-data-dir="+profile);
    assert.equal(calls.at(-1).args.at(-1),"https://passport.bilibili.com/login");
    await assert.rejects(login.change("bilibili","enable",key),/关闭/);
    const network=path.join(profile,"Default","Network");
    fs.mkdirSync(network,{recursive:true});
    fs.writeFileSync(path.join(network,"Cookies"),"fixture");
    await login.change("bilibili","enable",key);
    assert.equal(login.browserArgs(source)[1],key+":"+path.join(profile,"Default"));
    assert.deepEqual(Object.keys(login.states().profiles).filter(k=>login.states().profiles[k].enabled),[key]);
  }
  await login.change("bilibili","disable");
  assert.deepEqual(login.browserArgs(source),[]);
});

test("B 站 av 音轨使用 avid，主地址失败继续使用备用地址",async t=>{
  const source=platform.identify("https://www.bilibili.com/video/av170001");
  t.mock.method(global,"fetch",async input=>{
    const url=new URL(input);
    assert.equal(url.searchParams.get("avid"),"170001");
    assert.equal(url.searchParams.get("cid"),"11");
    assert.equal(url.searchParams.has("aid"),false);
    return Response.json({code:0,data:{dash:{duration:12,audio:[{
      baseUrl:"https://a.bilivideo.com/main",backupUrl:["https://b.bilivideo.com/backup"]
    }]}}});
  });
  const calls=[];
  t.mock.method(media,"download",async(url,file,progress,n,headers)=>{
    calls.push(url);
    assert.equal(headers.Range,"bytes=0-");
    if (calls.length===1) throw Error("HTTP 403");
  });
  await platform.audio(source,"temp",{aid:"170001",cid:11});
  assert.deepEqual(calls,["https://a.bilivideo.com/main","https://b.bilivideo.com/backup"]);
});

test("B 站同语种字幕备用地址可用时无需下载音频",async t=>{
  const source=platform.identify("https://www.bilibili.com/video/BV19E411D78Q?p=34");
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-subs-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  t.mock.method(global,"fetch",async input=>{
    const url=new URL(input);
    if(url.pathname.endsWith("/view")) return Response.json({code:0,data:{
      title:"课程",pages:[{page:34,cid:34,duration:50}]
    }});
    if(url.pathname.endsWith("/v2")) return Response.json({code:0,data:{subtitle:{subtitles:[
      {lan:"zh-CN",subtitle_url:"//i.hdslb.com/first"},
      {lan:"zh-CN",subtitle_url:"//i.hdslb.com/second"}
    ]}}});
    if(url.pathname==="/first") return new Response(null,{status:403});
    assert.equal(url.pathname,"/second");
    return Response.json({body:[{from:1,to:4,content:"字幕内容"}]});
  });
  const p={sourceUrl:source.url,language:"off"};
  await platform.processLink(p,root,()=>{},{...platform,metadata:require("../src/platform/bilibili").metadata});
  assert.equal(p.transcriptSource,"平台字幕");
  assert.equal(p.transcript[0].text,"字幕内容");
});

test("B 站长课程卡片显示音轨字节和语音识别进度，字幕不超出分 P 时长",async t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-progress-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const p={sourceUrl:"https://www.bilibili.com/video/BV19E411D78Q?p=34",language:"zh"};
  const messages=[];
  t.mock.method(media,"speechAvailable",()=>true);
  t.mock.method(media,"transcribe",async(file,lang,progress)=>{
    progress(45);
    return [{startTime:2281,endTime:2286,text:"结束"}];
  });
  const adapter={
    metadata:async()=>({duration:2285,player:{cid:27484425991}}),
    audio:async(source,dir,player,progress)=>{
      assert.equal(player.cid,27484425991);
      progress(1048576,10485760);
      return path.join(dir,"fixture");
    }
  };
  await platform.processLink(p,root,(percent,msg)=>messages.push(msg),adapter);
  assert.match(messages.join(" "),/1\.0 \/ 10\.0 MiB.*45%/);
  assert.equal(p.transcript[0].endTime,2285);
  assert.deepEqual(fs.readdirSync(root),[]);
});
