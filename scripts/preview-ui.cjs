const {app,BrowserWindow}=require("electron");
const fs=require("fs"),path=require("path");
const temp=fs.mkdtempSync(path.join(app.getPath("temp"),"vn-ui-"));
app.setPath("userData",temp);
process.env.VIDEO_NOTE_DATA=temp;
app.whenReady().then(async()=>{
 fs.mkdirSync("dist",{recursive:true});
 const server=require("../server");await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const win=new BrowserWindow({show:false,width:1320,height:890,useContentSize:true,webPreferences:{
   backgroundThrottling:false,preload:path.resolve(__dirname,"../desktop/preload.js")
 }});
 win.removeMenu();
 const wc=win.webContents;
 const go=p=>win.loadURL("http://127.0.0.1:"+server.address().port+p);
 const js=c=>wc.executeJavaScript(c);
 async function shot(name){
   await new Promise(r=>setTimeout(r,380));
   console.log(name,await js('[innerWidth,innerHeight,document.body.scrollWidth,document.body.scrollHeight,document.querySelector("#toggle")?.getBoundingClientRect().bottom]'));
   const image=await wc.capturePage();
   fs.writeFileSync("dist/"+name+".png",image.resize({width:900}).toPNG());
 }
 await go("/");await shot("library");
 await js('document.getElementById("new-project").click()');await shot("dialog");
 await js('document.querySelector("dialog").close();document.querySelector("[data-view=settings]").click()');await shot("settings");
 await go("/live.html");await shot("live");
 win.setContentSize(910,680);await shot("small");
 await go("/");await go("/live.html#history");await shot("history");
 await go("/");win.setContentSize(1320,890);await new Promise(r=>setTimeout(r,350));
 await js('projects=["completed","processing","failed"].map((status,id)=>({id,title:["操作系统 · 内存管理与虚拟内存","深入理解 JavaScript 事件循环","数据结构与算法基础"][id],status,updatedAt:Date.now(),duration:2345,bytes:1200000,mediaOwner:id,processing:{message:["笔记已生成","正在转写","字幕读取失败"][id],progress:[100,45,0][id]}}));renderProjects()');
 await shot("cards");
 await js('showView("editor");document.querySelector("#note-title").value="操作系统 · 内存管理与虚拟内存"');
 await shot("editor");
 win.destroy();server.close();app.quit();
}).catch(e=>{console.error(e);app.exit(1)});
