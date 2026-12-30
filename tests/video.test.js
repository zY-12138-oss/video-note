const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const media = require("../src/media/media");
const srt = "1\n00:00:00,100 --> 00:00:01,500\n测试字幕\n";

test("字幕与非公开地址",async()=>{
  assert.equal(media.subtitles(srt)[0].text,"测试字幕");
  assert.equal(media.subtitles("WEBVTT\n\n00:01.500 --> 00:03.000\ntext")[0].startTime,1.5);
  assert.throws(()=>media.checkUrl("file:///tmp"));
  await assert.rejects(media.download("http://127.0.0.1/a","unused"),/公网/);
});
test("直链、重定向、本地上传、媒体处理、保存和导出",async t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-"));
  process.env.VIDEO_NOTE_DATA=root;
  const server=require("../server");
  const fixture=http.createServer((req,res)=>{
    if(req.url==="/redirect") return res.writeHead(302,{location:"/movie"}).end();
    if(req.url==="/page") return res.writeHead(200,{"Content-Type":"text/html"}).end("page");
    res.end(fs.readFileSync(path.join(root,"movie.mp4")));
  });
  t.after(async()=>{
    await Promise.all([server,fixture].map(s=>new Promise(resolve=>s.close(resolve))));
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  fs.writeFileSync(path.join(root,"test.srt"),srt);
  require("node:child_process").execFileSync(require("@ffmpeg-installer/ffmpeg").path,
    ["-loglevel","error","-f","lavfi","-i","color=s=160x90:d=2","-i","test.srt","-c:s","mov_text","movie.mp4"],{cwd:root});
  for(const srv of [server,fixture]) await new Promise(resolve=>srv.listen(0,"127.0.0.1",resolve));
  const silent=path.join(root,"silent.mp4");
  require("node:child_process").execFileSync(require("@ffmpeg-installer/ffmpeg").path,
    ["-loglevel","error","-i","movie.mp4","-sn","-c","copy",silent],{cwd:root});
  const info=await media.inspect(silent);
  assert.deepEqual(info.transcript,[]);
  assert.equal(info.duration,2);
  const get=http.get;
  t.mock.method(http,"get",(url,opts,cb)=>get("http://127.0.0.1:"+fixture.address().port+url.pathname,cb));
  const base="http://127.0.0.1:"+server.address().port+"/api/";
  const post=async (endpoint,body)=> (await fetch(base+endpoint,{method:"POST",body})).json();
  const loginUrl=base+"platform-login";
  const loginRequest=origin=>fetch(loginUrl,{method:"POST",headers:{"Content-Type":"application/json",Origin:origin},
    body:JSON.stringify({site:"bilibili",action:"disable"})});
  assert.equal((await loginRequest("https://example.com")).status,403);
  assert.equal((await loginRequest(new URL(base).origin)).status,200);
  const states=await (await fetch(loginUrl)).json();
  assert.deepEqual(states.bilibili,{enabled:false,ready:false,open:false});
  assert.deepEqual(states.youtube,states.bilibili);
  const upload=await post("upload",fs.readFileSync(path.join(root,"movie.mp4")));
  const sources=[{sourceType:"url",sourceUrl:"http://1.1.1.1/redirect"},{sourceType:"file",...upload},{sourceType:"url",sourceUrl:"http://1.1.1.1/page"}];
  sources.push({sourceType:"file",...(await post("upload",fs.readFileSync(silent))),title:"无音轨"});
  if (process.env.VN_TEST_SPEECH) {
    const voice=await post("upload",fs.readFileSync(process.env.VN_TEST_SPEECH));
    for (const language of ["zh","off"]) sources.push({sourceType:"file",...voice,language});
  }
  for(const source of sources){
    const item=await post("projects",JSON.stringify(source));
    const url=base+"projects/"+item.id;
    let p;
    for(let i=0;i<150;i++){
      p=await (await fetch(url)).json();
      if(["completed","failed"].includes(p.status)) break;
      await new Promise(r=>setTimeout(r,100));
    }
    if(source.sourceUrl?.endsWith("page")) {assert.equal(p.status,"failed");continue;}
    assert.equal(p.status,"completed",JSON.stringify(p.processing));
    if (source.language==="off" || source.title==="无音轨") {
      assert.deepEqual(p.transcript,[]);
      continue;
    }
    if(source.language==="zh") {
      assert.equal(p.transcriptSource,"本地语音转写");
      assert.match(p.transcript.map(s=>s.text).join(""),/视频笔记/);
      assert.ok(p.transcript.every(s=>s.endTime<=p.duration));
    } else assert.equal(p.transcript[0]?.text,"测试字幕");
    const exported=await (await fetch(url+"/export?format=srt")).text();
    assert.equal(media.subtitles(exported)[0].text,p.transcript[0].text);
    assert.equal(p.keyframes.length,3);
    const cards=await (await fetch(base+"projects")).json();
    assert.ok(cards.find(c=>c.id===item.id).bytes>0);
    const range=await fetch(url+"/media",{headers:{Range:"bytes=0-19"}});
    assert.equal(range.status,206);
    assert.equal((await range.arrayBuffer()).byteLength,20);
    p.note.title="中文笔记";
    assert.equal((await fetch(url+"/note",{method:"PUT",body:JSON.stringify(p.note)})).status,200);
    if (source.sourceType==="url") {
      const request=global.fetch;
      const mock=t.mock.method(global,"fetch",async (address,options)=>{
        if (!address.startsWith("https://mock.invalid/")) return request(address,options);
        const prompt=JSON.parse(options.body).messages[1].content;
        const title=prompt.includes("按议题")?"会议纪要":"草稿";
        const content=JSON.stringify({...p.note,title});
        return Response.json({choices:[{message:{content}}]});
      });
      const settings=path.join(root,"settings.json");
      fs.writeFileSync(settings,JSON.stringify({apiKey:"test",baseUrl:"https://mock.invalid"}));
      const draft=await (await fetch(url+"/draft",{method:"POST",body:JSON.stringify({template:"meeting"})})).json();
      assert.equal(draft.title,"会议纪要");
      assert.equal((await (await fetch(url)).json()).note.title,"中文笔记");
      fs.unlinkSync(settings);
      mock.mock.restore();
    }
    for(const format of ["txt","md"]) assert.match(await (await fetch(url+"/export?format="+format)).text(),/中文笔记/);
  }
  const platform=require("../src/platform/platform");
  t.mock.method(platform,"metadata",async()=>{throw Error("访问受限");});
  const linked=await post("projects",JSON.stringify({sourceType:"url",sourceUrl:"https://youtu.be/jNQXAC9IVRw",subtitle:srt}));
  const linkUrl=base+"projects/"+linked.id;
  const detail=await (await fetch(linkUrl)).json();
  assert.equal(detail.status,"completed");
  assert.equal(detail.transcriptSource,"导入字幕");
  assert.equal(detail.sourcePath,null);
  assert.match(await (await fetch(linkUrl+"/export?format=md")).text(),/youtube.com\/watch\?v=jNQXAC9IVRw/);
  platform.metadata.mock.mockImplementation(async()=>({
    title:"课程",duration:100,chapters:[{title:"开头",startTime:0,summary:"",points:[]}]
  }));
  const outline=await post("projects",JSON.stringify({sourceType:"url",sourceUrl:"https://www.bilibili.com/video/BV1BeavzfE6e",language:"off"}));
  const outlineUrl=base+"projects/"+outline.id;
  let partial;
  for(let i=0;i<40;i++){
    partial=await (await fetch(outlineUrl)).json();
    if(partial.processing.partial) break;
    await new Promise(r=>setTimeout(r,50));
  }
  assert.ok(partial.processing.partial);
  assert.match(await (await fetch(outlineUrl+"/export?format=md")).text(),/平台章节提纲/);
  partial.note.chapters[0].title="手动编辑";
  assert.equal((await fetch(outlineUrl+"/note",{method:"PUT",body:JSON.stringify(partial.note)})).status,200);
  async function waitForTask(endpoint) {
    for (let i=0;i<300;i++) {
      const result=await (await fetch(endpoint)).json();
      if (!["queued","processing"].includes(result.status)) return result;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error("补充任务超时");
  }
  const supplement=(endpoint,file)=>fetch(endpoint+"/supplement",{method:"PUT",body:fs.readFileSync(file)});
  assert.equal((await supplement(outlineUrl,silent)).status,202);
  const mismatch=await waitForTask(outlineUrl);
  assert.match(mismatch.processing.message,/时长不匹配/);
  assert.equal(mismatch.note.chapters[0].title,"手动编辑");
  assert.ok(mismatch.processing.partial);
  const attached=await (await fetch(outlineUrl+"/subtitle",{method:"PUT",body:srt})).json();
  assert.equal(attached.note.chapters[0].title,"手动编辑");
  assert.equal(attached.transcript[0].text,"测试字幕");
  assert.equal((await fetch(outlineUrl+"/subtitle",{method:"PUT",body:srt})).status,400);
  assert.equal((await supplement(outlineUrl,silent)).status,400);
  async function linkedMedia(file,duration,expected) {
    platform.metadata.mock.mockImplementation(async()=>({title:"测试课程",duration,chapters:[
      {title:"第一节",startTime:0,summary:"",points:[]}
    ]}));
    const sourceUrl="https://www.bilibili.com/video/BV1BeavzfE6e?p=2";
    const project=await post("projects",JSON.stringify({sourceType:"url",sourceUrl,language:"off"}));
    const endpoint=base+"projects/"+project.id;
    await waitForTask(endpoint);
    assert.equal((await supplement(endpoint,file)).status,202);
    const result=await waitForTask(endpoint);
    assert.equal(result.status,"completed");
    assert.ok(!result.processing.partial,result.processing.message);
    assert.equal(result.sourceUrl,sourceUrl);
    assert.equal(result.note.chapters[0].title,"第一节");
    const draft=require("../public/excerpt")(result.note,result.transcript);
    assert.match(draft.chapters[0].summary,expected);
    assert.equal(result.note.chapters[0].summary,"");
    assert.equal((await fetch(endpoint+"/note",{method:"PUT",body:JSON.stringify(draft)})).status,200);
    assert.match(await (await fetch(endpoint+"/export?format=md")).text(),expected);
    assert.ok(!fs.readdirSync(root).some(f=>f.startsWith("supplement-")));
  }
  await linkedMedia(path.join(root,"movie.mp4"),2,/测试字幕/);
  if (process.env.VN_SUPPLEMENT_WAV) await linkedMedia(process.env.VN_SUPPLEMENT_WAV,9,/视频笔记/);
  const cards=await (await fetch(base+"projects")).json();
  for (const card of cards) {
    const url=base+"projects/"+card.id;
    assert.equal((await fetch(url,{method:"DELETE"})).status,200);
    assert.equal((await fetch(url)).status,404);
  }
});






test("SQLite 迁移只执行一次，删除保护共享文件及非托管文件",t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-db-"));
  const {openLibrary}=require("../src/database/library");
  const sourcePath=path.join(root,require("node:crypto").randomUUID()+".video");
  const legacy=path.join(root,"projects.json");
  const rows=["a","b"].map(id=>({id,status:"completed",title:"中文",sourcePath}));
  fs.writeFileSync(sourcePath,"abc");
  fs.writeFileSync(sourcePath+".0.jpg","xy");
  fs.writeFileSync(legacy,JSON.stringify(rows));
  let lib=openLibrary(root);
  t.after(()=>{lib.close();fs.rmSync(root,{recursive:true,force:true});});
  assert.deepEqual(lib.list().map(c=>c.id),["a","b"]);
  assert.equal(lib.list()[0].bytes,5);
  assert.equal(lib.list()[0].mediaOwner,lib.list()[1].mediaOwner);
  assert.equal(lib.remove("a").shared,true);
  assert.ok(fs.existsSync(sourcePath));
  lib.close();
  lib=openLibrary(root);
  assert.equal(lib.get("a"),undefined);
  assert.deepEqual(lib.get("b"),rows[1]);
  lib.remove("b");
  assert.ok(!fs.existsSync(sourcePath) && !fs.existsSync(sourcePath+".0.jpg"));
  lib.save({...rows[0],sourcePath:legacy});
  lib.remove("a");
  assert.deepEqual(JSON.parse(fs.readFileSync(legacy)),rows);
});


test("本地摘录保留手写摘要及要点，只有空白章节会填充",()=>{
  const excerpt=require("../public/excerpt");
  const note={chapters:[{startTime:0,summary:"手写",points:["重点"]},{startTime:30,summary:""}]};
  const result=excerpt(note,[{startTime:10,endTime:20,text:"前文"},{startTime:30,endTime:35,text:"后文"}]);
  assert.deepEqual(result.chapters[0],note.chapters[0]);
  assert.equal(result.chapters[1].summary,"字幕摘录 · 后文");
});

test("只有明确请求并收到完整范围时接受 HTTP 206",async t=>{
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vn-range-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,"audio");
  let range="bytes 0-2/8";
  t.mock.method(http,"get",(url,opts,cb)=>{
    const res=require("node:stream").Readable.from([Buffer.from("abc")]);
    res.headers={"content-length":"3","content-range":range};
    res.statusCode=206;
    cb(res);
    return {on(){},setTimeout(){}};
  });
  const run=headers=>media.download("http://1.1.1.1/audio",file,undefined,0,headers);
  await assert.rejects(run({Range:"bytes=0-"}),/206/);
  range="bytes 0-2/3";
  await assert.rejects(run({}),/206/);
  await run({Range:"bytes=0-"});
  assert.equal(fs.readFileSync(file,"utf8"),"abc");
});

