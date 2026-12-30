const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const media=require("../src/media/media");
const platform=require("../src/platform/platform");

const id="7491234567891234567";
const canonical="https://www.douyin.com/video/"+id;
const share="https://www.iesdouyin.com/share/video/"+id+"/";
const short="https://v.douyin.com/Ab-1_cD/";
const selection="https://jingxuan.douyin.com/m/video/"+id;
const source=platform.identify(canonical);
const original="https://aweme.snssdk.com/aweme/v1/playwm/?video_id=public";
const small="https://v5-demo.zjcdn.com/small";
const backup="https://v3-demo.douyinvod.com/backup";
const cover="https://p3-sign.douyinpic.com/cover.jpg";
const item={aweme_id:id,desc:"编程示例 #课程 #入门",aweme_type:4,
  video:{duration:49413,play_addr:{url_list:[original]},cover:{url_list:[cover]}},
  music:{play_url:{url_list:["https://v3-demo.douyinvod.com/music"]}}};
const project=()=>({sourceUrl:canonical,autoTitle:true,language:"zh",transcript:[]});

function mobile(overrides={}) {
  const data={loaderData:{video_layout:null,"video_(id)/page":{
    videoInfoRes:{status_code:0,item_list:[{...item,aweme_id:"999"}, {...item,...overrides}]}
  }}};
  return new Response('<script>window._ROUTER_DATA = '+JSON.stringify(data).replaceAll("/","\\u002F")+';</script>');
}
function selected(overrides={}) {
  const model={video_duration:49.413,media_type:"video",video_id:"public",video_list:[
    {main_url:"https://v5-demo.zjcdn.com/large",video_meta:{size:9999,vtype:"mp4"}},
    {main_url:small,backup_url:backup,video_meta:{size:1000,vtype:"mp4"}}
  ]};
  const result={gid:id,title:"编程示例",video_id:"public",cover_image_url:cover,
    video_model:JSON.stringify(model),...overrides};
  const data={data:{storeState:{detail:{videoData:{result}}}}};
  return new Response("<script>window._SSR_DATA="+JSON.stringify(data)+"</script>");
}
function temp(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"vn-douyin-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  return root;
}

test("抖音分享文案、短链、精选页和网页弹窗都保留原始 19 位编号，丢弃分享参数",async t=>{
  const calls=[];
  t.mock.method(global,"fetch",async(url,options)=>{
    calls.push([url,options.redirect,options.headers.Cookie]);
    return Response.redirect(share+"?share_sign=private&from=app");
  });
  for (const input of [canonical+"?from=somewhere#x",share,selection,
    "https://www.douyin.com/user/abc?other=1&modal_id="+id,
    "https://www.douyin.com/jingxuan?modal_id="+id,
    "https://www.douyin.com/?vid="+id,"https://www.douyin.com/search/demo?modal_id="+id,
    "2.28 复制打开抖音，看看【课程】 "+short+" 08/07 xYz:/",short+"?from=app 复制此链接",
    "v.douyin.com/Ab-1_cD/。"]) {
    assert.deepEqual(platform.identify(await platform.resolveInput(input)),{name:"抖音",url:canonical});
  }
  assert.deepEqual(calls,Array(3).fill([short,"manual",undefined]));
  assert.equal(platform.identify("https://www.douyin.com.example.com/video/"+id),null);
});

test("抖音短链逐跳检查，只请求合法短链，不跟随外站、非标准端口或循环",async t=>{
  let target,calls=0;
  t.mock.method(global,"fetch",async url=>{
    assert.equal(url,short);
    calls++;
    return target?Response.redirect(target,302):new Response("expired");
  });
  for (target of ["https://127.0.0.1/secret","https://v.douyin.com.example.org/x/",
    "https://v.douyin.com:8443/x/","https://www.iesdouyin.com/share/user/12/",null]) {
    await assert.rejects(platform.resolveInput(short),/抖音/);
  }
  target=short;
  await assert.rejects(platform.resolveInput(short),/跳转过多/);
  await assert.rejects(platform.resolveInput(short+"invalid/path"),/单个视频/);
  assert.equal(calls,8);
});

