// Isolated Chromium profile, synthetic media only. No host web pages or user profile.
const {chromium}=require("playwright-core");
const path=require("node:path");
const assert=require("node:assert/strict");
module.exports=async(run,panel,origin)=>{
  const ext=path.resolve("extension");
  const context=await chromium.launchPersistentContext("",{
    executablePath:path.resolve("node_modules/.browsers/chrome-win64/chrome.exe"),
    headless:true,args:["--disable-extensions-except="+ext,"--load-extension="+ext],
    ignoreDefaultArgs:["--disable-extensions"]
  });
  async function wait(check){
    for(let n=0;n<150;n++){
      if(await check()) return;
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error("超时 "+check+" "+await run('[$("error").textContent,$("tabState").textContent,phase]'));
  }
  try{
    const worker=context.serviceWorkers()[0] || await context.waitForEvent("serviceworker",{timeout:10000});
    const base=new URL(worker.url()).host;
    const page=await context.newPage();
    page.on("pageerror",e=>console.error(e.message));
    await page.goto("chrome-extension://"+base+"/capture.html");
    await wait(()=>run('!$("tabShare").disabled'));
    await run('$("mode").value="audio";chooseMode();$("tabShare").click()');
    await wait(()=>run('!!$("pairCode").value'));
    const code=await run('$("pairCode").value');
    const response=await page.evaluate(async code=>{
      const canvas=document.createElement("canvas");
      canvas.width=640;canvas.height=360;
      const ctx=canvas.getContext("2d");
      const stream=canvas.captureStream(12);
      setInterval(()=>{ctx.fillStyle="#985acc";ctx.fillRect(0,0,640,360);},100);
      const audio=new AudioContext();
      const dest=audio.createMediaStreamDestination();
      stream.addTrack(dest.stream.getAudioTracks()[0]);
      navigator.mediaDevices.getUserMedia=async()=>stream;
      return new Promise(resolve=>open({code,id:"synthetic"},resolve));
    },code);
    assert.ok(response.ok,response.error);
    await page.evaluate(()=>current.ws.send(JSON.stringify({type:"clock",data:{time:42.5,rate:1}})));
    await wait(()=>run('phase==="active" && video.videoWidth>0'));
    await wait(()=>!!panel());
    await page.evaluate(()=>current.ws.send(JSON.stringify({type:"clock",data:{time:43,rate:1}})));
    await wait(()=>run('seconds()===43'));
    assert.equal(await run('stream.getAudioTracks().length'),1);
    await run('$("shot").click()');
    await wait(()=>run('entries.some(e=>e.image && e.at===43)'));
    await page.evaluate(()=>end(current));
    await wait(()=>run('ended && !dirty && $("autoState").textContent.includes("已保存到本机")'));
    console.log("Extension WebRTC + desktop recording passed");
  }finally{await context.close();}
};
