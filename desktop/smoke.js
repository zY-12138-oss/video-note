const assert = require("node:assert/strict");
const {once} = require("node:events");
module.exports = async (win,panel,origin,app)=>{
  const wc=win.webContents;
  const run=code=>wc.executeJavaScript(code);
  await once(wc,"did-finish-load");
  assert.ok(await run('!!document.querySelector(".sidebar")'));
  assert.equal((await fetch(origin+"/api/speech")).status,200);
  await win.loadURL(origin+"/live.html");
  if(!app.isPackaged && process.argv.includes("--test-extension")){
    await require("../scripts/test-extension.cjs")(run,panel,origin);
    app.quit();
    return;
  }
  win.show();
  await run('document.getElementById("desktop").click()');
  for(let i=0;i<80;i++){
    await new Promise(resolve=>setTimeout(resolve,100));
    if(panel() && !panel().webContents.isLoading() &&
      await panel().webContents.executeJavaScript('document.getElementById("status")?.textContent.includes("请选择视频")')) break;
    if(i===79) throw Error("悬浮窗未同步");
  }
  const checkOrder=()=> {
    console.log("Panel state", {top:panel().isAlwaysOnTop(),visible:panel().isVisible(),focused:panel().isFocused()});
    assert.ok(panel().isVisible(),"悬浮窗未显示");
    assert.ok(panel().isAlwaysOnTop(),"悬浮窗未置顶");
    if(!app.isPackaged) require("../scripts/check-panel.cjs")(win,panel());
  };
  checkOrder();
  // Reproduce a lost topmost flag while switching back to the main window.
  panel().setAlwaysOnTop(false);
  win.close();
  assert.ok(!win.isDestroyed());
  assert.ok(!win.isVisible());
  await panel().webContents.executeJavaScript('document.getElementById("show").click()');
  for(let i=0;i<50 && !win.isVisible();i++) await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(win.isVisible());
  checkOrder();
  const control=code=>panel().webContents.executeJavaScript(code);
  async function waitFor(check){
    for(let i=0;i<100;i++){
      if(await check()) return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error("记录测试超时 "+check);
  }
  await control('$("close").click()');
  await waitFor(()=>!panel() && run('!panel'));
  await run('$("desktop").click()');
  await waitFor(()=>panel()?.isVisible() && panel().isAlwaysOnTop());
  checkOrder();
  // Synthetic frames only. Never record the user's desktop in this test.
  await run(`(async()=>{
    const canvas=document.createElement("canvas");
    const context=canvas.getContext("2d");
    const stream=canvas.captureStream(10);
    const timer=setInterval(()=>context.fillRect(0,0,100,100),100);
    navigator.mediaDevices.getDisplayMedia=async()=>stream;
    $("mode").value="ocr";
    chooseMode();
    await begin();
  })()`);
  await waitFor(()=>control('!$("toggle").disabled'));
  await control('$("toggle").click()');
  await waitFor(()=>control('!$("shot").disabled'));
  await control('$("memo").value="桌面测试";$("save").click();$("shot").click();$("toggle").click()');
  await waitFor(()=>run('phase==="paused" && entries.some(e=>e.text==="桌面测试") && entries.some(e=>e.image)'));
  await control('$("stop").click()');
  await waitFor(()=>run('ended && !pending && !dirty && $("autoState").textContent.includes("已保存到本机")'));
  const closed=once(panel(),"closed");
  win.destroy();
  await closed;
  assert.equal(panel(),null);
  console.log("Desktop smoke passed");
  app.quit();
};
