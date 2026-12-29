// Run with node scripts/check-reader.cjs. The browser uses an isolated project library.
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const assert=require("node:assert/strict");
const {chromium}=require("playwright-core");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"vn-reader-"));
process.env.VIDEO_NOTE_DATA=root;
const server=require("../server");
const note={title:"计算机网络 · 介质访问控制",summary:"无线网络采用 **碰撞避免**，在发送数据前先监听信道。",
  chapters:[{startTime:72,title:"退避与重传",summary:"当信道忙时，站点等待一段随机时间后再尝试发送。",
    points:["检测信道状态","使用随机退避计时器"]}],concepts:["CSMA/CA","ACK"],examples:["无线局域网"],actionItems:["复习退避过程"]};
const project={id:"fixture",title:note.title,note,sourceType:"file",transcript:[{startTime:0,text:"原文"}],
  status:"completed",processing:{progress:100,message:"已完成"},updatedAt:new Date().toISOString(),bytes:0};
const id="2026-01-01_12-00-00_abcdef123456";
const record={title:note.title,rows:[{at:0,text:"原始内容"}],polished:[{at:0,text:"整理后的 **重点**"}],
  guide:{summary:note.summary,topics:[{name:"信道",points:["状态"]}],quiz:[{q:"为什么要退避？",a:"降低冲突概率"}]}};
async function run(){
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const origin="http://127.0.0.1:"+server.address().port;
  let browser;
  try{
    browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge",headless:true});
    const page=await browser.newPage({viewport:{width:1280,height:850}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin){errors.push(url.hostname);return route.abort();}
      const data={
        "/api/projects":[project],"/api/projects/fixture":project,
        "/api/history":{root:"test",notes:[{id,title:note.title,updated:1,edited:true,canRestore:true,shots:0}]},
        ["/api/history/"+id+"/record"]:record
      }[url.pathname];
      if(data) return route.fulfill({json:data});
      if(url.pathname.endsWith("/view")) return route.fulfill({contentType:"text/html",body:"preview"});
      return route.continue();
    });
    await page.goto(origin);
    const paper=page.locator("#note-reader .nr-paper");
    const md="# 示例\n\n|方式|特点|\n|---|---|\n|退避|随机|\n\n~~~js\nlet x=1;\n~~~\n\n<script>alert(1)</script>\n\n![图片](https://invalid.example/a)\n\n[文字](javascript:alert(1))";
    await page.setInputFiles("#md-file",{name:"test.md",mimeType:"text/markdown",buffer:Buffer.from(md)});
    await paper.locator("table").waitFor();
    assert.equal(await paper.locator("script,img,a[href]").count(),0);
    assert.match(await paper.locator("pre code").innerText(),/let x/);
    await page.keyboard.press("Escape");
    const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const exported=require("../public/handout").text("导出测试",[...record.polished,{at:1,image}],record.guide,true,true,true);
    await page.setInputFiles("#md-file",{name:"笔记.md",mimeType:"text/markdown",buffer:Buffer.from(exported)});
    await paper.getByText("重点",{exact:true}).waitFor();
    await paper.locator("img").scrollIntoViewIfNeeded();
    assert.equal(await paper.locator("img").evaluate(async img=>{await img.decode();return img.naturalWidth;}),1);
    await page.keyboard.press("Escape");
    await page.click(".project-card");
    await page.click("#read-note");
    assert.equal(await paper.locator("strong").first().innerText(),"碰撞避免");
    await page.click("#note-reader nav button:last-child");
    assert.doesNotMatch(await paper.innerText(),/01:12|原始字幕|原文/);
    if(process.env.READER_SCREENSHOT) await page.screenshot({path:process.env.READER_SCREENSHOT});
    await page.keyboard.press("Escape");
    await page.route("**/api/projects/fixture/draft",r=>r.fulfill({json:note}));
    page.once("dialog",d=>d.accept());
    await page.click("#draft");
    await page.locator("#draft-body strong").waitFor();
    await page.click("#discard");
    await page.goto(origin+"/live.html#history");
    await page.click("#readHistory");
    await paper.getByText("知识要点").waitFor();
    assert.doesNotMatch(await paper.innerText(),/时间线|00:00/);
    await paper.locator("li strong").waitFor();
    assert.doesNotMatch(await paper.innerText(),/复习题|降低冲突概率/);
    await page.locator("#note-reader").getByRole("button",{name:"查看原文",exact:true}).click();
    await paper.getByText("原始内容").waitFor();
    assert.match(await paper.innerText(),/时间线[\s\S]*00:00/);
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#historyDialog").isVisible());
    await page.goto(origin+"/live.html?review="+id);
    await page.locator("#log li strong").waitFor();
    assert.doesNotMatch(await page.locator("#timeline").innerText(),/时间线|00:00/);
    await page.click("#readLive");
    await paper.getByText("重点",{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log("项目、Markdown 文件、历史笔记和实时整理稿阅读均已通过");
  }finally{await browser?.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  server.close(()=>fs.rmSync(root,{recursive:true,force:true}));
});