test("抖音分享页只读当前作品，封面和媒体校验域名，章节按秒排序且不包含配乐",async t=>{
  const unsafe=["http://v5.zjcdn.com/clip","https://v5.zjcdn.com.example.org/clip",
    "https://127.0.0.1/clip","https://user@v5.zjcdn.com/clip","https://aweme.snssdk.com/unrelated"];
  let response=mobile({chapter_list:[{timestamp:20400,desc:"示例"},{timestamp:0,desc:"开头"},{timestamp:50000,desc:"越界"}],
    video:{duration:49413,cover:{url_list:["https://p.douyinpic.com.invalid/a"]},
      play_addr:{url_list:[...unsafe,original,original]}}});
  t.mock.method(global,"fetch",async(url,options)=>{
    assert.equal(url,share);
    assert.equal(options.redirect,"manual");
    assert.equal(new Headers(options.headers).has("cookie"),false);
    return response;
  });
  const info=await platform.metadata(source,"auto");
  assert.equal(info.title,"编程示例");
  assert.equal(info.duration,49.413);
  assert.equal(info.thumbnail,"");
  assert.deepEqual(info.player.urls,[original]);
  assert.deepEqual(info.chapters.map(c=>c.startTime),[0,20.4]);
  response=mobile({desc:"指针入门\n00:00 定义\n00:10 使用\n00:59 结束"});
  const fromText=await platform.metadata(source,"zh");
  assert.equal(fromText.title,"指针入门");
  assert.deepEqual(fromText.chapters.map(c=>c.title),["定义","使用"]);
});

test("分享页结构不可用时可读精选页，不执行脚本，不把其他作品或试看当正文",async t=>{
  let response;
  let fallbacks=0;
  t.mock.method(global,"fetch",async url=>{
    if (url===share) return response;
    assert.equal(url,selection);
    fallbacks++;
    return selected();
  });
  response=new Response("<script>window._ROUTER_DATA = global.notJSON=true;</script>");
  const info=await platform.metadata(source,"zh");
  assert.equal(global.notJSON,undefined);
  assert.equal(info.player.urls[0],small);
  for (response of [mobile({aweme_id:"998"}),mobile({images:[{}]}),mobile({is_preview:true}),
    mobile({status:{is_private:true}}),new Response("blocked",{status:403}),new Response(null,{status:429})]) {
    await assert.rejects(platform.metadata(source,"zh"),/抖音/);
  }
  assert.equal(fallbacks,1);
});

test("抖音优先小文件、尝试备用地址，内置字幕优先，转写和字幕都截到作品末尾",async t=>{
  const root=temp(t);
  const downloads=[],events=[];
  let embedded=false;
  t.mock.method(global,"fetch",async url=>url===share?mobile():selected());
  t.mock.method(media,"download",async(url,file,progress,redirects,headers,allow)=>{
    downloads.push(url);
    assert.equal(headers.Range,"bytes=0-");
    assert.ok(allow(new URL(backup)));
    assert.ok(!allow(new URL("https://v3.douyinvod.com.bad.example/")));
    if (url===small) throw Error("HTTP 503");
    progress(524288,1048576);
    fs.writeFileSync(file,"fixture");
  });
  const lines=[{startTime:48,endTime:52,text:"最后一段"},{startTime:51,endTime:52,text:"片尾"}];
  t.mock.method(media,"inspect",async()=>({duration:49.412,hasAudio:true,transcript:embedded?lines:[]}));
  t.mock.method(media,"thumbnail",async()=>"data:image/jpeg;base64,fixture");
  t.mock.method(media,"speechAvailable",()=>true);
  t.mock.method(media,"transcribe",async(file,lang,progress,duration)=>{
    assert.ok(fs.existsSync(file));
    assert.equal(lang,"zh");
    assert.equal(duration,49.413);
    progress(71);
    return lines;
  });
  for (embedded of [false,true]) {
    const p=project();
    await platform.processLink(p,root,(_,message)=>events.push(message));
    assert.equal(p.thumbnail,"data:image/jpeg;base64,fixture");
    assert.equal(p.transcriptSource,embedded?"内置字幕":"本地语音转写");
    assert.deepEqual(p.transcript,[{startTime:48,endTime:49.413,text:"最后一段"}]);
    assert.deepEqual(fs.readdirSync(root),[]);
  }
  assert.equal(media.transcribe.mock.callCount(),1);
  assert.deepEqual(downloads,[small,backup,small,backup]);
  assert.match(events.join("|"),/临时下载抖音视频.*0\.5 \/ 1\.0 MiB.*71%/);
});

