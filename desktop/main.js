const {app, BrowserWindow, Menu, Tray, dialog, shell, session, desktopCapturer, ipcMain, nativeImage} = require("electron");
const path = require("node:path");
let main, tray, panel, server, origin, quitting = false;
const smoke = process.argv.includes("--desktop-smoke");
if (smoke) {
  const temp = require("node:fs").mkdtempSync(path.join(app.getPath("temp"),"vn-test-"));
  app.setPath("userData",temp);
  process.env.VIDEO_NOTE_DATA = path.join(temp,"data");
}
const icon = path.join(__dirname, "icon.ico");

function showMain() {
  if (!main || main.isDestroyed()) return;
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
  raisePanel();
}

function currentLiveFrame() {
  if (!main || main.isDestroyed()) return null;
  const wc = main.webContents;
  if (!wc || wc.isDestroyed()) return null;
  const frame = wc.mainFrame;
  return frame && frame.url === origin + "/live.html" ? frame : null;
}

function live(frame) {
  return !!frame && frame === currentLiveFrame();
}

let bridge;
function disconnectTab(){
  bridge?.close();
  bridge=null;
}
function configureTab(){
  ipcMain.handle("tab-folder",event=>{
    if(live(event.senderFrame)) return shell.openPath(path.join(__dirname,"../extension"));
  });
  ipcMain.handle("tab-pair",async event=>{
    const frame=event.senderFrame;
    if(!live(frame)) throw Error("请打开实时记录页");
    disconnectTab();
    const link=await require("./tab-bridge").openBridge(msg=>{
      if(bridge===link && live(frame)) frame.send("tab-event",msg);
    });
    if(!live(frame)){link.close();return;}
    bridge=link;
    return link.code;
  });
  ipcMain.on("tab-signal",(event,msg)=>{
    if(!live(event.senderFrame)) return;
    if(msg.type==="stop") disconnectTab();
    else bridge?.reply(msg);
  });
}

function configureCapture() {
  session.defaultSession.setDisplayMediaRequestHandler(async (request, respond) => {
    if (!request.userGesture || !live(request.frame)) return respond({});
    try {
      const sources = await desktopCapturer.getSources({
        types: ["window", "screen"], thumbnailSize: {width: 0, height: 0}
      });
      const choices = sources.filter(s => !s.name.startsWith("Video Note"));
      if (!choices.length || !live(request.frame)) return respond({});
      const selected = await new Promise(resolve => {
        const menu = Menu.buildFromTemplate([
          {label:"选择要共享的窗口或屏幕", enabled:false}, {type:"separator"},
          ...choices.map(s => ({label:s.name.replaceAll("&","&&"), click:()=>resolve(s)})),
          {type:"separator"}, {label:"取消",click:()=>resolve(null)}
        ]);
        menu.popup({window:main, callback:()=>setImmediate(()=>resolve(null))});
      });
      if (!selected || !live(request.frame)) return respond({});
      const audio = request.audioRequested;
      const {response} = await dialog.showMessageBox(main, {
        message:"共享“" + selected.name + "”？",
        detail:audio ? "将同时采集整台电脑播放的声音，包括其他应用和通知。请先关闭无关音频。" : "只采集画面，不录制声音。",
        buttons:["取消","开始共享"], defaultId:0, cancelId:0
      });
      if (response !== 1 || !live(request.frame)) return respond({});
      respond(audio ? {video:selected, audio:"loopback"} : {video:selected});
    } catch (error) {
      console.error(error);
      respond({});
    }
  });
}

// On Windows the initial transparent window can lose its topmost flag when
// first shown. Set it after showing and verify it on subsequent activations.
function raisePanel(win=panel, reveal=false){
  if(!win || win!==panel || win.isDestroyed()) return;
  if(reveal){
    if(win.isMinimized()) win.restore();
    win.show();
  }
  if(!win.isVisible() || win.isMinimized()) return;
  win.setAlwaysOnTop(true,"screen-saver");
  win.moveTop();
  if(reveal) win.focus();
}

