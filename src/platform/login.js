const fs = require("node:fs");
const path = require("node:path");
const child = require("node:child_process");
const sites = new Map([
  ["bilibili", "https://passport.bilibili.com/login"],
  ["youtube", "https://www.youtube.com/"]
]);
const active = new Set();
const browsers = new Map([
  ["firefox",["FIREFOX_PATH","Mozilla Firefox","firefox.exe"]],
  ["edge",["EDGE_PATH","Microsoft","Edge","Application","msedge.exe"]],
  ["chrome",["CHROME_PATH","Google","Chrome","Application","chrome.exe"]]
]);

function executable(key) {
  const [variable,...parts]=browsers.get(key);
  return [process.env[variable],...[process.env.ProgramFiles,process.env["ProgramFiles(x86)"],process.env.LOCALAPPDATA]
    .filter(Boolean).map(base=>path.join(base,...parts))]
    .find(file=>file && fs.existsSync(file));
}

function paths(site,key="firefox") {
  if (!sites.has(site)) throw Error("未知平台");
  if (!browsers.has(key) || (site==="youtube" && key!=="firefox")) throw Error("不支持的浏览器");
  const root = path.resolve(process.env.VIDEO_NOTE_DATA || path.join(__dirname,"../../data"),"platform-login");
  return {profile:path.join(root,key==="firefox"?site:site+"-"+key), flag:path.join(root,site+".enabled")};
}

function enabledKey(site) {
  const {flag}=paths(site);
  if (!fs.existsSync(flag)) return null;
  const key=fs.readFileSync(flag,"utf8").trim();
  return key==="enabled"?"firefox":browsers.has(key)?key:null;
}

function status(site,key=enabledKey(site)||"firefox") {
  const {profile}=paths(site,key);
  const ready=key==="firefox"?fs.existsSync(path.join(profile,"cookies.sqlite")):
    fs.existsSync(path.join(profile,"Default","Network","Cookies"));
  return {enabled:ready && enabledKey(site)===key,ready,open:active.has(site)};
}

async function launch(exe,args,site) {
  if (site) active.add(site);
  try {
    const browser=child.spawn(exe,args,{stdio:"ignore",detached:true});
    if (site) browser.once("exit",()=>active.delete(site));
    await new Promise((resolve,reject)=>{
      browser.once("spawn",resolve);
      browser.once("error",reject);
    });
    browser.unref();
  } catch {
    if (site) active.delete(site);
    throw Error("无法打开登录页，请检查浏览器安装和默认应用设置");
  }
}

async function change(site,action,key="firefox") {
  const url=sites.get(site);
  if (site==="bilibili" && action==="open" && key==="default") {
    if (process.versions.electron) await require("electron").shell.openExternal(url);
    else await launch(path.join(process.env.SystemRoot||"C:\\Windows","explorer.exe"),[url]);
    return status(site);
  }
  const {profile,flag}=paths(site,key);
  if (action==="disable") {
    fs.rmSync(flag,{force:true});
  } else if (action==="enable") {
    const state=status(site,key);
    if (state.open || !state.ready) throw Error("请先在专用窗口登录并关闭窗口，再启用");
    fs.writeFileSync(flag,key);
  } else if (action==="open") {
    if (active.has(site)) throw Error("请切换到已打开的专用窗口");
    const exe=executable(key);
    if (!exe) throw Error("未找到该浏览器，请检查安装路径");
    fs.mkdirSync(profile,{recursive:true,mode:0o700});
    const args=key==="firefox"?["-no-remote","-profile",profile]:
      ["--user-data-dir="+profile,"--no-first-run","--no-default-browser-check","--new-window"];
    await launch(exe,[...args,url],site);
  } else throw Error("不支持的操作");
  return status(site);
}

function browserArgs(source) {
  const site=source.name==="B 站"?"bilibili":source.name==="YouTube"?"youtube":null;
  if (!site || !status(site).enabled) return [];
  const key=enabledKey(site);
  const {profile}=paths(site,key);
  return ["--cookies-from-browser",key+":"+(key==="firefox"?profile:path.join(profile,"Default"))];
}
function states() {
  const profiles=Object.fromEntries([...browsers.keys()].map(k=>[k,{...status("bilibili",k),installed:!!executable(k)}]));
  return {bilibili:status("bilibili"),youtube:status("youtube"),profiles};
}
module.exports={change,browserArgs,states};