test("精选页不可用时使用分享页完整文件，只有试看、没有音轨、跳过转写或自带字幕时不误转写",async t=>{
  const root=temp(t);
  let duration=52.43,hasAudio=true,restricted=false;
  t.mock.method(global,"fetch",async url=>url===share?mobile({is_preview:restricted}):selected({gid:"999"}));
  t.mock.method(media,"download",async(url,file)=>{
    assert.equal(url,original);
    fs.writeFileSync(file,"temporary");
  });
  t.mock.method(media,"inspect",async()=>({duration,hasAudio,transcript:[]}));
  t.mock.method(media,"thumbnail",async()=>{throw Error("封面不可用");});
  t.mock.method(media,"speechAvailable",()=>true);
  t.mock.method(media,"transcribe",async()=>[{startTime:0,endTime:2,text:"自测"}]);
  const run=p=>platform.processLink(p,root,()=>{});
  await run(project());
  duration=15;
  await assert.rejects(run(project()),/试看/);
  duration=49;
  hasAudio=false;
  await assert.rejects(run(project()),/没有音轨/);
  await assert.rejects(run({...project(),language:"off"}),/跳过/);
  restricted=true;
  const p={...project(),autoTitle:false,title:"保留标题",external:true,transcript:[{startTime:0,endTime:1,text:"自带"}]};
  await run(p);
  assert.equal(p.title,"保留标题");
  assert.equal(p.transcriptSource,"导入字幕");
  assert.equal(p.transcript[0].text,"自带");
  assert.equal(media.transcribe.mock.callCount(),1);
  assert.equal(media.download.mock.callCount(),3);
  assert.deepEqual(fs.readdirSync(root),[]);
});

test("分享文案经预览、创建、失败重试、本地转写和 AI 整理后能导出笔记与字幕",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"vn-douyin-api-"));
  const previous=process.env.VIDEO_NOTE_DATA;
  process.env.VIDEO_NOTE_DATA=root;
  fs.writeFileSync(path.join(root,"settings.json"),JSON.stringify({baseUrl:"https://ai.invalid",apiKey:"fixture"}));
  const server=require("../server");
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    if (previous===undefined) delete process.env.VIDEO_NOTE_DATA;
    else process.env.VIDEO_NOTE_DATA=previous;
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  const base="http://127.0.0.1:"+server.address().port+"/api/";
  const local=global.fetch;
  const post=async(endpoint,body)=>(await local(base+endpoint,{method:"POST",body:JSON.stringify(body)})).json();
  let blocked=false,prompt="";
  t.mock.method(global,"fetch",async(url,options)=>{
    if (url===short) return Response.redirect(share+"?share_sign=remove");
    if (url===share) return blocked ? new Response(null,{status:403}):mobile();
    if (url===selection) return selected();
    assert.equal(url,"https://ai.invalid/chat/completions");
    prompt=JSON.parse(options.body).messages[1].content;
    const note={title:"编程示例",summary:"示例摘要",chapters:[{title:"作用域",startTime:0,
      summary:"局部变量",points:["函数内部"]}],actionItems:[],examples:[],concepts:["作用域"]};
    return Response.json({choices:[{message:{content:JSON.stringify(note)}}]});
  });
  t.mock.method(media,"download",async(url,file)=>fs.writeFileSync(file,"fixture"));
  t.mock.method(media,"inspect",async()=>({hasAudio:true,duration:49.413,transcript:[]}));
  t.mock.method(media,"thumbnail",async()=>"");
  t.mock.method(media,"speechAvailable",()=>true);
  t.mock.method(media,"transcribe",async()=>[{startTime:1,endTime:2,text:"函数中的变量"}]);
  const input="复制打开抖音 "+short+" 分享内容";
  const preview=await post("preview",{url:input});
  assert.equal(preview.name,"抖音");
  assert.equal(preview.thumbnail,cover);
  assert.equal(preview.duration,49.413);
  assert.equal(preview.player,undefined);
  assert.equal(media.download.mock.callCount(),0);
  blocked=true;
  const created=await post("projects",{sourceType:"url",sourceUrl:input});
  const endpoint="projects/"+created.id;
  async function result() {
    for (let i=0;i<80;i++) {
      const p=await (await local(base+endpoint)).json();
      if (["completed","failed"].includes(p.status)) return p;
      await new Promise(r=>setTimeout(r,25));
    }
    throw Error("处理超时");
  }
  const failed=await result();
  assert.equal(failed.platform,"抖音");
  assert.equal(failed.status,"failed");
  assert.equal(failed.sourceUrl,canonical);
  assert.equal(prompt,"");
  blocked=false;
  await post(endpoint+"/retry",{});
  const p=await result();
  assert.equal(p.status,"completed");
  assert.equal(p.note.summary,"示例摘要");
  assert.equal(p.transcriptSource,"本地语音转写");
  assert.equal(p.sourcePath,null);
  assert.match(prompt,/编程示例[\s\S]*函数中的变量/);
  assert.doesNotMatch(JSON.stringify(p)+prompt,/share_sign|zjcdn|snssdk|douyinvod|v\.douyin\.com/);
  const exported=async fmt=>(await local(base+endpoint+"/export?format="+fmt)).text();
  for (const fmt of ["md","txt"]) {
    const text=await exported(fmt);
    assert.ok(text.includes(canonical) && text.includes("局部变量"));
  }
  assert.deepEqual(media.subtitles(await exported("srt")),p.transcript);
  assert.equal(fs.readdirSync(root).some(s=>s.startsWith("platform-")),false);
});