function configurePanel() {
  ipcMain.handle("panel-open", async event => {
    if (!live(event.senderFrame) || panel) return false;
    const win = panel = new BrowserWindow({
      width:405, height:450, minWidth:350, minHeight:315, show:false,
      transparent:true, frame:false, skipTaskbar:true, minimizable:false,
      webPreferences:{preload:path.join(__dirname,"panel-preload.js"), sandbox:true, contextIsolation:true}
    });
    win.setContentProtection(true);
    win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    win.webContents.on("will-navigate", e=>e.preventDefault());
    win.once("closed",()=>{
      panel = null;
      if (currentLiveFrame()) main.webContents.send("panel-closed");
    });
    try {
      await win.loadFile(path.join(__dirname,"panel.html"));
      raisePanel(win,true);
      win.on("restore",()=>raisePanel(win));
      win.on("show",()=>raisePanel(win));
      win.on("blur",()=>setImmediate(()=>{
        if(panel===win && !win.isDestroyed() && !win.isAlwaysOnTop()) raisePanel(win);
      }));
      return true;
    } catch {
      if (!win.isDestroyed()) win.destroy();
      return false;
    }
  });
  ipcMain.on("panel-state",(event,state)=>{
    if (live(event.senderFrame)) panel?.webContents.send("state",state);
  });
  ipcMain.on("panel-close",event=>{
    if (live(event.senderFrame)) panel?.close();
  });
  ipcMain.on("panel-command",(event,cmd)=>{
    if (event.sender !== panel?.webContents || !currentLiveFrame()) return;
    if (cmd === "show") return showMain();
    if (["shot","stop","pause","resume","mark"].includes(cmd) ||
        /^memo:(question|idea|private):[A-Za-z0-9+/=]{1,8000}$/.test(cmd))
      main.webContents.send("panel-command",cmd);
  });
}

function createWindow(url, primary=false) {
  const win = new BrowserWindow({
    title:"Video Note", width:1320, height:890, minWidth:900, minHeight:620,
    show:false, icon, backgroundColor:"#f5f7fb",
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false,
      backgroundThrottling:false, ...(primary ? {preload:path.join(__dirname,"preload.js")} : {})}
  });
  if (primary) main = win;
  const wc = win.webContents;
  wc.setWindowOpenHandler(({url})=>{
    const dest = new URL(url);
    if (dest.origin === origin && dest.pathname === "/live.html" && dest.searchParams.has("review"))
      createWindow(url);
    else if (dest.protocol === "https:" && !dest.username && !dest.password)
      shell.openExternal(url).catch(console.error);
    return {action:"deny"};
  });
  wc.on("will-navigate",(e,url)=>{
    if (new URL(url).origin !== origin) e.preventDefault();
  });
  wc.on("will-prevent-unload",e=>{
    const leave = dialog.showMessageBoxSync(win,{
      message:"记录或编辑尚未完成，仍要离开吗？",detail:"离开可能丢失未保存的内容。",
      buttons:["继续编辑","离开"],cancelId:0,defaultId:0
    });
    if (leave === 1) e.preventDefault();
    else quitting = false;
  });
  if (primary) {
    win.on("focus",()=>raisePanel());
    wc.on("did-navigate",disconnectTab);
    wc.on("render-process-gone",disconnectTab);
    win.on("closed",disconnectTab);
    wc.on("did-navigate",()=>panel?.destroy());
    wc.on("render-process-gone",()=>panel?.destroy());
    win.on("close",event=>{
      if (!quitting && tray) {
        event.preventDefault();
        win.hide();
      }
    });
    win.on("closed",()=>{
      main = null;
      if (panel && !panel.isDestroyed()) panel.destroy();
    });
  }
  if (!smoke) win.once("ready-to-show",()=>win.show());
  win.loadURL(url).catch(fatal);
  return win;
}

function fatal(error) {
  console.error(error);
  if (!smoke) dialog.showErrorBox("Video Note 启动失败",error.message);
  app.exit(1);
}

async function start() {
  if (app.isPackaged && !process.env.VIDEO_NOTE_DATA)
    process.env.VIDEO_NOTE_DATA = path.join(app.getPath("userData"),"data");
  server = require("../server");
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  Menu.setApplicationMenu(null);
  configureCapture();
  configureTab();
  configurePanel();
  tray = new Tray(nativeImage.createFromPath(icon));
  tray.setToolTip("Video Note · 点击恢复主窗口");
  tray.on("click",showMain);
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:"打开 Video Note",click:showMain},
    {label:"置顶悬浮窗",click:()=>{
      if(panel) raisePanel(panel,true);
      else if(currentLiveFrame()) main.webContents.send("open-panel");
      else showMain();
    }},
    {label:"退出",click:()=>app.quit()}
  ]));
  createWindow(origin + "/",true);
  if (smoke) await require("./smoke")(main,()=>panel,origin,app);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance",showMain);
  app.on("before-quit",()=>{quitting=true;});
  app.on("will-quit",()=>{
    tray?.destroy();
    server?.close();
    server?.closeAllConnections();
  });
  app.whenReady().then(start).catch(fatal);
}
